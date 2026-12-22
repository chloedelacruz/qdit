"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import Link from "next/link";

import { Hint } from "@/components/hint";
import type { ActionState } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { ICON, type IconComponent } from "@/lib/icons";

/**
 * The edit/delete affordance on a list row or a board card.
 *
 * Both the dialog and the confirm are driven from state here rather than from
 * `DialogTrigger` nested inside a `DropdownMenuItem`. Radix closes the menu on
 * select and unmounts its content — a trigger living inside it takes the dialog
 * down with it, so the dialog either never opens or opens and immediately
 * closes. Lifting the open state out is the documented way around that.
 *
 * Always visible, in the muted colour, so a row's actions can be found without
 * hovering over it first. It grows to a 44px target under a finger.
 */
export function RowActions({
  label,
  canEdit = true,
  canDelete = true,
  renderEdit,
  extraItems,
  deleteTitle,
  deleteDescription,
  deletedMessage = `${label.charAt(0).toUpperCase()}${label.slice(1)} deleted`,
  onDelete,
  editBlocked,
  deleteBlocked,
  className,
}: {
  /** Names the entity in the menu's accessible label, e.g. "task". */
  label: string;
  canEdit?: boolean;
  canDelete?: boolean;
  renderEdit?: (props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) => React.ReactNode;
  /**
   * Extra menu items above Edit, each with a dialog of its own.
   *
   * Same shape as `renderEdit`, and for the same reason: the dialog cannot live
   * inside the `DropdownMenuItem` that opens it, so its open state is lifted
   * here and handed back. Used for on-chain anchoring, which is a milestone
   * action rather than an edit.
   */
  extraItems?: {
    key: string;
    label: string;
    icon?: IconComponent;
    /**
     * Shown, but not usable yet — with the reason, and where to fix it. The
     * item never opens its dialog; that dialog would only have said no.
     */
    disabled?: { reason: string; fix?: { href: string; label: string } };
    render: (props: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
    }) => React.ReactNode;
  }[];
  deleteTitle: string;
  deleteDescription: string;
  /** The toast once it is gone. "Task deleted" and the like by default. */
  deletedMessage?: string;
  /** May redirect, for a delete from the deleted thing's own page. */
  onDelete?: () => Promise<ActionState>;
  /** Edit is shown but not usable on this row, with the reason why. */
  editBlocked?: string;
  /** Delete is shown but not usable on this row, with the reason why. */
  deleteBlocked?: string;
  className?: string;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [openExtra, setOpenExtra] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const showEdit = canEdit && Boolean(renderEdit);
  const showDelete = canDelete && Boolean(onDelete);
  const extras = extraItems ?? [];

  // Nothing this person may do — render nothing rather than an empty menu.
  if (!showEdit && !showDelete && extras.length === 0) return null;

  function confirmDelete() {
    if (!onDelete) return;

    startTransition(async () => {
      let result: ActionState;
      try {
        result = await onDelete();
      } catch (error) {
        // A redirect arrives as a throw, and only follows a delete that worked.
        if (isRedirectError(error)) toast.success(deletedMessage);
        throw error;
      }

      if (result.error) {
        toast.error(result.error);
        return;
      }

      setConfirmOpen(false);
      toast.success(deletedMessage);
    });
  }

  return (
    /**
     * No click guards here, deliberately.
     *
     * A linked row puts its `<Link>` *beside* this content rather than around
     * it (see `ListRow`), and `RowControl` lifts this trigger above that
     * overlay. So neither this button nor the dialogs portalled out of it have
     * a link ancestor left to navigate, in the DOM tree or in React's.
     */
    <span className={cn("shrink-0", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for this ${label}`}
          className={cn(
            "focus-ring transition-qdit grid size-6 place-items-center rounded-md text-muted-foreground",
            "hover:bg-muted hover:text-foreground pointer-coarse:size-11",
          )}
        >
          <ICON.more className="size-4" />
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          className="min-w-36"
          // The menu restores focus to its trigger as it closes, which would
          // pull focus straight back out of the dialog that just opened.
          onCloseAutoFocus={(event) => {
            if (editOpen || confirmOpen || openExtra) event.preventDefault();
          }}
        >
          {extras.map((item) =>
            item.disabled ? (
              // Not Radix's `disabled`: that also drops pointer events, and the
              // reason would then have nothing to hang its tooltip on.
              <BlockedItem
                key={item.key}
                icon={item.icon}
                reason={item.disabled.reason}
                fix={item.disabled.fix}
              >
                {item.label}
              </BlockedItem>
            ) : (
              <DropdownMenuItem key={item.key} onSelect={() => setOpenExtra(item.key)}>
                {item.icon ? <item.icon /> : null}
                {item.label}
              </DropdownMenuItem>
            ),
          )}

          {extras.length > 0 && (showEdit || showDelete) ? <DropdownMenuSeparator /> : null}

          {showEdit ? (
            editBlocked ? (
              <BlockedItem icon={ICON.edit} reason={editBlocked}>
                Edit
              </BlockedItem>
            ) : (
              <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                <ICON.edit />
                Edit
              </DropdownMenuItem>
            )
          ) : null}

          {showEdit && showDelete ? <DropdownMenuSeparator /> : null}

          {showDelete ? (
            deleteBlocked ? (
              <BlockedItem icon={ICON.delete} reason={deleteBlocked}>
                Delete
              </BlockedItem>
            ) : (
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmOpen(true)}>
                <ICON.delete />
                Delete
              </DropdownMenuItem>
            )
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {showEdit ? renderEdit?.({ open: editOpen, onOpenChange: setEditOpen }) : null}

      {extras.filter((item) => !item.disabled).map((item) => (
        <span key={item.key}>
          {item.render({
            open: openExtra === item.key,
            onOpenChange: (next) => setOpenExtra(next ? item.key : null),
          })}
        </span>
      ))}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{deleteDescription}</AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              // Without this the dialog closes on click, before the action has
              // reported back, and a failure has nowhere left to render.
              onClick={(event) => {
                event.preventDefault();
                confirmDelete();
              }}
            >
              {pending ? (
                <ICON.spinner className="animate-spin" data-icon="inline-start" />
              ) : (
                <ICON.delete data-icon="inline-start" />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </span>
  );
}

/**
 * A menu item that is visible but not usable here, with the reason in a
 * tooltip. Not Radix's `disabled`: that also drops pointer events, and the
 * reason would then have nothing to hang its tooltip on.
 *
 * The fix, when there is one, is its own menu item right below — a real link
 * the keyboard and a screen reader can reach. A link inside the tooltip could
 * be neither, and pressing it counted as a click outside the menu.
 */
function BlockedItem({
  icon: Icon,
  reason,
  fix,
  children,
}: {
  icon?: IconComponent;
  reason: string;
  fix?: { href: string; label: string };
  children: React.ReactNode;
}) {
  return (
    <>
      <Hint side="left" label={reason}>
        <DropdownMenuItem
          aria-disabled="true"
          data-disabled-reason=""
          className="cursor-not-allowed text-muted-foreground opacity-60 focus:text-muted-foreground"
          onSelect={(event) => event.preventDefault()}
        >
          {Icon ? <Icon /> : null}
          {children}
          <span className="sr-only"> — {reason}</span>
        </DropdownMenuItem>
      </Hint>
      {fix ? (
        <DropdownMenuItem asChild className="pl-4 text-xs">
          <Link href={fix.href}>
            {fix.label}
            <ICON.next className="ml-auto size-3" aria-hidden />
          </Link>
        </DropdownMenuItem>
      ) : null}
    </>
  );
}
