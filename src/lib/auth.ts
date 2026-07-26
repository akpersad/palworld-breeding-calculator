export const AUTH_COOKIE = "hatchery_session";

/**
 * Sessions are stateless: the cookie is `v1.<username>.<hmac>` where the HMAC
 * is keyed by AUTH_SECRET. The proxy can verify it with one hash and no Redis
 * round trip, and a leaked cookie can't be edited into another user's session
 * without the secret. Rotating AUTH_SECRET logs everyone out. The gate is
 * disabled entirely when AUTH_SECRET is unset (local dev).
 */

/** 2-20 chars, lowercase letter/digit first, then letters/digits/_/-. Keeps
 * usernames safe to embed in Redis keys and the dot-delimited cookie. */
export const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,19}$/;

export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const username = raw.trim().toLowerCase();
  return USERNAME_RE.test(username) ? username : null;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function signSessionToken(username: string, secret: string): Promise<string> {
  return `v1.${username}.${await hmacHex(secret, `hatchery:session:v1:${username}`)}`;
}

/** Returns the username the token vouches for, or null if it doesn't verify. */
export async function verifySessionToken(
  token: string,
  secret: string
): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const username = parts[1];
  if (!USERNAME_RE.test(username)) return null;
  const expected = await hmacHex(secret, `hatchery:session:v1:${username}`);
  return parts[2] === expected ? username : null;
}

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
} as const;
