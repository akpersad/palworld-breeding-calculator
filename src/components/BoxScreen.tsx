"use client";

import { useMemo, useRef, useState } from "react";
import { PALS, type Pal } from "@/lib/data";
import { clearBox, exportBox, getBox, importBox, ownedCount, useBox, useSessionUser } from "@/lib/box";
import { GenderToggle, PalIcon, PalLink, PalName, SearchInput } from "./ui";

const COLLAPSE_KEY = "hatchery.box.collapsed";

export function BoxScreen({ active }: { active: boolean }) {
  const box = useBox();
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== "undefined" && window.localStorage.getItem(COLLAPSE_KEY) === "1"
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const sessionUser = useSessionUser();

  // Which pals sit in the "In your box" section. Snapshotted on tab entry so
  // toggling a gender doesn't yank the row out from under the user's thumb;
  // rows re-sort the next time they come back to this tab. Null until first
  // visit, which also keeps the hydration render in sync with the server HTML.
  const [snap, setSnap] = useState<ReadonlySet<string> | null>(null);
  const [prevActive, setPrevActive] = useState(false);
  if (active !== prevActive) {
    setPrevActive(active);
    if (active) setSnap(new Set(Object.keys(box)));
  }

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
    } catch {
      // storage blocked: state still works for this session
    }
  };

  const count = ownedCount(box);

  const { ownedPals, rest } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (p: Pal) => !q || p.name.toLowerCase().includes(q);
    const inBoxSection = (p: Pal) => (snap ? snap.has(p.internal) : Boolean(box[p.internal]));
    const ownedPals = PALS.filter((p) => inBoxSection(p) && match(p));
    const rest = PALS.filter((p) => !inBoxSection(p) && !p.dup && match(p));
    return { ownedPals, rest };
  }, [box, snap, query]);

  // Searching means hunting for a row, so a collapsed box section still opens.
  const showOwnedRows = !collapsed || query.trim() !== "";

  const flashTimer = useRef<number | null>(null);
  const flash = (msg: string) => {
    setNotice(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setNotice(null), 2500);
  };

  const onExport = async () => {
    const json = exportBox();
    try {
      await navigator.clipboard.writeText(json);
      flash("Box copied to clipboard as JSON.");
    } catch {
      // clipboard blocked: download instead
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "hatchery-box.json";
      link.click();
      URL.revokeObjectURL(url);
      flash("Box downloaded as hatchery-box.json.");
    }
  };

  const onImportText = (text: string, noPalsMsg: string) => {
    try {
      const n = importBox(text);
      setSnap(new Set(Object.keys(getBox())));
      flash(`Imported ${n} ${n === 1 ? "pal" : "pals"}.`);
    } catch {
      flash(noPalsMsg);
    }
  };

  const onImportFile = async (file: File) => {
    let text = "";
    try {
      text = await file.text();
    } catch {
      flash("Couldn't read that file. Try exporting it again.");
      return;
    }
    onImportText(text, "No pals found in that file. It should be a Hatchery box export.");
  };

  const onSignOut = async () => {
    try {
      const res = await fetch("/api/logout", { method: "POST" });
      if (!res.ok) throw new Error();
      window.location.assign("/login");
    } catch {
      flash("Couldn't sign out. Check your connection.");
    }
  };

  const onImportClipboard = async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      flash("Couldn't read the clipboard. Try Import file instead.");
      return;
    }
    onImportText(text, "No pals found on the clipboard. Copy a Hatchery box export first.");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <SearchInput value={query} onChange={setQuery} className="flex-1" />
        <span className="tnum text-sm text-ink-muted shrink-0 px-1" aria-live="polite">
          {count} owned
        </span>
      </div>

      {notice && (
        <p role="status" className="rise-in px-4 py-3 rounded-(--radius-row) bg-accent-soft text-sm font-medium text-accent">
          {notice}
        </p>
      )}

      {ownedPals.length > 0 && (
        <section>
          <button
            onClick={toggleCollapsed}
            aria-expanded={showOwnedRows}
            className="pressable w-full flex items-center gap-1.5 px-1 mb-1.5 min-h-8 text-sm font-semibold text-ink-muted"
          >
            <h2>In your box ({ownedPals.length})</h2>
            <svg
              viewBox="0 0 24 24"
              className={`w-4 h-4 transition-transform ${showOwnedRows ? "" : "-rotate-90"}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {showOwnedRows && (
            <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
              {ownedPals.map((p) => (
                <OwnRow key={p.internal} pal={p} owned={box[p.internal]} />
              ))}
            </ul>
          )}
        </section>
      )}

      {count === 0 && !query && (
        <p className="px-1 text-sm text-ink-muted">
          Tap ♂ or ♀ on a pal to mark what you own. Everything is saved automatically.
        </p>
      )}

      <section>
        {rest.length > 0 && (
          <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">
            {query ? "Matches" : "All pals"}
          </h2>
        )}
        {ownedPals.length === 0 && rest.length === 0 && (
          <p className="px-4 py-6 text-center text-ink-muted rounded-(--radius-card) bg-surface border border-line">
            No pal matches “{query}”. Check the spelling.
          </p>
        )}
        {rest.length > 0 && (
          <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
            {rest.map((p) => (
              <OwnRow key={p.internal} pal={p} owned={box[p.internal]} />
            ))}
          </ul>
        )}
      </section>

      <section className="mt-2 mb-1 flex flex-col gap-2">
        <div className="flex gap-2">
          <button
            onClick={onExport}
            className="pressable flex-1 h-11 rounded-(--radius-row) border border-line bg-surface font-medium"
          >
            Export
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="pressable flex-1 h-11 rounded-(--radius-row) border border-line bg-surface font-medium"
          >
            Import file
          </button>
        </div>
        <button
          onClick={onImportClipboard}
          className="pressable h-11 rounded-(--radius-row) border border-line bg-surface font-medium"
        >
          Import from clipboard
        </button>
        {!confirmClear ? (
          <button
            onClick={() => setConfirmClear(true)}
            disabled={count === 0}
            className="pressable h-11 rounded-(--radius-row) text-danger font-medium disabled:opacity-40"
          >
            Clear box
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              onClick={() => setConfirmClear(false)}
              className="pressable flex-1 h-11 rounded-(--radius-row) border border-line bg-surface font-medium"
            >
              Keep it
            </button>
            <button
              onClick={() => {
                clearBox();
                setSnap(new Set());
                setConfirmClear(false);
                flash("Box cleared.");
              }}
              className="pressable flex-1 h-11 rounded-(--radius-row) bg-danger text-white font-medium"
            >
              Clear {count} {count === 1 ? "pal" : "pals"}
            </button>
          </div>
        )}
        {sessionUser && (
          <div className="flex items-center justify-between px-1">
            <span className="text-sm text-ink-muted">Signed in as {sessionUser}</span>
            <button
              onClick={onSignOut}
              className="pressable h-11 px-3 rounded-(--radius-row) text-sm font-medium text-ink-muted"
            >
              Sign out
            </button>
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportFile(f);
            e.target.value = "";
          }}
        />
      </section>
    </div>
  );
}

function OwnRow({ pal, owned }: { pal: Pal; owned: { m: boolean; f: boolean } | undefined }) {
  return (
    <li className="flex items-center gap-3 p-2.5 pl-3 not-first:border-t not-first:border-line">
      <PalLink pal={pal} className="flex items-center gap-3 min-w-0 flex-1">
        <PalIcon pal={pal} size={40} />
        <PalName pal={pal} />
      </PalLink>
      <div className="ml-auto flex gap-1.5 shrink-0">
        <GenderToggle pal={pal} gender="MALE" on={owned?.m ?? false} />
        <GenderToggle pal={pal} gender="FEMALE" on={owned?.f ?? false} />
      </div>
    </li>
  );
}
