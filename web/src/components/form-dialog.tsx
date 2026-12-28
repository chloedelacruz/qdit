"use client";

import React, { startTransition, useActionState, useCallback, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ActionState } from "@/lib/actions";
import { formSnapshot } from "@/lib/form-snapshot";
import { createSubmitGate } from "@/lib/submit-gate";
import { cn } from "@/lib/utils";
import { ICON, type IconComponent } from "@/lib/icons";

const EMPTY: ActionState = {};

/**
 * Below `sm` the dialog becomes a bottom sheet (QDIT-34).
 *
 * A centred card on a phone floats a 343px box over a page you can no longer
 * see, puts the submit button mid-screen, and with the keyboard up leaves the
 * fields in a sliver. Pinned to the bottom edge at full width it sits where the
 * thumb is, and capped at the dynamic viewport height it scrolls instead of
 * running off the top. From `sm` up the primitive's centred dialog is
 * untouched.
 *
 * Classes rather than a variant of `components/ui/dialog`, which stays the
 * stock shadcn primitive.
 */
const SHEET_BELOW_SM = cn(
  "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-full max-sm:translate-x-0 max-sm:translate-y-0",
  "max-sm:max-h-[calc(100dvh-2rem)] max-sm:overflow-y-auto max-sm:rounded-b-none",
  // Rises from the edge it is pinned to, rather than zooming out of the middle.
  "max-sm:data-open:slide-in-from-bottom-8 max-sm:data-closed:slide-out-to-bottom-8",
  // The stock close button is 28px; a finger needs 44.
  "pointer-coarse:[&>[data-slot=dialog-close]]:top-0.5 pointer-coarse:[&>[data-slot=dialog-close]]:right-0.5 pointer-coarse:[&>[data-slot=dialog-close]]:size-11",
);

/**
 * From `sm` up the dialog is centred and fixed, so a form taller than the
 * window could not be scrolled at all (QDIT-58): cap it at the viewport and
 * let it scroll, as the bottom sheet already does.
 */
const SCROLL_FROM_SM = "sm:max-h-[calc(100dvh-4rem)] sm:overflow-y-auto";

/**
 * The shell every create/edit form in the app is built on.
 *
 * It exists so the five dialogs stay identical in behaviour as well as looks:
 * same pending state, same error placement, same close-only-on-success rule.
 * Copies of this drift — one grows a spinner, another forgets to reset, a third
 * closes optimistically and eats the user's input.
 *
 * It also never loses typed text by accident: a close request is ignored while
 * the form is saving, and asks first once something in it has changed.
 *
 * Fields are supplied as a render prop so they can read `fieldErrors` without
 * this component knowing anything about a particular entity.
 */
export function FormDialog({
  trigger,
  title,
  description,
  submitLabel,
  submitIcon: SubmitIcon = ICON.selected,
  confirmDiscard = true,
  successMessage,
  onSuccess,
  action,
  className,
  open: controlledOpen,
  onOpenChange,
  singleSubmit = false,
  extraActions,
  children,
}: {
  /** Omit when driving the dialog from outside, e.g. a row's overflow menu. */
  trigger?: React.ReactNode;
  title: string;
  description?: string;
  /** A function when the label depends on the last result ("Check again"). */
  submitLabel: string | ((state: ActionState) => string);
  /** Beside the submit label. A spinner takes its place while saving. */
  submitIcon?: IconComponent;
  /**
   * Ask before closing over unsaved changes. Off only for a form that keeps
   * its own draft, where closing loses nothing.
   */
  confirmDiscard?: boolean;
  /** A function when it depends on the result. Null shows no toast. */
  successMessage: string | ((result: ActionState) => string | null);
  /** Called after a success, once the dialog is closing. */
  onSuccess?: (result: ActionState) => void;
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  /** A function when the width depends on the last result (a checklist beside the fields). */
  className?: string | ((state: ActionState) => string);
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Refuse a second submit, from the click itself, until the first has
   * resolved. Opt-in: for a dialog where a repeat is not harmless (the
   * hackathon submit writes a new version each time).
   */
  singleSubmit?: boolean;
  /**
   * More buttons, between Cancel and the submit button. A `type="submit"`
   * button here with a `name` sends its `value` in the form data, so the
   * action can tell which one was pressed.
   */
  extraActions?: (state: ActionState, busy: boolean) => React.ReactNode;
  children: (state: ActionState) => React.ReactNode;
}) {
  /**
   * Uncontrolled by default — a create dialog owns its own trigger and state.
   * Edit dialogs live behind a dropdown item, which has already closed by the
   * time the dialog should appear, so those pass `open` in from the row.
   */
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;

  const formRef = useRef<HTMLFormElement>(null);
  // What the form held when it opened, to tell whether anything was changed.
  const opened = useRef("");
  const attachForm = useCallback((form: HTMLFormElement | null) => {
    formRef.current = form;
    if (form) opened.current = formSnapshot(new FormData(form));
  }, []);

  const [confirming, setConfirming] = useState(false);
  const returnFocus = useRef<Element | null>(null);
  const questionId = useId();
  const gate = useRef(createSubmitGate());
  const [locked, setLocked] = useState(false);

  /**
   * Success is handled inside the action rather than an effect on `state.ok`.
   * The actions call `revalidatePath(..., "layout")`, which re-renders the tree
   * this dialog lives in — an effect keyed on the returned state can miss the
   * transition and leave the dialog sitting open over a row that was created.
   */
  const [result, formAction, pending] = useActionState(
    async (previous: ActionState, formData: FormData) => {
      try {
        const outcome = await action(previous, formData);

        if (outcome.ok) {
          // Closing unmounts the fields, which is what clears them. No form.reset():
          // Radix checkboxes answer it with onCheckedChange, which emptied the
          // hackathon team and saved that as a draft (QDIT-105).
          setOpen(false);
          const message =
            typeof successMessage === "function" ? successMessage(outcome) : successMessage;
          if (message) toast.success(message);
          onSuccess?.(outcome);
        }

        return outcome;
      } finally {
        if (singleSubmit) {
          gate.current.release();
          setLocked(false);
        }
      }
    },
    EMPTY,
  );

  // The action state outlives a close, so a reopened form would show the last
  // attempt's errors. Whatever it held at opening is not this attempt's.
  const [wasOpen, setWasOpen] = useState(open);
  const [stale, setStale] = useState<ActionState | null>(null);
  if (open !== wasOpen) {
    setWasOpen(open);
    setConfirming(false);
    if (open) setStale(result);
  }
  const state = result === stale ? EMPTY : result;

  const busy = pending || locked;

  /** Every way out but success: Cancel, the close button, Escape, outside. */
  function requestClose() {
    if (busy || confirming) return;
    const form = formRef.current;
    if (confirmDiscard && form && formSnapshot(new FormData(form)) !== opened.current) {
      returnFocus.current = document.activeElement;
      setConfirming(true);
      return;
    }
    setOpen(false);
  }

  function keepEditing() {
    setConfirming(false);
    if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : requestClose())}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}

      <DialogContent
        className={cn(
          SHEET_BELOW_SM,
          SCROLL_FROM_SM,
          "sm:max-w-md",
          typeof className === "function" ? className(state) : className,
        )}
      >
        {/* Clears the close button, which grows to 44px under a finger. */}
        <DialogHeader className="pointer-coarse:pr-10">
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>

        {/* noValidate: the browser's own bubbles would pre-empt the inline
            messages, which are the ones that match the server's rules. */}
        <form
          ref={attachForm}
          action={formAction}
          className="space-y-3.5"
          noValidate
          onSubmit={(event) => {
            // React resets a form's uncontrolled fields once its `action` ends,
            // even when the action returned an error, which would wipe what was
            // typed and let a retry bounce on empty fields. Dispatching from
            // here skips that reset. Success closes the dialog, in the action above.
            event.preventDefault();
            setConfirming(false);
            if (singleSubmit) {
              if (!gate.current.enter()) return;
              setLocked(true);
            }
            const data = new FormData(event.currentTarget);
            // Which button submitted, as a native submit would send it.
            const submitter = (event.nativeEvent as SubmitEvent).submitter;
            if (submitter instanceof HTMLButtonElement && submitter.name) {
              data.set(submitter.name, submitter.value);
            }
            startTransition(() => formAction(data));
          }}
        >
          {children(state)}

          {state.error ? (
            <p role="alert" className="text-xs text-destructive">
              {state.error}
            </p>
          ) : null}

          {/* Below `sm` the primitive already stacks these full width, submit
              on top; the home-indicator inset keeps them clear of the
              gesture bar on a bottom sheet. Sticky, so the buttons stay in
              reach while a long form scrolls; the gradient repeats the
              footer's translucent tint over an opaque base, so fields do not
              show through it. -bottom-4 because sticky offsets count from inside
              the dialog's 1rem padding, which would leave a strip of fields
              showing below the buttons. */}
          <DialogFooter className="sticky -bottom-4 z-10 bg-popover bg-linear-to-b from-muted/50 to-muted/50 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]">
            {confirming ? (
              <div
                role="group"
                aria-labelledby={questionId}
                className="flex w-full flex-col gap-2 sm:flex-row sm:items-center"
              >
                <p id={questionId} className="text-sm sm:mr-auto">
                  Discard what you typed?
                </p>
                <Button
                  type="button"
                  variant="outline"
                  autoFocus
                  className="pointer-coarse:h-11"
                  onClick={keepEditing}
                >
                  <ICON.edit data-icon="inline-start" />
                  Keep editing
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="pointer-coarse:h-11"
                  onClick={() => setOpen(false)}
                >
                  <ICON.delete data-icon="inline-start" />
                  Discard
                </Button>
              </div>
            ) : (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  className="pointer-coarse:h-11"
                  onClick={requestClose}
                >
                  Cancel
                </Button>
                {extraActions?.(state, busy)}
                <Button type="submit" disabled={busy} className="pointer-coarse:h-11">
                  {pending ? (
                    <ICON.spinner className="animate-spin" data-icon="inline-start" />
                  ) : (
                    <SubmitIcon data-icon="inline-start" />
                  )}
                  {typeof submitLabel === "function" ? submitLabel(state) : submitLabel}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Label + control + inline error. The only field wrapper in the app. */
export function Field({
  id,
  label,
  optional,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {optional ? (
          <span className="font-normal text-muted-foreground">Optional</span>
        ) : null}
      </Label>

      {children}

      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * The form's select, built on Radix rather than a native `<select>`.
 *
 * A native select's dropdown is painted by the browser, not built from the
 * DOM. That makes it unstylable, unselectable and absent from screenshots —
 * and on Chrome it takes the popup's background from the control's own
 * `background-color`, which here was translucent (`dark:bg-field/30`). Blended
 * against the platform's white it produced a near-white popup carrying the
 * dark theme's light `color`: options that were technically rendered and
 * effectively invisible. `color-scheme: dark` alone does not fix it, and no
 * stylesheet can reach the popup to try.
 *
 * Radix renders the list as real elements, so it takes `bg-popover` like every
 * other overlay in the app, and a test can actually see it.
 *
 * **The value still has to reach `FormData`.** These forms post natively to a
 * server action, and Radix's trigger is a button, which submits nothing. The
 * hidden input below is what carries the value — deliberately ours rather than
 * relying on Radix's internal form bubbling, so the contract is visible here.
 *
 * Accepts `<option>` children so it reads like the native element it replaces:
 * the alternative was rewriting twenty-odd call sites into an options array,
 * a much larger diff for the same markup.
 */
export function SelectField({
  id,
  name,
  defaultValue,
  value: controlledValue,
  onValueChange,
  className,
  "aria-label": ariaLabel,
  children,
}: {
  id?: string;
  /** Omit when driving the value yourself — nothing is posted then. */
  name?: string;
  defaultValue?: string;
  /** Controlled mode, for the pickers that are not inside a form. */
  value?: string;
  onValueChange?: (value: string) => void;
  className?: string;
  "aria-label"?: string;
  children: React.ReactNode;
}) {
  const options = optionsFrom(children);
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? "");

  const value = controlledValue ?? uncontrolled;
  const setValue = (next: string) => {
    if (controlledValue === undefined) setUncontrolled(next);
    onValueChange?.(next);
  };

  return (
    <>
      {/*
        What the server actually receives. NONE maps back to "", which every
        action already reads as "not set" via orNull().

        No `required` here even where the old select had one: a hidden input is
        barred from constraint validation, so it would be decoration. The
        schemas are the gate — `userId: z.guid("Choose someone to add.")` — and
        the form is `noValidate` regardless.
      */}
      {name ? <input type="hidden" name={name} value={value} /> : null}

      <Select
        value={value === "" ? NONE : value}
        onValueChange={(next) => setValue(next === NONE ? "" : next)}
      >
        <SelectTrigger id={id} aria-label={ariaLabel} className={cn("h-8 w-full", className)}>
          <SelectValue />
        </SelectTrigger>

        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value || NONE}
              // Radix reserves "" to mean "cleared", and throws on an item that
              // uses it, so the empty option travels under a sentinel and is
              // translated back at both boundaries.
              value={option.value === "" ? NONE : option.value}
              disabled={option.disabled}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

/** Stands in for `<option value="">`, which Radix will not accept. */
const NONE = "__none__";

type ParsedOption = { value: string; label: string; disabled?: boolean };

/**
 * Reads `<option>` children into plain data.
 *
 * `React.Children.toArray` flattens the arrays that `.map()` produces at the
 * call sites and drops nulls, so a caller can keep writing the markup it always
 * wrote.
 */
function optionsFrom(children: React.ReactNode): ParsedOption[] {
  return React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement(child)) return [];
    const props = child.props as { value?: string; disabled?: boolean; children?: React.ReactNode };
    return [
      {
        value: props.value ?? "",
        label: typeof props.children === "string" ? props.children : String(props.children ?? ""),
        disabled: props.disabled,
      },
    ];
  });
}

/**
 * Two-up row for fields that belong together, e.g. status + due date.
 *
 * Stacked below `sm`: two columns of a 343px sheet are 165px each, which cuts
 * a select's value off mid-word and leaves a date input no room for its
 * picker icon.
 */
export function FieldRow({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3.5 sm:grid-cols-2 sm:gap-3">{children}</div>;
}
