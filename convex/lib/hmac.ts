export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const DEFAULT_MAX_SKEW_SECONDS = 300;

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualString(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

async function computeHmacHex(secret: string, signedContent: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(signedContent));
  return toHex(new Uint8Array(signature));
}

export function buildSignedMessage(timestampSec: string, payloadOrCanonicalTarget: string): string {
  return `${timestampSec}.${payloadOrCanonicalTarget}`;
}

export async function signPayload(
  secret: string,
  payloadOrCanonicalTarget: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): Promise<{ timestamp: string; signature: string }> {
  if (!secret) {
    throw new Error("HMAC secret must not be empty.");
  }
  const timestamp = String(Math.floor(timestampSec));
  const hex = await computeHmacHex(secret, buildSignedMessage(timestamp, payloadOrCanonicalTarget));
  return {
    timestamp,
    signature: `v1=${hex}`,
  };
}

export async function verifySignedRequest(params: {
  secret: string | undefined;
  payloadOrCanonicalTarget: string;
  signatureHeader: string | null;
  timestampHeader: string | null;
  nowSec?: number;
  maxSkewSec?: number;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const {
    secret,
    payloadOrCanonicalTarget,
    signatureHeader,
    timestampHeader,
    nowSec = Math.floor(Date.now() / 1000),
    maxSkewSec = DEFAULT_MAX_SKEW_SECONDS,
  } = params;

  if (!secret) {
    return { ok: false, reason: "Webhook secret is not configured." };
  }
  if (!signatureHeader || !timestampHeader) {
    return { ok: false, reason: "Missing HMAC signature or timestamp headers." };
  }
  if (!/^\d{10,13}$/.test(timestampHeader.trim())) {
    return { ok: false, reason: "Malformed timestamp header." };
  }

  const parsedTimestamp = Number(timestampHeader.trim());
  if (!Number.isSafeInteger(parsedTimestamp)) {
    return { ok: false, reason: "Invalid timestamp value." };
  }

  if (Math.abs(nowSec - parsedTimestamp) > maxSkewSec) {
    return { ok: false, reason: "Request timestamp outside allowed replay window." };
  }

  const normalizedSig = signatureHeader.trim().toLowerCase();
  if (!/^v1=[0-9a-f]{64}$/.test(normalizedSig)) {
    return { ok: false, reason: "Malformed signature header." };
  }

  const expectedHex = await computeHmacHex(
    secret,
    buildSignedMessage(timestampHeader.trim(), payloadOrCanonicalTarget),
  );
  const expectedHeader = `v1=${expectedHex}`;

  if (!timingSafeEqualString(expectedHeader, normalizedSig)) {
    return { ok: false, reason: "HMAC signature mismatch." };
  }

  return { ok: true };
}
