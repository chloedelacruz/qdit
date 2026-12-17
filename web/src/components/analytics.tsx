"use client";

import { Analytics as VercelAnalytics } from "@vercel/analytics/next";

import { withoutInviteToken } from "@/lib/invites/link";

/** Page views, with invite links taken out of the addresses: the link is a key to a project. */
export function Analytics() {
  return <VercelAnalytics beforeSend={(event) => ({ ...event, url: withoutInviteToken(event.url) })} />;
}
