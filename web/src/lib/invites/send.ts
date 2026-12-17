import "server-only";

import { qditUrl } from "@/lib/api/resources";
import type { ActionState } from "@/lib/actions";
import type { AssignableRole } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { sendInviteEmail } from "./email";
import { invitePath } from "./link";
import { newInviteToken } from "./token";

/**
 * Opening an invite, and sending one again.
 *
 * Both make a new secret, store its hash, and only then send the email: an
 * invite that exists and was not delivered can still be passed on by hand, an
 * email for an invite that does not exist cannot be helped.
 *
 * Every rule is in the database functions
 * (supabase/migrations/20261217060000_project_invites.sql). These put the
 * refusals into words, told apart by SQLSTATE because messages get reworded.
 */

type Client = Awaited<ReturnType<typeof createClient>>;

export async function openInvite(
  supabase: Client,
  invite: { projectId: string; email: string; role: AssignableRole },
): Promise<ActionState> {
  const { token, hash } = newInviteToken();
  const { error } = await supabase.rpc("create_project_invite", {
    p_project_id: invite.projectId,
    p_email: invite.email,
    p_role: invite.role,
    p_token_hash: hash,
  });

  if (error) {
    switch (error.code) {
      case "42501":
        return { error: "You need admin rights on this project to invite people." };
      case "23505":
        return {
          fieldErrors: { identifier: "That address has an open invite. Send it again from the list." },
        };
      case "22023":
        return { fieldErrors: { identifier: "Enter a valid email address." } };
      case "54000":
        return { error: error.message };
      default:
        return unexpected("create_project_invite", error);
    }
  }

  return deliver(supabase, { ...invite, token, hash });
}

export async function reopenInvite(supabase: Client, inviteId: string): Promise<ActionState> {
  const { token, hash } = newInviteToken();
  const { data, error } = await supabase
    .rpc("resend_project_invite", { p_invite_id: inviteId, p_token_hash: hash })
    .single();

  if (error) {
    switch (error.code) {
      case "P0002":
        return { error: "That invite is gone. Reload the page." };
      case "55000":
        return { error: "That invite was already accepted or cancelled. Reload the page." };
      case "55P03":
        return { error: "That invite was just sent. Wait a minute before sending it again." };
      case "54000":
        return { error: error.message };
      default:
        return unexpected("resend_project_invite", error);
    }
  }

  return deliver(supabase, {
    projectId: data.project_id,
    email: data.email,
    role: data.role as AssignableRole,
    token,
    hash,
  });
}

async function deliver(
  supabase: Client,
  invite: { projectId: string; email: string; role: AssignableRole; token: string; hash: string },
): Promise<ActionState> {
  const link = qditUrl(invitePath(invite.token));
  const [project, inviter] = await Promise.all([
    supabase.from("projects").select("name").eq("id", invite.projectId).maybeSingle(),
    inviterName(supabase),
  ]);

  const delivery = await sendInviteEmail(
    {
      to: invite.email,
      link,
      projectName: project.data?.name ?? "",
      inviterName: inviter,
      role: invite.role,
    },
    invite.hash,
  );

  return { ok: true, invite: { email: invite.email, link, delivery } };
}

async function inviterName(supabase: Client): Promise<string> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return "";
  const { data } = await supabase
    .from("profiles")
    .select("display_name, username")
    .eq("id", auth.user.id)
    .maybeSingle();
  return data?.display_name?.trim() || data?.username || "";
}

function unexpected(fn: string, error: { message: string }): ActionState {
  console.error(`${fn} failed`, error.message);
  return { error: "Could not send the invite. Try again." };
}
