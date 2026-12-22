import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPendingRegistration,
  hasExpired,
  parsePendingRegistration,
  readPendingRegistration,
  savePendingRegistration,
} from "./pending-registration";

const TX = "ab".repeat(32);
const read = (projectId: string) => parsePendingRegistration(readPendingRegistration(projectId));

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("window", {
    dispatchEvent: vi.fn(),
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
  });
});
afterEach(() => {
  clearPendingRegistration("p1");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a pending registration", () => {
  it("is kept per project until it is cleared", () => {
    savePendingRegistration("p1", TX, 2);
    expect(read("p1")).toMatchObject({ txHash: TX, version: 2 });
    expect(read("p2")).toBeNull();
    clearPendingRegistration("p1");
    expect(read("p1")).toBeNull();
  });

  it("survives a browser that refuses storage, for this page", () => {
    const refuse = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("window", {
      dispatchEvent: vi.fn(),
      localStorage: { getItem: refuse, setItem: refuse, removeItem: refuse },
    });
    savePendingRegistration("p1", TX, 1);
    expect(read("p1")).toMatchObject({ txHash: TX, version: 1 });
  });

  it.each(["not json", "null", JSON.stringify({ txHash: "javascript:alert(1)" })])("ignores %s", (raw) => {
    expect(parsePendingRegistration(raw)).toBeNull();
  });

  it("expires only once the signature can no longer land", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    savePendingRegistration("p1", TX, 1);
    vi.advanceTimersByTime(5 * 60_000);
    expect(hasExpired(read("p1")!)).toBe(false);
    vi.advanceTimersByTime(6 * 60_000);
    expect(hasExpired(read("p1")!)).toBe(true);
  });
});
