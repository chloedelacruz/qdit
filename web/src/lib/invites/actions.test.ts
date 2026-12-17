import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeDatabase } from "@/test/fake-supabase";

/**
 * The actions behind an invite: what each asks the database for, and what it
 * says when the database refuses. The rules themselves are tested where they
 * are, in supabase/tests/project_invites.test.sql.
 */
const ADMIN = { id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", email: "maria@example.com" };
const PROJECT = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const INVITE = "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f";
const TOKEN = "t".repeat(43);

const createClient = vi.fn();
const getUser = vi.fn<() => Promise<{ id: string; email: string } | null>>();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  getUser: () => getUser(),
}));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
class Redirect extends Error {}
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirect(to);
  },
}));
const sendInviteEmail = vi.fn();
vi.mock("./email", () => ({ sendInviteEmail: (...args: unknown[]) => sendInviteEmail(...args) }));

const { addProjectMemberByIdentifier } = await import("@/lib/actions");
const { acceptInvite, cancelInvite, resendInvite } = await import("./actions");

type Script = Parameters<typeof fakeDatabase>[0];
function database(script: Script) {
  const db = fakeDatabase(script);
  createClient.mockResolvedValue({ ...db.client, auth: { getUser: async () => ({ data: { user: ADMIN } }) } });
  return db;
}
const names = {
  projects: [{ data: { name: "Weaver co-op" }, error: null }],
  profiles: [{ data: { display_name: "Maria", username: "maria" }, error: null }],
};
const refused = (code: string, message = "raised") => ({ data: null, error: { code, message } });

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}
const add = (identifier: string, role = "viewer") =>
  addProjectMemberByIdentifier({}, form({ projectId: PROJECT, identifier, role }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://qdit.app");
  getUser.mockResolvedValue(ADMIN);
  sendInviteEmail.mockResolvedValue("sent");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("adding somebody by email", () => {
  it("opens an invite, emails it, and hands back the link", async () => {
    const db = database({ rpc: { create_project_invite: [{ data: INVITE, error: null }] }, from: names });

    const result = await add("new@example.com");

    expect(result).toMatchObject({ ok: true, invite: { email: "new@example.com", delivery: "sent" } });
    const token = /^https:\/\/qdit\.app\/invite\/([\w-]{43})$/.exec(result.invite!.link)![1];
    const hash = createHash("sha256").update(token).digest("hex");
    // The database gets the hash of the link's secret, and never the secret.
    expect(db.requests[0].args).toEqual({
      p_project_id: PROJECT,
      p_email: "new@example.com",
      p_role: "viewer",
      p_token_hash: hash,
    });
    expect(JSON.stringify(db.requests)).not.toContain(token);
    expect(sendInviteEmail).toHaveBeenCalledWith(
      {
        to: "new@example.com",
        link: result.invite!.link,
        projectName: "Weaver co-op",
        inviterName: "Maria",
        role: "viewer",
      },
      hash,
    );
    expect(revalidatePath).toHaveBeenCalled();
  });

  it.each(["off", "failed"])("still hands back the link when the email is %s", async (delivery) => {
    sendInviteEmail.mockResolvedValue(delivery);
    database({ rpc: { create_project_invite: [{ data: INVITE, error: null }] }, from: names });
    await expect(add("new@example.com")).resolves.toMatchObject({ ok: true, invite: { delivery } });
  });

  it.each([
    ["42501", { error: "You need admin rights on this project to invite people." }],
    ["23505", { fieldErrors: { identifier: expect.stringContaining("open invite") as string } }],
    ["22023", { fieldErrors: { identifier: "Enter a valid email address." } }],
    ["54000", { error: "raised" }],
  ])("sends nothing when the database refuses with %s", async (code, expected) => {
    database({ rpc: { create_project_invite: [refused(code)] } });
    await expect(add("new@example.com")).resolves.toEqual(expected);
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  it("keeps an unexpected database error out of the form", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    database({ rpc: { create_project_invite: [refused("XX000", "relation secret_table")] } });
    await expect(add("new@example.com")).resolves.toEqual({ error: "Could not send the invite. Try again." });
  });

  it("still adds a username at once", async () => {
    const db = database({ rpc: { add_project_member_by_username: [{ data: ADMIN.id, error: null }] } });
    await expect(add("ada")).resolves.toEqual({ ok: true });
    expect(db.requests.map((r) => r.name)).toEqual(["add_project_member_by_username"]);
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  it("points a username nobody has at the email invite", async () => {
    database({ rpc: { add_project_member_by_username: [refused("P0002")] } });
    await expect(add("nobody")).resolves.toEqual({
      fieldErrors: { identifier: expect.stringContaining("Invite them by email") as string },
    });
  });
});

describe("resendInvite", () => {
  it("makes a new link and emails it to the address on the invite", async () => {
    const row = { project_id: PROJECT, email: "new@example.com", role: "member" };
    const db = database({ rpc: { resend_project_invite: [{ data: row, error: null }] }, from: names });
    const result = await resendInvite(INVITE);
    expect(result).toMatchObject({ ok: true, invite: { email: "new@example.com" } });
    expect(db.requests[0].args).toMatchObject({ p_invite_id: INVITE });
    expect(sendInviteEmail).toHaveBeenCalledOnce();
  });

  it.each([
    ["P0002", /gone/],
    ["55000", /accepted or cancelled/],
    ["55P03", /Wait a minute/],
  ])("says what is wrong when the database refuses with %s", async (code, message) => {
    database({ rpc: { resend_project_invite: [refused(code)] } });
    expect((await resendInvite(INVITE)).error).toMatch(message);
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  it("doesn't ask the database about something that isn't an id", async () => {
    database({});
    expect((await resendInvite("1 or 1=1")).error).toMatch(/gone/);
    expect((await cancelInvite("1 or 1=1")).error).toMatch(/gone/);
  });
});

describe("cancelInvite", () => {
  it("cancels it", async () => {
    const db = database({ rpc: { cancel_project_invite: [{ data: null, error: null }] } });
    await expect(cancelInvite(INVITE)).resolves.toEqual({ ok: true });
    expect(db.requests[0].args).toEqual({ p_invite_id: INVITE });
  });

  it("says that somebody who accepted is already in", async () => {
    database({ rpc: { cancel_project_invite: [refused("55000")] } });
    expect((await cancelInvite(INVITE)).error).toMatch(/already accepted/);
  });
});

describe("acceptInvite", () => {
  const accept = (token = TOKEN) => acceptInvite({}, form({ token }));

  it("joins, then opens the project", async () => {
    const db = database({ rpc: { accept_project_invite: [{ data: "weaver-co-op", error: null }] } });
    await expect(accept()).rejects.toThrow(new Redirect("/projects/weaver-co-op"));
    expect(db.requests[0].args).toEqual({ p_token: TOKEN });
  });

  it("sends a signed-out visitor to sign in, and an unfinished account to finish, then back", async () => {
    getUser.mockResolvedValueOnce(null);
    await expect(accept()).rejects.toThrow(new Redirect(`/login?next=%2Finvite%2F${TOKEN}`));
    getUser.mockResolvedValueOnce({ id: ADMIN.id, email: "gabc@wallet.qdit.local" });
    await expect(accept()).rejects.toThrow(new Redirect(`/register?next=%2Finvite%2F${TOKEN}`));
    expect(createClient).not.toHaveBeenCalled();
  });

  it.each(["P0002", "55000"])("says the invite is over when the database refuses with %s", async (code) => {
    database({ rpc: { accept_project_invite: [refused(code)] } });
    await expect(accept()).resolves.toEqual({ error: "This invite no longer works. Ask for a new one." });
  });

  it("doesn't look up a link that was cut short", async () => {
    await expect(accept("abc")).resolves.toEqual({
      error: "This link is not complete. Open it again from the email.",
    });
    expect(createClient).not.toHaveBeenCalled();
  });
});
