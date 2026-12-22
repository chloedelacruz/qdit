"use client";

import { useLayoutEffect, useRef } from "react";

import { ICON } from "@/lib/icons";
import { fadeIn } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** Whether this person has approved. The check arrives when the approval lands, not on every page load. */
export function ApprovalMark({ signed }: { signed: boolean }) {
  const mark = useRef<HTMLSpanElement>(null);
  const was = useRef(signed);

  useLayoutEffect(() => {
    if (signed && !was.current) fadeIn(mark.current, "scale(0.9)");
    was.current = signed;
  }, [signed]);

  const Icon = signed ? ICON.selected : ICON.unregistered;
  return (
    <span ref={mark} className={cn("ml-auto inline-flex items-center gap-1.5", !signed && "text-muted-foreground")}>
      <Icon aria-hidden className="size-3.5" />
      {signed ? "Approved" : "Waiting"}
    </span>
  );
}
