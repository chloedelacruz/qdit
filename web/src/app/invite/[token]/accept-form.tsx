"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import type { ActionState } from "@/lib/actions";
import { ICON } from "@/lib/icons";
import { acceptInvite } from "@/lib/invites/actions";

const EMPTY: ActionState = {};

export function AcceptForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(acceptInvite, EMPTY);

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="token" value={token} />

      {state.error ? (
        <p role="alert" className="text-xs text-destructive">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? <ICON.spinner className="animate-spin" data-icon="inline-start" /> : null}
        Join the project
      </Button>
    </form>
  );
}
