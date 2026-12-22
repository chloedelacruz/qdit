/**
 * Motion that needs the DOM: qdit's own curve and lengths (design language spec
 * §Motion), through the Web Animations API so the element, and the focus on it,
 * stay put. The reduced-motion rule in globals.css can't reach these, so each
 * one asks for itself and keeps only its fade.
 */
const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const BASE_MS = 200;
const SLOW_MS = 220;

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** New content taking the place of old, in the same element. */
export function fadeIn(element: Element | null, from: string) {
  element?.animate(
    reduced() ? { opacity: [0, 1] } : { opacity: [0, 1], transform: [from, "none"] },
    { duration: BASE_MS, easing: EASE },
  );
}

type Box = Pick<DOMRect, "top" | "bottom" | "left">;

/** Whether any of `box` shows inside its scroller. */
export const showsIn = (box: Box, scroller: Box) => box.bottom > scroller.top && box.top < scroller.bottom;

/**
 * Carries `element` over from where it used to be. Its scroller would clip it
 * on the way, so a copy travels above the page while the real one, which keeps
 * its focus, stays invisible underneath.
 */
export function slideFrom(element: HTMLElement, from: DOMRect, scroller: DOMRect) {
  if (reduced()) return fadeIn(element, "none");

  const to = element.getBoundingClientRect();
  const copy = element.cloneNode(true) as HTMLElement;
  copy.removeAttribute("data-task-id");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, {
    position: "fixed",
    top: `${from.top}px`,
    left: `${from.left}px`,
    width: `${from.width}px`,
    margin: "0",
    zIndex: "40",
    pointerEvents: "none",
    transition: "none",
  });
  document.body.append(copy);

  const timing = { duration: SLOW_MS, easing: EASE };
  element.animate({ opacity: [0, 0] }, timing);
  const slide = copy.animate(
    {
      transform: ["none", `translate(${to.left - from.left}px, ${to.top - from.top}px)`],
      // Landing out of sight, further down a long column: fade on the way there.
      opacity: [1, showsIn(to, scroller) ? 1 : 0],
    },
    timing,
  );
  slide.onfinish = slide.oncancel = () => copy.remove();
}
