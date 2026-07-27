"use client";

import { useEffect, useRef, useState } from "react";
import { useSessionUser } from "@/lib/box";

/**
 * The header's account chip: the signed-in user's initial, opening a small
 * sheet with the username and sign out. Hidden entirely when no account is
 * signed in (gate off, e.g. local dev without env vars).
 */
export function AccountMenu() {
  const user = useSessionUser();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setError(false);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!user) return null;

  const signOut = async () => {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch("/api/logout", { method: "POST" });
      if (!res.ok) throw new Error();
      window.location.assign("/login");
    } catch {
      setBusy(false);
      setError(true);
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label={`Account: ${user}`}
        className="pressable w-8 h-8 rounded-full bg-accent-soft text-accent text-sm font-semibold leading-none"
      >
        {user[0].toUpperCase()}
      </button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === ref.current) setOpen(false); // backdrop tap
        }}
        className="m-0 mt-auto mx-auto w-full max-w-md rounded-t-(--radius-sheet) bg-surface-2 text-ink shadow-(--shadow-float) backdrop:bg-transparent"
      >
        <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col gap-3">
          <p className="px-1 text-sm text-ink-muted">
            Signed in as <span className="font-semibold text-ink">{user}</span>
          </p>
          {error && (
            <p role="alert" className="px-1 text-sm text-danger">
              Couldn&apos;t sign out. Check your connection.
            </p>
          )}
          <button
            onClick={signOut}
            disabled={busy}
            className="pressable h-11 rounded-(--radius-row) border border-line bg-surface font-medium text-danger disabled:opacity-60"
          >
            {busy ? "Signing out…" : "Sign out"}
          </button>
          <button
            onClick={() => setOpen(false)}
            className="pressable h-11 rounded-(--radius-row) border border-line bg-surface font-medium"
          >
            Cancel
          </button>
        </div>
      </dialog>
    </>
  );
}
