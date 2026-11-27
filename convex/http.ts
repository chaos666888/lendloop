import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignedRequest } from "./lib/hmac";

const http = httpRouter();

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

http.route({
  path: "/webhooks/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const canonicalTarget = `GET:${url.pathname}${url.search}`;
    const verified = await verifySignedRequest({
      secret: process.env.N8N_INBOUND_API_SECRET,
      payloadOrCanonicalTarget: canonicalTarget,
      signatureHeader: request.headers.get(SIGNATURE_HEADER),
      timestampHeader: request.headers.get(TIMESTAMP_HEADER),
    });
    if (!verified.ok) {
      return jsonResponse({ error: verified.reason }, 401);
    }

    const asOfDate = url.searchParams.get("asOf") ?? undefined;
    if (asOfDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
      return jsonResponse({ error: "Invalid asOf date query parameter." }, 400);
    }

    const result = await ctx.runQuery(internal.automation.getOverdueLoansInternal, {
      asOfDate,
    });
    return jsonResponse({ ...result, count: result.loans.length }, 200);
  }),
});

http.route({
  path: "/webhooks/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const verified = await verifySignedRequest({
      secret: process.env.N8N_INBOUND_API_SECRET,
      payloadOrCanonicalTarget: rawBody,
      signatureHeader: request.headers.get(SIGNATURE_HEADER),
      timestampHeader: request.headers.get(TIMESTAMP_HEADER),
    });
    if (!verified.ok) {
      return jsonResponse({ error: verified.reason }, 401);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Invalid JSON payload." }, 400);
    }

    const idempotencyKey = typeof parsed.idempotencyKey === "string" ? parsed.idempotencyKey.trim() : "";
    const loanId = typeof parsed.loanId === "string" ? (parsed.loanId.trim() as Id<"loans">) : undefined;
    const status =
      parsed.status === "sent" || parsed.status === "failed" || parsed.status === "skipped"
        ? parsed.status
        : null;
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";

    if (!idempotencyKey || !loanId || !status || !summary) {
      return jsonResponse(
        { error: "idempotencyKey, loanId, status (sent|failed|skipped), and summary are required." },
        400,
      );
    }

    const outcome = await ctx.runMutation(internal.automation.recordAutomationEvent, {
      idempotencyKey,
      loanId,
      workflow: "overdue_reminder",
      eventType: "overdue_reminder",
      status,
      summary,
    });
    return jsonResponse(outcome, 200);
  }),
});

http.route({
  path: "/webhooks/n8n/automation-events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const verified = await verifySignedRequest({
      secret: process.env.N8N_INBOUND_API_SECRET,
      payloadOrCanonicalTarget: rawBody,
      signatureHeader: request.headers.get(SIGNATURE_HEADER),
      timestampHeader: request.headers.get(TIMESTAMP_HEADER),
    });
    if (!verified.ok) {
      return jsonResponse({ error: verified.reason }, 401);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Invalid JSON payload." }, 400);
    }

    const idempotencyKey = typeof parsed.idempotencyKey === "string" ? parsed.idempotencyKey.trim() : "";
    const workflow =
      parsed.workflow === "request_notification" ||
      parsed.workflow === "overdue_reminder" ||
      parsed.workflow === "error_handler"
        ? parsed.workflow
        : null;
    const status =
      parsed.status === "sent" || parsed.status === "failed" || parsed.status === "skipped"
        ? parsed.status
        : null;
    const eventType = typeof parsed.eventType === "string" ? parsed.eventType.trim() : "";
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    const loanId =
      typeof parsed.loanId === "string" && parsed.loanId.trim()
        ? (parsed.loanId.trim() as Id<"loans">)
        : undefined;

    if (!idempotencyKey || !workflow || !status || !eventType || !summary) {
      return jsonResponse(
        { error: "idempotencyKey, workflow, eventType, status, and summary are required." },
        400,
      );
    }

    const outcome = await ctx.runMutation(internal.automation.recordAutomationEvent, {
      idempotencyKey,
      loanId,
      workflow,
      eventType,
      status,
      summary,
    });
    return jsonResponse(outcome, 200);
  }),
});

export default http;
