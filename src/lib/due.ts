/**
 * Due-date classification used by the `get_due_items` tool.
 */
export interface DueItemInfo {
  /** True when the item is already overdue. */
  overdue: boolean;
  /**
   * Days until the item is due (negative when overdue, `0` when due today).
   */
  daysUntilDue: number;
}

/** Parses a `YYYY-MM-DD` date string into its UTC components. */
function parseDate(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new Error(`Invalid date "${date}", expected YYYY-MM-DD`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** Number of whole days from `from` to `to` (both `YYYY-MM-DD`, UTC). */
export function daysBetween(from: string, to: string): number {
  const a = parseDate(from);
  const b = parseDate(to);
  const fromMs = Date.UTC(a.year, a.month - 1, a.day);
  const toMs = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Classifies an item by its due date relative to `today`.
 *
 * @param dueDate Due date in `YYYY-MM-DD`.
 * @param today   Reference date in `YYYY-MM-DD` (usually the current date).
 */
export function classifyDue(dueDate: string, today: string): DueItemInfo {
  const daysUntilDue = daysBetween(today, dueDate);
  return { overdue: daysUntilDue < 0, daysUntilDue };
}

/**
 * Returns true when an item should be reported by `get_due_items`:
 * overdue or due within `withinDays` days (inclusive).
 */
export function isDueSoon(dueDate: string, today: string, withinDays: number): boolean {
  return daysBetween(today, dueDate) <= withinDays;
}

/** Today's date in the local timezone as `YYYY-MM-DD`. */
export function todayLocal(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Formats an ISO `YYYY-MM-DD` date as German `DD.MM.YYYY`. */
export function formatGermanDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) {
    throw new Error(`Invalid date "${iso}", expected YYYY-MM-DD`);
  }
  return `${match[3]}.${match[2]}.${match[1]}`;
}
