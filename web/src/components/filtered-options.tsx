"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";

/** Longer than this and a menu gets a text field to narrow it. */
const LONG_LIST = 8;

/**
 * The options of a dropdown menu, with a text field above them when there are
 * too many to scan. Render it inside `DropdownMenuContent`, which unmounts on
 * close, so each opening starts unfiltered.
 */
export function FilteredOptions<T extends { label: string }>({
  options,
  label,
  children,
}: {
  options: T[];
  /** Names the text field, e.g. "Find assignee". */
  label: string;
  /** Renders one menu item. Give it a `key`. */
  children: (option: T) => React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  if (options.length <= LONG_LIST) return <>{options.map(children)}</>;

  const term = query.trim().toLowerCase();
  const shown = options.filter((option) => option.label.toLowerCase().includes(term));

  return (
    <>
      <Input
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={label}
        aria-label={label}
        // Focus here is the keyboard's only way in, because the menu swallows
        // Tab. Under a finger it would raise the keyboard over the options.
        autoFocus={window.matchMedia("(pointer: fine)").matches}
        onKeyDown={(event) => {
          if (event.key === "Escape") return;
          // The menu reads every other key as its own: letters jump to an item.
          event.stopPropagation();
          if (event.key === "Tab") event.preventDefault();
          if (event.key === "ArrowDown") {
            event.preventDefault();
            event.currentTarget
              .closest("[role=menu]")
              ?.querySelector<HTMLElement>("[role^=menuitem]")
              ?.focus();
          }
        }}
        className="mb-1 h-8 pointer-coarse:h-11"
      />
      {shown.map(children)}
      {shown.length === 0 ? (
        <p className="px-1.5 py-2 text-xs text-muted-foreground">No match</p>
      ) : null}
    </>
  );
}
