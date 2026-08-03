import { Redis } from "@upstash/redis";

/**
 * The single chokepoint for server-side persistence: user accounts and
 * per-user boxes. Returns null when no store is configured, which the
 * routes surface as {enabled:false} / auth unavailable.
 *
 * GUARD: dev servers load .env.local, which carries PRODUCTION credentials,
 * and a test session once wiped the real box through the sync route (see
 * AGENTS.md). Dev therefore always uses the in-memory store. BOX_STORE=kv is
 * the deliberate opt-in for testing real sync from dev; BOX_STORE=memory
 * forces memory in any environment.
 */

/** Account record: `hatchery:user:<username>`. */
export const userKey = (username: string) => `hatchery:user:${username}`;
/** Box record: `hatchery:box:<username>:default`. The trailing segment is the
 * box name, reserved for multiple worlds per user (ROADMAP 2.2). */
export const boxKey = (username: string) => `hatchery:box:${username}:default`;
/** App settings record (tab layout etc.): `hatchery:settings:<username>`. */
export const settingsKey = (username: string) => `hatchery:settings:${username}`;
/** Pinned plans with checklist progress: `hatchery:pins:<username>`. */
export const pinsKey = (username: string) => `hatchery:pins:${username}`;

export type UserRecord = { passwordHash: string; createdAt: number };

export type ServerStore = {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Write only if the key doesn't exist yet; false means it already did. */
  setIfAbsent(key: string, value: unknown): Promise<boolean>;
};

// In-memory store: all of dev/test persistence lands here, never in real Redis.
const memory = new Map<string, unknown>();

export function serverStore(): ServerStore | null {
  const mode = process.env.BOX_STORE;
  if (mode === "memory" || (process.env.NODE_ENV === "development" && mode !== "kv")) {
    return {
      get: async <T,>(key: string) => ((memory.get(key) as T | undefined) ?? null),
      set: async (key, value) => {
        memory.set(key, value);
      },
      setIfAbsent: async (key, value) => {
        if (memory.has(key)) return false;
        memory.set(key, value);
        return true;
      },
    };
  }
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (url && token) {
    const redis = new Redis({ url, token });
    return {
      get: async <T,>(key: string) => (await redis.get<T>(key)) ?? null,
      set: async (key, value) => {
        await redis.set(key, value);
      },
      setIfAbsent: async (key, value) => (await redis.set(key, value, { nx: true })) === "OK",
    };
  }
  return null;
}
