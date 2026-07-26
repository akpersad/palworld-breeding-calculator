"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adoptSessionUser } from "@/lib/box";
import { USERNAME_RE } from "@/lib/auth";

const USERNAME_HINT =
  "Usernames are 2 to 20 characters: lowercase letters, numbers, dashes, underscores.";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const creating = mode === "signup";

  const switchMode = () => {
    setMode(creating ? "signin" : "signup");
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = username.trim().toLowerCase();
    if (!name || !password || (creating && !invite)) {
      setError("Fill in every field first.");
      return;
    }
    if (creating && !USERNAME_RE.test(name)) {
      setError(USERNAME_HINT);
      return;
    }
    if (creating && password.length < 8) {
      setError("Passwords need at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(creating ? "/api/signup" : "/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          creating ? { username: name, password, invite } : { username: name, password }
        ),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { user?: string } | null;
        // Ties the local box cache to this account before the app loads.
        if (json?.user) adoptSessionUser(json.user);
        router.replace("/");
        return;
      }
      setError(errorMessage(res.status, creating));
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex-1 flex flex-col items-center justify-center px-6 pb-[env(safe-area-inset-bottom)]">
      <div className="w-full max-w-sm">
        <h1 className="font-display text-[34px] leading-tight text-accent mb-1">Hatchery</h1>
        <p className="text-ink-muted mb-8">The best pals are homemade.</p>

        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          <label htmlFor="username" className="text-sm font-semibold">
            Username <span aria-hidden="true">*</span>
          </label>
          <input
            id="username"
            type="text"
            required
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="h-12 px-3 rounded-(--radius-row) bg-surface border border-line"
          />

          <label htmlFor="password" className="text-sm font-semibold">
            Password <span aria-hidden="true">*</span>
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete={creating ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
            className="h-12 px-3 rounded-(--radius-row) bg-surface border border-line"
          />

          {creating && (
            <>
              <label htmlFor="invite" className="text-sm font-semibold">
                Invite code <span aria-hidden="true">*</span>
              </label>
              <input
                id="invite"
                type="text"
                required
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
                className="h-12 px-3 rounded-(--radius-row) bg-surface border border-line"
              />
            </>
          )}

          {error && (
            <p id="login-error" role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="pressable h-12 mt-2 rounded-full bg-accent text-white font-medium disabled:opacity-60"
          >
            {busy ? "Checking…" : creating ? "Create account" : "Sign in"}
          </button>

          <button
            type="button"
            onClick={switchMode}
            className="pressable h-11 rounded-full text-sm font-medium text-accent"
          >
            {creating ? "Already have an account? Sign in" : "Got an invite code? Create account"}
          </button>
        </form>
      </div>
    </main>
  );
}

function errorMessage(status: number, creating: boolean): string {
  if (creating) {
    if (status === 403) return "That invite code isn't right.";
    if (status === 409) return "That username is taken. Pick another.";
    if (status === 400) return `That didn't work. ${USERNAME_HINT} Passwords need at least 8 characters.`;
    return "Couldn't create the account. Try again.";
  }
  if (status === 401) return "Wrong username or password, try again.";
  return "Couldn't sign in. Try again.";
}
