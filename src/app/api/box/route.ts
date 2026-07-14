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

// In-memory store so sync is testable locally without Redis (BOX_STORE=memory).
let memoryRecord: BoxRecord | null = null;

function store(): { get(): Promise<BoxRecord | null>; set(r: BoxRecord): Promise<void> } | null {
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
  if (process.env.BOX_STORE === "memory") {
    return {
      get: async () => memoryRecord,
      set: async (r) => {
        memoryRecord = r;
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
