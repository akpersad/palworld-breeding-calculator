import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, verifySessionToken } from "@/lib/auth";
import { boxKey, serverStore } from "@/lib/server-store";
import { sanitizeBox, type BoxRecord } from "@/lib/box-shared";

/**
 * Cross-device box sync, one record per account. The route re-verifies the
 * session cookie itself (rather than trusting the proxy) because the cookie
 * is what names which box to touch. Conflicts resolve last-write-wins by
 * updatedAt. With no store configured the route reports {enabled:false} and
 * the client quietly stays local-only.
 */

/** The session's username, "dev" when the gate is off, or null → 401. */
async function sessionUser(request: NextRequest): Promise<string | null> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return "dev"; // gate disabled: single local user
  const token = request.cookies.get(AUTH_COOKIE)?.value;
  return token ? verifySessionToken(token, secret) : null;
}

export async function GET(request: NextRequest) {
  const store = serverStore();
  if (!store) return NextResponse.json({ enabled: false });
  const user = await sessionUser(request);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({
    enabled: true,
    user,
    record: await store.get<BoxRecord>(boxKey(user)),
  });
}

export async function PUT(request: NextRequest) {
  const store = serverStore();
  if (!store) return NextResponse.json({ enabled: false });
  const user = await sessionUser(request);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | (Partial<BoxRecord> & { user?: string })
    | null;
  if (!body || typeof body.updatedAt !== "number" || !Number.isFinite(body.updatedAt)) {
    return NextResponse.json({ error: "bad record" }, { status: 400 });
  }
  // The client stamps pushes with the account its local cache belongs to. A
  // mismatch means this device's data is someone else's box (e.g. a stale tab
  // from before a re-login); refuse rather than cross-pollinate accounts.
  if (process.env.AUTH_SECRET && body.user !== user) {
    return NextResponse.json({ error: "user mismatch" }, { status: 409 });
  }
  const incoming: BoxRecord = { data: sanitizeBox(body.data), updatedAt: body.updatedAt };

  const key = boxKey(user);
  const current = await store.get<BoxRecord>(key);
  if (current && current.updatedAt > incoming.updatedAt) {
    // Stale writer (e.g. a device that was offline): keep the newer record
    // and hand it back so the client adopts it.
    return NextResponse.json({ enabled: true, user, record: current });
  }
  await store.set(key, incoming);
  return NextResponse.json({ enabled: true, user, record: incoming });
}
