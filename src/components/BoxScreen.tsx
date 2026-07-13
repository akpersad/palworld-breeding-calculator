"use client";

import { useMemo, useRef, useState } from "react";
import { PALS, type Gender, type Pal } from "@/lib/data";
import { clearBox, exportBox, importBox, ownedCount, toggleOwned, useBox } from "@/lib/box";
import { GenderMark, PalIcon, PalName } from "./ui";

export function BoxScreen() {
  const box = useBox();
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const count = ownedCount(box);

  const { ownedPals, rest } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (p: Pal) => !q || p.name.toLowerCase().includes(q);
    const ownedPals = PALS.filter((p) => box[p.internal] && match(p));
    const rest = PALS.filter((p) => !box[p.internal] && !p.dup && match(p));
    return { ownedPals, rest };
  }, [box, query]);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2500);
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

  const onImportFile = async (file: File) => {
    try {
      const n = importBox(await file.text());
      flash(`Imported ${n} ${n === 1 ? "pal" : "pals"}.`);
    } catch {
      flash("That file isn't a Hatchery box export.");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search pals"
          aria-label="Search pals"
          className="flex-1 h-11 px-3 rounded-(--radius-row) bg-surface border border-line placeholder:text-ink-muted"
        />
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
          <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">In your box</h2>
          <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
            {ownedPals.map((p) => (
              <OwnRow key={p.internal} pal={p} owned={box[p.internal]} />
            ))}
          </ul>
        </section>
      )}

      {count === 0 && !query && (
        <p className="px-1 text-sm text-ink-muted">
          Tap ♂ or ♀ on a pal to mark what you own. Everything is saved on this device only.
        </p>
      )}

      <section>
        <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">
          {query ? "Matches" : "All pals"}
        </h2>
        {ownedPals.length === 0 && rest.length === 0 && (
          <p className="px-4 py-6 text-center text-ink-muted rounded-(--radius-card) bg-surface border border-line">
            No pal matches “{query}”. Check the spelling.
          </p>
        )}
        {rest.length > 0 && (
          <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
            {rest.map((p) => (
              <OwnRow key={p.internal} pal={p} owned={undefined} />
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
            Import
          </button>
        </div>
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
                setConfirmClear(false);
                flash("Box cleared.");
              }}
              className="pressable flex-1 h-11 rounded-(--radius-row) bg-danger text-white font-medium"
            >
              Clear {count} {count === 1 ? "pal" : "pals"}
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
      <PalIcon pal={pal} size={40} />
      <PalName pal={pal} />
      <div className="ml-auto flex gap-1.5 shrink-0">
        <GenderToggle pal={pal} gender="MALE" on={owned?.m ?? false} />
        <GenderToggle pal={pal} gender="FEMALE" on={owned?.f ?? false} />
      </div>
    </li>
  );
}

function GenderToggle({ pal, gender, on }: { pal: Pal; gender: Gender; on: boolean }) {
  const male = gender === "MALE";
  return (
    <button
      aria-pressed={on}
      aria-label={`${male ? "Male" : "Female"} ${pal.name}`}
      onClick={() => toggleOwned(pal.internal, gender)}
      className={`pressable w-11 h-11 rounded-full text-[17px] font-semibold border ${
        on
          ? male
            ? "bg-male-soft text-male border-male"
            : "bg-female-soft text-female border-female"
          : "bg-transparent text-ink-muted border-line"
      }`}
    >
      {male ? "♂" : "♀"}
    </button>
  );
}
