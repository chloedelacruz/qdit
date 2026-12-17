import { describe, expect, it } from "vitest";

import { inviteStatus, inviteView } from "./view";

const OPEN = {
  state: "open",
  project_name: "Weaver co-op",
  role: "member",
  inviter_name: "Maria",
  expires_at: "2026-12-31T00:00:00Z",
};

describe("inviteView", () => {
  it("shows who invites you to what", () => {
    expect(inviteView(OPEN)).toEqual({
      kind: "open",
      projectName: "Weaver co-op",
      role: "member",
      inviterName: "Maria",
    });
    expect(inviteView({ ...OPEN, inviter_name: null })).toMatchObject({ kind: "open", inviterName: null });
  });

  it.each([
    ["accepted", /already used/],
    ["cancelled", /cancelled/],
    ["withdrawn", /no longer works/],
    ["expired", /expired/],
  ])("says why a link that is %s can't be used", (state, title) => {
    expect(inviteView({ ...OPEN, state })).toMatchObject({
      kind: "closed",
      title: expect.stringMatching(title) as string,
    });
  });

  it("says a link is no good when there is no such invite, or the answer makes no sense", () => {
    for (const data of [null, undefined, {}, { ...OPEN, state: "new" }, { ...OPEN, role: "owner" }])
      expect(inviteView(data)).toMatchObject({ kind: "closed", title: "This invite link doesn't work" });
  });
});

describe("inviteStatus", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const invite = { expires_at: "2026-12-31T00:00:00Z", invited_by: "maria" };

  it("is waiting until it runs out", () => {
    expect(inviteStatus(invite, new Set(["maria"]), now)).toBe("waiting");
    expect(inviteStatus({ ...invite, expires_at: "2026-12-17T12:00:00Z" }, new Set(["maria"]), now)).toBe("expired");
  });

  it("is dead once its sender may not invite, as the database has it", () => {
    expect(inviteStatus(invite, new Set(["ben"]), now)).toBe("sender-left");
    expect(inviteStatus({ ...invite, invited_by: null }, new Set(["maria"]), now)).toBe("sender-left");
  });
});
