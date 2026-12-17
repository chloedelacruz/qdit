import "server-only";

import { MEMBER_ROLE } from "@/lib/constants";
import type { AssignableRole } from "@/lib/schemas";

/**
 * The invite email, sent through Resend's HTTP API.
 *
 * Optional by design: with no key set, nothing is sent and the admin passes the
 * link on themselves. A failed send is never a failed invite either. The
 * invite exists by then, and its link works.
 */

export type InviteEmail = {
  to: string;
  link: string;
  projectName: string;
  inviterName: string;
  role: AssignableRole;
};

/** `sent`: handed to the mail service. `off`: none is set up. `failed`: it refused or didn't answer. */
export type Delivery = "sent" | "off" | "failed";

const ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 8_000;

export async function sendInviteEmail(
  invite: InviteEmail,
  /** The same for a retry of the same send, so the service does not deliver it twice. */
  idempotencyKey: string,
  request: typeof fetch = fetch,
): Promise<Delivery> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.INVITE_EMAIL_FROM?.trim();
  if (!key || !from) return "off";

  try {
    const response = await request(ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify({ from, to: [invite.to], ...inviteMessage(invite) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return "sent";
    // The status alone: the body can repeat the address back.
    console.error(`invite email: the mail service answered ${response.status}`);
  } catch (error) {
    console.error("invite email: no answer from the mail service", error instanceof Error ? error.name : "");
  }
  return "failed";
}

/**
 * The message itself.
 *
 * The two names are written by whoever made the account and the project, and
 * they arrive in a stranger's inbox from qdit's address. So they are kept
 * short, on one line, escaped, and unable to turn into a link.
 */
export function inviteMessage({ link, projectName, inviterName, role }: Omit<InviteEmail, "to">) {
  const project = plainName(projectName) || "a project";
  const inviter = plainName(inviterName) || "Someone";
  const { label, description } = MEMBER_ROLE[role];

  const about = "qdit keeps a team's tasks and milestones, and anchors proof of finished work on Stellar.";
  const how =
    "Open the link to accept. If you have no qdit account yet, you make one on the way, with a Stellar wallet.";
  const fine = "The link works once, for 14 days. If you weren't expecting this, you can ignore it.";

  return {
    subject: `${inviter} invited you to ${project} on qdit`,
    text: [
      `${inviter} invited you to ${project} on qdit.`,
      `Your role: ${label}. ${description}`,
      how,
      link,
      about,
      fine,
    ].join("\n\n"),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:32px 16px;background:#f8fafc;color:#0f172a;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif">
<div style="max-width:480px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
<h1 style="margin:0 0 12px;font-size:18px">${escape(inviter)} invited you to ${escape(project)} on qdit</h1>
<p style="margin:0 0 12px">Your role: <strong>${escape(label)}</strong>. ${escape(description)}</p>
<p style="margin:0 0 20px">${escape(how)}</p>
<p style="margin:0 0 20px"><a href="${escape(link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:600">Open the invite</a></p>
<p style="margin:0 0 12px;color:#64748b;font-size:13px;word-break:break-all">Or copy this link: ${escape(link)}</p>
<p style="margin:0 0 12px;color:#64748b;font-size:13px">${escape(about)}</p>
<p style="margin:0;color:#64748b;font-size:13px">${escape(fine)}</p>
</div></body></html>`,
  };
}

/** Longest name shown; a longer one is cut, as it is there to be recognised. */
const NAME_LENGTH = 80;

function plainName(name: string): string {
  const line = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  const characters = Array.from(line);
  const short = characters.length > NAME_LENGTH ? `${characters.slice(0, NAME_LENGTH).join("")}…` : line;
  // Mail apps make links out of "evil.example" on their own. An invisible word
  // joiner after the dot stops that and reads the same.
  return short.replace(/[.:](?=\S)/g, "$&⁠");
}

const HTML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML[character]);
}
