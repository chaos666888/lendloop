export const TOOL_CATEGORIES = [
  { value: "power_tools", label: "Power tools" },
  { value: "garden", label: "Garden" },
  { value: "kitchen", label: "Kitchen" },
  { value: "camping", label: "Camping" },
  { value: "repair", label: "Repair & auto" },
  { value: "other", label: "Other" },
] as const;

export const TOOL_CONDITIONS = [
  { value: "like_new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
] as const;

export type ToolCategory = (typeof TOOL_CATEGORIES)[number]["value"];
export type ToolCondition = (typeof TOOL_CONDITIONS)[number]["value"];

const CATEGORY_MAP: Record<string, string> = Object.fromEntries(
  TOOL_CATEGORIES.map((c) => [c.value, c.label]),
);

const CONDITION_MAP: Record<string, string> = Object.fromEntries(
  TOOL_CONDITIONS.map((c) => [c.value, c.label]),
);

export function formatCategory(category: string): string {
  return CATEGORY_MAP[category] ?? category;
}

export function formatCondition(condition: string): string {
  return CONDITION_MAP[condition] ?? condition;
}

export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) {
    return "just now";
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} minute${diffMin === 1 ? "" : "s"} ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
}

export function formatAutomationLabel(loan: {
  lastReminderSentAt?: number;
  lastAutomationSummary?: string;
  lastAutomationAt?: number;
}): string | null {
  if (loan.lastReminderSentAt) {
    return `Reminder sent ${formatRelativeTime(loan.lastReminderSentAt)}`;
  }
  if (loan.lastAutomationSummary && loan.lastAutomationAt) {
    return `${loan.lastAutomationSummary} (${formatRelativeTime(loan.lastAutomationAt)})`;
  }
  return null;
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null && "data" in err) {
    const data = (err as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string") {
      return data.message;
    }
  }
  if (err instanceof Error) {
    return err.message;
  }
  return "Something went wrong. Please try again.";
}
