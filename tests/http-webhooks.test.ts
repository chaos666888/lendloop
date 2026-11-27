import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, signPayload } from "../convex/lib/hmac";
import { createTestBackend } from "./test-setup";

const INBOUND_SECRET = "test-inbound-n8n-secret-32-bytes";

describe("n8n Convex HTTP endpoints (HMAC + idempotent write-backs)", () => {
  beforeEach(() => {
    process.env.N8N_INBOUND_API_SECRET = INBOUND_SECRET;
    delete process.env.N8N_REQUEST_WEBHOOK_URL;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.N8N_INBOUND_API_SECRET;
  });

  it("rejects unsigned requests, serves overdue loans, and deduplicates reminder write-backs", async () => {
    const t = createTestBackend();
    const alice = t.withIdentity({ subject: "user_alice", name: "Alice" });
    const bob = t.withIdentity({ subject: "user_bob", name: "Bob" });
    await alice.mutation(api.users.syncCurrentUser, {});
    await bob.mutation(api.users.syncCurrentUser, {});

    const toolId = await alice.mutation(api.tools.create, {
      name: "Pressure Washer",
      category: "garden",
      condition: "good",
      description: "2000 PSI electric washer",
    });

    const loanId = await bob.mutation(api.loans.requestBorrow, {
      toolId,
      startDate: "2026-11-10",
      endDate: "2026-11-15",
    });
    await alice.mutation(api.loans.approve, { loanId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    // 1. Unsigned GET must fail with 401
    const unauthRes = await t.fetch("/webhooks/n8n/overdue-loans?asOf=2026-11-27", {
      method: "GET",
    });
    expect(unauthRes.status).toBe(401);

    // 2. Signed GET returns overdue loan with minimal fields only
    const queryPath = "/webhooks/n8n/overdue-loans?asOf=2026-11-27";
    const sigGet = await signPayload(INBOUND_SECRET, `GET:${queryPath}`);
    const okRes = await t.fetch(queryPath, {
      method: "GET",
      headers: {
        [TIMESTAMP_HEADER]: sigGet.timestamp,
        [SIGNATURE_HEADER]: sigGet.signature,
      },
    });
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as {
      asOf: string;
      count: number;
      loans: Array<{
        loanId: string;
        toolName: string;
        borrowerDisplayName: string;
        endDate: string;
        daysOverdue: number;
        idempotencyKey: string;
      }>;
    };
    expect(data.count).toBe(1);
    expect(data.loans[0]).toMatchObject({
      loanId: String(loanId),
      toolName: "Pressure Washer",
      borrowerDisplayName: "Bob",
      daysOverdue: 12,
      idempotencyKey: `overdue:${String(loanId)}:2026-11-27`,
    });

    // 3. Signed POST write-back records once and ignores duplicate retries
    const writeBackPayload = JSON.stringify({
      idempotencyKey: data.loans[0].idempotencyKey,
      loanId,
      status: "sent",
      summary: "Reminder sent for Pressure Washer (12d overdue)",
    });
    const sigPost = await signPayload(INBOUND_SECRET, writeBackPayload);

    const firstWrite = await t.fetch("/webhooks/n8n/reminder-status", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [TIMESTAMP_HEADER]: sigPost.timestamp,
        [SIGNATURE_HEADER]: sigPost.signature,
      },
      body: writeBackPayload,
    });
    expect(firstWrite.status).toBe(200);
    expect(await firstWrite.json()).toMatchObject({ status: "recorded" });

    const duplicateRetry = await t.fetch("/webhooks/n8n/reminder-status", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [TIMESTAMP_HEADER]: sigPost.timestamp,
        [SIGNATURE_HEADER]: sigPost.signature,
      },
      body: writeBackPayload,
    });
    expect(duplicateRetry.status).toBe(200);
    expect(await duplicateRetry.json()).toMatchObject({ status: "duplicate_ignored" });

    // Confirm only 1 overdue reminder event exists and subsequent GET omits it
    const myReqs = await bob.query(api.loans.listMyRequests, {});
    expect(myReqs[0].lastReminderSentAt).toBeTypeOf("number");
    const overdueEvents = myReqs[0].recentAutomation.filter(
      (e) => e.workflow === "overdue_reminder",
    );
    expect(overdueEvents).toHaveLength(1);

    const sigGetAfter = await signPayload(INBOUND_SECRET, `GET:${queryPath}`);
    const afterRes = await t.fetch(queryPath, {
      method: "GET",
      headers: {
        [TIMESTAMP_HEADER]: sigGetAfter.timestamp,
        [SIGNATURE_HEADER]: sigGetAfter.signature,
      },
    });
    const afterData = (await afterRes.json()) as { count: number };
    expect(afterData.count).toBe(0);
  });
});
