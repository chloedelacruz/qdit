/**
 * The address of an invite. Shared by the server, which makes links, and the
 * browser, which must keep them out of analytics.
 *
 * The token in it is a key to the project: whoever opens the link can join.
 */

/** 32 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function isInviteToken(value: string): boolean {
  return TOKEN.test(value);
}

export function invitePath(token: string): string {
  return `/invite/${token}`;
}

/**
 * A URL as analytics may see it. The token shows up in the invite page's own
 * path and, percent-encoded, in the `next` of /login and /register on the way
 * there.
 */
export function withoutInviteToken(url: string): string {
  return url.replace(/((?:\/|%2F)invite(?:\/|%2F))[^/?&#%]+/gi, "$1[token]");
}
