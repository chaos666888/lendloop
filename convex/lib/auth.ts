import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export type AuthCtx = QueryCtx | MutationCtx;

export function isAdminClerkId(clerkUserId: string): boolean {
  const raw = process.env.ADMIN_CLERK_USER_IDS ?? "";
  if (!raw.trim()) {
    return false;
  }
  const admins = new Set(
    raw
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
  return admins.has(clerkUserId);
}

export function deriveDisplayName(identity: {
  name?: string;
  nickname?: string;
  givenName?: string;
  email?: string;
  subject: string;
}): string {
  const named = identity.name?.trim() || identity.nickname?.trim() || identity.givenName?.trim();
  if (named) {
    return named.slice(0, 60);
  }
  if (identity.email) {
    const localPart = identity.email.split("@")[0]?.trim();
    if (localPart) {
      return localPart.slice(0, 40);
    }
  }
  return `Neighbor ${identity.subject.slice(-4)}`;
}

export async function requireIdentity(ctx: AuthCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Sign in to access this neighborhood resource.",
    });
  }
  return identity;
}

export async function getAuthenticatedUser(ctx: AuthCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }
  return await ctx.db
    .query("users")
    .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", identity.subject))
    .unique();
}

export async function requireAuthenticatedUser(ctx: AuthCtx): Promise<Doc<"users">> {
  const identity = await requireIdentity(ctx);
  const existing = await ctx.db
    .query("users")
    .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", identity.subject))
    .unique();
  if (existing) {
    return existing;
  }
  throw new ConvexError({
    code: "USER_NOT_SYNCED",
    message: "Your user profile is not synced yet. Call users.syncCurrentUser first.",
  });
}

export async function getOrCreateAuthenticatedUser(ctx: MutationCtx): Promise<Doc<"users">> {
  const identity = await requireIdentity(ctx);
  const existing = await ctx.db
    .query("users")
    .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", identity.subject))
    .unique();
  const desiredRole = isAdminClerkId(identity.subject) ? "admin" : undefined;
  const now = Date.now();
  const displayName = deriveDisplayName(identity);

  if (existing) {
    const nextRole = desiredRole ?? existing.role;
    if (existing.displayName !== displayName || existing.role !== nextRole) {
      await ctx.db.patch(existing._id, {
        displayName,
        role: nextRole,
        updatedAt: now,
      });
      return {
        ...existing,
        displayName,
        role: nextRole,
        updatedAt: now,
      };
    }
    return existing;
  }

  const userId = await ctx.db.insert("users", {
    clerkUserId: identity.subject,
    displayName,
    role: desiredRole ?? "user",
    trustedLender: false,
    createdAt: now,
    updatedAt: now,
  });
  const created = await ctx.db.get(userId);
  if (!created) {
    throw new ConvexError({ code: "INTERNAL_ERROR", message: "Failed to create user profile." });
  }
  return created;
}

export async function requireAdmin(ctx: AuthCtx): Promise<Doc<"users">> {
  const user = await requireAuthenticatedUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Admin privileges are required for this action.",
    });
  }
  return user;
}
