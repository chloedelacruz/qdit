"use client";

import { useSyncExternalStore } from "react";

import { dueLabel, formatDay } from "@/lib/dates";
import { cn } from "@/lib/utils";

const noSubscription = () => () => {};

/** Today in the reader's own calendar, as "YYYY-MM-DD". */
function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * A due date in words. "Today" and "overdue" depend on the reader's calendar,
 * so the server prints the plain day and the browser fills those in. Pass
 * `done` for finished work, which is never late.
 */
export function DueDate({ date, done = false, className }: { date: string; done?: boolean; className?: string }) {
  const today = useSyncExternalStore(noSubscription, localToday, () => null);
  const label = today && !done ? dueLabel(date, today) : { text: `Due ${formatDay(date)}`, overdue: false };

  return (
    <time dateTime={date} className={cn(className, label.overdue && "text-destructive")}>
      {label.text}
    </time>
  );
}
