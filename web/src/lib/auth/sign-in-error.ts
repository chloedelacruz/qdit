export type SignInFailure = { message: string; unexpected: boolean };

/**
 * What a person reads when an email sign-in fails.
 *
 * Fixed sentences, never the library's own text: for a 5xx, auth-js stringifies
 * the Response itself, so its message is "{}". Unknown user and wrong password
 * share one sentence, because telling them apart is account enumeration.
 */
export function signInFailure(error: { name?: string; status?: number; code?: string }): SignInFailure {
  if (error.code === "invalid_credentials") {
    return { message: "That email and password don't match.", unexpected: false };
  }
  if (error.status === 429) {
    return { message: "Too many attempts. Wait a minute, then try again.", unexpected: false };
  }
  if (
    error.name === "AuthRetryableFetchError" ||
    error.status === 0 ||
    (error.status ?? 0) >= 500
  ) {
    return {
      message: "qdit can't reach the sign-in service. Try again in a minute.",
      unexpected: true,
    };
  }
  return { message: "Could not sign you in. Try again.", unexpected: true };
}
