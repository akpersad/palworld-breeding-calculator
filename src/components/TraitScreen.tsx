"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import { PALS, type Gender, type Pal } from "@/lib/data";
import { toOwnedMap, useBox } from "@/lib/box";
import { M, F, type PlanStep } from "@/lib/planner";
import { distinctTraitKeys, planTraits, type TraitParent, type TraitStep } from "@/lib/trait-planner";
import passivesRaw from "@/data/passives.json";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker, SearchInput } from "./ui";

interface Passive {
  internal: string;
  name: string;
  rank: number;
}
const PASSIVES = (passivesRaw as { passives: Passive[] }).passives;

interface HolderRow {
  pal: Pal;
  gender: Gender;
  /** passive names, or null for an unnamed trait slot; up to 4 */
  traits: (string | null)[];
}

// Keeps picks across client-side trips to pal pages (the screen unmounts
// while a pal page is open). Resets on a full reload, like PlanScreen.
const session: { target: Pal | null; holders: HolderRow[] } = { target: null, holders: [] };

const fmtEggs = (eggs: number) => (eggs < 10 ? eggs.toFixed(1) : String(Math.round(eggs)));

export function TraitScreen() {
  const [target, setTarget] = useState<Pal | null>(() => session.target);
  const [holders, setHolders] = useState<HolderRow[]>(() => session.holders);
  const [picking, setPicking] = useState<"target" | "holder" | null>(null);
  const [traitPickFor, setTraitPickFor] = useState<number | null>(null);
  useEffect(() => {
    session.target = target;
    session.holders = holders;
  }, [target, holders]);

  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);

  const mapped = useMemo(
    () => holders.map((h) => ({ species: h.pal.idx, gender: h.gender, traits: h.traits })),
    [holders]
  );
  const distinct = useMemo(() => distinctTraitKeys(mapped).length, [mapped]);

  const result = useMemo(() => {
    if (!target || mapped.every((h) => h.traits.length === 0)) return null;
    return planTraits(mapped, target.idx, owned);
  }, [target, mapped, owned]);

  useEffect(() => {
    if (!result || !target) return;
    track("trait_plan_viewed", {
      kind: result.kind,
      goal: target.name,
      carriers: holders.length,
      traits: distinct,
      steps: result.kind === "plan" ? result.steps.length : 0,
    });
  }, [result, target, holders.length, distinct]);

  const updateHolder = (i: number, patch: Partial<HolderRow>) =>
    setHolders((hs) => hs.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  const removeHolder = (i: number) => setHolders((hs) => hs.filter((_, j) => j !== i));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <h2 className="px-1 text-sm font-semibold text-ink-muted">
          Trait carriers
          {holders.length > 0 && (
            <span className="tnum font-normal"> · {distinct} of 4 goal slots</span>
          )}
        </h2>
        {holders.map((h, i) => (
          <HolderCard
            key={`${h.pal.internal}-${i}`}
            row={h}
            onChange={(patch) => updateHolder(i, patch)}
            onRemove={() => removeHolder(i)}
            onAddTrait={() => setTraitPickFor(i)}
          />
        ))}
        {holders.length < 6 && (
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
          Mark the pals whose passive skills you want to keep, name the skills if you like, pick
          the pal they should end up in, and Hatchery charts the lineage with the odds at every
          pairing.
        </EmptyState>
      )}

      {result?.kind === "too-many-traits" && (
        <Card>
          <p>
            That is <span className="font-medium">{result.total} distinct traits</span>, but a pal
            can only hold 4 passive skills. Trim a slot, or name traits that are actually the same
            skill so they share one.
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
              <TraitStepCard
                key={i}
                step={st}
                index={i}
                targetIdx={target.idx}
                traitKeys={result.traitKeys}
              />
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
            setHolders((hs) => [...hs, { pal, gender: "MALE", traits: [null] }]);
          else setTarget(pal);
        }}
      />
      <PassivePicker
        open={traitPickFor !== null}
        taken={traitPickFor !== null ? (holders[traitPickFor]?.traits ?? []) : []}
        onClose={() => setTraitPickFor(null)}
        onPick={(name) => {
          if (traitPickFor === null) return;
          setHolders((hs) =>
            hs.map((h, j) => (j === traitPickFor ? { ...h, traits: [...h.traits, name] } : h))
          );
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

function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={`tnum shrink-0 text-xs font-semibold ${rank > 0 ? "text-accent" : "text-ink-muted"}`}
    >
      {rank > 0 ? `+${rank}` : rank}
    </span>
  );
}

function HolderCard({
  row,
  onChange,
  onRemove,
  onAddTrait,
}: {
  row: HolderRow;
  onChange: (patch: Partial<HolderRow>) => void;
  onRemove: () => void;
  onAddTrait: () => void;
}) {
  const removeTrait = (i: number) =>
    onChange({ traits: row.traits.filter((_, j) => j !== i) });
  return (
    <div className="flex flex-col gap-2 p-2 pl-3 rounded-(--radius-row) bg-surface border border-line">
      <div className="flex items-center gap-2">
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
      <div className="flex flex-wrap items-center gap-1.5">
        {row.traits.map((t, i) => (
          <button
            key={`${t ?? "unnamed"}-${i}`}
            onClick={() => removeTrait(i)}
            aria-label={`Remove ${t ?? "unnamed trait"} from ${row.pal.name}`}
            className="pressable flex items-center gap-1 text-xs font-semibold text-accent bg-accent-soft rounded-full pl-2.5 pr-1.5 py-1"
          >
            {t ?? "unnamed trait"}
            <svg
              viewBox="0 0 24 24"
              className="w-3 h-3 opacity-60"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        ))}
        {row.traits.length < 4 && (
          <button
            onClick={onAddTrait}
            className="pressable text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
          >
            + trait
          </button>
        )}
        {row.traits.length === 0 && (
          <span className="text-xs text-ink-muted">No traits marked, this pal is ignored.</span>
        )}
      </div>
    </div>
  );
}

/** Bottom-sheet picker for a passive skill, with an unnamed-slot option. */
function PassivePicker({
  open,
  taken,
  onClose,
  onPick,
}: {
  open: boolean;
  /** traits already on the pal, to keep one skill from being added twice */
  taken: (string | null)[];
  onClose: () => void;
  onPick: (name: string | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = PASSIVES.filter((p) => !taken.includes(p.name));
    if (!q) return pool;
    const starts = pool.filter((p) => p.name.toLowerCase().startsWith(q));
    const contains = pool.filter(
      (p) => !p.name.toLowerCase().startsWith(q) && p.name.toLowerCase().includes(q)
    );
    return [...starts, ...contains];
  }, [query, taken]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto mx-auto w-full max-w-md h-[85dvh] max-h-[85dvh] rounded-t-(--radius-sheet) bg-surface-2 text-ink shadow-(--shadow-float) backdrop:bg-transparent flex-col"
      style={{ display: open ? "flex" : "none" }}
    >
      <div className="p-4 pb-2 border-b border-line">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-semibold">Passive skill</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="pressable w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-ink-muted"
          >
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <SearchInput autoFocus value={query} onChange={setQuery} fieldClassName="bg-bg" />
      </div>
      <ul className="flex-1 overflow-y-auto overscroll-contain p-2">
        <li>
          <button
            onClick={() => {
              onPick(null);
              onClose();
            }}
            className="pressable w-full flex flex-col items-start px-3 py-2 min-h-[52px] rounded-(--radius-row) text-left hover:bg-bg"
          >
            <span className="font-medium">Unnamed trait</span>
            <span className="text-xs text-ink-muted">
              Reserve a slot without naming the skill.
            </span>
          </button>
        </li>
        {results.length === 0 && (
          <li className="p-6 text-center text-ink-muted">
            No passive matches &ldquo;{query}&rdquo;. Check the spelling.
          </li>
        )}
        {results.map((p) => (
          <li key={p.internal}>
            <button
              onClick={() => {
                onPick(p.name);
                onClose();
              }}
              className="pressable w-full flex items-center gap-2 px-3 py-2 min-h-[48px] rounded-(--radius-row) text-left hover:bg-bg"
            >
              <span className="truncate font-medium">{p.name}</span>
              <span className="ml-auto">
                <RankBadge rank={p.rank} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}

/** Chips for the traits behind `bits`: named skills by name, blanks summed. */
function TraitChips({ bits, traitKeys }: { bits: number; traitKeys: (string | null)[] }) {
  const names: string[] = [];
  let blanks = 0;
  traitKeys.forEach((k, i) => {
    if (!(bits & (1 << i))) return;
    if (k !== null) names.push(k);
    else blanks++;
  });
  return (
    <>
      {names.map((n) => (
        <span
          key={n}
          className="shrink-0 max-w-full truncate text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5"
        >
          {n}
        </span>
      ))}
      {blanks > 0 && (
        <span className="tnum shrink-0 text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5">
          {blanks} {blanks === 1 ? "trait" : "traits"}
        </span>
      )}
    </>
  );
}

function ParentCell({ parent, traitKeys }: { parent: TraitParent; traitKeys: (string | null)[] }) {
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
    <PalLink pal={pal} className="flex items-start gap-1.5 min-w-0 flex-1">
      <PalIcon pal={pal} size={36} />
      <span className="min-w-0 flex flex-col gap-0.5">
        <span className="flex items-center gap-1 min-w-0">
          <span className="truncate font-medium text-sm">{pal.name}</span>
          {parent.gender && <GenderMark gender={parent.gender} />}
        </span>
        <span className="text-xs text-ink-muted truncate">{source}</span>
        {parent.traits > 0 && (
          <span className="flex flex-wrap items-center gap-1">
            <TraitChips bits={parent.traitBits} traitKeys={traitKeys} />
          </span>
        )}
      </span>
    </PalLink>
  );
}

function TraitStepCard({
  step,
  index,
  targetIdx,
  traitKeys,
}: {
  step: TraitStep;
  index: number;
  targetIdx: number;
  traitKeys: (string | null)[];
}) {
  const child = PALS[step.child];
  const pct = step.pKeep >= 0.1 ? Math.round(step.pKeep * 100) : (step.pKeep * 100).toFixed(0);
  return (
    <li className="rounded-(--radius-card) bg-surface border border-line p-3">
      <p className="tnum text-xs font-semibold text-ink-muted mb-2">pairing {index + 1}</p>
      <div className="flex items-start gap-2 min-w-0">
        <ParentCell parent={step.a} traitKeys={traitKeys} />
        <span className="text-ink-muted shrink-0 self-center">×</span>
        <ParentCell parent={step.b} traitKeys={traitKeys} />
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
            <span className="flex flex-wrap items-center gap-1">
              <TraitChips bits={step.childTraitBits} traitKeys={traitKeys} />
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
