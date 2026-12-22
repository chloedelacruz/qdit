import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { signInFailure } from "./sign-in-error";

describe("signInFailure", () => {
  it("never shows the library's text when the service is down", () => {
    for (const status of [0, 503]) {
      const failure = signInFailure(new AuthRetryableFetchError("{}", status));
      expect(failure.message).toMatch(/can't reach the sign-in service/);
      expect(failure.unexpected).toBe(true);
    }
  });

  it("says the same thing for an unknown user and a wrong password", () => {
    expect(
      signInFailure(new AuthApiError("Invalid login credentials", 400, "invalid_credentials")),
    ).toEqual({ message: "That email and password don't match.", unexpected: false });
  });

  it("asks someone who is rate limited to wait", () => {
    expect(signInFailure(new AuthApiError("x", 429, "over_request_rate_limit")).message).toMatch(
      /^Too many attempts/,
    );
  });

  it("hides anything else behind a plain sentence and marks it for the log", () => {
    expect(signInFailure(new AuthApiError("internal detail", 400, "user_banned"))).toEqual({
      message: "Could not sign you in. Try again.",
      unexpected: true,
    });
  });
});
