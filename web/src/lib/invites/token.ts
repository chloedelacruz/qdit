import "server-only";

import { createHash, randomBytes } from "node:crypto";

/**
 * The secret in an invite link, and the hash that is stored.
 *
 * Only the hash goes to the database, so the link exists in two places: the
 * email, and the dialog the admin sees once. 256 random bits, so a plain
 * SHA-256 is enough; there is nothing to guess.
 */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token, "utf8").digest("hex") };
}
