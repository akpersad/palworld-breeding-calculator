import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, verifySessionToken } from "@/lib/auth";
import { settingsKey, serverStore } from "@/lib/server-store";
import { sanitizeSettings, type SettingsRecord } from "@/lib/settings-shared";

/**
 * Cross-device settings sync, one record per account. Mirrors /api/box:
 * the route re-verifies the session cookie itself, conflicts resolve
 * last-write-wins by updatedAt, and with no store configured the client
 * quietly stays local-only.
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
    record: await store.get<SettingsRecord>(settingsKey(user)),
  });
}

export async function PUT(request: NextRequest) {
  const store = serverStore();
  if (!store) return NextResponse.json({ enabled: false });
  const user = await sessionUser(request);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | (Partial<SettingsRecord> & { user?: string })
    | null;
  if (!body || typeof body.updatedAt !== "number" || !Number.isFinite(body.updatedAt)) {
    return NextResponse.json({ error: "bad record" }, { status: 400 });
  }
  // Same account-mismatch refusal as /api/box: a stale tab from before a
  // re-login must not write its settings over another account's.
  if (process.env.AUTH_SECRET && body.user !== user) {
    return NextResponse.json({ error: "user mismatch" }, { status: 409 });
  }
  const incoming: SettingsRecord = { data: sanitizeSettings(body.data), updatedAt: body.updatedAt };

  const key = settingsKey(user);
  const current = await store.get<SettingsRecord>(key);
  if (current && current.updatedAt > incoming.updatedAt) {
    return NextResponse.json({ enabled: true, user, record: current });
  }
  await store.set(key, incoming);
  return NextResponse.json({ enabled: true, user, record: incoming });
}
