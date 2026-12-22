import { describe, expect, it } from "vitest";

import { formSnapshot } from "./form-snapshot";

function form(fields: Record<string, string | File>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("formSnapshot", () => {
  const start = formSnapshot(form({ title: "", status: "todo", identifier: "" }));

  it("changes when a field is typed in or a choice is made", () => {
    expect(formSnapshot(form({ title: "Ship", status: "todo" }))).not.toBe(start);
    expect(formSnapshot(form({ title: "", status: "done" }))).not.toBe(start);
    expect(formSnapshot(form({ status: "todo", image: new File(["x"], "a.png") }))).not.toBe(start);
  });

  it("matches again once the change is undone", () => {
    expect(formSnapshot(form({ title: "", status: "todo", identifier: "" }))).toBe(start);
  });

  it("ignores one empty field replacing another", () => {
    expect(formSnapshot(form({ title: "", status: "todo", userId: "" }))).toBe(start);
  });
});
