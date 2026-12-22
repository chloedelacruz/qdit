"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";

import { ICON } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { LinkPending } from "./link-pending";
import { isActive, type NavItem } from "./nav-items";

export function SidebarNav({
  items,
  label,
  more,
  onNavigate,
}: {
  items: NavItem[];
  label?: string;
  /** Further links behind a disclosure, closed unless one of them is active. */
  more?: { label: string; items: NavItem[] };
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const moreId = useId();
  // Null until the person has chosen, so an active link inside opens it.
  const [opened, setOpened] = useState<boolean | null>(null);
  const open = opened ?? more?.items.some((item) => isActive(pathname, item)) ?? false;

  return (
    <nav aria-label={label ?? "Primary"} className="flex flex-col gap-0.5">
      {label ? (
        <p className="px-2.5 pt-4 pb-1.5 text-[0.6875rem] font-medium tracking-wide text-muted-foreground uppercase">
          {label}
        </p>
      ) : null}

      {items.map((item) => (
        <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />
      ))}

      {more ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={moreId}
            onClick={() => setOpened(!open)}
            className="transition-qdit focus-ring flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-muted-foreground hover:bg-sidebar-accent/45 hover:text-sidebar-foreground pointer-coarse:min-h-11"
          >
            <ICON.chevronRight
              className={cn("transition-qdit size-4 shrink-0", open && "rotate-90")}
              aria-hidden
            />
            {more.label}
          </button>
          <div id={moreId} hidden={!open} className="space-y-0.5">
            {more.items.map((item) => (
              <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />
            ))}
          </div>
        </>
      ) : null}
    </nav>
  );
}

function SidebarLink({
  item,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const { href, label, icon: Icon } = item;
  const active = isActive(pathname, item);

  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "transition-qdit focus-ring group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium pointer-coarse:min-h-11",
        // 2px brand rail on the leading edge (spec §Accent Application).
        "before:absolute before:inset-y-1.5 before:-left-1 before:w-0.5 before:rounded-full before:bg-primary before:opacity-0 before:transition-opacity before:duration-200",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-xs before:opacity-100"
          : "text-muted-foreground hover:bg-sidebar-accent/45 hover:text-sidebar-foreground",
      )}
    >
      <Icon
        className={cn(
          "transition-qdit size-4 shrink-0",
          active ? "text-sidebar-primary" : "group-hover:text-sidebar-foreground",
        )}
      />
      {label}
      {/* Right edge, fixed size: says "on its way" without moving the label. */}
      <LinkPending className="ml-auto text-muted-foreground" />
    </Link>
  );
}
