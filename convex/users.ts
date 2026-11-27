import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthenticatedUser, getOrCreateAuthenticatedUser, requireAdmin } from "./lib/auth";

export const syncCurrentUser = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await getOrCreateAuthenticatedUser(ctx);
    return {
      _id: user._id,
      displayName: user.displayName,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    const user = await getAuthenticatedUser(ctx);
    if (!user) {
      return null;
    }
    return {
      _id: user._id,
      displayName: user.displayName,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

export const listLendersForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    return users
      .map((u) => ({
        _id: u._id,
        displayName: u.displayName,
        role: u.role,
        trustedLender: u.trustedLender,
        createdAt: u.createdAt,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  },
});

export const setTrustedLender = mutation({
  args: {
    userId: v.id("users"),
    trusted: v.boolean(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const target = await ctx.db.get(args.userId);
    if (!target) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Target user not found." });
    }
    const now = Date.now();
    await ctx.db.patch(args.userId, {
      trustedLender: args.trusted,
      updatedAt: now,
    });
    await ctx.db.insert("auditLogs", {
      actorId: admin._id,
      action: args.trusted ? "MARK_TRUSTED_LENDER" : "REVOKE_TRUSTED_LENDER",
      targetType: "user",
      targetId: String(args.userId),
      summary: `${admin.displayName} set trustedLender=${args.trusted} for ${target.displayName}`,
      createdAt: now,
    });
    return {
      _id: target._id,
      displayName: target.displayName,
      trustedLender: args.trusted,
    };
  },
});
