import { describe, expect, it } from "vitest";

import { REFRESH_EVERY_MS, shouldRefresh } from "./refresh-on-focus";

const READY = { visible: true, overlayOpen: false, fieldFocused: false, sinceLastMs: REFRESH_EVERY_MS };

describe("shouldRefresh", () => {
  it("refreshes a visible, idle page once the interval has passed", () => {
    expect(shouldRefresh(READY)).toBe(true);
  });

  it.each([
    ["the tab is hidden", { visible: false }],
    ["a dialog or menu is open", { overlayOpen: true }],
    ["a field has focus", { fieldFocused: true }],
    ["it refreshed a moment ago", { sinceLastMs: REFRESH_EVERY_MS - 1 }],
  ])("does not when %s", (_label, change) => {
    expect(shouldRefresh({ ...READY, ...change })).toBe(false);
  });
});
