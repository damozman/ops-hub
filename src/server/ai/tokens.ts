import "server-only";
import { createHmac, randomBytes } from "node:crypto";

// Worker tokens: shown once, stored only as a peppered HMAC (the pepper never leaves the server).

export function newWorkerToken(): string {
  return `ohw_${randomBytes(32).toString("base64url")}`;
}

export function hashWorkerToken(token: string, pepper: string): string {
  return createHmac("sha256", pepper).update(token).digest("hex");
}

/** "Bearer ohw_..." -> the token, or null. */
export function bearerToken(header: string | null): string | null {
  const m = /^Bearer (ohw_[A-Za-z0-9_-]{20,100})$/.exec(header ?? "");
  return m ? m[1] : null;
}
