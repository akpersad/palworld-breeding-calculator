"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import type { Gender, Pal } from "@/lib/data";
import { getBox, setCopies } from "@/lib/box";
import type { BoxCopy, BoxIv } from "@/lib/box-shared";
import passivesRaw from "@/data/passives.json";
import { PalIcon, PalName, SearchInput } from "./ui";

interface Passive {
  internal: string;
  name: string;
  rank: number;
}
const PASSIVES = (passivesRaw as { passives: Passive[] }).passives;

export const isUnnamedKey = (name: string) => name.startsWith("#");

const IV_FIELDS: { key: keyof BoxIv; label: string }[] = [
  { key: "h", label: "HP" },
  { key: "a", label: "ATK" },
  { key: "d", label: "DEF" },
];

/** Three small 0-100 inputs for a copy's measured IVs; blank = unknown. */
export function IvInputs({
  iv,
  name,
  caption = "IVs",
  onChange,
}: {
  iv: BoxIv | undefined;
  /** accessible prefix, e.g. "Lamball copy 1" */
  name: string;
  caption?: string;
  onChange: (iv: BoxIv | undefined) => void;
}) {
  const set = (key: keyof BoxIv, raw: string) => {
    const next: BoxIv = { ...iv };
    const n = Math.round(Number(raw));
    if (raw.trim() === "" || !Number.isFinite(n)) delete next[key];
    else next[key] = Math.min(100, Math.max(0, n));
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-ink-muted">{caption}</span>
      {IV_FIELDS.map(({ key, label }) => (
        <label key={key} className="flex items-center gap-1 text-xs text-ink-muted">
          {label}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            placeholder="?"
            value={iv?.[key] ?? ""}
            onChange={(e) => set(key, e.target.value)}
            aria-label={`${name} ${label} IV`}
            className="tnum w-13 h-8 px-1 text-center font-semibold bg-bg border border-line rounded-lg [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
        </label>
      ))}
    </div>
  );
}
export const traitLabel = (k: string | null) =>
  k === null ? "unknown passive" : isUnnamedKey(k) ? `trait ${k.slice(1)}` : k;

export function CrossIcon({ className }: { className: string }) {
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

export function GenderRadio({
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

/**
 * Chips for a copy's passives. Classification is automatic: passives in
 * `desired` color in (they pass to the goal), everything else is gray and
 * just rides along. The cross removes.
 */
export function PassiveChips({
  passives,
  desired,
  onRemove,
  onAdd,
}: {
  passives: string[];
  desired: readonly string[];
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {passives.map((name, i) => {
        const wanted = desired.includes(name);
        return (
          <span
            key={`${name}-${i}`}
            className={`flex items-center rounded-full text-xs font-semibold ${
              wanted ? "text-accent bg-accent-soft" : "text-ink-muted bg-bg border border-line"
            }`}
          >
            <span className="pl-2.5 py-1">{traitLabel(name)}</span>
            <button
              onClick={() => onRemove(i)}
              aria-label={`Remove ${traitLabel(name)}`}
              className="pressable pl-1 pr-1.5 py-1"
            >
              <CrossIcon className="w-3 h-3 opacity-60" />
            </button>
          </span>
        );
      })}
      {passives.length < 4 && (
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

/** Bottom-sheet picker for a passive skill, with optional unnamed-trait rows. */
export function PassivePicker({
  open,
  taken,
  unnamed = [],
  allowNewUnnamed = false,
  onClose,
  onPick,
}: {
  open: boolean;
  /** passives already on the pal, to keep one skill from being added twice */
  taken: string[];
  /** existing unnamed trait keys ("#n") offered as picks */
  unnamed?: string[];
  /** offer reserving a brand-new unnamed slot (onPick(null)) */
  allowNewUnnamed?: boolean;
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
  const unnamedFree = unnamed.filter((k) => !taken.includes(k));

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
        {unnamedFree.map((k) => (
          <li key={k}>
            <button
              onClick={() => {
                onPick(k);
                onClose();
              }}
              className="pressable w-full flex flex-col items-start px-3 py-2 min-h-[52px] rounded-(--radius-row) text-left hover:bg-bg"
            >
              <span className="font-medium">{traitLabel(k)}</span>
              <span className="text-xs text-ink-muted">An unnamed trait you are tracking.</span>
            </button>
          </li>
        ))}
        {allowNewUnnamed && (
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
              <span
                className={`tnum ml-auto shrink-0 text-xs font-semibold ${p.rank > 0 ? "text-accent" : "text-ink-muted"}`}
              >
                {p.rank > 0 ? `+${p.rank}` : p.rank}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}

/**
 * Staged editor for every copy of one species in the box. All edits stay in
 * a local draft; nothing is written (and no plan recalculates) until Save.
 */
export function CopySheet({
  pal,
  desired = [],
  onClose,
}: {
  pal: Pal | null;
  /** trait keys that color in as passing to the goal */
  desired?: readonly string[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<BoxCopy[]>([]);
  const [pickFor, setPickFor] = useState<number | null>(null);
  const [ivOpen, setIvOpen] = useState<ReadonlySet<string>>(new Set());
  const open = pal !== null;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setDraft(
        (getBox()[pal!.internal] ?? []).map((c) => ({
          ...c,
          p: c.p ? [...c.p] : null,
          ...(c.iv ? { iv: { ...c.iv } } : {}),
        }))
      );
      setIvOpen(new Set());
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, pal]);

  const patch = (i: number, up: (c: BoxCopy) => BoxCopy) =>
    setDraft((d) => d.map((c, j) => (j === i ? up(c) : c)));

  const addCopyRow = () => {
    let n = draft.length;
    let id = `c${n}`;
    while (draft.some((c) => c.id === id)) id = `c${++n}`;
    setDraft([...draft, { id, g: "m", p: [] }]);
    setPickFor(draft.length); // straight into passive entry for the new copy
  };

  const save = () => {
    if (!pal) return;
    setCopies(pal.internal, draft);
    track("box_copies_saved", { pal: pal.name, copies: draft.length });
    onClose();
  };

  const unnamedKeys = desired.filter(isUnnamedKey);

  return (
    <>
      <dialog
        ref={ref}
        onClose={onClose}
        onClick={(e) => {
          if (e.target === ref.current) onClose(); // backdrop tap = cancel
        }}
        className="m-0 mt-auto mx-auto w-full max-w-md max-h-[85dvh] rounded-t-(--radius-sheet) bg-surface-2 text-ink shadow-(--shadow-float) backdrop:bg-transparent flex-col"
        style={{ display: open ? "flex" : "none" }}
      >
        {pal && (
          <div className="p-4 flex flex-col gap-3 overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <PalIcon pal={pal} size={36} />
                <PalName pal={pal} />
              </div>
              <button
                onClick={onClose}
                aria-label="Close"
                className="pressable w-11 h-11 -mr-2 shrink-0 flex items-center justify-center rounded-full text-ink-muted"
              >
                <CrossIcon className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-ink-muted">
              Every {pal.name} you own, with everything each one carries. The plan picks the most
              efficient copy. Nothing recalculates until you save.
            </p>
            {draft.length === 0 && (
              <p className="px-1 text-sm text-ink-muted">You don&apos;t own any right now.</p>
            )}
            {draft.map((c, i) => (
              <div
                key={c.id}
                className="flex flex-col gap-2 p-2 pl-3 rounded-(--radius-row) bg-surface border border-line"
              >
                <div className="flex items-center gap-2">
                  <span className="tnum text-xs font-semibold text-ink-muted flex-1">
                    copy {i + 1}
                  </span>
                  <GenderRadio
                    value={c.g === "m" ? "MALE" : "FEMALE"}
                    onChange={(g) => patch(i, (v) => ({ ...v, g: g === "MALE" ? "m" : "f" }))}
                    label={`${pal.name} copy ${i + 1} gender`}
                  />
                  <button
                    onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
                    aria-label={`Remove copy ${i + 1}`}
                    className="pressable w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-ink-muted"
                  >
                    <CrossIcon className="w-4 h-4" />
                  </button>
                </div>
                {c.p === null ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-ink-muted">
                      Passives not entered yet. The plan assumes 2 ride-alongs.
                    </span>
                    <button
                      onClick={() => setPickFor(i)}
                      className="pressable text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
                    >
                      + passive
                    </button>
                    <button
                      onClick={() => patch(i, (v) => ({ ...v, p: [] }))}
                      className="pressable text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
                    >
                      Has none
                    </button>
                  </div>
                ) : (
                  <>
                    <PassiveChips
                      passives={c.p}
                      desired={desired}
                      onRemove={(pi) =>
                        patch(i, (v) => ({ ...v, p: (v.p ?? []).filter((_, q) => q !== pi) }))
                      }
                      onAdd={() => setPickFor(i)}
                    />
                    {c.p.length === 0 && (
                      <span className="text-xs text-ink-muted">No passives: a clean pal.</span>
                    )}
                  </>
                )}
                {c.iv || ivOpen.has(c.id) ? (
                  <IvInputs
                    iv={c.iv}
                    name={`${pal.name} copy ${i + 1}`}
                    onChange={(iv) =>
                      patch(i, (v) => {
                        const next = { ...v };
                        if (iv) next.iv = iv;
                        else delete next.iv;
                        return next;
                      })
                    }
                  />
                ) : (
                  <button
                    onClick={() => setIvOpen(new Set(ivOpen).add(c.id))}
                    className="pressable self-start text-xs font-semibold text-ink-muted border border-dashed border-line rounded-full px-2.5 py-1"
                  >
                    + IVs
                  </button>
                )}
              </div>
            ))}
            <button
              onClick={addCopyRow}
              className="pressable w-full flex items-center gap-3 p-3 min-h-[48px] rounded-(--radius-row) border border-dashed border-line text-left text-ink-muted"
            >
              <span className="w-8 h-8 rounded-full border border-dashed border-line bg-bg shrink-0 flex items-center justify-center text-lg leading-none">
                +
              </span>
              {draft.length === 0 ? "Add a copy" : "Add another copy"}
            </button>
            <button
              onClick={save}
              className="pressable w-full min-h-[44px] rounded-(--radius-row) bg-accent-soft text-accent font-semibold"
            >
              Save
            </button>
          </div>
        )}
      </dialog>
      <PassivePicker
        open={pickFor !== null}
        taken={pickFor !== null ? (draft[pickFor]?.p ?? []) : []}
        unnamed={unnamedKeys}
        onClose={() => setPickFor(null)}
        onPick={(name) => {
          if (pickFor === null || name === null) return;
          patch(pickFor, (v) =>
            (v.p ?? []).length < 4 ? { ...v, p: [...(v.p ?? []), name] } : v
          );
        }}
      />
    </>
  );
}
