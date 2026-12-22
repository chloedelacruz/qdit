"use client";

import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/status-badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TASK_STATUS, TASK_STATUS_ORDER, type TaskStatus } from "@/lib/constants";
import { updateTaskStatus } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { ICON } from "@/lib/icons";

/**
 * Moves a task between columns.
 *
 * `badge` shows the status and doubles as the control, for rows and the task
 * panel. `icon` is for a board card, whose column already says the status: a
 * small Move button with the same name and the same menu.
 *
 * The update is optimistic because it is a single enum write that essentially
 * never fails; on failure the badge snaps back and a toast explains why, which
 * is cheaper than making every status change wait for a round trip.
 */
export function TaskStatusMenu({
  taskId,
  status,
  variant = "badge",
  className,
}: {
  taskId: string;
  status: TaskStatus;
  variant?: "badge" | "icon";
  className?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(status);

  function change(next: TaskStatus) {
    if (next === optimistic) return;

    startTransition(async () => {
      setOptimistic(next);
      const result = await updateTaskStatus(taskId, next);

      if (result.error) {
        // `useOptimistic` reverts on its own when the transition ends without
        // the server value changing; the toast supplies the reason.
        toast.error(result.error);
      }
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Status: ${TASK_STATUS[optimistic].label}. Change status.`}
        title={variant === "icon" ? "Move" : undefined}
        className={cn(
          "focus-ring transition-qdit rounded-md",
          variant === "icon"
            ? "grid size-6 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:size-11"
            : "hover:brightness-95 dark:hover:brightness-110",
          pending && "opacity-60",
          className,
        )}
      >
        {variant === "icon" ? (
          <ICON.board aria-hidden className="size-4" />
        ) : (
          <StatusBadge state={TASK_STATUS[optimistic]} dot={false} />
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="min-w-40">
        <DropdownMenuLabel>Move to</DropdownMenuLabel>
        <DropdownMenuSeparator />

        {TASK_STATUS_ORDER.map((option) => (
          <DropdownMenuItem key={option} onSelect={() => change(option)}>
            <ICON.selected
              className={cn(
                "size-4 shrink-0",
                option === optimistic ? "opacity-100" : "opacity-0",
              )}
            />
            {TASK_STATUS[option].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
