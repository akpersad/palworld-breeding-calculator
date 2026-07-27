"use client";

import { useEffect, useMemo, useState } from "react";
import { PALS, type Gender, type Pal } from "@/lib/data";
import { toOwnedMap, useBox } from "@/lib/box";
import { M, F, type PlanStep } from "@/lib/planner";
import { planTraits, type TraitParent, type TraitStep } from "@/lib/trait-planner";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker } from "./ui";

interface HolderRow {
  pal: Pal;
  gender: Gender;
  traits: number;
}

// Keeps picks across client-side trips to pal pages (the screen unmounts
// while a pal page is open). Resets on a full reload, like PlanScreen.
const session: { target: Pal | null; holders: HolderRow[] } = { target: null, holders: [] };

const fmtEggs = (eggs: number) => (eggs < 10 ? eggs.toFixed(1) : String(Math.round(eggs)));

export function TraitScreen() {
  const [target, setTarget] = useState<Pal | null>(() => session.target);
  const [holders, setHolders] = useState<HolderRow[]>(() => session.holders);
  const [picking, setPicking] = useState<"target" | "holder" | null>(null);
  useEffect(() => {
    session.target = target;
    session.holders = holders;
  }, [target, holders]);

  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);

  const total = holders.reduce((sum, h) => sum + h.traits, 0);

  const result = useMemo(() => {
    if (!target || holders.length === 0) return null;
    return planTraits(
      holders.map((h) => ({ species: h.pal.idx, gender: h.gender, traits: h.traits })),
      target.idx,
      owned
    );
  }, [target, holders, owned]);

  const updateHolder = (i: number, patch: Partial<HolderRow>) =>
    setHolders((hs) => hs.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  const removeHolder = (i: number) => setHolders((hs) => hs.filter((_, j) => j !== i));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <h2 className="px-1 text-sm font-semibold text-ink-muted">
          Trait carriers
          {holders.length > 0 && <span className="tnum font-normal"> · {total} of 4 traits</span>}
        </h2>
        {holders.map((h, i) => (
          <HolderCard
            key={`${h.pal.internal}-${i}`}
            row={h}
            canAddTrait={total < 4}
            onChange={(patch) => updateHolder(i, patch)}
            onRemove={() => removeHolder(i)}
          />
        ))}
        {holders.length < 4 && total < 4 && (
          <button
            onClick={() => setPicking("holder")}
            className="pressable w-full flex items-center gap-3 p-3 min-h-[56px] rounded-(--radius-row) border border-dashed border-line text-left text-ink-muted"
          >
            <span className="w-9 h-9 rounded-full border border-dashed border-line bg-bg shrink-0 flex items-center justify-center text-lg leading-none">
              +
            </span>
            {holders.length === 0 ? "Add a pal with traits you want" : "Add another carrier"}
          </button>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <h2 className="px-1 text-sm font-semibold text-ink-muted">Goal pal</h2>
        <PickerButton
          pal={target}
          placeholder="Where should the traits end up?"
          onClick={() => setPicking("target")}
        />
      </div>

      {!result && (
        <EmptyState title="Move traits, not just species">
          Mark the pals whose passive skills you want to keep, pick the pal they should end up in,
          and Hatchery charts the lineage with the odds at every pairing.
        </EmptyState>
      )}

      {result?.kind === "too-many-traits" && (
        <Card>
          <p>
            That is <span className="font-medium">{result.total} traits</span>, but a pal can only
            hold 4 passive skills. Trim the trait counts or drop a carrier.
          </p>
        </Card>
      )}

      {result?.kind === "unreachable" && target && (
        <Card>
          {result.selfOnly ? (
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
          <h2 className="px-1 text-sm font-semibold text-ink-muted">
            {result.steps.length} {result.steps.length === 1 ? "pairing" : "pairings"} · ~
            {fmtEggs(result.totalEggs)} eggs expected
          </h2>
          <ol className="flex flex-col gap-2">
            {result.steps.map((st, i) => (
              <TraitStepCard key={i} step={st} index={i} targetIdx={target.idx} />
            ))}
          </ol>
          <div className="px-1 text-xs text-ink-muted flex flex-col gap-1">
            <p>
              Keep intermediate children that hatch with exactly the marked traits and nothing
              extra. Stray passives make the next pairing harder.
            </p>
            <p>
              Odds assume parents carry only the traits you marked. The egg total also allows for
              re-hatching when a pairing needs a specific gender.
            </p>
          </div>
        </div>
      )}

      <PalPicker
        open={picking !== null}
        title={picking === "holder" ? "Trait carrier" : "Goal pal"}
        onClose={() => setPicking(null)}
        onPick={(pal) => {
          if (picking === "holder")
            setHolders((hs) => [...hs, { pal, gender: "MALE", traits: 1 }]);
          else setTarget(pal);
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

function HolderCard({
  row,
  canAddTrait,
  onChange,
  onRemove,
}: {
  row: HolderRow;
  canAddTrait: boolean;
  onChange: (patch: Partial<HolderRow>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-center gap-2 p-2 pl-3 rounded-(--radius-row) bg-surface border border-line">
      <PalLink pal={row.pal} className="flex items-center gap-2 min-w-0 flex-1">
        <PalIcon pal={row.pal} size={36} />
        <PalName pal={row.pal} />
      </PalLink>
      <div
        className="flex rounded-full border border-line overflow-hidden shrink-0"
        role="radiogroup"
        aria-label={`${row.pal.name} gender`}
      >
        {(["MALE", "FEMALE"] as const).map((g) => {
          const on = row.gender === g;
          const male = g === "MALE";
          return (
            <button
              key={g}
              role="radio"
              aria-checked={on}
              aria-label={male ? "male" : "female"}
              onClick={() => onChange({ gender: g })}
              className={`pressable w-9 h-9 text-[15px] font-semibold ${
                on
                  ? male
                    ? "bg-male-soft text-male"
                    : "bg-female-soft text-female"
                  : "bg-transparent text-ink-muted"
              }`}
            >
              {male ? "♂" : "♀"}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={() => onChange({ traits: row.traits - 1 })}
          disabled={row.traits <= 1}
          aria-label={`Fewer traits on ${row.pal.name}`}
          className="pressable w-8 h-9 rounded-full text-ink-muted disabled:opacity-30"
        >
          −
        </button>
        <span className="tnum text-sm font-semibold w-4 text-center" aria-live="polite">
          {row.traits}
        </span>
        <button
          onClick={() => onChange({ traits: row.traits + 1 })}
          disabled={row.traits >= 4 || !canAddTrait}
          aria-label={`More traits on ${row.pal.name}`}
          className="pressable w-8 h-9 rounded-full text-ink-muted disabled:opacity-30"
        >
          +
        </button>
      </div>
      <button
        onClick={onRemove}
        aria-label={`Remove ${row.pal.name}`}
        className="pressable w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-ink-muted"
      >
        <svg
          viewBox="0 0 24 24"
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

function TraitChip({ traits }: { traits: number }) {
  return (
    <span className="tnum shrink-0 text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5">
      {traits} {traits === 1 ? "trait" : "traits"}
    </span>
  );
}

function ParentCell({ parent }: { parent: TraitParent }) {
  const pal = PALS[parent.species];
  const source =
    parent.kind === "holder"
      ? "your carrier"
      : parent.kind === "bred"
        ? "bred above"
        : parent.owned
          ? "from your box"
          : "bred above";
  return (
    <PalLink pal={pal} className="flex items-center gap-1.5 min-w-0 flex-1">
      <PalIcon pal={pal} size={36} />
      <span className="min-w-0 flex flex-col gap-0.5">
        <span className="flex items-center gap-1 min-w-0">
          <span className="truncate font-medium text-sm">{pal.name}</span>
          {parent.gender && <GenderMark gender={parent.gender} />}
        </span>
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs text-ink-muted truncate">{source}</span>
          {parent.traits > 0 && <TraitChip traits={parent.traits} />}
        </span>
      </span>
    </PalLink>
  );
}

function TraitStepCard({
  step,
  index,
  targetIdx,
}: {
  step: TraitStep;
  index: number;
  targetIdx: number;
}) {
  const child = PALS[step.child];
  const pct = step.pKeep >= 0.1 ? Math.round(step.pKeep * 100) : (step.pKeep * 100).toFixed(0);
  return (
    <li className="rounded-(--radius-card) bg-surface border border-line p-3">
      <p className="tnum text-xs font-semibold text-ink-muted mb-2">pairing {index + 1}</p>
      <div className="flex items-center gap-2 min-w-0">
        <ParentCell parent={step.a} />
        <span className="text-ink-muted shrink-0">×</span>
        <ParentCell parent={step.b} />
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
        <PalLink pal={child} className="flex items-center gap-2 min-w-0 flex-1">
          <PalIcon pal={child} size={36} />
          <span className="min-w-0 flex flex-col gap-0.5">
            <PalName pal={child} />
            <span className="flex items-center gap-1.5">
              <TraitChip traits={step.childTraits} />
              <span className="tnum text-xs text-ink-muted">
                {pct}% per egg · ~{fmtEggs(step.eggs)} {step.eggs < 1.05 ? "egg" : "eggs"}
              </span>
            </span>
          </span>
        </PalLink>
        {step.child === targetIdx && step.final && (
          <span className="ml-auto shrink-0 text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
            goal
          </span>
        )}
      </div>
    </li>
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
