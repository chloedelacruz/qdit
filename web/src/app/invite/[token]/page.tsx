import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { QditLogo } from "@/components/brand/qdit-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { loginPath, registerPath } from "@/lib/auth/next-path";
import { hasRecoveryCredential } from "@/lib/auth/wallet-identity";
import { MEMBER_ROLE } from "@/lib/constants";
import { invitePath, isInviteToken } from "@/lib/invites/link";
import { inviteView } from "@/lib/invites/view";
import { createClient, getUser } from "@/lib/supabase/server";
import { AcceptForm } from "./accept-form";

export const metadata: Metadata = {
  title: "Project invite",
  // The address is the key, so it goes to no search engine and no other site.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Where an invite link lands, with or without an account.
 *
 * Signed out, it says who is asking them to join what before it asks for
 * anything, then goes through sign-in (which makes the account when there is
 * none) and comes back here. Opening the page changes nothing: see
 * `acceptInvite`.
 *
 * Outside the (app) route group, as that sends a signed-out visitor to /login
 * before they have read a word.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await getUser();

  // An account with no email and password yet has to finish that first, as
  // everywhere in the app.
  if (user && !hasRecoveryCredential(user.email)) redirect(registerPath(invitePath(token)));

  const invite = inviteView(isInviteToken(token) ? await readInvite(token) : null);

  if (invite.kind === "closed") {
    return (
      <InviteShell title={invite.title}>
        <p className="text-sm text-muted-foreground">{invite.message}</p>
        <Button asChild variant="outline" className="w-full">
          <Link href={user ? "/projects" : "/"}>{user ? "See your projects" : "What is qdit?"}</Link>
        </Button>
      </InviteShell>
    );
  }

  const role = MEMBER_ROLE[invite.role];

  return (
    <InviteShell
      title={`Join ${invite.projectName}`}
      lead={`${invite.inviterName ?? "Someone on the team"} invited you to this project on qdit.`}
    >
      <dl className="space-y-1.5 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <dt className="font-medium">Your role</dt>
          <dd className="text-muted-foreground">
            {role.label}. {role.description}
          </dd>
        </div>
        {user ? (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <dt className="font-medium">Joining as</dt>
            <dd className="min-w-0 break-all text-muted-foreground">{user.email}</dd>
          </div>
        ) : null}
      </dl>

      {user ? (
        <AcceptForm token={token} />
      ) : (
        <>
          <Button asChild size="lg" className="w-full">
            <Link href={loginPath(invitePath(token))}>Sign in or create an account</Link>
          </Button>
          <p className="text-xs text-muted-foreground">
            New to qdit? The next page helps you set up a Stellar wallet, then asks for a username, an
            email and a password. You come back here to join.
          </p>
        </>
      )}
    </InviteShell>
  );
}

async function readInvite(token: string): Promise<unknown> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_invite_by_token", { p_token: token });
  // Thrown, not shown as a dead link: telling someone their invite is no good
  // because the database was briefly away would send them asking for another.
  if (error) throw new Error(`project_invite_by_token failed: ${error.message}`);
  return data;
}

function InviteShell({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-6 py-5">
        <Link href="/" className="transition-qdit shrink-0 hover:opacity-80">
          <QditLogo />
        </Link>
        <div className="ml-auto">
          <ThemeToggle />
        </div>
      </header>

      <main className="flex flex-1 items-start justify-center px-6 py-12 sm:items-center sm:py-20">
        <div className="w-full max-w-sm">
          <div className="mb-6">
            <h1 className="text-lg break-words">{title}</h1>
            {lead ? <p className="mt-1 text-sm text-muted-foreground">{lead}</p> : null}
          </div>
          <div className="surface-primary space-y-5 rounded-xl border border-border-strong p-5">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
