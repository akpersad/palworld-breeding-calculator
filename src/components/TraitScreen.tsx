"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import { byInternal, PALS, type Gender, type Pal } from "@/lib/data";
import { toOwnedMap, useBox } from "@/lib/box";
import { M, F, type PlanStep } from "@/lib/planner";
import {
  distinctTraitKeys,
  planTraits,
  type TraitParent,
  type TraitStep,
} from "@/lib/trait-planner";
import {
  resetTraitState,
  updateTraitState,
  useTraitState,
  type HolderRow,
  type PassiveSlot,
} from "@/lib/trait-store";
import passivesRaw from "@/data/passives.json";
import { EmptyState, GenderMark, PalIcon, PalLink, PalName, PickerButton, PalPicker, SearchInput } from "./ui";

interface Passive {
  internal: string;
  name: string;
  rank: number;
}
const PASSIVES = (passivesRaw as { passives: Passive[] }).passives;

const MAX_CARRIERS = 6;

const isUnnamedKey = (name: string) => name.startsWith("#");
const traitLabel = (k: string | null) =>
  k === null ? "unnamed trait" : isUnnamedKey(k) ? `trait ${k.slice(1)}` : k;

const fmtEggs = (eggs: number) => (eggs < 10 ? eggs.toFixed(1) : String(Math.round(eggs)));

/** A pending checkpoint: what the child of one pairing actually hatched with. */
interface HatchDraft {
  step: TraitStep;
  slots: PassiveSlot[];
  gender: Gender | null;
}

type PassivePickFor =
  | { kind: "holder"; index: number }
  | { kind: "hatch" }
  | { kind: "partner"; internal: string };

export function TraitScreen() {
  const { target, holders, partnerJunk, seq } = useTraitState();
  const [picking, setPicking] = useState<"target" | "holder" | null>(null);
  const [passivePick, setPassivePick] = useState<PassivePickFor | null>(null);
  const [hatch, setHatch] = useState<HatchDraft | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setHolders = (up: (hs: HolderRow[]) => HolderRow[]) =>
    updateTraitState((s) => ({ ...s, holders: up(s.holders) }));

  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);

  const mapped = useMemo(
    () =>
      holders.map((h) => ({
        species: h.pal.idx,
        gender: h.gender,
        traits: h.passives.filter((p) => p.wanted).map((p) => p.name),
        junk: h.passives.filter((p) => !p.wanted).map((p) => p.name),
      })),
    [holders]
  );
  const distinct = useMemo(() => distinctTraitKeys(mapped).length, [mapped]);
  const junkMap = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const [internal, names] of Object.entries(partnerJunk)) {
      const pal = byInternal.get(internal);
      if (pal && names.length) m.set(pal.idx, names);
    }
    return m;
  }, [partnerJunk]);

  const result = useMemo(() => {
    if (!target || mapped.every((h) => h.traits.length === 0)) return null;
    return planTraits(mapped, target.idx, owned, junkMap);
  }, [target, mapped, owned, junkMap]);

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

  // holders the current plan actually breeds from, to flag logged hatches
  // whose extra passives priced them out
  const usedHolders = useMemo(() => {
    const s = new Set<number>();
    if (result?.kind === "plan")
      for (const st of result.steps)
        for (const p of [st.a, st.b])
          if (p.kind === "holder" && p.holder !== undefined) s.add(p.holder);
    return s;
  }, [result]);

  const updateHolder = (i: number, patch: Partial<HolderRow>) =>
    setHolders((hs) => hs.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  const removeHolder = (i: number) => setHolders((hs) => hs.filter((_, j) => j !== i));
  const togglePassive = (i: number, p: number) =>
    setHolders((hs) =>
      hs.map((h, j) =>
        j === i
          ? {
              ...h,
              passives: h.passives.map((s, q) => (q === p ? { ...s, wanted: !s.wanted } : s)),
            }
          : h
      )
    );
  const removePassive = (i: number, p: number) =>
    setHolders((hs) =>
      hs.map((h, j) => (j === i ? { ...h, passives: h.passives.filter((_, q) => q !== p) } : h))
    );

  const pickPassive = (name: string | null) => {
    const resolved = name ?? `#${seq}`;
    if (name === null) updateTraitState((s) => ({ ...s, seq: s.seq + 1 }));
    if (!passivePick) return;
    if (passivePick.kind === "holder") {
      const at = passivePick.index;
      setHolders((hs) =>
        hs.map((h, j) =>
          j === at && h.passives.length < 4
            ? { ...h, passives: [...h.passives, { name: resolved, wanted: true }] }
            : h
        )
      );
    } else if (passivePick.kind === "hatch") {
      setHatch((h) =>
        h && h.slots.length < 4
          ? { ...h, slots: [...h.slots, { name: resolved, wanted: false }] }
          : h
      );
    } else {
      const key = passivePick.internal;
      updateTraitState((s) => {
        const cur = s.partnerJunk[key] ?? [];
        if (cur.length >= 4 || cur.includes(resolved)) return s;
        return { ...s, partnerJunk: { ...s.partnerJunk, [key]: [...cur, resolved] } };
      });
      track("trait_partner_extras", { partner: key });
    }
  };
  const removePartnerJunk = (internal: string, name: string) =>
    updateTraitState((s) => {
      const next = (s.partnerJunk[internal] ?? []).filter((n) => n !== name);
      const copy = { ...s.partnerJunk };
      if (next.length === 0) delete copy[internal];
      else copy[internal] = next;
      return { ...s, partnerJunk: copy };
    });

  const openHatch = (step: TraitStep, traitKeys: (string | null)[]) => {
    const slots: PassiveSlot[] = [];
    traitKeys.forEach((k, i) => {
      if (k !== null && step.childTraitBits & (1 << i)) slots.push({ name: k, wanted: true });
    });
    setHatch({ step, slots, gender: null });
  };
  const confirmHatch = () => {
    if (!hatch || !hatch.gender) return;
    const pal = PALS[hatch.step.child];
    setHolders((hs) => [
      ...hs,
      { pal, gender: hatch.gender!, passives: hatch.slots, hatched: true },
    ]);
    track("trait_hatch_logged", {
      child: pal.name,
      extras: hatch.slots.filter((s) => !s.wanted).length,
    });
    setHatch(null);
  };

  const hasAnything = target !== null || holders.length > 0 || Object.keys(partnerJunk).length > 0;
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

  const carriers = holders.map((h, i) => ({ h, i })).filter((x) => !x.h.hatched);
  const hatched = holders.map((h, i) => ({ h, i })).filter((x) => x.h.hatched);

  const pickTaken: string[] =
    passivePick?.kind === "holder"
      ? (holders[passivePick.index]?.passives.map((p) => p.name) ?? [])
      : passivePick?.kind === "hatch"
        ? (hatch?.slots.map((s) => s.name) ?? [])
        : passivePick
          ? (partnerJunk[passivePick.internal] ?? [])
          : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-ink-muted">
            Trait carriers
            {holders.length > 0 && (
              <span className="tnum font-normal"> · {distinct} of 4 goal slots</span>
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
        {carriers.map(({ h, i }) => (
          <HolderCard
            key={`${h.pal.internal}-${i}`}
            row={h}
            onChange={(patch) => updateHolder(i, patch)}
            onRemove={() => removeHolder(i)}
            onTogglePassive={(p) => togglePassive(i, p)}
            onRemovePassive={(p) => removePassive(i, p)}
            onAddPassive={() => setPassivePick({ kind: "holder", index: i })}
          />
        ))}
        {carriers.length < MAX_CARRIERS && (
          <button
            onClick={() => setPicking("holder")}
            className="pressable w-full flex items-center gap-3 p-3 min-h-[56px] rounded-(--radius-row) border border-dashed border-line text-left text-ink-muted"
          >
            <span className="w-9 h-9 rounded-full border border-dashed border-line bg-bg shrink-0 flex items-center justify-center text-lg leading-none">
              +
            </span>
            {carriers.length === 0 ? "Add a pal with passives you want" : "Add another carrier"}
          </button>
        )}
        {holders.some((h) => h.passives.length > 0) && (
          <p className="px-1 text-xs text-ink-muted">
            Tap a passive to flip it between passing to the goal (colored) and just riding along
            (gray). Enter everything the pal carries so the odds are honest.
          </p>
        )}
      </div>

      {hatched.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h2 className="px-1 text-sm font-semibold text-ink-muted">Hatched along the way</h2>
          {hatched.map(({ h, i }) => (
            <HolderCard
              key={`hatched-${h.pal.internal}-${i}`}
              row={h}
              badge="hatched"
              note={
                result?.kind === "plan" &&
                h.passives.some((p) => p.wanted) &&
                !usedHolders.has(i)
                  ? "The plan does not use this one. Its extra passives make re-hatching cheaper than breeding through it."
                  : undefined
              }
              onChange={(patch) => updateHolder(i, patch)}
              onRemove={() => removeHolder(i)}
              onTogglePassive={(p) => togglePassive(i, p)}
              onRemovePassive={(p) => removePassive(i, p)}
              onAddPassive={() => setPassivePick({ kind: "holder", index: i })}
            />
          ))}
        </div>
      )}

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
          Add the pals whose passive skills you want to keep and enter everything each one
          carries, keeping the passives you want colored in. Pick the pal they should end up in,
          and Hatchery charts the lineage with honest odds at every pairing. Log each hatch as
          you go and the plan updates from what you actually got.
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
                onHatched={() => openHatch(st, result.traitKeys)}
                onPartnerExtras={(internal) => setPassivePick({ kind: "partner", internal })}
                onRemovePartnerExtra={removePartnerJunk}
              />
            ))}
          </ol>
          <div className="px-1 text-xs text-ink-muted flex flex-col gap-1">
            <p>
              Keep intermediate children that hatch with exactly the marked traits and nothing
              extra. Anything else dilutes the next pairing.
            </p>
            <p>
              Odds count every passive you entered on your carriers. Plain partners are assumed
              passive-free: if the one you use has extras, add them on its pairing so the odds
              stay honest.
            </p>
            <p>
              After each hatch, tap &ldquo;Hatched it&rdquo; on that pairing and log what you got.
              The rest of the plan recalculates from your real pal. The egg total also allows for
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
          if (picking === "holder") {
            const at = holders.length;
            setHolders((hs) => [...hs, { pal, gender: "MALE", passives: [], hatched: false }]);
            // straight into passive entry: the pal's full list is the point
            setPassivePick({ kind: "holder", index: at });
          } else updateTraitState((s) => ({ ...s, target: pal }));
        }}
      />
      <PassivePicker
        open={passivePick !== null}
        taken={pickTaken}
        allowUnnamed={passivePick?.kind === "holder"}
        onClose={() => setPassivePick(null)}
        onPick={pickPassive}
      />
      <HatchSheet
        draft={hatch}
        onToggle={(p) =>
          setHatch((h) =>
            h
              ? {
                  ...h,
                  slots: h.slots.map((s, q) => (q === p ? { ...s, wanted: !s.wanted } : s)),
                }
              : h
          )
        }
        onRemoveSlot={(p) =>
          setHatch((h) => (h ? { ...h, slots: h.slots.filter((_, q) => q !== p) } : h))
        }
        onAddSlot={() => setPassivePick({ kind: "hatch" })}
        onGender={(g) => setHatch((h) => (h ? { ...h, gender: g } : h))}
        onConfirm={confirmHatch}
        onClose={() => setHatch(null)}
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

function CrossIcon({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function GenderToggle({
  value,
  onChange,
  label,
}: {
  value: Gender | null;
  onChange: (g: Gender) => void;
  label: string;
}) {
  return (
    <div
      className="flex rounded-full border border-line overflow-hidden shrink-0"
      role="radiogroup"
      aria-label={label}
    >
      {(["MALE", "FEMALE"] as const).map((g) => {
        const on = value === g;
        const male = g === "MALE";
        return (
          <button
            key={g}
            role="radio"
            aria-checked={on}
            aria-label={male ? "male" : "female"}
            onClick={() => onChange(g)}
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
  );
}

/** Editable chips for a pal's passives: tap flips wanted, the cross removes. */
function PassiveChips({
  slots,
  onToggle,
  onRemove,
  onAdd,
}: {
  slots: PassiveSlot[];
  onToggle: (i: number) => void;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {slots.map((s, i) => (
        <span
          key={`${s.name}-${i}`}
          className={`flex items-center rounded-full text-xs font-semibold ${
            s.wanted ? "text-accent bg-accent-soft" : "text-ink-muted bg-bg border border-line"
          }`}
        >
          <button
            onClick={() => onToggle(i)}
            aria-pressed={s.wanted}
            aria-label={`${traitLabel(s.name)}: ${s.wanted ? "passes to the goal" : "rides along"}`}
            className="pressable pl-2.5 py-1"
          >
            {traitLabel(s.name)}
          </button>
          <button
            onClick={() => onRemove(i)}
            aria-label={`Remove ${traitLabel(s.name)}`}
            className="pressable pl-1 pr-1.5 py-1"
          >
            <CrossIcon className="w-3 h-3 opacity-60" />
          </button>
        </span>
      ))}
      {slots.length < 4 && (
        <button
          onClick={onAdd}
          className="pressable text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
        >
          + passive
        </button>
      )}
    </div>
  );
}

function HolderCard({
  row,
  badge,
  note,
  onChange,
  onRemove,
  onTogglePassive,
  onRemovePassive,
  onAddPassive,
}: {
  row: HolderRow;
  badge?: string;
  note?: string;
  onChange: (patch: Partial<HolderRow>) => void;
  onRemove: () => void;
  onTogglePassive: (i: number) => void;
  onRemovePassive: (i: number) => void;
  onAddPassive: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 p-2 pl-3 rounded-(--radius-row) bg-surface border border-line">
      <div className="flex items-center gap-2">
        <PalLink pal={row.pal} className="flex items-center gap-2 min-w-0 flex-1">
          <PalIcon pal={row.pal} size={36} />
          <PalName pal={row.pal} />
          {badge && (
            <span className="shrink-0 text-[11px] font-semibold text-accent bg-accent-soft rounded-full px-2 py-0.5">
              {badge}
            </span>
          )}
        </PalLink>
        <GenderToggle
          value={row.gender}
          onChange={(gender) => onChange({ gender })}
          label={`${row.pal.name} gender`}
        />
        <button
          onClick={onRemove}
          aria-label={`Remove ${row.pal.name}`}
          className="pressable w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-ink-muted"
        >
          <CrossIcon className="w-4 h-4" />
        </button>
      </div>
      <PassiveChips
        slots={row.passives}
        onToggle={onTogglePassive}
        onRemove={onRemovePassive}
        onAdd={onAddPassive}
      />
      {row.passives.length === 0 && (
        <span className="text-xs text-ink-muted">
          No passives yet. Add everything this pal carries, then keep the ones you want colored.
        </span>
      )}
      {row.passives.length > 0 && row.passives.every((p) => !p.wanted) && (
        <span className="text-xs text-ink-muted">
          Nothing marked to pass on, this pal is ignored.
        </span>
      )}
      {note && <p className="text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

/** Bottom-sheet picker for a passive skill, with an optional unnamed slot. */
function PassivePicker({
  open,
  taken,
  allowUnnamed,
  onClose,
  onPick,
}: {
  open: boolean;
  /** passives already on the pal, to keep one skill from being added twice */
  taken: string[];
  allowUnnamed: boolean;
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
            <CrossIcon className="w-5 h-5" />
          </button>
        </div>
        <SearchInput autoFocus value={query} onChange={setQuery} fieldClassName="bg-bg" />
      </div>
      <ul className="flex-1 overflow-y-auto overscroll-contain p-2">
        {allowUnnamed && (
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
        )}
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
    if (k !== null) names.push(traitLabel(k));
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

function ParentCell({
  parent,
  traitKeys,
  onPartnerExtras,
  onRemovePartnerExtra,
}: {
  parent: TraitParent;
  traitKeys: (string | null)[];
  onPartnerExtras?: (internal: string) => void;
  onRemovePartnerExtra?: (internal: string, name: string) => void;
}) {
  const pal = PALS[parent.species];
  const source =
    parent.kind === "holder"
      ? "your carrier"
      : parent.kind === "bred"
        ? "bred above"
        : parent.owned
          ? "from your box"
          : "bred above";
  const isPartner = parent.kind === "partner";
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
        <span className="text-xs text-ink-muted truncate">{source}</span>
        {(parent.traits > 0 || parent.junk.length > 0 || isPartner) && (
          <span className="flex flex-wrap items-center gap-1">
            {parent.traits > 0 && <TraitChips bits={parent.traitBits} traitKeys={traitKeys} />}
            {parent.junk.map((j, i) =>
              isPartner && j !== null && onRemovePartnerExtra ? (
                <button
                  key={`junk-${j}-${i}`}
                  onClick={() => onRemovePartnerExtra(pal.internal, j)}
                  aria-label={`Remove ${j} from ${pal.name}`}
                  className="pressable shrink-0 max-w-full truncate text-[11px] font-semibold text-ink-muted bg-bg border border-line rounded-full px-2 py-0.5"
                >
                  {j} ×
                </button>
              ) : (
                <span
                  key={`junk-${j ?? "extra"}-${i}`}
                  className="shrink-0 max-w-full truncate text-[11px] font-semibold text-ink-muted bg-bg border border-line rounded-full px-2 py-0.5"
                >
                  {j ?? "extra"}
                </span>
              )
            )}
            {isPartner && onPartnerExtras && parent.junk.length < 4 && (
              <button
                onClick={() => onPartnerExtras(pal.internal)}
                className="pressable shrink-0 text-[11px] font-semibold text-ink-muted border border-dashed border-line rounded-full px-2 py-0.5"
              >
                + extras
              </button>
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
  onHatched,
  onPartnerExtras,
  onRemovePartnerExtra,
}: {
  step: TraitStep;
  index: number;
  targetIdx: number;
  traitKeys: (string | null)[];
  onHatched: () => void;
  onPartnerExtras: (internal: string) => void;
  onRemovePartnerExtra: (internal: string, name: string) => void;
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
          onPartnerExtras={onPartnerExtras}
          onRemovePartnerExtra={onRemovePartnerExtra}
        />
        <span className="text-ink-muted shrink-0 self-center">×</span>
        <ParentCell
          parent={step.b}
          traitKeys={traitKeys}
          onPartnerExtras={onPartnerExtras}
          onRemovePartnerExtra={onRemovePartnerExtra}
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
        <PalLink pal={child} className="flex items-center gap-2 min-w-0 flex-1">
          <PalIcon pal={child} size={36} />
          <span className="min-w-0 flex flex-col gap-0.5">
            <PalName pal={child} />
            <span className="flex flex-wrap items-center gap-1">
              <TraitChips bits={step.childTraitBits} traitKeys={traitKeys} />
              <span className="tnum text-xs text-ink-muted">
                {pct}% per egg · ~{fmtEggs(step.eggs)} {step.eggs < 1.05 ? "egg" : "eggs"}
                {step.junk > 0 &&
                  ` · ${step.junk} unwanted in the pool`}
              </span>
            </span>
          </span>
        </PalLink>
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

/** Bottom sheet for logging what one pairing's keeper actually hatched with. */
function HatchSheet({
  draft,
  onToggle,
  onRemoveSlot,
  onAddSlot,
  onGender,
  onConfirm,
  onClose,
}: {
  draft: HatchDraft | null;
  onToggle: (i: number) => void;
  onRemoveSlot: (i: number) => void;
  onAddSlot: () => void;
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
            What did the keeper hatch with? Start from the expected set: remove anything missing,
            add any extras, and keep the passives that should still pass on colored.
          </p>
          <PassiveChips
            slots={draft.slots}
            onToggle={onToggle}
            onRemove={onRemoveSlot}
            onAdd={onAddSlot}
          />
          <div className="flex items-center gap-3">
            <span className="text-sm text-ink-muted">Hatched gender</span>
            <GenderToggle value={draft.gender} onChange={onGender} label="hatched gender" />
          </div>
          <button
            onClick={onConfirm}
            disabled={draft.gender === null}
            className="pressable w-full min-h-[44px] rounded-(--radius-row) bg-accent-soft text-accent font-semibold disabled:opacity-40"
          >
            Add to the plan
          </button>
          <p className="text-xs text-ink-muted">
            It joins your carriers as a hatched pal and the rest of the plan recalculates from
            it.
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
