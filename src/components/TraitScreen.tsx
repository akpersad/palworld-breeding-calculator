"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import { byInternal, PALS, type Gender, type Pal } from "@/lib/data";
import { addCopy, getBox, setCopies, toCopiesMap, useBox } from "@/lib/box";
import type { BoxCopy } from "@/lib/box-shared";
import { fmtDuration, stepMinutes } from "@/lib/hatch";
import { useSettings } from "@/lib/settings";
import { M, F, type PlanStep } from "@/lib/planner";
import {
  IV_STAT_INHERIT,
  IV_STATS,
  planTraits,
  type IvGoal,
  type PlanOptions,
  type TraitParent,
  type TraitStep,
} from "@/lib/trait-planner";
import {
  resetTraitState,
  updateTraitState,
  useTraitState,
  type HatchedRef,
} from "@/lib/trait-store";
import {
  CopySheet,
  CrossIcon,
  GenderRadio,
  IvInputs,
  PassiveChips,
  PassivePicker,
  isUnnamedKey,
  traitLabel,
} from "./CopySheet";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker } from "./ui";

const fmtEggs = (eggs: number) => (eggs < 10 ? eggs.toFixed(1) : String(Math.round(eggs)));

const STAT_LABEL = { h: "HP", a: "ATK", d: "DEF" } as const;

/** A pending checkpoint: what the child of one pairing actually hatched with. */
interface HatchDraft {
  step: TraitStep;
  slots: string[];
  iv: { h?: number; a?: number; d?: number } | undefined;
  gender: Gender | null;
}

/** One alternative route: its first pairing, cost, and the avoids that pick it. */
interface Alt {
  a: TraitParent;
  b: TraitParent;
  child: number;
  totalEggs: number;
  stepCount: number;
  avoidSpecies: string[];
  avoidCopies: string[];
}

/** Session avoid lists (internal names) as the planner's idx-keyed sets. */
function toPlannerAvoid(avoidSpecies: readonly string[], avoidCopies: readonly string[]): PlanOptions {
  const species = new Set<number>();
  for (const n of avoidSpecies) {
    const pal = byInternal.get(n);
    if (pal) species.add(pal.idx);
  }
  const copies = new Set<string>();
  for (const k of avoidCopies) {
    const at = k.indexOf(":");
    const pal = at > 0 ? byInternal.get(k.slice(0, at)) : undefined;
    if (pal) copies.add(`${pal.idx}:${k.slice(at + 1)}`);
  }
  return { avoidSpecies: species, avoidCopies: copies };
}

export function TraitScreen() {
  const { target, desired, ivGoals, hatched, avoidSpecies, avoidCopies, specialCake } =
    useTraitState();
  const [picking, setPicking] = useState<"target" | "carrier" | null>(null);
  const [pickingTrait, setPickingTrait] = useState(false);
  const [floorsOpen, setFloorsOpen] = useState(false);
  const [editPal, setEditPal] = useState<Pal | null>(null);
  const [hatch, setHatch] = useState<HatchDraft | null>(null);
  const [hatchPick, setHatchPick] = useState(false);
  const [alts, setAlts] = useState<Alt[] | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const box = useBox();
  const { eggHours } = useSettings();
  const copiesMap = useMemo(() => toCopiesMap(box), [box]);
  const plannerAvoid = useMemo(
    () => toPlannerAvoid(avoidSpecies, avoidCopies),
    [avoidSpecies, avoidCopies]
  );

  const floorCount = IV_STATS.filter((k) => ivGoals[k] !== undefined).length;
  const result = useMemo(() => {
    if (!target || (desired.length === 0 && floorCount === 0)) return null;
    return planTraits(desired, target.idx, copiesMap, { ...plannerAvoid, specialCake, ivGoals });
  }, [target, desired, copiesMap, plannerAvoid, specialCake, ivGoals, floorCount]);

  useEffect(() => {
    if (!result || !target) return;
    track("trait_plan_viewed", {
      kind: result.kind,
      goal: target.name,
      traits: desired.length,
      floors: floorCount,
      steps: result.kind === "plan" ? result.steps.length : 0,
      specialCake,
    });
  }, [result, target, desired.length, floorCount, specialCake]);

  // hatched copies resolved against the box (a copy can be edited or removed there)
  const hatchedRows = useMemo(
    () =>
      hatched
        .map((ref) => ({ ref, copy: box[ref.pal.internal]?.find((c) => c.id === ref.copyId) }))
        .filter((r): r is { ref: HatchedRef; copy: BoxCopy } => r.copy !== undefined),
    [hatched, box]
  );
  const hatchedKeys = useMemo(
    () => new Set(hatched.map((h) => `${h.pal.internal}:${h.copyId}`)),
    [hatched]
  );

  // copies that carry a desired trait or meet an IV floor: the carriers the
  // planner works from
  const meetsFloor = (c: BoxCopy) =>
    IV_STATS.some((k) => {
      const min = ivGoals[k];
      return min !== undefined && (c.iv?.[k] ?? -1) >= min;
    });
  const carriers = useMemo(() => {
    const out: { pal: Pal; copy: BoxCopy }[] = [];
    for (const [internal, list] of Object.entries(box)) {
      const pal = byInternal.get(internal);
      if (!pal) continue;
      for (const c of list)
        if (
          (c.p?.some((p) => desired.includes(p)) || meetsFloor(c)) &&
          !hatchedKeys.has(`${internal}:${c.id}`)
        )
          out.push({ pal, copy: c });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, desired, ivGoals, hatchedKeys]);

  // desired traits no copy in the box carries yet
  const uncovered = useMemo(
    () =>
      desired.filter(
        (k) => !Object.values(box).some((list) => list.some((c) => c.p?.includes(k)))
      ),
    [desired, box]
  );

  // IV floors no measured copy reaches: the plan then prices lucky rerolls
  const uncoveredFloors = useMemo(
    () =>
      IV_STATS.filter((k) => {
        const min = ivGoals[k];
        if (min === undefined) return false;
        return !Object.values(box).some((list) => list.some((c) => (c.iv?.[k] ?? -1) >= min));
      }),
    [ivGoals, box]
  );

  // Best inheritable child IVs per pairing: max of the parents per stat, shown
  // only when both parents are box copies with that stat measured (a bred or
  // unmeasured parent could be anything, so no ceiling exists).
  const ivUpTo = (step: TraitStep): { label: string; v: number }[] | null => {
    const ivOf = (p: TraitParent) =>
      p.copyId !== undefined
        ? box[PALS[p.species].internal]?.find((c) => c.id === p.copyId)?.iv
        : undefined;
    const a = ivOf(step.a);
    const b = ivOf(step.b);
    if (!a || !b) return null;
    const out: { label: string; v: number }[] = [];
    for (const { key, label } of [
      { key: "h", label: "HP" },
      { key: "a", label: "ATK" },
      { key: "d", label: "DEF" },
    ] as const) {
      if (a[key] !== undefined && b[key] !== undefined)
        out.push({ label, v: Math.max(a[key], b[key]) });
    }
    return out.length > 0 ? out : null;
  };

  // copies the current plan actually breeds from, to flag logged hatches
  // whose extra passives priced them out
  const usedCopies = useMemo(() => {
    const s = new Set<string>();
    if (result?.kind === "plan")
      for (const st of result.steps)
        for (const p of [st.a, st.b])
          if (p.copyId !== undefined) s.add(`${PALS[p.species].internal}:${p.copyId}`);
    return s;
  }, [result]);

  const pickDesired = (name: string | null) => {
    updateTraitState((s) => {
      const key = name ?? `#${s.seq}`;
      if (s.desired.includes(key) || s.desired.length >= 4) return s;
      return { ...s, desired: [...s.desired, key], seq: name === null ? s.seq + 1 : s.seq };
    });
  };
  const removeDesired = (key: string) =>
    updateTraitState((s) => ({ ...s, desired: s.desired.filter((k) => k !== key) }));

  const openHatch = (step: TraitStep, traitKeys: string[]) => {
    const slots = traitKeys.filter((_, i) => step.childTraitBits & (1 << i));
    setHatch({ step, slots, iv: undefined, gender: null });
  };
  const confirmHatch = () => {
    if (!hatch || !hatch.gender) return;
    const pal = PALS[hatch.step.child];
    const copyId = addCopy(pal.internal, hatch.gender, hatch.slots, hatch.iv);
    updateTraitState((s) => ({ ...s, hatched: [...s.hatched, { pal, copyId }] }));
    track("trait_hatch_logged", {
      child: pal.name,
      extras: hatch.slots.filter((n) => !desired.includes(n)).length,
    });
    setHatch(null);
  };
  const unlogHatch = (ref: HatchedRef) => {
    const list = getBox()[ref.pal.internal] ?? [];
    setCopies(
      ref.pal.internal,
      list.filter((c) => c.id !== ref.copyId)
    );
    updateTraitState((s) => ({
      ...s,
      hatched: s.hatched.filter(
        (h) => !(h.pal.internal === ref.pal.internal && h.copyId === ref.copyId)
      ),
    }));
  };

  // Alternative routes: re-plan while steering away from the current first
  // pairing's box-side pals, up to three times.
  const openAlts = () => {
    if (!target || result?.kind !== "plan") return;
    const out: Alt[] = [];
    const avSp = new Set(avoidSpecies);
    const avCp = new Set(avoidCopies);
    let plan = result;
    for (let k = 0; k < 3; k++) {
      const before = avSp.size + avCp.size;
      for (const p of [plan.steps[0].a, plan.steps[0].b]) {
        const internal = PALS[p.species].internal;
        if (p.copyId !== undefined) avCp.add(`${internal}:${p.copyId}`);
        else if (p.kind === "partner" && p.owned) avSp.add(internal);
      }
      if (avSp.size + avCp.size === before) break; // nothing left to steer around
      const r = planTraits(desired, target.idx, copiesMap, {
        ...toPlannerAvoid([...avSp], [...avCp]),
        specialCake,
      });
      if (r.kind !== "plan") break;
      out.push({
        a: r.steps[0].a,
        b: r.steps[0].b,
        child: r.steps[0].child,
        totalEggs: r.totalEggs,
        stepCount: r.steps.length,
        avoidSpecies: [...avSp],
        avoidCopies: [...avCp],
      });
      plan = r;
    }
    setAlts(out);
    track("trait_alts_viewed", { count: out.length });
  };
  const pickAlt = (alt: Alt) => {
    updateTraitState((s) => ({
      ...s,
      avoidSpecies: alt.avoidSpecies,
      avoidCopies: alt.avoidCopies,
    }));
    track("trait_alt_picked", {});
    setAlts(null);
  };
  const clearAvoids = () =>
    updateTraitState((s) => ({ ...s, avoidSpecies: [], avoidCopies: [] }));

  const hasAnything =
    target !== null ||
    desired.length > 0 ||
    floorCount > 0 ||
    hatched.length > 0 ||
    avoidSpecies.length > 0;
  const reset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    if (resetTimer.current) clearTimeout(resetTimer.current);
    setConfirmReset(false);
    resetTraitState();
    track("trait_reset", {});
  };

  const unnamedKeys = desired.filter(isUnnamedKey);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-ink-muted">
            Goal
            {desired.length > 0 && (
              <span className="tnum font-normal"> · {desired.length} of 4 trait slots</span>
            )}
          </h2>
          {hasAnything && (
            <button
              onClick={reset}
              className={`pressable text-xs font-semibold ${confirmReset ? "text-accent" : "text-ink-muted"}`}
            >
              {confirmReset ? "Tap again to clear" : "Start over"}
            </button>
          )}
        </div>
        <PickerButton
          pal={target}
          placeholder="Where should the traits end up?"
          onClick={() => setPicking("target")}
        />
        <div className="flex flex-wrap items-center gap-1.5 px-1">
          {desired.map((k) => (
            <span
              key={k}
              className="flex items-center rounded-full text-xs font-semibold text-accent bg-accent-soft"
            >
              <span className="pl-2.5 py-1">{traitLabel(k)}</span>
              <button
                onClick={() => removeDesired(k)}
                aria-label={`Remove ${traitLabel(k)}`}
                className="pressable pl-1 pr-1.5 py-1"
              >
                <CrossIcon className="w-3 h-3 opacity-60" />
              </button>
            </span>
          ))}
          {desired.length < 4 && (
            <button
              onClick={() => setPickingTrait(true)}
              className="pressable text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
            >
              + trait
            </button>
          )}
          {floorCount === 0 && !floorsOpen && (
            <button
              onClick={() => setFloorsOpen(true)}
              className="pressable text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
            >
              + IV floors
            </button>
          )}
        </div>
        {(floorCount > 0 || floorsOpen) && (
          <div className="px-1 flex flex-col gap-1">
            <IvInputs
              iv={floorCount > 0 ? ivGoals : undefined}
              name="Goal minimum"
              caption="IV floors"
              onChange={(iv) => updateTraitState((s) => ({ ...s, ivGoals: iv ?? {} }))}
            />
            <p className="text-xs text-ink-muted">
              Keep only children at or above these stats. The plan prices every pairing&apos;s
              odds of landing them. Blank = any.
            </p>
          </div>
        )}
        {desired.length === 0 && floorCount === 0 && (
          <p className="px-1 text-xs text-ink-muted">
            Add up to 4 passive skills the goal pal should end up with, IV floors, or both.
          </p>
        )}
        {desired.length > 0 && (
          <div className="flex items-center gap-2 px-1">
            <button
              role="switch"
              aria-checked={specialCake}
              onClick={() => {
                updateTraitState((s) => ({ ...s, specialCake: !s.specialCake }));
                track("trait_cake_toggled", { on: !specialCake });
              }}
              className={`pressable shrink-0 text-xs font-semibold rounded-full px-2.5 py-1 ${
                specialCake
                  ? "bg-accent text-white"
                  : "bg-surface border border-line text-ink-muted"
              }`}
            >
              Special Cakes: {specialCake ? "on" : "off"}
            </button>
            <span className="text-xs text-ink-muted">
              {specialCake
                ? "Each pairing names its fastest cake. Vegetable Cakes hatch 2 eggs per bake."
                : "Turn on if you can craft them (tech 74)."}
            </span>
          </div>
        )}
      </div>

      {(desired.length > 0 || floorCount > 0) && (
        <div className="flex flex-col gap-1.5">
          <h2 className="px-1 text-sm font-semibold text-ink-muted">Carriers in your box</h2>
          {carriers.map(({ pal, copy }) => (
            <CopyCard
              key={`${pal.internal}-${copy.id}`}
              pal={pal}
              copy={copy}
              desired={desired}
              onEdit={() => setEditPal(pal)}
            />
          ))}
          <button
            onClick={() => setPicking("carrier")}
            className="pressable w-full flex items-center gap-3 p-3 min-h-[56px] rounded-(--radius-row) border border-dashed border-line text-left text-ink-muted"
          >
            <span className="w-9 h-9 rounded-full border border-dashed border-line bg-bg shrink-0 flex items-center justify-center text-lg leading-none">
              +
            </span>
            {carriers.length === 0
              ? "Add a pal that carries these traits"
              : "Add another carrier"}
          </button>
          {uncovered.length > 0 && (
            <p className="px-1 text-xs text-ink-muted">
              No pal you&apos;ve entered carries{" "}
              <span className="font-semibold">{uncovered.map(traitLabel).join(", ")}</span> yet.
              The plan needs at least one carrier per trait.
            </p>
          )}
          {uncoveredFloors.length > 0 && (
            <p className="px-1 text-xs text-ink-muted">
              No pal you&apos;ve measured reaches{" "}
              <span className="font-semibold">
                {uncoveredFloors.map((k) => `${STAT_LABEL[k]} ${ivGoals[k]}+`).join(", ")}
              </span>
              . The plan can fish for it with lucky rerolls, but a measured carrier is far
              cheaper.
            </p>
          )}
        </div>
      )}

      {hatchedRows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h2 className="px-1 text-sm font-semibold text-ink-muted">Hatched along the way</h2>
          {hatchedRows.map(({ ref, copy }) => (
            <CopyCard
              key={`hatched-${ref.pal.internal}-${copy.id}`}
              pal={ref.pal}
              copy={copy}
              desired={desired}
              badge="hatched"
              note={
                result?.kind === "plan" &&
                copy.p?.some((n) => desired.includes(n)) &&
                !usedCopies.has(`${ref.pal.internal}:${copy.id}`)
                  ? "The plan does not use this one. Its extra passives make re-hatching cheaper than breeding through it."
                  : undefined
              }
              onEdit={() => setEditPal(ref.pal)}
              onRemove={() => unlogHatch(ref)}
            />
          ))}
        </div>
      )}

      {!result && (
        <EmptyState title="Move traits, not just species">
          Pick the pal the traits should end up in and the passive skills you want it to carry.
          Then enter the pals you own, all their passives included, and Hatchery charts the
          lineage with honest odds at every pairing. It picks the most efficient copy you have.
          Copies you haven&apos;t entered, and partners bred fresh along the way, are assumed to
          carry 2 ride-along passives.
        </EmptyState>
      )}

      {result?.kind === "too-many-traits" && (
        <Card>
          <p>
            That is <span className="font-medium">{result.total} distinct traits</span>, but a pal
            can only hold 4 passive skills. Trim a slot.
          </p>
        </Card>
      )}

      {result?.kind === "unreachable" && target && (
        <Card>
          {uncovered.length > 0 ? (
            <p>
              There is nothing to breed from yet. Add a carrier that has{" "}
              <span className="font-medium">{uncovered.map(traitLabel).join(", ")}</span>, with
              every passive it carries entered.
            </p>
          ) : result.selfOnly ? (
            <p>
              <span className="font-medium">{target.name}</span> only hatches from a{" "}
              {target.name} pair, so outside traits can never funnel in. Only a {target.name} that
              already carries the traits could start that line.
            </p>
          ) : (
            <p>
              No lineage reaches <span className="font-medium">{target.name}</span> from these
              carriers. Add more pals to your box so the chain has partners to work with, or check
              the carriers&apos; genders.
            </p>
          )}
        </Card>
      )}

      {result?.kind === "done" && target && (
        <DoneCard target={target} have={result.pair.have} steps={result.pair.steps} />
      )}

      {result?.kind === "plan" && target && (
        <div className="rise-in flex flex-col gap-2">
          {result.prep.length > 0 && (
            <>
              <h2 className="px-1 text-sm font-semibold text-ink-muted">
                First, breed these partners (no traits needed)
              </h2>
              <ol className="flex flex-col gap-1.5">
                {result.prep.map((st) => (
                  <PrepRow key={st.child} step={st} />
                ))}
              </ol>
            </>
          )}
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-ink-muted">
              {result.steps.length} {result.steps.length === 1 ? "pairing" : "pairings"} · ~
              {fmtEggs(result.totalEggs)} eggs expected
            </h2>
            <button
              onClick={openAlts}
              className="pressable text-xs font-semibold text-accent border border-line rounded-full px-2.5 py-1"
            >
              Other routes
            </button>
          </div>
          {(avoidSpecies.length > 0 || avoidCopies.length > 0) && (
            <p className="px-1 text-xs text-ink-muted">
              Some pals are set aside from earlier route choices.{" "}
              <button onClick={clearAvoids} className="pressable font-semibold text-accent">
                Use them again
              </button>
            </p>
          )}
          <ol className="flex flex-col gap-2">
            {result.steps.map((st, i) => (
              <TraitStepCard
                key={i}
                step={st}
                index={i}
                targetIdx={target.idx}
                traitKeys={result.traitKeys}
                ivKeys={result.ivKeys}
                showCake={specialCake}
                eggHours={eggHours}
                ivUpTo={ivUpTo(st)}
                onHatched={() => openHatch(st, result.traitKeys)}
                onEditPal={(species) => setEditPal(PALS[species])}
              />
            ))}
          </ol>
          <div className="px-1 text-xs text-ink-muted flex flex-col gap-1">
            <p>
              Keep intermediate children that hatch with exactly the marked traits and nothing
              extra. Anything else dilutes the next pairing.
              {floorCount > 0 &&
                " Marked IV floors are part of keeping too: the odds already include hatching until the stats land."}
            </p>
            <p>
              Odds count every passive on the copies you&apos;ve entered. Pals without passives
              entered, and partners the plan breeds fresh, are assumed to carry 2 ride-alongs,
              so a pal you actually hatched never loses to one that only exists on paper. Tap
              edit on any pal in the plan, even one it breeds along the way, to note what you
              really have; entering a hatch with 2 or fewer extras keeps the route and sharpens
              its odds.
            </p>
            <p>
              After each hatch, tap &ldquo;Hatched it&rdquo; on that pairing and log what you
              got, extra passives and all. Close enough still moves the plan forward: it joins
              your box and the rest of the plan recalculates from your real pal. The egg total
              also allows for re-hatching when a pairing needs a specific gender, and time
              estimates follow your world&apos;s incubation setting (Settings tab).
            </p>
            {specialCake && (
              <p>
                Cake picks compare waiting time: a Special Cake is only suggested where its
                odds more than double the plain odds. One Vegetable Cake hatches 2 eggs, so
                those lines show the cake count, rounded up to whole cakes; Special Cakes
                are one egg each.
              </p>
            )}
            {result.steps.some((st) => ivUpTo(st) !== null) && (
              <p>
                IV ceilings take the better parent, per stat. Each stat has about a{" "}
                {Math.round(IV_STAT_INHERIT * 100)}% chance to come from a parent (either one
                equally) and rerolls fresh otherwise, so a high-IV parent is a chance, not a
                promise. Enter IVs on any copy from its edit sheet.
              </p>
            )}
          </div>
        </div>
      )}

      <PalPicker
        open={picking !== null}
        title={picking === "carrier" ? "Trait carrier" : "Goal pal"}
        onClose={() => setPicking(null)}
        onPick={(pal) => {
          if (picking === "carrier") {
            // straight into the copy editor: the pal's full list is the point
            setEditPal(pal);
          } else updateTraitState((s) => ({ ...s, target: pal }));
        }}
      />
      <PassivePicker
        open={pickingTrait}
        taken={desired}
        allowNewUnnamed
        onClose={() => setPickingTrait(false)}
        onPick={pickDesired}
      />
      <CopySheet pal={editPal} desired={desired} onClose={() => setEditPal(null)} />
      <AltSheet alts={alts} onPick={pickAlt} onClose={() => setAlts(null)} />
      <HatchSheet
        draft={hatch}
        desired={desired}
        showIv={floorCount > 0}
        onRemoveSlot={(i) =>
          setHatch((h) => (h ? { ...h, slots: h.slots.filter((_, q) => q !== i) } : h))
        }
        onAddSlot={() => setHatchPick(true)}
        onIv={(iv) => setHatch((h) => (h ? { ...h, iv } : h))}
        onGender={(g) => setHatch((h) => (h ? { ...h, gender: g } : h))}
        onConfirm={confirmHatch}
        onClose={() => setHatch(null)}
      />
      <PassivePicker
        open={hatchPick}
        taken={hatch?.slots ?? []}
        unnamed={unnamedKeys}
        onClose={() => setHatchPick(false)}
        onPick={(name) => {
          if (name === null) return;
          setHatch((h) => (h && h.slots.length < 4 ? { ...h, slots: [...h.slots, name] } : h));
        }}
      />
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4">
      {children}
    </div>
  );
}

/** Display chips for one box copy: desired passives colored, the rest gray. */
function CopyChips({ copy, desired }: { copy: BoxCopy; desired: readonly string[] }) {
  if (copy.p === null)
    return <span className="text-xs text-ink-muted">Passives not entered yet.</span>;
  if (copy.p.length === 0)
    return <span className="text-xs text-ink-muted">No passives: a clean pal.</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {copy.p.map((n, i) => (
        <span
          key={`${n}-${i}`}
          className={`shrink-0 max-w-full truncate text-[11px] font-semibold rounded-full px-2 py-0.5 ${
            desired.includes(n)
              ? "text-accent bg-accent-soft"
              : "text-ink-muted bg-bg border border-line"
          }`}
        >
          {traitLabel(n)}
        </span>
      ))}
    </span>
  );
}

/** One carrier or hatched copy: identity, its passives, and an edit hook. */
function CopyCard({
  pal,
  copy,
  desired,
  badge,
  note,
  onEdit,
  onRemove,
}: {
  pal: Pal;
  copy: BoxCopy;
  desired: readonly string[];
  badge?: string;
  note?: string;
  onEdit: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 p-2 pl-3 rounded-(--radius-row) bg-surface border border-line">
      <div className="flex items-center gap-2">
        <PalLink pal={pal} className="flex items-center gap-2 min-w-0 flex-1">
          <PalIcon pal={pal} size={36} />
          <PalName pal={pal} />
          <GenderMark gender={copy.g === "m" ? "MALE" : "FEMALE"} />
          {badge && (
            <span className="shrink-0 text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5">
              {badge}
            </span>
          )}
        </PalLink>
        <button
          onClick={onEdit}
          className="pressable shrink-0 text-xs font-semibold text-accent border border-line rounded-full px-2.5 py-1"
        >
          Edit
        </button>
        {onRemove && (
          <button
            onClick={onRemove}
            aria-label={`Remove ${pal.name}`}
            className="pressable w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-ink-muted"
          >
            <CrossIcon className="w-4 h-4" />
          </button>
        )}
      </div>
      <CopyChips copy={copy} desired={desired} />
      {note && <p className="text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

/** Chips for the traits (and IV floors) behind `bits`. */
function TraitChips({
  bits,
  traitKeys,
  ivKeys = [],
}: {
  bits: number;
  traitKeys: string[];
  ivKeys?: IvGoal[];
}) {
  return (
    <>
      {traitKeys.map((k, i) =>
        bits & (1 << i) ? (
          <span
            key={k}
            className="shrink-0 max-w-full truncate text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5"
          >
            {traitLabel(k)}
          </span>
        ) : null
      )}
      {ivKeys.map((g, i) =>
        bits & (1 << (traitKeys.length + i)) ? (
          <span
            key={g.stat}
            className="tnum shrink-0 max-w-full truncate text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5"
          >
            {STAT_LABEL[g.stat]} {g.min}+
          </span>
        ) : null
      )}
    </>
  );
}

function ParentCell({
  parent,
  traitKeys,
  ivKeys,
  onEdit,
}: {
  parent: TraitParent;
  traitKeys: string[];
  ivKeys: IvGoal[];
  onEdit?: () => void;
}) {
  const pal = PALS[parent.species];
  const assumed = parent.junk.filter((j) => j === null).length;
  const junkNames = parent.junk.filter((j): j is string => j !== null);
  const source =
    parent.kind === "holder"
      ? "your carrier"
      : parent.kind === "bred"
        ? "bred above"
        : parent.owned
          ? assumed > 0
            ? "yours, passives not entered"
            : "from your box"
          : "bred above";
  // every parent is editable: even a "bred above" pal can be noted in the
  // box once it exists for real (extra passives included), and the plan
  // recalculates from what you actually have
  const editable = onEdit !== undefined;
  return (
    <div className="flex items-start gap-1.5 min-w-0 flex-1">
      <PalLink pal={pal} className="shrink-0">
        <PalIcon pal={pal} size={36} />
      </PalLink>
      <span className="min-w-0 flex flex-col gap-0.5">
        <PalLink pal={pal} className="flex items-center gap-1 min-w-0">
          <span className="truncate font-medium text-sm">{pal.name}</span>
          {parent.gender && <GenderMark gender={parent.gender} />}
        </PalLink>
        {editable ? (
          <button
            onClick={onEdit}
            className="pressable text-xs text-accent font-semibold truncate text-left"
          >
            {source} · edit
          </button>
        ) : (
          <span className="text-xs text-ink-muted truncate">{source}</span>
        )}
        {(parent.traits > 0 || parent.junk.length > 0) && (
          <span className="flex flex-wrap items-center gap-1">
            {parent.traits > 0 && (
              <TraitChips bits={parent.traitBits} traitKeys={traitKeys} ivKeys={ivKeys} />
            )}
            {junkNames.map((j, i) => (
              <span
                key={`junk-${j}-${i}`}
                className="shrink-0 max-w-full truncate text-[11px] font-semibold text-ink-muted bg-bg border border-line rounded-full px-2 py-0.5"
              >
                {traitLabel(j)}
              </span>
            ))}
            {assumed > 0 && (
              <span className="tnum shrink-0 text-[11px] font-semibold text-ink-muted bg-bg border border-line rounded-full px-2 py-0.5">
                {assumed} assumed {assumed === 1 ? "extra" : "extras"}
              </span>
            )}
          </span>
        )}
      </span>
    </div>
  );
}

function TraitStepCard({
  step,
  index,
  targetIdx,
  traitKeys,
  ivKeys,
  showCake,
  eggHours,
  ivUpTo,
  onHatched,
  onEditPal,
}: {
  step: TraitStep;
  index: number;
  targetIdx: number;
  traitKeys: string[];
  ivKeys: IvGoal[];
  /** cake choice is live: say on every pairing which cake to bake */
  showCake: boolean;
  /** the world's incubation setting, for the per-pairing time estimate */
  eggHours: number;
  /** best inheritable child IVs, when both parents' are measured */
  ivUpTo: { label: string; v: number }[] | null;
  onHatched: () => void;
  onEditPal: (species: number) => void;
}) {
  const child = PALS[step.child];
  const pct =
    step.pKeep >= 0.1 ? String(Math.round(step.pKeep * 100)) : (step.pKeep * 100).toFixed(1);
  return (
    <li className="rounded-(--radius-card) bg-surface border border-line p-3">
      <p className="tnum text-xs font-semibold text-ink-muted mb-2">pairing {index + 1}</p>
      <div className="flex items-start gap-2 min-w-0">
        <ParentCell
          parent={step.a}
          traitKeys={traitKeys}
          ivKeys={ivKeys}
          onEdit={() => onEditPal(step.a.species)}
        />
        <span className="text-ink-muted shrink-0 self-center">×</span>
        <ParentCell
          parent={step.b}
          traitKeys={traitKeys}
          ivKeys={ivKeys}
          onEdit={() => onEditPal(step.b.species)}
        />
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
        <span className="min-w-0 flex-1 flex flex-col gap-0.5">
          <span className="flex items-center gap-2 min-w-0">
            <PalLink pal={child} className="min-w-0">
              <PalName pal={child} />
            </PalLink>
            <button
              onClick={() => onEditPal(step.child)}
              className="pressable shrink-0 text-xs font-semibold text-accent"
            >
              edit
            </button>
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <TraitChips bits={step.childTraitBits} traitKeys={traitKeys} ivKeys={ivKeys} />
            <span className="tnum text-xs text-ink-muted">
              {showCake && (
                <span className={step.cake === "special" ? "font-semibold text-accent" : undefined}>
                  {step.cake === "special" ? "Special Cake" : "Vegetable Cake"}
                  {" · "}
                </span>
              )}
              {pct}% per egg · ~{fmtEggs(step.eggs)} {step.eggs < 1.05 ? "egg" : "eggs"}
              {/* only vegetable differs from 1 cake = 1 egg, so only it shows a
                  count; rounded up, since you can't bake a fraction of a cake */}
              {showCake &&
                step.cake === "vegetable" &&
                ` (${Math.ceil(step.eggs / 2)} ${Math.ceil(step.eggs / 2) === 1 ? "cake" : "cakes"})`}
              {` · ${fmtDuration(stepMinutes(step.eggs, child, eggHours))}`}
              {step.junk > 0 && ` · ${step.junk} unwanted in the pool`}
            </span>
          </span>
          {ivUpTo && (
            <span className="tnum text-xs text-ink-muted">
              can inherit IVs up to {ivUpTo.map((s) => `${s.label} ${s.v}`).join(" · ")}
            </span>
          )}
        </span>
        <span className="ml-auto shrink-0 flex items-center gap-1.5">
          {step.child === targetIdx && step.final && (
            <span className="text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
              goal
            </span>
          )}
          <button
            onClick={onHatched}
            className="pressable text-xs font-semibold text-accent border border-line rounded-full px-2.5 py-1"
          >
            Hatched it
          </button>
        </span>
      </div>
    </li>
  );
}

/** Bottom sheet listing alternative routes, cheapest first. */
function AltSheet({
  alts,
  onPick,
  onClose,
}: {
  alts: Alt[] | null;
  onPick: (alt: Alt) => void;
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
              No other route to offer: every option starts from the same pals. Add more pals to
              your box to open up alternatives.
            </p>
          ) : (
            <>
              <p className="text-sm text-ink-muted">
                Each option starts from different pals of yours. Picking one sets the current
                starters aside; you can bring them back anytime.
              </p>
              <ol className="flex flex-col gap-1.5">
                {alts.map((alt, i) => (
                  <li key={i}>
                    <button
                      onClick={() => onPick(alt)}
                      className="pressable w-full flex items-center gap-1.5 px-3 py-2 min-h-[56px] rounded-(--radius-row) bg-surface border border-line text-sm text-left min-w-0"
                    >
                      <PalIcon pal={PALS[alt.a.species]} size={28} />
                      <span className="truncate shrink">{PALS[alt.a.species].name}</span>
                      <span className="text-ink-muted shrink-0">×</span>
                      <PalIcon pal={PALS[alt.b.species]} size={28} />
                      <span className="truncate shrink">{PALS[alt.b.species].name}</span>
                      <span className="tnum ml-auto shrink-0 text-xs text-ink-muted">
                        ~{fmtEggs(alt.totalEggs)} eggs · {alt.stepCount}{" "}
                        {alt.stepCount === 1 ? "pairing" : "pairings"}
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

/** Bottom sheet for logging what one pairing's keeper actually hatched with. */
function HatchSheet({
  draft,
  desired,
  showIv,
  onRemoveSlot,
  onAddSlot,
  onIv,
  onGender,
  onConfirm,
  onClose,
}: {
  draft: HatchDraft | null;
  desired: readonly string[];
  /** offer IV entry when the goal has floors (the keeper's stats matter) */
  showIv: boolean;
  onRemoveSlot: (i: number) => void;
  onAddSlot: () => void;
  onIv: (iv: HatchDraft["iv"]) => void;
  onGender: (g: Gender) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = draft !== null;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  const pal = draft ? PALS[draft.step.child] : null;
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto mx-auto w-full max-w-md rounded-t-(--radius-sheet) bg-surface-2 text-ink shadow-(--shadow-float) backdrop:bg-transparent flex-col"
      style={{ display: open ? "flex" : "none" }}
    >
      {draft && pal && (
        <div className="p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">Log the hatch</h2>
            <button
              onClick={onClose}
              aria-label="Close"
              className="pressable w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-ink-muted"
            >
              <CrossIcon className="w-5 h-5" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <PalIcon pal={pal} size={36} />
            <PalName pal={pal} />
          </div>
          <p className="text-sm text-ink-muted">
            What did the keeper hatch with? Start from the expected set: remove anything missing
            and add any extras it picked up.
          </p>
          <PassiveChips
            passives={draft.slots}
            desired={desired}
            onRemove={onRemoveSlot}
            onAdd={onAddSlot}
          />
          {showIv && (
            <IvInputs iv={draft.iv} name={`Hatched ${pal.name}`} onChange={onIv} />
          )}
          <div className="flex items-center gap-3">
            <span className="text-sm text-ink-muted">Hatched gender</span>
            <GenderRadio value={draft.gender} onChange={onGender} label="hatched gender" />
          </div>
          <button
            onClick={onConfirm}
            disabled={draft.gender === null}
            className="pressable w-full min-h-[44px] rounded-(--radius-row) bg-accent-soft text-accent font-semibold disabled:opacity-40"
          >
            Add to the plan
          </button>
          <p className="text-xs text-ink-muted">
            It joins your box as a new copy and the rest of the plan recalculates from it.
          </p>
        </div>
      )}
    </dialog>
  );
}

function PrepRow({ step }: { step: PlanStep }) {
  const father = PALS[step.father];
  const mother = PALS[step.mother];
  const child = PALS[step.child];
  return (
    <li className="flex items-center gap-1.5 px-3 py-2 rounded-(--radius-row) bg-surface border border-line text-sm min-w-0">
      <PalLink pal={father} className="flex items-center gap-1.5 min-w-0 shrink">
        <PalIcon pal={father} size={28} />
        <span className="truncate">{father.name}</span>
        <GenderMark gender="MALE" dim />
      </PalLink>
      <span className="text-ink-muted shrink-0">×</span>
      <PalLink pal={mother} className="flex items-center gap-1.5 min-w-0 shrink">
        <PalIcon pal={mother} size={28} />
        <span className="truncate">{mother.name}</span>
        <GenderMark gender="FEMALE" dim />
      </PalLink>
      <span className="text-ink-muted shrink-0 mx-0.5">→</span>
      <PalLink pal={child} className="flex items-center gap-1.5 min-w-0 shrink ml-auto">
        <PalIcon pal={child} size={28} />
        <span className="truncate font-medium">{child.name}</span>
      </PalLink>
    </li>
  );
}

function DoneCard({
  target,
  have,
  steps,
}: {
  target: Pal;
  have: number;
  steps: PlanStep[] | null;
}) {
  const both = have === (M | F);
  const missing: Gender = have & M ? "FEMALE" : "MALE";
  return (
    <div className="rise-in flex flex-col gap-2">
      <Card>
        <p>
          Your <span className="font-medium">{target.name}</span> already is the goal, traits and
          all.
          {both && (
            <>
              {" "}
              You have both genders, so pair two {target.name} together whenever you want eggs
              that keep the traits. A {target.name} pair always hatches {target.name}.
            </>
          )}
          {!both && steps && (
            <>
              {" "}
              To hatch more with these traits, breed{" "}
              {missing === "MALE" ? "a male" : "a female"} {target.name} below, then pair the two.
              A {target.name} pair always hatches {target.name}.
            </>
          )}
          {!both && !steps && (
            <>
              {" "}
              To hatch more with these traits you would need{" "}
              {missing === "MALE" ? "a male" : "a female"} {target.name} as its partner, and none
              can be bred from your box. Catch one, then pair the two: a {target.name} pair always
              hatches {target.name}.
            </>
          )}
        </p>
      </Card>
      {!both && steps && steps.length > 0 && (
        <ol className="flex flex-col gap-1.5">
          {steps.map((st) => (
            <PrepRow key={st.child} step={st} />
          ))}
        </ol>
      )}
    </div>
  );
}
