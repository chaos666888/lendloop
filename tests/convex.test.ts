import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { createTestBackend } from "./test-setup";

describe("LendLoop RBAC, public data minimization & loan lifecycle", () => {
  beforeEach(() => {
    process.env.ADMIN_CLERK_USER_IDS = "user_admin";
    delete process.env.N8N_REQUEST_WEBHOOK_URL;
    delete process.env.N8N_OUTBOUND_WEBHOOK_SECRET;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ADMIN_CLERK_USER_IDS;
  });

  it("exposes only name, category, and _id on the unauthenticated public board", async () => {
    const t = createTestBackend();
    const alice = t.withIdentity({ subject: "user_alice", name: "Alice Rivera" });
    await alice.mutation(api.users.syncCurrentUser, {});

    await alice.mutation(api.tools.create, {
      name: "DeWalt Miter Saw",
      category: "power_tools",
      condition: "like_new",
      description: "Owner lives at Apt 4B",
    });

    const publicTools = await t.query(api.tools.listPublicAvailable, {});
    expect(publicTools).toHaveLength(1);
    expect(Object.keys(publicTools[0]).sort()).toEqual(["_id", "category", "name"]);
    expect(publicTools[0]).toMatchObject({
      name: "DeWalt Miter Saw",
      category: "power_tools",
    });

    await expect(t.query(api.tools.listAuthenticated, {})).rejects.toThrow(/Sign in/);
    await expect(
      t.mutation(api.tools.create, {
        name: "Unauthorized",
        category: "other",
        condition: "fair",
        description: "Should fail",
      }),
    ).rejects.toThrow(/Sign in/);
  });

  it("enforces owner-only edits/approvals, conflict detection, and admin powers in Convex", async () => {
    const t = createTestBackend();
    const alice = t.withIdentity({ subject: "user_alice", name: "Alice" });
    const bob = t.withIdentity({ subject: "user_bob", name: "Bob" });
    const charlie = t.withIdentity({ subject: "user_charlie", name: "Charlie" });
    const admin = t.withIdentity({ subject: "user_admin", name: "Admin Morgan" });

    const aliceUser = await alice.mutation(api.users.syncCurrentUser, {});
    await bob.mutation(api.users.syncCurrentUser, {});
    await charlie.mutation(api.users.syncCurrentUser, {});
    const adminUser = await admin.mutation(api.users.syncCurrentUser, {});

    expect(aliceUser.role).toBe("user");
    expect(adminUser.role).toBe("admin");

    const sawId = await alice.mutation(api.tools.create, {
      name: "Circular Saw",
      category: "power_tools",
      condition: "good",
      description: "7-1/4 inch corded saw",
    });

    // Regular users cannot edit or delete someone else's listing
    await expect(
      bob.mutation(api.tools.update, {
        toolId: sawId,
        name: "Hijacked",
        category: "other",
        condition: "fair",
        description: "nope",
      }),
    ).rejects.toThrow(/owner/i);
    await expect(bob.mutation(api.tools.remove, { toolId: sawId })).rejects.toThrow(/owner/i);

    // Owner cannot borrow own tool
    await expect(
      alice.mutation(api.loans.requestBorrow, {
        toolId: sawId,
        startDate: "2026-12-01",
        endDate: "2026-12-03",
      }),
    ).rejects.toThrow(/own/i);

    // Bob requests to borrow; Charlie cannot approve Alice's loan
    const loanId = await bob.mutation(api.loans.requestBorrow, {
      toolId: sawId,
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      note: "Building shelves",
    });
    await expect(charlie.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/i);

    // Alice approves -> tool becomes unavailable -> overlapping request rejected
    await alice.mutation(api.loans.approve, { loanId });
    expect(await t.query(api.tools.listPublicAvailable, {})).toHaveLength(0);

    await expect(
      charlie.mutation(api.loans.requestBorrow, {
        toolId: sawId,
        startDate: "2026-12-02",
        endDate: "2026-12-04",
      }),
    ).rejects.toThrow(/reserved/i);

    // Bob (borrower) cannot mark loan returned; only lender Alice can
    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/owner/i);
    await alice.mutation(api.loans.markReturned, { loanId });
    expect(await t.query(api.tools.listPublicAvailable, {})).toHaveLength(1);

    // Only admin can mark Trusted Lender, view all loans, or remove another user's listing
    await expect(
      bob.mutation(api.users.setTrustedLender, { userId: aliceUser._id, trusted: true }),
    ).rejects.toThrow(/Admin/i);
    await expect(bob.query(api.loans.listAllForAdmin, {})).rejects.toThrow(/Admin/i);

    await admin.mutation(api.users.setTrustedLender, { userId: aliceUser._id, trusted: true });
    const adminView = await admin.query(api.loans.listAllForAdmin, {});
    expect(adminView.loans).toHaveLength(1);
    expect(adminView.loans[0].lenderTrusted).toBe(true);
    expect(adminView.auditLogs[0].action).toBe("MARK_TRUSTED_LENDER");

    await admin.mutation(api.tools.remove, { toolId: sawId });
    expect(await t.query(api.tools.listPublicAvailable, {})).toHaveLength(0);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});
