import { describe, expect, it } from "vitest";

import { dueLabel, formatDay } from "./dates";

describe("dates", () => {
  it("prints the day as written, from a date or a timestamp", () => {
    expect(formatDay("2026-12-28")).toBe("28 Dec 2026");
    expect(formatDay("2027-01-01T23:30:00Z")).toBe("1 Jan 2027");
  });

  it("says what is due, and what is late", () => {
    expect(dueLabel("2026-12-22", "2026-12-22").text).toBe("Due today");
    expect(dueLabel("2027-01-01", "2026-12-31").text).toBe("Due tomorrow");
    expect(dueLabel("2026-12-28", "2026-12-22")).toEqual({ text: "Due 28 Dec 2026", overdue: false });
    expect(dueLabel("2026-12-20", "2026-12-22")).toEqual({ text: "Overdue, 20 Dec 2026", overdue: true });
  });
});
