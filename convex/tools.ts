import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { toolCategoryValidator, toolConditionValidator } from "./schema";
import { requireAuthenticatedUser } from "./lib/auth";

function normalizeRequiredText(value: string, field: string, maxLen: number): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ConvexError({
      code: "VALIDATION_ERROR",
      message: `${field} cannot be empty.`,
    });
  }
  if (trimmed.length > maxLen) {
    throw new ConvexError({
      code: "VALIDATION_ERROR",
      message: `${field} cannot exceed ${maxLen} characters.`,
    });
  }
  return trimmed;
}

/**
 * Unauthenticated public endpoint: strictly returns only `name` and `category`
 * for currently available tools. Owner IDs, names, descriptions, and loan history
 * are intentionally excluded for neighborhood privacy.
 */
export const listPublicAvailable = query({
  args: {},
  handler: async (ctx) => {
    const availableTools = await ctx.db
      .query("tools")
      .withIndex("by_available", (q) => q.eq("available", true))
      .collect();

    return availableTools
      .map((tool) => ({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const listAuthenticated = query({
  args: {
    category: v.optional(toolCategoryValidator),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category_available", (q) => q.eq("category", args.category!))
          .collect()
      : await ctx.db.query("tools").collect();

    const ownerIds = [...new Set(tools.map((t) => t.ownerId))];
    const ownerDocs = await Promise.all(ownerIds.map((id) => ctx.db.get(id)));
    const ownersById = new Map(
      ownerDocs.filter((u): u is NonNullable<typeof u> => u !== null).map((u) => [u._id, u]),
    );

    return tools
      .map((tool) => {
        const owner = ownersById.get(tool.ownerId);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          available: tool.available,
          ownerId: tool.ownerId,
          ownerDisplayName: owner?.displayName ?? "Neighbor",
          ownerTrustedLender: owner?.trustedLender ?? false,
          isOwner: tool.ownerId === currentUser._id,
          createdAt: tool.createdAt,
        };
      })
      .sort((a, b) => Number(b.available) - Number(a.available) || b.createdAt - a.createdAt);
  },
});

export const listMyListings = query({
  args: {},
  handler: async (ctx) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const myTools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", currentUser._id))
      .collect();

    return myTools
      .map((tool) => ({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        available: tool.available,
        createdAt: tool.createdAt,
        updatedAt: tool.updatedAt,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const name = normalizeRequiredText(args.name, "Tool name", 80);
    const description = normalizeRequiredText(args.description, "Description", 500);
    const now = Date.now();

    const toolId = await ctx.db.insert("tools", {
      ownerId: currentUser._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
      available: true,
      createdAt: now,
      updatedAt: now,
    });
    return toolId;
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db.get(args.toolId);
    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Tool listing not found." });
    }
    if (existing.ownerId !== currentUser._id) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Only the listing owner can edit this tool.",
      });
    }

    const name = normalizeRequiredText(args.name, "Tool name", 80);
    const description = normalizeRequiredText(args.description, "Description", 500);

    await ctx.db.patch(args.toolId, {
      name,
      category: args.category,
      condition: args.condition,
      description,
      updatedAt: Date.now(),
    });
    return args.toolId;
  },
});

export const remove = mutation({
  args: {
    toolId: v.id("tools"),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db.get(args.toolId);
    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Tool listing not found." });
    }

    const isOwner = existing.ownerId === currentUser._id;
    const isAdmin = currentUser.role === "admin";
    if (!isOwner && !isAdmin) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Only the listing owner or an admin can remove this tool.",
      });
    }

    const loans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", args.toolId))
      .collect();

    const activeLoan = loans.find((loan) => loan.status === "approved");
    if (activeLoan && !isAdmin) {
      throw new ConvexError({
        code: "CONFLICT",
        message: "Mark the active loan as returned before deleting this listing.",
      });
    }

    const now = Date.now();
    for (const loan of loans) {
      if (loan.status === "pending" || (loan.status === "approved" && isAdmin)) {
        await ctx.db.patch(loan._id, {
          status: "declined",
          updatedAt: now,
        });
      }
    }

    await ctx.db.delete(args.toolId);

    if (isAdmin && !isOwner) {
      await ctx.db.insert("auditLogs", {
        actorId: currentUser._id,
        action: "ADMIN_REMOVE_LISTING",
        targetType: "tool",
        targetId: String(args.toolId),
        summary: `${currentUser.displayName} removed listing "${existing.name}"`,
        createdAt: now,
      });
    }
    return { removedId: args.toolId };
  },
});
