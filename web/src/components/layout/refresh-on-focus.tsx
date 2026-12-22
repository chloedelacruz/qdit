"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { shouldRefresh } from "@/lib/refresh-on-focus";

/** Radix unmounts these when closed, so finding one means it is open. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const FIELD = "input, textarea, select, [contenteditable]";

/** Catches the page up with the server when the person comes back to the tab. */
export function RefreshOnFocus() {
  const router = useRouter();

  useEffect(() => {
    let last = Date.now();

    function onReturn() {
      const ready = shouldRefresh({
        visible: document.visibilityState === "visible",
        overlayOpen: document.querySelector(OVERLAY) !== null,
        fieldFocused: document.activeElement?.matches(FIELD) ?? false,
        sinceLastMs: Date.now() - last,
      });
      if (!ready) return;
      last = Date.now();
      router.refresh();
    }

    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [router]);

  return null;
}
