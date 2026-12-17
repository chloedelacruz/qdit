import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { loginPath, safeNextPath } from "@/lib/auth/next-path";
import { invitePath, isInviteToken, withoutInviteToken } from "./link";
import { newInviteToken } from "./token";

describe("newInviteToken", () => {
  it("makes a token the link accepts, and the hash the database will compute for it", () => {
    const { token, hash } = newInviteToken();
    expect(isInviteToken(token)).toBe(true);
    // What accept_project_invite() does: encode(sha256(convert_to(token, 'UTF8')), 'hex').
    expect(hash).toBe(createHash("sha256").update(token, "utf8").digest("hex"));
  });

  it("never repeats one", () => {
    const tokens = new Set(Array.from({ length: 100 }, () => newInviteToken().token));
    expect(tokens.size).toBe(100);
  });
});

describe("invitePath", () => {
  it("survives the trip through sign-in", () => {
    const path = invitePath(newInviteToken().token);
    const next = new URL(loginPath(path), "https://qdit.app").searchParams.get("next");
    expect(safeNextPath(next)).toBe(path);
  });
});

describe("isInviteToken", () => {
  it.each(["", "short", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}/`, `${"a".repeat(42)}é`])(
    "refuses %j",
    (value) => expect(isInviteToken(value)).toBe(false),
  );
});

describe("withoutInviteToken", () => {
  it("takes the token out of the invite page and out of the way there", () => {
    const { token } = newInviteToken();
    const seen = [
      `https://qdit.app${invitePath(token)}`,
      `https://qdit.app${invitePath(token)}?utm=x#top`,
      `https://qdit.app${loginPath(invitePath(token))}`,
    ].map(withoutInviteToken);
    expect(seen).toEqual([
      "https://qdit.app/invite/[token]",
      "https://qdit.app/invite/[token]?utm=x#top",
      "https://qdit.app/login?next=%2Finvite%2F[token]",
    ]);
  });

  it("leaves every other address alone", () => {
    const url = "https://qdit.app/projects/invite-team/board?q=invite";
    expect(withoutInviteToken(url)).toBe(url);
  });
});
