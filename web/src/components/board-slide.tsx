"use client";

import { Component, createRef, type ReactNode, type RefObject } from "react";

import { showsIn, slideFrom } from "@/lib/motion";

type Seen = { column: Element; card: DOMRect; scroller: DOMRect };

const COLUMN = '[data-slot="board-column"]';

/**
 * Slides a card to its new column when it changes column, however that came
 * about: the Move menu, the task panel, or a failed move going back.
 *
 * A class because only `getSnapshotBeforeUpdate` can measure where a card was
 * in the moment before React moves it. Measured any earlier, a scroll while the
 * save was on its way would start the slide from the wrong place.
 */
export class BoardSlide extends Component<{
  /** The board's data. Cards are only measured when this changes. */
  columns: unknown;
  /** A card just dropped by hand, which the drag has already carried over. */
  dropped: RefObject<string | null>;
  children: ReactNode;
}> {
  private root = createRef<HTMLDivElement>();

  private cards() {
    return this.root.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? [];
  }

  getSnapshotBeforeUpdate(previous: BoardSlide["props"]): Map<string, Seen> | null {
    if (previous.columns === this.props.columns) return null;
    const seen = new Map<string, Seen>();
    for (const card of this.cards()) {
      const column = card.closest(COLUMN);
      if (!column || !card.parentElement) continue;
      seen.set(card.dataset.taskId!, {
        column,
        card: card.getBoundingClientRect(),
        scroller: card.parentElement.getBoundingClientRect(),
      });
    }
    return seen;
  }

  componentDidUpdate(_props: unknown, _state: unknown, seen: Map<string, Seen> | null) {
    if (!seen) return;
    for (const card of this.cards()) {
      const id = card.dataset.taskId!;
      const was = seen.get(id);
      if (!was || was.column === card.closest(COLUMN)) continue;
      if (this.props.dropped.current === id) {
        this.props.dropped.current = null;
        continue;
      }
      // It was scrolled out of sight, so there is nowhere to slide from.
      if (!showsIn(was.card, was.scroller)) continue;
      slideFrom(card, was.card, card.parentElement!.getBoundingClientRect());
    }
  }

  render() {
    return (
      <div ref={this.root} className="grid grid-cols-1 gap-2 md:grid-cols-3">
        {this.props.children}
      </div>
    );
  }
}
