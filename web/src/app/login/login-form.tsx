"use client";

import { startTransition, useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signIn, type AuthState } from "./actions";
import { ICON } from "@/lib/icons";

const EMPTY: AuthState = {};

/**
 * Sign in with email and password: for a phone, or for someone who lost the
 * wallet. Not the front door.
 *
 * This used to toggle between sign-in and sign-up. It no longer does, because
 * an account is not something you fill in a form to get: connecting a wallet
 * creates one. An email and password are attached afterwards, so that losing
 * the wallet does not lose the workspace, and this form is how the person who
 * lost it gets back in.
 *
 * So there is nothing here to sign *up* with. The note in ./actions.ts says why.
 */
export function LoginForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(signIn, EMPTY);

  return (
    <form
      action={formAction}
      className="space-y-4"
      noValidate
      // React resets a form's fields once its `action` ends, even on an error.
      // Dispatching from here keeps what was typed (same as FormDialog).
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {/*
        Already sanitised by the page, and sanitised again by the action: a
        hidden field is still a field anyone can edit before posting.
      */}
      <input type="hidden" name="next" value={next} />

      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          aria-invalid={state.fieldErrors?.email ? true : undefined}
          aria-describedby={state.fieldErrors?.email ? "email-error" : undefined}
        />
        {state.fieldErrors?.email ? (
          <p id="email-error" className="text-xs text-destructive">
            {state.fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          // Always an existing credential now: this form only signs in, so a
          // password manager should offer what it has rather than generate one.
          autoComplete="current-password"
          required
          aria-invalid={state.fieldErrors?.password ? true : undefined}
          aria-describedby={state.fieldErrors?.password ? "password-error" : undefined}
        />
        {state.fieldErrors?.password ? (
          <p id="password-error" className="text-xs text-destructive">
            {state.fieldErrors.password}
          </p>
        ) : null}
      </div>

      {state.error ? (
        <p role="alert" className="text-xs text-destructive">
          {state.error}
        </p>
      ) : null}

      {state.notice ? (
        <p role="status" className="text-xs text-muted-foreground">
          {state.notice}
        </p>
      ) : null}

      <Button type="submit" variant="outline" className="w-full" disabled={pending}>
        {pending ? <ICON.spinner className="animate-spin" data-icon="inline-start" /> : null}
        Sign in
      </Button>
    </form>
  );
}
