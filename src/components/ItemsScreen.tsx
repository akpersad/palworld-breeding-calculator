"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import { plan, type Target, type TreeNode } from "@/lib/crafting";
import {
  CRAFTABLE,
  ITEMS,
  STRUCTURE_LIST,
  STRUCTURES,
  type ItemDef,
  type StructureDef,
} from "@/lib/items";
import { EmptyState, SearchInput } from "./ui";

/**
 * Items tab: pick a craftable item or a buildable structure plus a quantity,
 * get the full material tree (expandable per node) and the pooled base
 * totals. Tapping a node's trailing toggle marks that item as "gather"
 * (farm it instead of crafting it), which stops expansion everywhere it
 * appears and moves it into the base totals.
 *
 * The working plan persists per device (localStorage), like a traits
 * session: a base build outlives one app visit.
 */

const CATALOG = { items: ITEMS, structures: STRUCTURES };
const KEY = "hatchery.items.v1";
const MAX_QTY = 9999;

interface Saved {
  kind: "item" | "structure";
  code: string;
  qty: number;
  gather: string[];
}

function load(): { target: Target | null; gather: Set<string> } {
  try {
    if (typeof window === "undefined") return { target: null, gather: new Set() };
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Saved | null;
    if (!raw) return { target: null, gather: new Set() };
    const known =
      raw.kind === "structure" ? STRUCTURES.has(raw.code) : ITEMS.get(raw.code)?.recipe;
    const qty = Math.min(Math.max(Math.floor(raw.qty) || 1, 1), MAX_QTY);
    return {
      target: known ? { kind: raw.kind, code: raw.code, qty } : null,
      gather: new Set((raw.gather ?? []).filter((c) => ITEMS.get(c)?.recipe)),
    };
  } catch {
    return { target: null, gather: new Set() };
  }
}

function save(target: Target | null, gather: Set<string>) {
  try {
    if (!target) window.localStorage.removeItem(KEY);
    else
      window.localStorage.setItem(
        KEY,
        JSON.stringify({ ...target, gather: [...gather] } satisfies Saved)
      );
  } catch {
    // storage blocked: state still lives for this session
  }
}

const fmt = (n: number) => n.toLocaleString("en-US");

function ItemIcon({ code, size }: { code: string; size: number }) {
  const def = ITEMS.get(code) ?? STRUCTURES.get(code);
  if (def?.icon) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- local static webp, no optimizer needed
      <img
        src={`/items/${def.icon}`}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        className="rounded-lg bg-surface-2 border border-line shrink-0"
      />
    );
  }
  return (
    <span
      style={{ width: size, height: size }}
      className="rounded-lg bg-surface-2 border border-line shrink-0 flex items-center justify-center text-ink-muted text-sm font-semibold"
    >
      {(def?.name ?? code).slice(0, 1)}
    </span>
  );
}

const nameOf = (code: string) => ITEMS.get(code)?.name ?? STRUCTURES.get(code)?.name ?? code;

/** Pickaxe: the "gather this instead of crafting it" toggle. */
function GatherToggle({ code, gathered, onToggle }: { code: string; gathered: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-pressed={gathered}
      aria-label={
        gathered ? `Craft ${nameOf(code)} again` : `Gather ${nameOf(code)} instead of crafting`
      }
      className={`pressable shrink-0 w-9 h-9 -my-1 flex items-center justify-center rounded-full border ${
        gathered ? "bg-accent-soft text-accent border-accent" : "text-ink-muted border-transparent"
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        className="w-4.5 h-4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 9.5C7 5.5 17 5.5 20 9.5" />
        <path d="M4 9.5 3 8m18 1.5L22 8" />
        <path d="m11 8.5 8.5 11.5" />
      </svg>
    </button>
  );
}

function TreeRows({
  node,
  depth,
  pathKey,
  collapsed,
  onCollapse,
  onGather,
}: {
  node: TreeNode;
  depth: number;
  pathKey: string;
  collapsed: Set<string>;
  onCollapse: (key: string) => void;
  onGather: (code: string) => void;
}) {
  const item = ITEMS.get(node.code);
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(pathKey);
  const recipe = item?.recipe;
  const batchNote =
    node.crafts !== null && recipe && recipe.yield > 1
      ? `${fmt(node.crafts)} × ${recipe.yield} per craft`
      : null;

  return (
    <>
      <div
        role={hasChildren ? "button" : undefined}
        tabIndex={hasChildren ? 0 : undefined}
        aria-expanded={hasChildren ? !isCollapsed : undefined}
        onClick={hasChildren ? () => onCollapse(pathKey) : undefined}
        onKeyDown={
          hasChildren
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onCollapse(pathKey);
                }
              }
            : undefined
        }
        className={`flex items-center gap-2 py-2 pr-2 min-h-[44px] ${hasChildren ? "cursor-pointer" : ""}`}
        style={{ paddingLeft: depth * 16 }}
      >
        <span className="w-4 shrink-0 flex justify-center text-ink-muted">
          {hasChildren && (
            <svg
              viewBox="0 0 24 24"
              className={`w-3.5 h-3.5 transition-transform ${isCollapsed ? "" : "rotate-90"}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m9 6 6 6-6 6" />
            </svg>
          )}
        </span>
        <ItemIcon code={node.code} size={28} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm font-medium ${node.gathered ? "text-ink-muted" : ""}`}>
            {nameOf(node.code)}
          </span>
          {batchNote && !node.gathered && (
            <span className="block text-xs text-ink-muted">{batchNote}</span>
          )}
          {node.gathered && <span className="block text-xs text-accent">gathering</span>}
        </span>
        <span className="tnum text-sm font-semibold shrink-0">{fmt(node.need)}</span>
        {(recipe || node.gathered) && depth > 0 && (
          <GatherToggle
            code={node.code}
            gathered={node.gathered}
            onToggle={() => onGather(node.code)}
          />
        )}
      </div>
      {hasChildren && !isCollapsed && (
        <div className="relative">
          {/* indent guide, aligned under this node's chevron column */}
          <span
            aria-hidden
            className="absolute top-0 bottom-2 w-px bg-line"
            style={{ left: depth * 16 + 8 }}
          />
          {node.children.map((c, i) => (
            <TreeRows
              key={`${c.code}-${i}`}
              node={c}
              depth={depth + 1}
              pathKey={`${pathKey}/${c.code}`}
              collapsed={collapsed}
              onCollapse={onCollapse}
              onGather={onGather}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** Bottom-sheet picker over structures + craftable items. */
function TargetPicker({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (t: { kind: "item" | "structure"; code: string }) => void;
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
    const match = (name: string) => name.toLowerCase().includes(q);
    const rank = (name: string) => (name.toLowerCase().startsWith(q) ? 0 : 1);
    const structures = (q ? STRUCTURE_LIST.filter((s) => match(s.name)) : STRUCTURE_LIST).slice();
    const items = (q ? CRAFTABLE.filter((i) => match(i.name)) : CRAFTABLE).slice();
    if (q) {
      structures.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
      items.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    }
    return { structures, items };
  }, [query]);

  // Uncapped, both lists run long; cap per group and let search narrow.
  const CAP = 60;
  const pick = (kind: "item" | "structure", code: string) => {
    onPick({ kind, code });
    onClose();
  };

  const group = (
    label: string,
    entries: (ItemDef | StructureDef)[],
    kind: "item" | "structure"
  ) =>
    entries.length > 0 && (
      <li>
        <p className="px-2 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          {label}
          {entries.length > CAP && <span className="font-normal"> · search to see more</span>}
        </p>
        <ul>
          {entries.slice(0, CAP).map((e) => {
            const meta =
              kind === "structure"
                ? (e as StructureDef).category
                : ((e as ItemDef).recipe?.stations[0] ?? "Crafted");
            const level =
              kind === "structure" ? (e as StructureDef).level : (e as ItemDef).recipe?.level;
            return (
              <li key={e.code}>
                <button
                  onClick={() => pick(kind, e.code)}
                  className="pressable w-full flex items-center gap-3 px-2 py-2 min-h-[56px] rounded-(--radius-row) text-left hover:bg-bg"
                >
                  <ItemIcon code={e.code} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{e.name}</span>
                    <span className="block text-xs text-ink-muted truncate">
                      {meta}
                      {level != null ? ` · level ${level}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </li>
    );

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
          <h2 className="text-xl font-semibold">What are you building?</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="pressable w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-ink-muted"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <SearchInput
          autoFocus
          value={query}
          onChange={setQuery}
          fieldClassName="bg-bg"
          placeholder="Search items and structures"
        />
      </div>
      <ul className="flex-1 overflow-y-auto overscroll-contain p-2">
        {results.structures.length === 0 && results.items.length === 0 && (
          <li className="p-6 text-center text-ink-muted">
            Nothing matches “{query}”. Check the spelling.
          </li>
        )}
        {group("Structures", results.structures, "structure")}
        {group("Items", results.items, "item")}
      </ul>
    </dialog>
  );
}

export function ItemsScreen() {
  const [state, setState] = useState<{ target: Target | null; gather: Set<string> }>(load);
  const [picking, setPicking] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [showIntermediates, setShowIntermediates] = useState(false);
  const { target, gather } = state;

  const update = (next: { target: Target | null; gather: Set<string> }) => {
    setState(next);
    save(next.target, next.gather);
  };

  const result = useMemo(
    () => (target ? plan(CATALOG, target, gather) : null),
    [target, gather]
  );

  const def = target
    ? target.kind === "structure"
      ? STRUCTURES.get(target.code)
      : ITEMS.get(target.code)
    : null;

  const setQty = (qty: number) => {
    if (!target) return;
    update({ target: { ...target, qty: Math.min(Math.max(qty, 1), MAX_QTY) }, gather });
  };

  const onGather = (code: string) => {
    const next = new Set(gather);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    update({ target, gather: next });
  };

  const onCollapse = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <button
        onClick={() => setPicking(true)}
        className="pressable w-full flex items-center gap-3 p-3 min-h-[64px] rounded-(--radius-row) bg-surface border border-line text-left"
      >
        {target && def ? (
          <>
            <ItemIcon code={target.code} size={40} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{def.name}</span>
              <span className="block text-xs text-ink-muted truncate">
                {target.kind === "structure"
                  ? (def as StructureDef).category
                  : ((def as ItemDef).recipe?.stations.join(" · ") || "Crafted")}
              </span>
            </span>
          </>
        ) : (
          <>
            <span className="w-10 h-10 rounded-lg border border-dashed border-line bg-bg shrink-0" />
            <span className="text-ink-muted">Choose an item or structure</span>
          </>
        )}
        <svg viewBox="0 0 24 24" className="w-4 h-4 ml-auto text-ink-muted shrink-0" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="m8 9 4-4 4 4" />
          <path d="m8 15 4 4 4-4" />
        </svg>
      </button>

      {target && (
        <div className="flex items-center gap-3">
          <span className="text-sm text-ink-muted flex-1">Quantity</span>
          <div className="flex items-center rounded-(--radius-row) border border-line bg-surface">
            <button
              onClick={() => setQty(target.qty - 1)}
              disabled={target.qty <= 1}
              aria-label="Decrease quantity"
              className="pressable w-11 h-11 text-lg font-semibold disabled:opacity-30"
            >
              −
            </button>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_QTY}
              value={target.qty}
              onChange={(e) => setQty(Number(e.target.value) || 1)}
              aria-label="Quantity"
              className="tnum w-16 h-11 text-center font-semibold bg-transparent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            />
            <button
              onClick={() => setQty(target.qty + 1)}
              aria-label="Increase quantity"
              className="pressable w-11 h-11 text-lg font-semibold"
            >
              +
            </button>
          </div>
        </div>
      )}

      {!target && (
        <EmptyState title="Plan a build">
          Pick an item or structure and a quantity. Hatchery breaks it down to every raw
          material, batch by batch.
        </EmptyState>
      )}

      {target && result && (
        <>
          <div className="rise-in rounded-(--radius-card) bg-surface border border-line py-1">
            <TreeRows
              node={result.root}
              depth={0}
              pathKey={result.root.code}
              collapsed={collapsed}
              onCollapse={onCollapse}
              onGather={onGather}
            />
          </div>

          <div className="rise-in rounded-(--radius-card) bg-surface border border-line overflow-hidden">
            <h2 className="px-4 pt-3 pb-1 text-sm font-semibold text-ink-muted">
              Raw materials
            </h2>
            {[...result.totals.base]
              .sort((a, b) => b.qty - a.qty)
              .map((b) => (
                <div key={b.code} className="flex items-center gap-3 px-4 py-2 min-h-[44px]">
                  <ItemIcon code={b.code} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {nameOf(b.code)}
                    {gather.has(b.code) && <span className="text-xs text-accent"> · gathering</span>}
                  </span>
                  <span className="tnum text-sm font-semibold">{fmt(b.qty)}</span>
                </div>
              ))}
            {result.totals.intermediate.length > 0 && (
              <button
                onClick={() => setShowIntermediates((v) => !v)}
                aria-expanded={showIntermediates}
                className="pressable w-full px-4 py-3 border-t border-line text-left text-sm font-medium text-ink-muted"
              >
                {showIntermediates ? "Hide" : "Show"} crafted along the way (
                {result.totals.intermediate.length})
              </button>
            )}
            {showIntermediates &&
              result.totals.intermediate.map((i) => (
                <div key={i.code} className="flex items-center gap-3 px-4 py-2 min-h-[44px]">
                  <ItemIcon code={i.code} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm">{nameOf(i.code)}</span>
                  <span className="tnum text-sm text-ink-muted">{fmt(i.qty)}</span>
                </div>
              ))}
          </div>
        </>
      )}

      <TargetPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(t) => {
          track("item_target_picked", { kind: t.kind, code: t.code });
          setCollapsed(new Set());
          update({ target: { ...t, qty: 1 }, gather });
        }}
      />
    </div>
  );
}
