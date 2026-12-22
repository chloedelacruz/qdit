"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";

import { FilteredOptions } from "@/components/filtered-options";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  SORT_LABELS,
  activeFilterCount,
  clearFilters,
  hasActiveFilters,
  serialiseFilters,
  toggleFacet,
  type FacetKey,
  type Filters,
  type SortKey,
} from "@/lib/filters";
import { cn } from "@/lib/utils";
import { ICON } from "@/lib/icons";
import { startNavigationTo } from "@/lib/navigation-progress";

export type Facet = {
  key: FacetKey;
  label: string;
  options: { value: string; label: string }[];
};

/**
 * The single filter surface for every list in the app.
 *
 * All state lives in the URL — this component only computes the next URL and
 * navigates. That keeps filtered views shareable and refresh-safe, and means
 * the server components below it re-query without any client cache to sync.
 */
export function FilterBar({
  filters,
  facets,
  sorts = [],
  defaultSort = "updated",
  placeholder = "Search…",
  className,
}: {
  filters: Filters;
  facets: Facet[];
  /** The orders to offer. With fewer than two there is no control. */
  sorts?: SortKey[];
  /** The order the list is in when the URL names none. One of `sorts`. */
  defaultSort?: SortKey;
  placeholder?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();

  const apply = (next: Filters) => {
    const query = serialiseFilters(next);
    const href = query ? `${pathname}?${query}` : pathname;
    // The list re-renders on the server; the bar says so straight away.
    startNavigationTo(href);
    startTransition(() => {
      router.replace(href, { scroll: false });
    });
  };

  /**
   * Below `sm` the facets and the sort fold behind one "Filters" button.
   *
   * Four facet buttons and a sort wrap to three rows on a phone, which is a
   * third of the screen spent on controls before the first row of results.
   * Folded, the bar is one line — search and a button — and opens to the full
   * set on demand. The facets are rendered once either way: from `sm` up the
   * group is `display: contents`, so the desktop bar is exactly the flat row
   * it always was, and the toggle is not there at all.
   */
  const [expanded, setExpanded] = useState(false);
  const groupId = useId();
  const sort = sorts.includes(filters.sort) ? filters.sort : defaultSort;
  const facetCount = facets.reduce((sum, facet) => sum + filters[facet.key].length, 0);

  return (
    <div className={cn("mb-3 flex flex-wrap items-center gap-2", className)}>
      <SearchField
        value={filters.q}
        placeholder={placeholder}
        pending={isPending}
        onChange={(q) => apply({ ...filters, q, limit: filters.limit })}
      />

      <Button
        variant="outline"
        size="sm"
        aria-expanded={expanded}
        aria-controls={groupId}
        onClick={() => setExpanded((open) => !open)}
        className={cn(
          "sm:hidden pointer-coarse:h-11",
          // Same signal as a narrowing facet: the folded bar must still say
          // that something is being filtered out.
          facetCount > 0 && "border-primary/40 text-foreground",
        )}
      >
        <ICON.filter data-icon="inline-start" />
        Filters
        {facetCount > 0 ? (
          <span className="ml-0.5 rounded bg-accent px-1 text-accent-foreground tabular-nums">
            {facetCount}
          </span>
        ) : null}
      </Button>

      <div
        id={groupId}
        className={cn(
          "items-center gap-2 sm:contents",
          expanded ? "flex basis-full flex-wrap" : "hidden",
        )}
      >
        {facets.map((facet) => (
          <FacetMenu
            key={facet.key}
            facet={facet}
            selected={filters[facet.key]}
            onToggle={(value) => apply(toggleFacet(filters, facet.key, value))}
          />
        ))}

        {sorts.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="pointer-coarse:h-11">
                <ICON.chooser data-icon="inline-start" />
                Sort: {SORT_LABELS[sort]}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuLabel>Sort by</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={sort}
                // "updated" is the value a URL leaves out, so the default order
                // goes back to a bare path.
                onValueChange={(next) =>
                  apply({ ...filters, sort: next === defaultSort ? "updated" : (next as SortKey) })
                }
              >
                {sorts.map((key) => (
                  <DropdownMenuRadioItem key={key} value={key}>
                    {SORT_LABELS[key]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {hasActiveFilters(filters) ? (
        <Button
          variant="ghost"
          size="sm"
          className="pointer-coarse:h-11"
          onClick={() => apply(clearFilters(filters))}
        >
          <ICON.close data-icon="inline-start" />
          Clear
          <span className="ml-0.5 tabular-nums opacity-60">
            {activeFilterCount(filters)}
          </span>
        </Button>
      ) : null}
    </div>
  );
}

function SearchField({
  value,
  placeholder,
  pending,
  onChange,
}: {
  value: string;
  placeholder: string;
  pending: boolean;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const committed = useRef(value);

  // Keep in step when the URL changes from elsewhere (Clear, back button),
  // without clobbering what the user is mid-way through typing.
  useEffect(() => {
    if (value !== committed.current) {
      committed.current = value;
      setDraft(value);
    }
  }, [value]);

  // Debounced so each keystroke isn't a navigation.
  useEffect(() => {
    if (draft === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = draft;
      onChange(draft);
    }, 280);
    return () => clearTimeout(timer);
  }, [draft, onChange]);

  return (
    // `min-w-40` below `sm` so search, the Filters toggle and Clear still
    // share one line at 375px.
    <div className="relative min-w-40 flex-1 sm:max-w-xs sm:min-w-52">
      <ICON.search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        role="searchbox"
        value={draft}
        placeholder={placeholder}
        aria-label={placeholder}
        data-pending={pending ? "true" : undefined}
        onChange={(event) => setDraft(event.target.value)}
        className="h-8 pl-8 pointer-coarse:h-11"
      />
    </div>
  );
}

function FacetMenu({
  facet,
  selected,
  onToggle,
}: {
  facet: Facet;
  selected: string[];
  onToggle: (value: string) => void;
}) {
  if (facet.options.length === 0) return null;

  const count = selected.length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          /**
           * Named "Filter by status", not "Status": task rows carry their own
           * "Status: Todo" control, and two differently-behaved buttons sharing
           * a name is ambiguous to anyone navigating by accessible name.
           */
          aria-label={
            count > 0
              ? `Filter by ${facet.label.toLowerCase()} (${count} selected)`
              : `Filter by ${facet.label.toLowerCase()}`
          }
          // A facet that is narrowing results should look like it is.
          className={cn("pointer-coarse:h-11", count > 0 && "border-primary/40 text-foreground")}
        >
          <ICON.filter data-icon="inline-start" />
          {facet.label}
          {count > 0 ? (
            <span className="ml-0.5 rounded bg-accent px-1 text-accent-foreground tabular-nums">
              {count}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="min-w-44">
        <DropdownMenuLabel>{facet.label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <FilteredOptions options={facet.options} label={`Find ${facet.label.toLowerCase()}`}>
          {(option) => (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={selected.includes(option.value)}
              // Radix closes on select by default; filtering is usually a
              // multi-step action, so keep the menu open.
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={() => onToggle(option.value)}
            >
              {option.label}
            </DropdownMenuCheckboxItem>
          )}
        </FilteredOptions>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
