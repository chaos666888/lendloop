import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { requireAdmin, requireAuthenticatedUser } from "./lib/auth";
import { rangesOverlap, todayUtcIsoDate, validateDateRange } from "./lib/dates";

async function enrichLoans(ctx: QueryCtx, loans: Doc<"loans">[]) {
  const toolIds = [...new Set(loans.map((l) => l.toolId))];
  const userIds = [...new Set(loans.flatMap((l) => [l.lenderId, l.borrowerId]))];

  const [toolDocs, userDocs, eventsByLoanEntries] = await Promise.all([
    Promise.all(toolIds.map((id) => ctx.db.get(id))),
    Promise.all(userIds.map((id) => ctx.db.get(id))),
    Promise.all(
      loans.map(async (loan) => {
        const events = await ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
          .collect();
        events.sort((a, b) => b.createdAt - a.createdAt);
        return [loan._id, events.slice(0, 3)] as const;
      }),
    ),
  ]);

  const toolsById = new Map(
    toolDocs.filter((t): t is NonNullable<typeof t> => t !== null).map((t) => [t._id, t]),
  );
  const usersById = new Map(
    userDocs.filter((u): u is NonNullable<typeof u> => u !== null).map((u) => [u._id, u]),
  );
  const eventsByLoan = new Map<Id<"loans">, Doc<"automationEvents">[]>(
    eventsByLoanEntries.map(([id, evts]) => [id, evts]),
  );
  const today = todayUtcIsoDate();

  return loans
    .map((loan) => {
      const tool = toolsById.get(loan.toolId);
      const lender = usersById.get(loan.lenderId);
      const borrower = usersById.get(loan.borrowerId);
      const events = eventsByLoan.get(loan._id) ?? [];
      return {
        _id: loan._id,
        toolId: loan.toolId,
        toolName: tool?.name ?? "Removed tool",
        toolCategory: tool?.category ?? "other",
        lenderId: loan.lenderId,
        lenderDisplayName: lender?.displayName ?? "Neighbor",
        lenderTrusted: lender?.trustedLender ?? false,
        borrowerId: loan.borrowerId,
        borrowerDisplayName: borrower?.displayName ?? "Neighbor",
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
        note: loan.note,
        createdAt: loan.createdAt,
        updatedAt: loan.updatedAt,
        returnedAt: loan.returnedAt,
        lastReminderSentAt: loan.lastReminderSentAt,
        lastAutomationSummary: loan.lastAutomationSummary,
        lastAutomationAt: loan.lastAutomationAt,
        isOverdue: loan.status === "approved" && loan.endDate < today,
        recentAutomation: events.map((e) => ({
          _id: e._id,
          workflow: e.workflow,
          eventType: e.eventType,
          status: e.status,
          summary: e.summary,
          createdAt: e.createdAt,
        })),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export const requestBorrow = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const borrower = await requireAuthenticatedUser(ctx);
    validateDateRange(args.startDate, args.endDate);

    const tool = await ctx.db.get(args.toolId);
    if (!tool) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Tool listing not found." });
    }
    if (tool.ownerId === borrower._id) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "You cannot borrow your own listed tool.",
      });
    }

    const trimmedNote = args.note?.trim();
    if (trimmedNote && trimmedNote.length > 280) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Request note cannot exceed 280 characters.",
      });
    }

    const existingApproved = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", args.toolId))
      .collect();
    const conflict = existingApproved.find(
      (l) => l.status === "approved" && rangesOverlap(l.startDate, l.endDate, args.startDate, args.endDate),
    );
    if (conflict) {
      throw new ConvexError({
        code: "CONFLICT",
        message: "This tool is already reserved during the requested date range.",
      });
    }

    const now = Date.now();
    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      lenderId: tool.ownerId,
      borrowerId: borrower._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
      note: trimmedNote || undefined,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId,
      eventType: "request_created",
    });

    return loanId;
  },
});

export const approve = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const lender = await requireAuthenticatedUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Loan request not found." });
    }
    if (loan.lenderId !== lender._id) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Only the tool owner can approve incoming borrow requests.",
      });
    }
    if (loan.status !== "pending") {
      throw new ConvexError({
        code: "CONFLICT",
        message: `Cannot approve a request that is already ${loan.status}.`,
      });
    }

    const toolLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))
      .collect();
    const overlapping = toolLoans.find(
      (other) =>
        other._id !== loan._id &&
        other.status === "approved" &&
        rangesOverlap(other.startDate, other.endDate, loan.startDate, loan.endDate),
    );
    if (overlapping) {
      throw new ConvexError({
        code: "CONFLICT",
        message: "Another approved loan overlaps these dates.",
      });
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      status: "approved",
      updatedAt: now,
    });
    const tool = await ctx.db.get(loan.toolId);
    if (tool) {
      await ctx.db.patch(tool._id, { available: false, updatedAt: now });
    }

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId: loan._id,
      eventType: "request_approved",
    });
    return { status: "approved" as const };
  },
});

export const decline = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const lender = await requireAuthenticatedUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Loan request not found." });
    }
    if (loan.lenderId !== lender._id) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Only the tool owner can decline incoming borrow requests.",
      });
    }
    if (loan.status !== "pending") {
      throw new ConvexError({
        code: "CONFLICT",
        message: `Cannot decline a request that is already ${loan.status}.`,
      });
    }

    await ctx.db.patch(loan._id, {
      status: "declined",
      updatedAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId: loan._id,
      eventType: "request_declined",
    });
    return { status: "declined" as const };
  },
});

export const markReturned = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const lender = await requireAuthenticatedUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Loan not found." });
    }
    if (loan.lenderId !== lender._id) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Only the tool owner can mark a loan as returned.",
      });
    }
    if (loan.status !== "approved") {
      throw new ConvexError({
        code: "CONFLICT",
        message: "Only approved active loans can be marked as returned.",
      });
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      status: "returned",
      returnedAt: now,
      updatedAt: now,
    });

    const tool = await ctx.db.get(loan.toolId);
    if (tool) {
      const siblingLoans = await ctx.db
        .query("loans")
        .withIndex("by_tool", (q) => q.eq("toolId", tool._id))
        .collect();
      const stillCheckedOut = siblingLoans.some(
        (other) => other._id !== loan._id && other.status === "approved",
      );
      if (!stillCheckedOut) {
        await ctx.db.patch(tool._id, { available: true, updatedAt: now });
      }
    }

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId: loan._id,
      eventType: "loan_returned",
    });
    return { status: "returned" as const };
  },
});

export const listMyRequests = query({
  args: {},
  handler: async (ctx) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", currentUser._id))
      .collect();
    return await enrichLoans(ctx, loans);
  },
});

export const listIncomingRequests = query({
  args: {},
  handler: async (ctx) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", currentUser._id))
      .collect();
    return await enrichLoans(ctx, loans);
  },
});

export const listAllForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [loans, recentAuditLogs, allEvents] = await Promise.all([
      ctx.db.query("loans").collect(),
      ctx.db.query("auditLogs").withIndex("by_created_at").order("desc").take(20),
      ctx.db.query("automationEvents").collect(),
    ]);

    const enriched = await enrichLoans(ctx, loans);
    const recentAutomationEvents = [...allEvents]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20);

    return {
      loans: enriched,
      auditLogs: recentAuditLogs,
      recentAutomationEvents,
    };
  },
});
