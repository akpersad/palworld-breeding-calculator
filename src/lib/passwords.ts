import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Password hashing for account records. node:crypto scrypt, so this module is
 * only imported by route handlers (Node runtime), never by the proxy. Stored
 * format is `s1$<salt hex>$<hash hex>`; the version prefix leaves room to
 * change parameters without invalidating existing accounts.
 */

const KEY_LEN = 32;

function scryptHex(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LEN, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptHex(password, salt);
  return `s1$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "s1") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length !== 16 || expected.length !== KEY_LEN) return false;
  const actual = await scryptHex(password, salt);
  return timingSafeEqual(actual, expected);
}
