import { NextResponse, type NextRequest } from "next/server";
import { Redis } from "@upstash/redis";
import { sanitizeBox, type BoxRecord } from "@/lib/box-shared";

/**
 * Cross-device box sync. One record for one user; the proxy's password
 * cookie is the auth. Conflicts resolve last-write-wins by updatedAt.
 * With no store configured the route reports {enabled:false} and the
 * client quietly stays local-only.
 */
const REDIS_KEY = "hatchery:box";

// In-memory store: all of dev/test sync lands here, never in real Redis.
let memoryRecord: BoxRecord | null = null;

function store(): { get(): Promise<BoxRecord | null>; set(r: BoxRecord): Promise<void> } | null {
  // GUARD: dev servers load .env.local, which carries PRODUCTION credentials,
  // and a test session once wiped the real box through this route (see
  // AGENTS.md). Dev therefore always uses the in-memory store. BOX_STORE=kv
  // is the deliberate opt-in for testing real sync from dev; BOX_STORE=memory
  // forces memory in any environment.
  const mode = process.env.BOX_STORE;
  if (mode === "memory" || (process.env.NODE_ENV === "development" && mode !== "kv")) {
    return {
      get: async () => memoryRecord,
      set: async (r) => {
        memoryRecord = r;
      },
    };
  }
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (url && token) {
    const redis = new Redis({ url, token });
    return {
      get: async () => (await redis.get<BoxRecord>(REDIS_KEY)) ?? null,
      set: async (r) => {
        await redis.set(REDIS_KEY, r);
      },
    };
  }
  return null;
}

export async function GET() {
  const s = store();
  if (!s) return NextResponse.json({ enabled: false });
  return NextResponse.json({ enabled: true, record: await s.get() });
}

export async function PUT(request: NextRequest) {
  const s = store();
  if (!s) return NextResponse.json({ enabled: false });

  const body = (await request.json().catch(() => null)) as Partial<BoxRecord> | null;
  if (!body || typeof body.updatedAt !== "number" || !Number.isFinite(body.updatedAt)) {
    return NextResponse.json({ error: "bad record" }, { status: 400 });
  }
  const incoming: BoxRecord = { data: sanitizeBox(body.data), updatedAt: body.updatedAt };

  const current = await s.get();
  if (current && current.updatedAt > incoming.updatedAt) {
    // Stale writer (e.g. a device that was offline): keep the newer record
    // and hand it back so the client adopts it.
    return NextResponse.json({ enabled: true, record: current });
  }
  await s.set(incoming);
  return NextResponse.json({ enabled: true, record: incoming });
}
