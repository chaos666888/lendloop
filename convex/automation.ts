import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { automationStatusValidator, workflowKindValidator } from "./schema";
import { diffDaysUtc, todayUtcIsoDate } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, signPayload } from "./lib/hmac";

export const getLoanNotificationContext = internalQuery({
  args: {
    loanId: v.id("loans"),
    eventType: v.string(),
  },
  handler: async (ctx, args) => {
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      return null;
    }
    const [tool, lender, borrower] = await Promise.all([
      ctx.db.get(loan.toolId),
      ctx.db.get(loan.lenderId),
      ctx.db.get(loan.borrowerId),
    ]);

    const notifyLender = args.eventType === "request_created";
    const recipient = notifyLender ? lender : borrower;

    // Data minimization: transmit only the display name and role needed for notification.
    return {
      loanId: String(loan._id),
      toolName: tool?.name ?? "Tool",
      status: loan.status,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipientRole: notifyLender ? ("lender" as const) : ("borrower" as const),
      recipientDisplayName: recipient?.displayName ?? "Neighbor",
      counterpartyDisplayName: (notifyLender ? borrower : lender)?.displayName ?? "Neighbor",
      updatedAt: loan.updatedAt,
    };
  },
});

export const getOverdueLoansInternal = internalQuery({
  args: {
    asOfDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const today = args.asOfDate ?? todayUtcIsoDate();
    const approvedLoans = await ctx.db
      .query("loans")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .collect();

    const overdue = approvedLoans.filter((loan) => loan.endDate < today);
    const results = await Promise.all(
      overdue.map(async (loan) => {
        const idempotencyKey = `overdue:${String(loan._id)}:${today}`;
        const existingEvent = await ctx.db
          .query("automationEvents")
          .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
          .unique();

        if (existingEvent?.status === "sent") {
          return null;
        }

        const [tool, borrower] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.borrowerId),
        ]);

        return {
          loanId: String(loan._id),
          toolName: tool?.name ?? "Tool",
          borrowerDisplayName: borrower?.displayName ?? "Neighbor",
          endDate: loan.endDate,
          daysOverdue: diffDaysUtc(today, loan.endDate),
          idempotencyKey,
        };
      }),
    );

    return {
      asOf: today,
      loans: results.filter((item): item is NonNullable<typeof item> => item !== null),
    };
  },
});

export const recordAutomationEvent = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.optional(v.id("loans")),
    workflow: workflowKindValidator,
    eventType: v.string(),
    status: automationStatusValidator,
    summary: v.string(),
    recordedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();

    if (existing) {
      return {
        status: "duplicate_ignored" as const,
        eventId: existing._id,
      };
    }

    const now = args.recordedAt ?? Date.now();
    const eventId = await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId: args.loanId,
      workflow: args.workflow,
      eventType: args.eventType,
      status: args.status,
      summary: args.summary.slice(0, 240),
      createdAt: now,
    });

    if (args.loanId) {
      const loan = await ctx.db.get(args.loanId);
      if (loan) {
        await ctx.db.patch(loan._id, {
          lastAutomationSummary: args.summary.slice(0, 240),
          lastAutomationAt: now,
          lastReminderSentAt:
            args.workflow === "overdue_reminder" && args.status === "sent"
              ? now
              : loan.lastReminderSentAt,
        });
      }
    }

    return {
      status: "recorded" as const,
      eventId,
    };
  },
});

export const dispatchLoanEvent = internalAction({
  args: {
    loanId: v.id("loans"),
    eventType: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await ctx.runQuery(internal.automation.getLoanNotificationContext, {
      loanId: args.loanId,
      eventType: args.eventType,
    });
    if (!context) {
      return;
    }

    const idempotencyKey = `req_notify:${context.loanId}:${args.eventType}:${context.updatedAt}`;
    const webhookUrl = process.env.N8N_REQUEST_WEBHOOK_URL?.trim();
    const secret = process.env.N8N_OUTBOUND_WEBHOOK_SECRET?.trim();

    if (!webhookUrl || !secret) {
      await ctx.runMutation(internal.automation.recordAutomationEvent, {
        idempotencyKey,
        loanId: args.loanId,
        workflow: "request_notification",
        eventType: args.eventType,
        status: "skipped",
        summary: "n8n outbound webhook skipped (local dev env vars not configured)",
      });
      return;
    }

    const body = JSON.stringify({
      eventId: idempotencyKey,
      eventType: args.eventType,
      ...context,
      occurredAt: new Date().toISOString(),
    });

    let lastFailure = "Unknown delivery failure";
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const { timestamp, signature } = await signPayload(secret, body);
        const response = await fetch(webhookUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [TIMESTAMP_HEADER]: timestamp,
            [SIGNATURE_HEADER]: signature,
            "x-lendloop-idempotency-key": idempotencyKey,
          },
          body,
        });
        if (response.ok) {
          await ctx.runMutation(internal.automation.recordAutomationEvent, {
            idempotencyKey,
            loanId: args.loanId,
            workflow: "request_notification",
            eventType: args.eventType,
            status: "sent",
            summary: `Notification dispatched (${args.eventType})`,
          });
          return;
        }
        lastFailure = `HTTP ${response.status}`;
      } catch (err) {
        lastFailure = err instanceof Error ? err.message : "Network error";
      }
    }

    await ctx.runMutation(internal.automation.recordAutomationEvent, {
      idempotencyKey,
      loanId: args.loanId,
      workflow: "request_notification",
      eventType: args.eventType,
      status: "failed",
      summary: `Notification failed after 3 attempts: ${lastFailure}`,
    });
  },
});
