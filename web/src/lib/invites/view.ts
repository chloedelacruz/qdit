import { z } from "zod";

import { ASSIGNABLE_ROLES } from "@/lib/schemas";

/** What `project_invite_by_token` returns for a link that exists. */
const inviteSchema = z.object({
  state: z.enum(["open", "accepted", "cancelled", "withdrawn", "expired"]),
  project_name: z.string(),
  role: z.enum(ASSIGNABLE_ROLES),
  inviter_name: z.string().nullable(),
});

export type InviteView =
  | { kind: "open"; projectName: string; role: (typeof ASSIGNABLE_ROLES)[number]; inviterName: string | null }
  | { kind: "closed"; title: string; message: string };

const CLOSED = {
  accepted: {
    title: "This invite was already used",
    message: "Each invite works once. If you were the one who accepted it, the project is in your list.",
  },
  cancelled: {
    title: "This invite was cancelled",
    message: "Ask the person who invited you for a new one.",
  },
  withdrawn: {
    title: "This invite no longer works",
    message: "The person who sent it doesn't manage the project any more. Ask someone there for a new one.",
  },
  expired: {
    title: "This invite has expired",
    message: "Invites last 14 days. Ask the person who invited you to send it again.",
  },
} as const;

/** The invite page's words for what the database said about a link. */
export function inviteView(data: unknown): InviteView {
  const invite = inviteSchema.safeParse(data);
  if (!invite.success) {
    return {
      kind: "closed",
      title: "This invite link doesn't work",
      message: "It may be incomplete, or a newer invite replaced it. Use the link in the latest email.",
    };
  }
  const { state, project_name, role, inviter_name } = invite.data;
  if (state !== "open") return { kind: "closed", ...CLOSED[state] };
  return { kind: "open", projectName: project_name, role, inviterName: inviter_name };
}

/** An open invite as the members page lists it. */
export type ProjectInvite = {
  id: string;
  email: string;
  role: (typeof ASSIGNABLE_ROLES)[number];
  expiresAt: string;
  /** Anything but `waiting` means the link is dead and the invite has to be sent again. */
  status: "waiting" | "expired" | "sender-left";
};

export function inviteStatus(
  invite: { expires_at: string; invited_by: string | null },
  /** The people who may invite to this project now. */
  admins: ReadonlySet<string>,
  now: number = Date.now(),
): ProjectInvite["status"] {
  if (invite.invited_by === null || !admins.has(invite.invited_by)) return "sender-left";
  return Date.parse(invite.expires_at) <= now ? "expired" : "waiting";
}
