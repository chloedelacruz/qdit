"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { ActionState } from "@/lib/actions";
import { hasRecoveryCredential } from "@/lib/auth/wallet-identity";
import { loginPath, registerPath } from "@/lib/auth/next-path";
import { createClient, getUser } from "@/lib/supabase/server";
import { invitePath, isInviteToken } from "./link";
import { reopenInvite } from "./send";

/**
 * What an admin does to an open invite, and what its recipient does with it.
 *
 * Opening one is `addProjectMemberByIdentifier` in `lib/actions.ts`: an email
 * address typed into "Add member" is an invite.
 *
 * Each of these is a POST anybody can make, so the database functions decide
 * who may do what. Nothing here is a permission check.
 */

const inviteId = z.guid();

/** A new link, emailed if email is set up. The old one stops working. */
export async function resendInvite(id: string): Promise<ActionState> {
  if (!inviteId.safeParse(id).success) return { error: "That invite is gone. Reload the page." };

  const result = await reopenInvite(await createClient(), id);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function cancelInvite(id: string): Promise<ActionState> {
  if (!inviteId.safeParse(id).success) return { error: "That invite is gone. Reload the page." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_project_invite", { p_invite_id: id });

  if (error) {
    if (error.code === "P0002") return { error: "That invite is gone. Reload the page." };
    if (error.code === "55000") {
      return { error: "They already accepted. Remove them from the team instead." };
    }
    console.error("cancel_project_invite failed", error.message);
    return { error: "Could not cancel the invite. Try again." };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Joins the project and opens it.
 *
 * Only ever from the button. Mail scanners open the links they find, and an
 * invite that was accepted by opening it would be used up before it was read.
 */
export async function acceptInvite(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const token = String(formData.get("token") ?? "");
  if (!isInviteToken(token)) return { error: "This link is not complete. Open it again from the email." };

  const user = await getUser();
  if (!user) redirect(loginPath(invitePath(token)));
  if (!hasRecoveryCredential(user.email)) redirect(registerPath(invitePath(token)));

  const supabase = await createClient();
  const { data: slug, error } = await supabase.rpc("accept_project_invite", { p_token: token });

  if (error) {
    // Somebody used, cancelled or replaced it while this page was open.
    if (error.code === "P0002" || error.code === "55000") {
      return { error: "This invite no longer works. Ask for a new one." };
    }
    console.error("accept_project_invite failed", error.message);
    return { error: "Could not join the project. Try again." };
  }

  revalidatePath("/", "layout");
  redirect(`/projects/${encodeURIComponent(slug)}`);
}
