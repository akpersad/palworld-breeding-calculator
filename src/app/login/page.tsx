"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError("Enter the password first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        router.replace("/");
        return;
      }
      setError("Wrong password, try again.");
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
          <label htmlFor="password" className="text-sm font-semibold">
            Password <span aria-hidden="true">*</span>
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "password-error" : undefined}
            className="h-12 px-3 rounded-(--radius-row) bg-surface border border-line"
          />
          {error && (
            <p id="password-error" role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="pressable h-12 mt-2 rounded-full bg-accent text-white font-medium disabled:opacity-60"
          >
            {busy ? "Checking…" : "Enter"}
          </button>
        </form>
      </div>
    </main>
  );
}
