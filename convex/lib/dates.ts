import { ConvexError } from "convex/values";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDateUtcMs(value: string): number {
  if (!ISO_DATE_RE.test(value)) {
    throw new ConvexError({
      code: "INVALID_DATE",
      message: `Date "${value}" must use YYYY-MM-DD format.`,
    });
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new ConvexError({
      code: "INVALID_DATE",
      message: `Date "${value}" is not a valid calendar date.`,
    });
  }
  return utcMs;
}

export function validateDateRange(startDate: string, endDate: string): void {
  const startMs = parseIsoDateUtcMs(startDate);
  const endMs = parseIsoDateUtcMs(endDate);
  if (endMs < startMs) {
    throw new ConvexError({
      code: "INVALID_DATE_RANGE",
      message: "Return date must be on or after the start date.",
    });
  }
}

export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function diffDaysUtc(laterDate: string, earlierDate: string): number {
  const laterMs = parseIsoDateUtcMs(laterDate);
  const earlierMs = parseIsoDateUtcMs(earlierDate);
  return Math.max(0, Math.floor((laterMs - earlierMs) / 86_400_000));
}

export function todayUtcIsoDate(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}
