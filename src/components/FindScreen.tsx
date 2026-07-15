"use client";

import { useEffect, useMemo, useState } from "react";
import { PALS, parentsOf, type Pal, type ParentPair } from "@/lib/data";
import { toOwnedMap, useBox } from "@/lib/box";
import { mismatchNeeds, pairStatus, type PairStatus } from "@/lib/planner";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker } from "./ui";

const GROUPS: { status: PairStatus; title: string }[] = [
  { status: "ready", title: "Ready now" },
  { status: "gender-mismatch", title: "Own both, wrong genders" },
  { status: "partial", title: "Own one parent" },
  { status: "missing", title: "Own neither" },
];

const MISSING_PREVIEW = 20;

// Keeps the target across client-side trips to pal pages (the screen unmounts
// while a pal page is open). Resets on a full reload.
const session: { target: Pal | null } = { target: null };

export function FindScreen() {
  const [target, setTarget] = useState<Pal | null>(() => session.target);
  useEffect(() => {
    session.target = target;
  }, [target]);
  const [picking, setPicking] = useState(false);
  const [showAllMissing, setShowAllMissing] = useState(false);
  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);

  const grouped = useMemo(() => {
    if (!target) return null;
    const groups = new Map<PairStatus, ParentPair[]>();
    for (const pair of parentsOf(target.idx)) {
      const s = pairStatus(pair.a, pair.b, owned, pair.requires);
      if (!groups.has(s)) groups.set(s, []);
      groups.get(s)!.push(pair);
    }
    return groups;
  }, [target, owned]);

  const selfOnly =
    target && grouped
      ? [...grouped.values()].flat().every((p) => p.a === target.idx && p.b === target.idx)
      : false;

  return (
    <div className="flex flex-col gap-3">
      <PickerButton
        pal={target}
        placeholder="Which pal do you want?"
        onClick={() => setPicking(true)}
      />

      {!target && (
        <EmptyState title="Every route to a pal">
          Pick a target and see all parent pairs that produce it, sorted by what your box can do
          right now.
        </EmptyState>
      )}

      {target && selfOnly && (
        <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4">
          <p className="text-ink">
            <span className="font-medium">{target.name}</span> only breeds with another{" "}
            {target.name}. Catch one first, then pair a male and a female.
          </p>
        </div>
      )}

      {target && grouped && !selfOnly && (
        <div className="rise-in flex flex-col gap-4">
          {GROUPS.map(({ status, title }) => {
            const pairs = grouped.get(status) ?? [];
            if (pairs.length === 0) return null;
            const collapsed = status === "missing" && !showAllMissing;
            const visible = collapsed ? pairs.slice(0, MISSING_PREVIEW) : pairs;
            return (
              <section key={status}>
                <h2 className="flex items-baseline gap-2 px-1 mb-1.5 text-sm font-semibold text-ink-muted">
                  {title}
                  <span className="tnum font-normal">{pairs.length}</span>
                </h2>
                <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
                  {visible.map((pair) => (
                    <PairRow
                      key={`${pair.a}-${pair.b}-${pair.requires?.aGender ?? ""}`}
                      pair={pair}
                      status={status}
                      owned={owned}
                    />
                  ))}
                  {collapsed && pairs.length > MISSING_PREVIEW && (
                    <li>
                      <button
                        onClick={() => setShowAllMissing(true)}
                        className="pressable w-full p-3 text-sm font-medium text-accent text-center"
                      >
                        Show all {pairs.length} pairs
                      </button>
                    </li>
                  )}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      <PalPicker
        open={picking}
        title="Target pal"
        onClose={() => setPicking(false)}
        onPick={(p) => {
          setTarget(p);
          setShowAllMissing(false);
        }}
      />
    </div>
  );
}

function PairRow({
  pair,
  status,
  owned,
}: {
  pair: ParentPair;
  status: PairStatus;
  owned: ReadonlyMap<number, 0 | 1 | 2 | 3>;
}) {
  const a = PALS[pair.a];
  const b = PALS[pair.b];
  const needs = status === "gender-mismatch" ? mismatchNeeds(pair.a, pair.b, owned) : [];
  return (
    <li className="p-3 not-first:border-t not-first:border-line">
      <div className="flex items-center gap-2.5 min-w-0">
        <PalLink pal={a} decorative>
          <PalIcon pal={a} size={36} />
        </PalLink>
        <span className="text-ink-muted shrink-0">×</span>
        <PalLink pal={b} decorative>
          <PalIcon pal={b} size={36} />
        </PalLink>
        <span className="min-w-0 flex flex-col text-sm leading-snug">
          <PalLink pal={a}>
            <PalName pal={a} />
          </PalLink>
          <PalLink pal={b}>
            <PalName pal={b} />
          </PalLink>
        </span>
        {status === "ready" && (
          <span className="ml-auto shrink-0 text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
            ready
          </span>
        )}
      </div>
      {pair.requires && (
        <p className="text-xs text-ink-muted mt-1.5 flex items-center gap-1 flex-wrap">
          only from
          <GenderMark gender={pair.requires.aGender} />
          {PALS[pair.requires.a].name} +
          <GenderMark gender={pair.requires.bGender} />
          {PALS[pair.requires.b].name}
        </p>
      )}
      {needs.length > 0 && (
        <p className="text-xs text-ink mt-1.5">
          {needs.map((n) => (
            <span key={`${n.idx}-${n.gender}`}>
              You need a {n.gender === "MALE" ? "male" : "female"} {PALS[n.idx].name}.{" "}
            </span>
          ))}
        </p>
      )}
    </li>
  );
}
