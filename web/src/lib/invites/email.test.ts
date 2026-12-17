import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inviteMessage, sendInviteEmail, type InviteEmail } from "./email";

const INVITE: InviteEmail = {
  to: "ada@example.com",
  link: "https://qdit.app/invite/abc",
  projectName: "Weaver co-op",
  inviterName: "Maria",
  role: "member",
};

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("INVITE_EMAIL_FROM", "qdit <invites@qdit.app>");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const answering = (status: number, body = "{}") =>
  vi.fn<typeof fetch>(async () => new Response(body, { status }));

describe("sendInviteEmail", () => {
  it("hands the message to the mail service", async () => {
    const request = answering(200);
    await expect(sendInviteEmail(INVITE, "key-1", request)).resolves.toBe("sent");

    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer re_test");
    expect(new Headers(init?.headers).get("idempotency-key")).toBe("key-1");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      from: "qdit <invites@qdit.app>",
      to: ["ada@example.com"],
      subject: "Maria invited you to Weaver co-op on qdit",
    });
  });

  it.each(["RESEND_API_KEY", "INVITE_EMAIL_FROM"])("sends nothing while %s is not set", async (name) => {
    vi.stubEnv(name, "");
    const request = answering(200);
    await expect(sendInviteEmail(INVITE, "key-1", request)).resolves.toBe("off");
    expect(request).not.toHaveBeenCalled();
  });

  it("says when it failed, and keeps the address and the link out of the log", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const refusing = answering(422, '{"message":"ada@example.com is not allowed"}');
    await expect(sendInviteEmail(INVITE, "key-1", refusing)).resolves.toBe("failed");
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed for https://qdit.app/invite/abc");
    });
    await expect(sendInviteEmail(INVITE, "key-1", down)).resolves.toBe("failed");
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/ada@|invite\/abc/);
  });
});

describe("inviteMessage", () => {
  it("says who, what, as what, and how", () => {
    const { text, html } = inviteMessage(INVITE);
    for (const part of ["Maria", "Weaver co-op", "Member", INVITE.link, "14 days"]) {
      expect(text).toContain(part);
      expect(html).toContain(part);
    }
  });

  it("gives names no way to add markup, lines or links", () => {
    const { subject, html } = inviteMessage({
      ...INVITE,
      projectName: 'Prize <a href="https://evil.example">claim</a>',
      inviterName: "Eve\r\nBcc: all@example.com",
    });
    expect(html).not.toContain("<a href=\"https://evil");
    expect(html).not.toContain("evil.example");
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it("cuts a very long name, and names nobody when there is no name", () => {
    const { subject } = inviteMessage({ ...INVITE, projectName: "x".repeat(500), inviterName: "  " });
    expect(subject.length).toBeLessThan(150);
    expect(subject).toMatch(/^Someone invited you/);
  });
});
