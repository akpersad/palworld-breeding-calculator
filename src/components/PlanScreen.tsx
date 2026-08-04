"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import { byInternal, PALS, parentsOf, type Gender, type Pal } from "@/lib/data";
import { addCopy, ownedCount, ownedGenders, toOwnedMap, useBox } from "@/lib/box";
import type { BoxData } from "@/lib/box-shared";
import {
  M,
  F,
  planDepth,
  planEggs,
  planEggTotal,
  planFor,
  reviveSteps,
  type GenderMask,
  type PlanMode,
  type PlanStep,
  type RawStep,
  type StepEggs,
} from "@/lib/planner";
import { reconcilePlan } from "@/lib/plan-cache";
import { eggNameOf, fmtDuration, stepMinutes } from "@/lib/hatch";
import { useSettings } from "@/lib/settings";
import { pinPlan, toggleStepDone, unpinPlan, usePins } from "@/lib/pins";
import type { PinnedPlan } from "@/lib/pins-shared";
import { CrossIcon } from "./CopySheet";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker } from "./ui";

const MODE_KEY = "hatchery.planmode.v1";
const AVOID_KEY = "hatchery.planavoid.v1";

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

// Set-aside pals (internal names, like the box, so they survive dataset
// updates). Same SSR-safety argument as savedMode.
function savedAvoids(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(AVOID_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && byInternal.has(v))
      : [];
  } catch {
    return [];
  }
}

/** One alternative chain and the set-aside list that selects it. */
interface PlanAlt {
  steps: PlanStep[];
  eggs: number;
  exclude: string[];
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
  const pins = usePins();
  const { eggHours } = useSettings();
  const [excluded, setExcluded] = useState<string[]>(savedAvoids);
  const [alts, setAlts] = useState<PlanAlt[] | null>(null);
  const setAside = (names: string[]) => {
    setExcluded(names);
    try {
      window.localStorage.setItem(AVOID_KEY, JSON.stringify(names));
    } catch {
      // storage blocked: the choice still applies for this session
    }
  };

  // Exclusion is just dropping the pal from the availability seed: the
  // planner never sees it, so no plan can breed from it. Chains may still
  // produce the species as an intermediate (that never touches the owned pal).
  const seedFor = (avoid: readonly string[]): ReadonlyMap<number, GenderMask> => {
    if (avoid.length === 0) return owned;
    const seed = new Map(owned);
    for (const name of avoid) {
      const pal = byInternal.get(name);
      if (pal) seed.delete(pal.idx);
    }
    return seed;
  };
  const plan = useMemo(() => {
    if (!target) return null;
    const fresh = planFor(target.idx, seedFor(excluded), mode);
    // The cache remembers the best plan ever shown over the FULL box; with
    // pals set aside it must be bypassed both ways (a revived plan could
    // route through a set-aside pal, and a deliberately handicapped plan
    // must not overwrite the monotonicity memory).
    return excluded.length > 0 ? fresh : reconcilePlan(target.idx, fresh, owned, mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, owned, mode, excluded]);
  const eggs = useMemo(
    () => (plan && plan.steps.length > 0 ? planEggs(plan.steps, plan.target) : null),
    [plan]
  );
  const totalEggs = useMemo(
    () => (eggs ? eggs.reduce((sum, se) => sum + se.eggs, 0) : 0),
    [eggs]
  );
  const totalMinutes = useMemo(
    () =>
      eggs && plan
        ? eggs.reduce((sum, se, i) => sum + stepMinutes(se.eggs, PALS[plan.steps[i].child], eggHours), 0)
        : 0,
    [eggs, plan, eggHours]
  );

  // the shown plan as internal-name triples, the pinned-plan (and cache) encoding
  const encoded = useMemo(
    () =>
      plan && plan.steps.length > 0
        ? plan.steps.map(
            (st) =>
              [PALS[st.father].internal, PALS[st.mother].internal, PALS[st.child].internal] as [
                string,
                string,
                string,
              ]
          )
        : null,
    [plan]
  );
  const alreadyPinned =
    target && encoded
      ? pins.plans.some(
          (p) =>
            p.id === `${mode}:${target.internal}` &&
            JSON.stringify(p.steps) === JSON.stringify(encoded)
        )
      : false;
  const pinShown = () => {
    if (!target || !encoded) return;
    pinPlan(target.internal, mode, encoded);
    track("plan_pinned", { target: target.name, mode, steps: encoded.length });
  };

  // Alternative routes: re-plan while steering away from the shown chain's
  // first-step starters, up to three times. Same recipe as the Traits tab.
  // The first step of a valid plan breeds straight from the box, so each
  // round sets at least one new species aside or stops.
  const openAlts = () => {
    if (!target || !plan || plan.steps.length === 0) return;
    const out: PlanAlt[] = [];
    const away = new Set(excluded);
    let cur = plan.steps;
    for (let k = 0; k < 3; k++) {
      const before = away.size;
      if (cur[0].fatherOwned) away.add(PALS[cur[0].father].internal);
      if (cur[0].motherOwned) away.add(PALS[cur[0].mother].internal);
      if (away.size === before) break; // nothing left to steer around
      const alt = planFor(target.idx, seedFor([...away]), mode);
      if (!alt || alt.steps.length === 0) break;
      out.push({
        steps: alt.steps,
        eggs: planEggTotal(alt.steps, target.idx),
        exclude: [...away],
      });
      cur = alt.steps;
    }
    setAlts(out);
    track("plan_alts_viewed", { target: target.name, mode, count: out.length });
  };
  const pickAlt = (alt: PlanAlt) => {
    setAside(alt.exclude);
    track("plan_alt_picked", { mode });
    setAlts(null);
  };
  const setAsidePal = (idx: number) => {
    setAside([...excluded, PALS[idx].internal]);
    track("plan_pal_set_aside", { pal: PALS[idx].name });
    setAlts(null);
  };
  const clearAsides = () => {
    setAside([]);
    track("plan_asides_cleared", {});
  };

  // distinct box pals the shown chain breeds from, for the set-aside list
  const boxParents = useMemo(() => {
    const seen = new Set<number>();
    if (plan)
      for (const st of plan.steps) {
        if (st.fatherOwned) seen.add(st.father);
        if (st.motherOwned) seen.add(st.mother);
      }
    return [...seen];
  }, [plan]);
  const excludedNames = excluded
    .map((n) => byInternal.get(n)?.name ?? n)
    .join(", ");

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
        <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4 flex flex-col gap-2">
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
          {!selfOnly && excluded.length > 0 && (
            <p className="text-sm text-ink-muted">
              You have pals set aside: {excludedNames}.{" "}
              <button onClick={clearAsides} className="pressable font-semibold text-accent">
                Use them again
              </button>
            </p>
          )}
        </div>
      )}

      {target && plan && plan.steps.length > 0 && (
        <div className="rise-in flex flex-col gap-2">
          <div className="flex items-center justify-between px-1 gap-2">
            <h2 className="text-sm font-semibold text-ink-muted">
              {plan.steps.length} {plan.steps.length === 1 ? "step" : "steps"}
              {mode === "generations" &&
                ` · ${planDepth(plan.steps)} ${planDepth(plan.steps) === 1 ? "generation" : "generations"}`}
              {eggs && (
                <span className="tnum font-normal">
                  {" "}
                  · ~{fmtEggs(totalEggs)} eggs expected · {fmtDuration(totalMinutes)}
                </span>
              )}
            </h2>
            <span className="shrink-0 flex items-center gap-1.5">
              <button
                onClick={openAlts}
                className="pressable text-xs font-semibold text-accent border border-line rounded-full px-2.5 py-1"
              >
                Other routes
              </button>
              <button
                onClick={pinShown}
                disabled={alreadyPinned}
                className={`pressable text-xs font-semibold rounded-full px-2.5 py-1 ${
                  alreadyPinned
                    ? "text-ink-muted bg-bg border border-line"
                    : "text-accent border border-line"
                }`}
              >
                {alreadyPinned ? "Pinned" : "Pin plan"}
              </button>
            </span>
          </div>
          {excluded.length > 0 && (
            <p className="px-1 text-xs text-ink-muted">
              Set aside from your box: {excludedNames}.{" "}
              <button onClick={clearAsides} className="pressable font-semibold text-accent">
                Use them again
              </button>
            </p>
          )}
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
                      {eggs && (
                        <span className="tnum text-xs text-ink-muted truncate">
                          {eggNameOf(child)} · {fmtDuration(stepMinutes(eggs[i].eggs, child, eggHours))}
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
            Time estimates follow your world&apos;s incubation setting (Settings tab) and assume
            a comfortable incubator and 5 minutes per egg at the farm. Other routes offers
            chains that start from different pals, and can set a pal aside if you would rather
            not breed from it.
          </p>
        </div>
      )}

      {pins.plans.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h2 className="px-1 text-sm font-semibold text-ink-muted">Pinned plans</h2>
          {pins.plans.map((p) => (
            <PinnedPlanCard key={p.id} pin={p} owned={owned} box={box} />
          ))}
          <p className="px-1 text-xs text-ink-muted">
            Check a step off when you hatch its keeper, then add the child to your box in one
            tap. Progress syncs to your account.
          </p>
        </div>
      )}

      <PalPicker
        open={picking}
        title="Target pal"
        onClose={() => setPicking(false)}
        onPick={setTarget}
      />
      <AltsSheet
        alts={alts}
        boxParents={boxParents}
        onPick={pickAlt}
        onSetAside={setAsidePal}
        onClose={() => setAlts(null)}
      />
    </div>
  );
}

/**
 * Bottom sheet: alternative chains from different starters, plus a set-aside
 * row for every box pal the shown chain breeds from ("my only Anubis is my
 * ride" goes here).
 */
function AltsSheet({
  alts,
  boxParents,
  onPick,
  onSetAside,
  onClose,
}: {
  alts: PlanAlt[] | null;
  boxParents: readonly number[];
  onPick: (alt: PlanAlt) => void;
  onSetAside: (idx: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = alts !== null;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto mx-auto w-full max-w-md max-h-[85dvh] rounded-t-(--radius-sheet) bg-surface-2 text-ink shadow-(--shadow-float) backdrop:bg-transparent flex-col"
      style={{ display: open ? "flex" : "none" }}
    >
      {alts && (
        <div className="p-4 flex flex-col gap-3 overflow-y-auto overscroll-contain">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">Other routes</h2>
            <button
              onClick={onClose}
              aria-label="Close"
              className="pressable w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-ink-muted"
            >
              <CrossIcon className="w-5 h-5" />
            </button>
          </div>
          {alts.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No other route to offer: every chain starts from the same pals. Add more pals to
              your box to open up alternatives.
            </p>
          ) : (
            <>
              <p className="text-sm text-ink-muted">
                Each option starts the chain from different pals of yours. Picking one sets the
                current starters aside; you can bring them back anytime.
              </p>
              <ol className="flex flex-col gap-1.5">
                {alts.map((alt, i) => {
                  const first = alt.steps[0];
                  return (
                    <li key={i}>
                      <button
                        onClick={() => onPick(alt)}
                        className="pressable w-full flex items-center gap-1.5 px-3 py-2 min-h-[56px] rounded-(--radius-row) bg-surface border border-line text-sm text-left min-w-0"
                      >
                        <PalIcon pal={PALS[first.father]} size={28} />
                        <span className="truncate shrink">{PALS[first.father].name}</span>
                        <span className="text-ink-muted shrink-0">×</span>
                        <PalIcon pal={PALS[first.mother]} size={28} />
                        <span className="truncate shrink">{PALS[first.mother].name}</span>
                        <span className="tnum ml-auto shrink-0 text-xs text-ink-muted">
                          {alt.steps.length} {alt.steps.length === 1 ? "step" : "steps"} · ~
                          {fmtEggs(alt.eggs)} eggs
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          {boxParents.length > 0 && (
            <>
              <h3 className="text-sm font-semibold text-ink-muted">Set a pal aside</h3>
              <p className="text-sm text-ink-muted">
                The current chain breeds from these pals of yours. Set one aside if you would
                rather not use it, and the plan reroutes around it.
              </p>
              <ol className="flex flex-col gap-1.5">
                {boxParents.map((idx) => (
                  <li key={idx}>
                    <button
                      onClick={() => onSetAside(idx)}
                      className="pressable w-full flex items-center gap-2 px-3 py-2 min-h-[56px] rounded-(--radius-row) bg-surface border border-line text-sm text-left min-w-0"
                    >
                      <PalIcon pal={PALS[idx]} size={28} />
                      <span className="truncate">{PALS[idx].name}</span>
                      <span className="ml-auto shrink-0 text-xs font-semibold text-accent">
                        Set aside
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}

/** One pinned plan: a collapsible checklist card over its frozen steps. */
function PinnedPlanCard({
  pin,
  owned,
  box,
}: {
  pin: PinnedPlan;
  owned: ReadonlyMap<number, GenderMask>;
  box: BoxData;
}) {
  const [open, setOpen] = useState(false);
  const [confirmUnpin, setConfirmUnpin] = useState(false);
  const { eggHours } = useSettings();
  const targetPal = byInternal.get(pin.target);
  const raw = useMemo<RawStep[] | null>(() => {
    const steps: RawStep[] = [];
    for (const [f, m, c] of pin.steps) {
      const father = byInternal.get(f);
      const mother = byInternal.get(m);
      const child = byInternal.get(c);
      if (!father || !mother || !child) return null;
      steps.push({ father: father.idx, mother: mother.idx, child: child.idx });
    }
    return steps;
  }, [pin.steps]);
  if (!targetPal || !raw) return null; // dataset moved on; sanitize drops it next write
  // Fresh ownership flags when the plan still executes; the frozen orientation
  // with plain owned-gender flags otherwise (the checklist keeps working, the
  // card just says the box moved on).
  const revived = reviveSteps(raw, owned, targetPal.idx);
  const steps: PlanStep[] =
    revived ??
    raw.map((st) => ({
      ...st,
      fatherOwned: ((owned.get(st.father) ?? 0) & M) !== 0,
      motherOwned: ((owned.get(st.mother) ?? 0) & F) !== 0,
    }));
  const eggs = planEggs(steps, targetPal.idx);
  const modeLabel = MODES.find((m) => m.id === pin.mode)?.label ?? pin.mode;
  const unpin = () => {
    if (!confirmUnpin) {
      setConfirmUnpin(true);
      setTimeout(() => setConfirmUnpin(false), 4000);
      return;
    }
    unpinPlan(pin.id);
    track("plan_unpinned", { target: targetPal.name, mode: pin.mode });
  };
  return (
    <div className="rounded-(--radius-card) bg-surface border border-line">
      <div className="flex items-center gap-2 p-2 pl-3 min-w-0">
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="pressable flex items-center gap-2 min-w-0 flex-1 text-left"
        >
          <PalIcon pal={targetPal} size={36} />
          <span className="min-w-0 flex flex-col">
            <span className="truncate font-medium text-sm">{targetPal.name}</span>
            <span className="tnum text-xs text-ink-muted truncate">
              {pin.done.length} of {pin.steps.length} steps done · {modeLabel}
            </span>
          </span>
          <svg
            viewBox="0 0 24 24"
            className={`w-4 h-4 ml-auto shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        <button
          onClick={unpin}
          aria-label={`Unpin the ${targetPal.name} plan`}
          className={`pressable shrink-0 text-xs font-semibold rounded-full px-2.5 py-1 ${
            confirmUnpin ? "text-accent border border-line" : "text-ink-muted"
          }`}
        >
          {confirmUnpin ? "Tap again" : "Unpin"}
        </button>
      </div>
      {open && (
        <div className="border-t border-line p-2 flex flex-col gap-1.5">
          {!revived && (
            <p className="px-1 text-xs text-ink-muted">
              Your box changed and this saved chain no longer runs step by step from it. The
              checklist stays; re-plan and pin again for a fresh route.
            </p>
          )}
          <ol className="flex flex-col gap-1.5">
            {steps.map((st, i) => (
              <PinStepRow
                key={st.child}
                pin={pin}
                step={st}
                egg={eggs[i]}
                eggHours={eggHours}
                isTarget={st.child === targetPal.idx}
                box={box}
              />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** One checkable step of a pinned plan, with add-to-box for its child. */
function PinStepRow({
  pin,
  step,
  egg,
  eggHours,
  isTarget,
  box,
}: {
  pin: PinnedPlan;
  step: PlanStep;
  egg: StepEggs;
  eggHours: number;
  isTarget: boolean;
  box: BoxData;
}) {
  const father = PALS[step.father];
  const mother = PALS[step.mother];
  const child = PALS[step.child];
  const done = pin.done.includes(child.internal);
  const toggle = () => {
    toggleStepDone(pin.id, child.internal);
    track("plan_step_toggled", { target: pin.target, child: child.name, done: !done });
  };
  // one-tap add: the genders this step tells the user to keep, minus what the
  // box already has (the target's step accepts either, so offer both)
  const have = ownedGenders(box[child.internal]);
  const wanted: Gender[] = [];
  if (egg.needs === 0 ? true : (egg.needs & M) !== 0) wanted.push("MALE");
  if (egg.needs === 0 ? true : (egg.needs & F) !== 0) wanted.push("FEMALE");
  const missing = wanted.filter((g) => (g === "MALE" ? !have.m : !have.f));
  const add = (g: Gender) => {
    addCopy(child.internal, g, null);
    track("plan_child_added", { pal: child.name, gender: g });
  };
  return (
    <li className="rounded-(--radius-row) bg-bg border border-line px-2 py-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-2 min-w-0">
        <button
          onClick={toggle}
          role="checkbox"
          aria-checked={done}
          aria-label={`Step done: breed ${child.name}`}
          className={`pressable w-7 h-7 shrink-0 rounded-full border flex items-center justify-center ${
            done ? "bg-accent border-accent text-white" : "border-line bg-surface text-transparent"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m5 13 4 4L19 7" />
          </svg>
        </button>
        <span
          className={`flex items-center gap-1.5 min-w-0 flex-1 text-sm ${done ? "opacity-50" : ""}`}
        >
          <PalLink pal={father} className="flex items-center gap-1 min-w-0 shrink">
            <PalIcon pal={father} size={24} />
            <span className="truncate">{father.name}</span>
            <GenderMark gender="MALE" dim />
          </PalLink>
          <span className="text-ink-muted shrink-0">×</span>
          <PalLink pal={mother} className="flex items-center gap-1 min-w-0 shrink">
            <PalIcon pal={mother} size={24} />
            <span className="truncate">{mother.name}</span>
            <GenderMark gender="FEMALE" dim />
          </PalLink>
          <span className="text-ink-muted shrink-0">→</span>
          <PalLink pal={child} className="flex items-center gap-1 min-w-0 shrink ml-auto">
            <PalIcon pal={child} size={24} />
            <span className="truncate font-medium">{child.name}</span>
          </PalLink>
        </span>
      </div>
      <div className="pl-9 flex flex-wrap items-center gap-1.5">
        <span className="tnum text-xs text-ink-muted">
          {isTarget ? "the target · any gender works" : eggLine(egg)} ·{" "}
          {fmtDuration(stepMinutes(egg.eggs, child, eggHours))}
        </span>
        {done &&
          missing.map((g) => (
            <button
              key={g}
              onClick={() => add(g)}
              className="pressable text-xs font-semibold text-accent border border-line rounded-full px-2.5 py-1"
            >
              Add {g === "MALE" ? "♂" : "♀"} {child.name} to box
            </button>
          ))}
      </div>
    </li>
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
