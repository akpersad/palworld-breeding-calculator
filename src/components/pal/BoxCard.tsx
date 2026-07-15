"use client";

import type { Pal } from "@/lib/data";
import { useBox } from "@/lib/box";
import { GenderToggle } from "@/components/ui";

/** Own-this-pal card on the info pages: toggle the genders in your box. */
export function BoxCard({ pal }: { pal: Pal }) {
  const box = useBox();
  const owned = box[pal.internal];
  const label = !owned
    ? "Not in your box"
    : owned.m && owned.f
      ? "In your box: both genders"
      : owned.m
        ? "In your box: male"
        : "In your box: female";

  return (
    <section className="rise-in-late">
      <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Your box</h2>
      <div className="rounded-(--radius-card) bg-surface border border-line p-3 pl-4 flex items-center gap-3">
        <p className="flex-1 min-w-0 text-sm" aria-live="polite">
          {label}
        </p>
        <div className="flex gap-1.5 shrink-0">
          <GenderToggle pal={pal} gender="MALE" on={owned?.m ?? false} />
          <GenderToggle pal={pal} gender="FEMALE" on={owned?.f ?? false} />
        </div>
      </div>
    </section>
  );
}
