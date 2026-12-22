import { afterEach, describe, expect, it, vi } from "vitest";

import { slideFrom } from "@/lib/motion";

/** A card moving 300px right, in stand-ins for the few DOM calls the slide makes. */
function slide({ reduced = false, landsAt = 100 } = {}) {
  const copy = { style: {}, removeAttribute: vi.fn(), setAttribute: vi.fn(), remove: vi.fn(), animate: vi.fn(() => played) };
  const played: { onfinish?: () => void } = {};
  const append = vi.fn();
  vi.stubGlobal("window", { matchMedia: () => ({ matches: reduced }) });
  vi.stubGlobal("document", { body: { append } });
  const card = {
    animate: vi.fn(),
    cloneNode: () => copy,
    getBoundingClientRect: () => ({ top: landsAt, bottom: landsAt + 50, left: 400 }),
  };
  slideFrom(
    card as unknown as HTMLElement,
    { top: 100, bottom: 150, left: 100, width: 280 } as DOMRect,
    { top: 0, bottom: 500, left: 400 } as DOMRect,
  );
  return { copy, played, append, card };
}

afterEach(() => vi.unstubAllGlobals());

describe("slideFrom", () => {
  it("carries a copy across and takes it away at the end", () => {
    const { copy, played } = slide();
    expect(copy.animate).toHaveBeenCalledWith(
      { transform: ["none", "translate(300px, 0px)"], opacity: [1, 1] },
      expect.anything(),
    );
    expect(copy.remove).not.toHaveBeenCalled();
    played.onfinish?.();
    expect(copy.remove).toHaveBeenCalledOnce();
  });

  it("fades the copy out when the card lands out of sight", () => {
    expect(slide({ landsAt: 900 }).copy.animate).toHaveBeenCalledWith(
      expect.objectContaining({ opacity: [1, 0] }),
      expect.anything(),
    );
  });

  it("moves nothing under reduced motion", () => {
    const { append, card } = slide({ reduced: true });
    expect(append).not.toHaveBeenCalled();
    expect(card.animate).toHaveBeenCalledWith({ opacity: [0, 1] }, expect.anything());
  });
});
