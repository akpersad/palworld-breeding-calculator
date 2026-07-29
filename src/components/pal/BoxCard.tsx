"use client";

import { useState } from "react";
import type { Pal } from "@/lib/data";
import { ownedGenders, useBox } from "@/lib/box";
import { useTraitState } from "@/lib/trait-store";
import { GenderToggle } from "@/components/ui";
import { CopySheet } from "@/components/CopySheet";

/** Own-this-pal card on the info pages: toggle genders, manage the copies. */
export function BoxCard({ pal }: { pal: Pal }) {
  const box = useBox();
  const { desired } = useTraitState();
  const [editing, setEditing] = useState(false);
  const copies = box[pal.internal];
  const owned = ownedGenders(copies);
  const m = copies?.filter((c) => c.g === "m").length ?? 0;
  const f = copies?.filter((c) => c.g === "f").length ?? 0;
  const label =
    m + f === 0
      ? "Not in your box"
      : `In your box: ${[m > 0 ? `${m} male${m === 1 ? "" : "s"}` : "", f > 0 ? `${f} female${f === 1 ? "" : "s"}` : ""]
          .filter(Boolean)
          .join(", ")}`;

  return (
    <section className="rise-in-late">
      <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Your box</h2>
      <div className="rounded-(--radius-card) bg-surface border border-line p-3 pl-4 flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <p className="flex-1 min-w-0 text-sm" aria-live="polite">
            {label}
          </p>
          <div className="flex gap-1.5 shrink-0">
            <GenderToggle pal={pal} gender="MALE" on={owned.m} />
            <GenderToggle pal={pal} gender="FEMALE" on={owned.f} />
          </div>
        </div>
        <button
          onClick={() => setEditing(true)}
          className="pressable self-start text-xs font-semibold text-accent border border-line rounded-full px-2.5 py-1"
        >
          Copies &amp; passives
        </button>
      </div>
      <CopySheet pal={editing ? pal : null} desired={desired} onClose={() => setEditing(false)} />
    </section>
  );
}
