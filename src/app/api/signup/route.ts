import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_COOKIE,
  SESSION_COOKIE_OPTIONS,
  normalizeUsername,
  signSessionToken,
} from "@/lib/auth";
import { hashPassword } from "@/lib/passwords";
import { serverStore, userKey, type UserRecord } from "@/lib/server-store";

/**
 * Invite-only signup: creating an account needs the shared INVITE_CODE, so
 * the endpoint can stay public without letting strangers fill the store.
 * Signup is off entirely when INVITE_CODE (or the auth gate) is unset.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.AUTH_SECRET;
  const inviteCode = process.env.INVITE_CODE;
  if (!secret || !inviteCode) {
    return NextResponse.json({ ok: false, error: "signup disabled" }, { status: 403 });
  }

  const store = serverStore();
  if (!store) return NextResponse.json({ ok: false, error: "no store" }, { status: 503 });

  const body = (await request.json().catch(() => null)) as {
    invite?: string;
    username?: string;
    password?: string;
  } | null;

  if (body?.invite !== inviteCode) {
    return NextResponse.json({ ok: false, error: "bad invite" }, { status: 403 });
  }
  const username = normalizeUsername(body?.username);
  if (!username) {
    return NextResponse.json({ ok: false, error: "bad username" }, { status: 400 });
  }
  if (typeof body?.password !== "string" || body.password.length < 8) {
    return NextResponse.json({ ok: false, error: "bad password" }, { status: 400 });
  }

  const record: UserRecord = {
    passwordHash: await hashPassword(body.password),
    createdAt: Date.now(),
  };
  if (!(await store.setIfAbsent(userKey(username), record))) {
    return NextResponse.json({ ok: false, error: "taken" }, { status: 409 });
  }

  const response = NextResponse.json({ ok: true, user: username });
  response.cookies.set(AUTH_COOKIE, await signSessionToken(username, secret), SESSION_COOKIE_OPTIONS);
  return response;
}
