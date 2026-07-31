"use client";

import { useEffect, useMemo, useState } from "react";
import { track } from "@/lib/analytics";
import { PALS, parentsOf, type Pal } from "@/lib/data";
import { ownedCount, toOwnedMap, useBox } from "@/lib/box";
import { M, F, planDepth, planEggs, planFor, type PlanMode, type StepEggs } from "@/lib/planner";
import { reconcilePlan } from "@/lib/plan-cache";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker } from "./ui";

const MODE_KEY = "hatchery.planmode.v1";

const fmtEggs = (eggs: number) => (eggs < 10 ? eggs.toFixed(1) : String(Math.round(eggs)));

/** "keep a male · ~1.2 eggs" for one step's gender needs and egg estimate. */
function eggLine(se: StepEggs): string {
  const eggs = `~${fmtEggs(se.eggs)} ${se.eggs < 1.05 ? "egg" : "eggs"}`;
  if (se.needs === M) return `keep a male · ${eggs}`;
  if (se.needs === F) return `keep a female · ${eggs}`;
  if (se.needs === (M | F)) return `keep one of each gender · ${eggs}`;
  return "any gender works · 1 egg";
}

const MODES: { id: PlanMode; label: string; blurb: string }[] = [
  {
    id: "steps",
    label: "Fewest steps",
    blurb: "The quickest chain: fewest eggs to hatch.",
  },
  {
    id: "generations",
    label: "Fewest generations",
    blurb: "Shortest bloodline, so traits from your box stay close to the target.",
  },
  {
    id: "rarity",
    label: "Rare route",
    blurb: "Weaves rare pals you don't own into the chain. May take a few extra steps.",
  },
];

// Safe to read lazily despite SSR: nothing mode-dependent renders until a
// target is picked, which only happens client-side.
function savedMode(): PlanMode {
  if (typeof window === "undefined") return "steps";
  const saved = window.localStorage.getItem(MODE_KEY);
  return saved === "generations" || saved === "rarity" ? saved : "steps";
}

// Keeps the target across client-side trips to pal pages (the screen unmounts
// while a pal page is open). Resets on a full reload.
const session: { target: Pal | null } = { target: null };

export function PlanScreen({
  goToBox,
  initialTarget = null,
}: {
  goToBox: () => void;
  initialTarget?: Pal | null;
}) {
  const [target, setTarget] = useState<Pal | null>(() => session.target);
  useEffect(() => {
    session.target = target;
  }, [target]);
  const [picking, setPicking] = useState(false);
  const [mode, setMode] = useState<PlanMode>(savedMode);

  // Adopt a target handed in from a pal page's "Plan a breeding path" link
  // (/?plan=slug). Render-time state adjustment, same pattern as BoxScreen.
  const [prevInitial, setPrevInitial] = useState<Pal | null>(null);
  if (initialTarget !== prevInitial) {
    setPrevInitial(initialTarget);
    if (initialTarget) setTarget(initialTarget);
  }
  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);
  const plan = useMemo(
    () => (target ? reconcilePlan(target.idx, planFor(target.idx, owned, mode), owned, mode) : null),
    [target, owned, mode]
  );
  const eggs = useMemo(
    () => (plan && plan.steps.length > 0 ? planEggs(plan.steps, plan.target) : null),
    [plan]
  );
  const totalEggs = useMemo(
    () => (eggs ? eggs.reduce((sum, se) => sum + se.eggs, 0) : 0),
    [eggs]
  );

  useEffect(() => {
    if (target) track("plan_viewed", { target: target.name, mode });
  }, [target, mode]);

  const pickMode = (m: PlanMode) => {
    setMode(m);
    try {
      window.localStorage.setItem(MODE_KEY, m);
    } catch {
      // storage blocked: the choice still applies for this session
    }
  };

  const boxEmpty = ownedCount(box) === 0;
  const selfOnly = target
    ? parentsOf(target.idx).every((p) => p.a === target.idx && p.b === target.idx)
    : false;

  return (
    <div className="flex flex-col gap-3">
      <PickerButton
        pal={target}
        placeholder="Which pal do you want?"
        onClick={() => setPicking(true)}
      />

      {target && !boxEmpty && (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-1.5" role="radiogroup" aria-label="Planning route">
            {MODES.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={mode === m.id}
                onClick={() => pickMode(m.id)}
                className={`pressable flex-1 basis-0 min-w-0 min-h-9 px-2 py-1.5 rounded-full text-sm/tight font-medium text-center ${
                  mode === m.id
                    ? "bg-accent text-white"
                    : "bg-surface border border-line text-ink-muted"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="px-1 text-xs text-ink-muted">{MODES.find((m) => m.id === mode)!.blurb}</p>
        </div>
      )}

      {!target && !boxEmpty && (
        <EmptyState title="Chart the chain">
          Pick a target. Hatchery plans the shortest breeding chain using only the pals and genders
          in your box.
        </EmptyState>
      )}

      {boxEmpty && (
        <EmptyState
          title="Your box is empty"
          action={
            <button
              onClick={goToBox}
              className="pressable h-11 px-5 rounded-full bg-accent text-white font-medium"
            >
              Add your pals
            </button>
          }
        >
          Add the pals you own, with their genders, and Hatchery plans around them.
        </EmptyState>
      )}

      {target && !boxEmpty && plan && plan.steps.length === 0 && (
        <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4">
          <p>
            <span className="font-medium">{target.name}</span> is already in your box. Nothing to
            breed.
          </p>
        </div>
      )}

      {target && !boxEmpty && !plan && (
        <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4">
          {selfOnly ? (
            <p>
              <span className="font-medium">{target.name}</span> only breeds with another{" "}
              {target.name}, so no chain can reach it. Catch one first.
            </p>
          ) : (
            <p>
              No chain reaches <span className="font-medium">{target.name}</span> from your current
              box. Add more pals to your box, or check the Find tab for the pairs it needs.
            </p>
          )}
        </div>
      )}

      {target && plan && plan.steps.length > 0 && (
        <div className="rise-in flex flex-col gap-2">
          <h2 className="px-1 text-sm font-semibold text-ink-muted">
            {plan.steps.length} {plan.steps.length === 1 ? "step" : "steps"}
            {mode === "generations" &&
              ` · ${planDepth(plan.steps)} ${planDepth(plan.steps) === 1 ? "generation" : "generations"}`}
            {eggs && <span className="tnum font-normal"> · ~{fmtEggs(totalEggs)} eggs expected</span>}
          </h2>
          <ol className="flex flex-col gap-2">
            {plan.steps.map((step, i) => {
              const father = PALS[step.father];
              const mother = PALS[step.mother];
              const child = PALS[step.child];
              return (
                <li
                  key={step.child}
                  className="rounded-(--radius-card) bg-surface border border-line p-3"
                >
                  <p className="tnum text-xs font-semibold text-ink-muted mb-2">step {i + 1}</p>
                  <div className="flex items-center gap-2 min-w-0">
                    <Parent pal={father} gender="MALE" fromBox={step.fatherOwned} />
                    <span className="text-ink-muted shrink-0">×</span>
                    <Parent pal={mother} gender="FEMALE" fromBox={step.motherOwned} />
                  </div>
                  <div className="flex items-center gap-2 mt-2 pt-2 border-t border-line">
                    <svg
                      viewBox="0 0 24 24"
                      className="w-4 h-4 text-accent shrink-0 ml-1"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 5v14m0 0-5-5m5 5 5-5" />
                    </svg>
                    <PalLink pal={child} className="shrink-0">
                      <PalIcon pal={child} size={36} />
                    </PalLink>
                    <span className="min-w-0 flex flex-col gap-0.5">
                      <PalLink pal={child} className="min-w-0">
                        <PalName pal={child} />
                      </PalLink>
                      {eggs && (
                        <span className="tnum text-xs text-ink-muted truncate">
                          {eggLine(eggs[i])}
                        </span>
                      )}
                    </span>
                    {step.child === plan.target && (
                      <span className="ml-auto shrink-0 text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
                        target
                      </span>
                    )}
                    {mode === "rarity" &&
                      step.child !== plan.target &&
                      child.rarity >= 8 &&
                      !owned.get(step.child) && (
                        <span className="ml-auto shrink-0 text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
                          rare find
                        </span>
                      )}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="px-1 text-xs text-ink-muted">
            Bred pals hatch as either gender, so re-hatch an egg if a step needs the other one.
            The egg estimates use each pal&apos;s real gender odds and include those re-hatches.
          </p>
        </div>
      )}

      <PalPicker
        open={picking}
        title="Target pal"
        onClose={() => setPicking(false)}
        onPick={setTarget}
      />
    </div>
  );
}

function Parent({
  pal,
  gender,
  fromBox,
}: {
  pal: Pal;
  gender: "MALE" | "FEMALE";
  fromBox: boolean;
}) {
  return (
    <PalLink pal={pal} className="flex items-center gap-1.5 min-w-0 flex-1">
      <PalIcon pal={pal} size={36} />
      <span className="min-w-0 flex flex-col">
        <span className="flex items-center gap-1 min-w-0">
          <span className="truncate font-medium text-sm">{pal.name}</span>
          <GenderMark gender={gender} />
        </span>
        <span className="text-xs text-ink-muted">{fromBox ? "from your box" : "bred above"}</span>
      </span>
    </PalLink>
  );
}
