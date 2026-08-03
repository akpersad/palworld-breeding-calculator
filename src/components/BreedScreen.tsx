"use client";

import { useEffect, useState } from "react";
import { childrenOf, PALS, type Pal } from "@/lib/data";
import { toOwnedMap, useBox } from "@/lib/box";
import { eggNameOf, fmtDuration, hatchHours } from "@/lib/hatch";
import { useSettings } from "@/lib/settings";
import { mismatchNeeds, pairStatus } from "@/lib/planner";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker } from "./ui";

// Keeps the chosen parents across client-side trips to pal pages (the screen
// unmounts while a pal page is open). Resets on a full reload.
const session: { a: Pal | null; b: Pal | null } = { a: null, b: null };

export function BreedScreen() {
  const [a, setA] = useState<Pal | null>(() => session.a);
  const [b, setB] = useState<Pal | null>(() => session.b);
  useEffect(() => {
    session.a = a;
    session.b = b;
  }, [a, b]);
  const [picking, setPicking] = useState<"a" | "b" | null>(null);
  const box = useBox();
  const { eggHours } = useSettings();

  const results = a && b ? childrenOf(a.idx, b.idx) : [];
  const owned = toOwnedMap(box);
  const status = a && b ? pairStatus(a.idx, b.idx, owned) : null;
  const needs = a && b && status === "gender-mismatch" ? mismatchNeeds(a.idx, b.idx, owned) : [];

  return (
    <div className="flex flex-col gap-3">
      <PickerButton pal={a} placeholder="Choose the first parent" onClick={() => setPicking("a")} />
      <PickerButton pal={b} placeholder="Choose the second parent" onClick={() => setPicking("b")} />

      {!a && !b && (
        <EmptyState title="What hatches?">
          Pick two parents to see their offspring. Any two species, any order.
        </EmptyState>
      )}

      {a && b && (
        <div className="rise-in mt-2 rounded-(--radius-card) bg-surface border border-line overflow-hidden">
          {results.map((r) => {
            const child = PALS[r.child];
            return (
              <div
                key={`${r.child}-${r.requires?.aGender ?? ""}`}
                className="not-first:border-t not-first:border-line"
              >
                <PalLink pal={child} className="flex items-center gap-3 p-4 hover:bg-bg">
                  <PalIcon pal={child} size={56} />
                  <div className="min-w-0">
                    <PalName pal={child} />
                    {r.requires ? (
                      <p className="text-sm text-ink-muted mt-0.5 flex items-center gap-1.5 flex-wrap">
                        needs
                        <GenderMark gender={r.requires.aGender} />
                        {PALS[r.requires.a].name} and
                        <GenderMark gender={r.requires.bGender} />
                        {PALS[r.requires.b].name}
                      </p>
                    ) : (
                      <p className="text-sm text-ink-muted mt-0.5">
                        {a.name} × {b.name}
                      </p>
                    )}
                    <p className="tnum text-xs text-ink-muted mt-0.5">
                      {eggNameOf(child)} · {fmtDuration(hatchHours(child, eggHours) * 60)} to hatch
                    </p>
                  </div>
                </PalLink>
              </div>
            );
          })}

          {status === "ready" && (
            <p className="px-4 py-3 border-t border-line bg-accent-soft text-sm font-medium text-accent">
              Ready: your box has a compatible pair.
            </p>
          )}
          {status === "gender-mismatch" && (
            <p className="px-4 py-3 border-t border-line bg-warning-soft text-sm text-ink">
              You own both, but the genders don&apos;t pair.
              {needs.map((n) => (
                <span key={`${n.idx}-${n.gender}`} className="font-medium">
                  {" "}
                  You need a {n.gender === "MALE" ? "male" : "female"} {PALS[n.idx].name}.
                </span>
              ))}
            </p>
          )}
          {status === "partial" && (
            <p className="px-4 py-3 border-t border-line text-sm text-ink-muted">
              You own one of these parents. The Find tab lists other routes.
            </p>
          )}
        </div>
      )}

      <PalPicker
        open={picking !== null}
        title={picking === "a" ? "First parent" : "Second parent"}
        onClose={() => setPicking(null)}
        onPick={(p) => (picking === "a" ? setA(p) : setB(p))}
        hideDuplicates={false}
      />
    </div>
  );
}
