import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * Dashboard metric tile. Value is the loudest thing on the card; everything
 * else stays muted so a row of tiles reads as one block, not five.
 *
 * With `href` the whole tile opens the list behind its number, and the number
 * steps down in size: it is a summary of that list, not the page's subject.
 */
export function StatTile({
  label,
  value,
  hint,
  progress,
  href,
  className,
}: {
  label: string;
  value: string | number;
  hint?: string;
  /** 0–1. Renders a hairline bar under the value. */
  progress?: number;
  /** The list this number counts. */
  href?: string;
  className?: string;
}) {
  const body = (
    <>
      <p data-slot="stat-label" className="text-xs font-medium text-muted-foreground">
        {label}
      </p>
      <p data-slot="stat-value" className={cn(
          "font-semibold tracking-tight tabular-nums",
          href ? "mt-1 text-lg" : "mt-1.5 text-2xl",
        )}>
        {value}
      </p>

      {progress !== undefined ? (
        <div
          className="well mt-3 h-1 overflow-hidden rounded-full"
          role="progressbar"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={label}
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
            style={{ width: `${Math.min(Math.max(progress, 0), 1) * 100}%` }}
          />
        </div>
      ) : null}

      {hint ? <p className="mt-2 text-xs text-muted-foreground">{hint}</p> : null}
    </>
  );

  const classes = cn("surface rounded-xl border border-border p-3", className);

  return href ? (
    <Link
      href={href}
      data-slot="stat-tile"
      className={cn("focus-ring transition-qdit hover:border-border-strong", classes)}
    >
      {body}
    </Link>
  ) : (
    <div data-slot="stat-tile" className={classes}>
      {body}
    </div>
  );
}
