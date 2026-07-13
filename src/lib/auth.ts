export const AUTH_COOKIE = "hatchery_key";

/**
 * The cookie stores a hash of the password, not the password itself, so a
 * leaked cookie value can't be reused as the password elsewhere. Gate is
 * disabled entirely when APP_PASSWORD is unset (local dev).
 */
export async function expectedToken(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`hatchery:v1:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
