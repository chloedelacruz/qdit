const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-28" as "28 Dec 2026". Reads the day as written, so no time zone can shift it. */
export function formatDay(day: string): string {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

/** What a due date means to someone whose calendar says `today` (both "YYYY-MM-DD"). */
export function dueLabel(due: string, today: string): { text: string; overdue: boolean } {
  const day = due.slice(0, 10);
  const days = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  if (days < 0) return { text: `Overdue, ${formatDay(day)}`, overdue: true };
  if (days === 0) return { text: "Due today", overdue: false };
  if (days === 1) return { text: "Due tomorrow", overdue: false };
  return { text: `Due ${formatDay(day)}`, overdue: false };
}
