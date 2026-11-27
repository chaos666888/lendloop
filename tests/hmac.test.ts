import { describe, expect, it } from "vitest";
import { signPayload, verifySignedRequest } from "../convex/lib/hmac";

const SECRET = "test-hmac-secret-32-bytes-minimum-value";

describe("HMAC webhook signing & verification", () => {
  it("signs and verifies valid payloads within the replay window", async () => {
    const body = JSON.stringify({ loanId: "loan_123", status: "sent" });
    const now = 1_795_700_000;
    const signed = await signPayload(SECRET, body, now);

    const res = await verifySignedRequest({
      secret: SECRET,
      payloadOrCanonicalTarget: body,
      signatureHeader: signed.signature,
      timestampHeader: signed.timestamp,
      nowSec: now + 30,
    });
    expect(res).toEqual({ ok: true });
  });

  it("rejects tampered payloads, wrong secrets, and expired timestamps", async () => {
    const body = JSON.stringify({ loanId: "loan_123", status: "sent" });
    const now = 1_795_700_000;
    const signed = await signPayload(SECRET, body, now);

    const tampered = await verifySignedRequest({
      secret: SECRET,
      payloadOrCanonicalTarget: JSON.stringify({ loanId: "loan_123", status: "tampered" }),
      signatureHeader: signed.signature,
      timestampHeader: signed.timestamp,
      nowSec: now,
    });
    expect(tampered.ok).toBe(false);

    const wrongSecret = await verifySignedRequest({
      secret: "different-secret",
      payloadOrCanonicalTarget: body,
      signatureHeader: signed.signature,
      timestampHeader: signed.timestamp,
      nowSec: now,
    });
    expect(wrongSecret.ok).toBe(false);

    const expired = await verifySignedRequest({
      secret: SECRET,
      payloadOrCanonicalTarget: body,
      signatureHeader: signed.signature,
      timestampHeader: signed.timestamp,
      nowSec: now + 301,
    });
    expect(expired.ok).toBe(false);
  });
});
