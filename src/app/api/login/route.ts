import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_COOKIE,
  SESSION_COOKIE_OPTIONS,
  normalizeUsername,
  signSessionToken,
} from "@/lib/auth";
import { verifyPassword } from "@/lib/passwords";
import { serverStore, userKey, type UserRecord } from "@/lib/server-store";

export async function POST(request: NextRequest) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return NextResponse.json({ ok: true }); // gate disabled

  const store = serverStore();
  if (!store) return NextResponse.json({ ok: false, error: "no store" }, { status: 503 });

  const body = (await request.json().catch(() => null)) as {
    username?: string;
    password?: string;
  } | null;
  const username = normalizeUsername(body?.username);
  // One generic 401 for every failure mode so responses don't reveal which
  // usernames exist.
  const rejected = NextResponse.json({ ok: false }, { status: 401 });
  if (!username || typeof body?.password !== "string" || !body.password) return rejected;

  const user = await store.get<UserRecord>(userKey(username));
  if (!user || !(await verifyPassword(body.password, user.passwordHash))) return rejected;

  const response = NextResponse.json({ ok: true, user: username });
  response.cookies.set(AUTH_COOKIE, await signSessionToken(username, secret), SESSION_COOKIE_OPTIONS);
  return response;
}
