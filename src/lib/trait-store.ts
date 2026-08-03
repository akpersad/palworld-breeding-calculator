"use client";

import { useSyncExternalStore } from "react";
import { byInternal, type Pal } from "./data";
import { isTraitKey } from "./box-shared";

/**
 * The Traits tab's working state: the goal pal, the desired trait keys, the
 * hatches logged along the way (as references to box copies; the copies
 * themselves live in the synced box), and the species/copies the user
 * steered away from when picking an alternative route. Device-local by
 * design (localStorage only, no server sync): a breeding session lives on
 * the device running the game session.
 *
 * v1 sessions (carriers with per-slot wanted flags) migrate their goal,
 * desired traits, and unnamed-trait counter; pal data now belongs in the box.
 */

export interface HatchedRef {
  pal: Pal;
  copyId: string;
}

export interface TraitState {
  target: Pal | null;
  /** the desired trait keys: passive names, or "#n" for unnamed traits */
  desired: string[];
  /** per-stat IV floors on the goal (1-100); absent = any */
  ivGoals: { h?: number; a?: number; d?: number };
  /** box copies logged from hatch checkpoints, in hatch order */
  hatched: HatchedRef[];
  /** species (internal names) excluded when the user picked another route */
  avoidSpecies: string[];
  /** box copies ("<internal>:<id>") excluded the same way */
  avoidCopies: string[];
  /** Special Cakes on hand: pairings price at whichever cake is cheaper */
  specialCake: boolean;
  /** next id for an unnamed trait ("#n") */
  seq: number;
}

const KEY = "hatchery.traits.v2";
const V1_KEY = "hatchery.traits.v1";
const DEFAULT: TraitState = {
  target: null,
  desired: [],
  ivGoals: {},
  hatched: [],
  avoidSpecies: [],
  avoidCopies: [],
  specialCake: false,
  seq: 1,
};

let cache: TraitState | null = null;
const listeners = new Set<() => void>();

interface Stored {
  target: string | null;
  desired: string[];
  ivGoals?: { h?: number; a?: number; d?: number };
  hatched: { pal: string; copyId: string }[];
  avoidSpecies: string[];
  avoidCopies: string[];
  specialCake?: boolean;
  seq: number;
}

function sanitizeIvGoals(raw: unknown): TraitState["ivGoals"] {
  const goals: TraitState["ivGoals"] = {};
  if (typeof raw !== "object" || raw === null) return goals;
  for (const k of ["h", "a", "d"] as const) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 1)
      goals[k] = Math.min(100, Math.round(v));
  }
  return goals;
}

function sanitize(raw: string | null): TraitState {
  if (!raw) return { ...DEFAULT };
  try {
    const s = JSON.parse(raw) as Partial<Stored>;
    const target = typeof s.target === "string" ? (byInternal.get(s.target) ?? null) : null;
    const desired: string[] = [];
    for (const k of Array.isArray(s.desired) ? s.desired : [])
      if (typeof k === "string" && isTraitKey(k) && !desired.includes(k) && desired.length < 4)
        desired.push(k);
    const hatched: HatchedRef[] = [];
    for (const h of Array.isArray(s.hatched) ? s.hatched : []) {
      const pal = byInternal.get(String(h?.pal));
      if (pal && typeof h?.copyId === "string") hatched.push({ pal, copyId: h.copyId });
    }
    const strings = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 32) : [];
    const seq = typeof s.seq === "number" && s.seq >= 1 ? Math.floor(s.seq) : 1;
    return {
      target,
      desired,
      ivGoals: sanitizeIvGoals(s.ivGoals),
      hatched,
      avoidSpecies: strings(s.avoidSpecies),
      avoidCopies: strings(s.avoidCopies),
      specialCake: s.specialCake === true,
      seq,
    };
  } catch {
    return { ...DEFAULT };
  }
}

/** Carry a v1 session's goal, desired traits, and "#n" counter into v2. */
function migrateV1(raw: string): TraitState {
  try {
    const s = JSON.parse(raw) as {
      target?: unknown;
      holders?: { passives?: { name?: unknown; wanted?: unknown }[] }[];
      seq?: unknown;
    };
    const target = typeof s.target === "string" ? (byInternal.get(s.target) ?? null) : null;
    const desired: string[] = [];
    for (const h of Array.isArray(s.holders) ? s.holders : [])
      for (const p of Array.isArray(h?.passives) ? h.passives : [])
        if (
          p?.wanted &&
          typeof p.name === "string" &&
          isTraitKey(p.name) &&
          !desired.includes(p.name) &&
          desired.length < 4
        )
          desired.push(p.name);
    const seq = typeof s.seq === "number" && s.seq >= 1 ? Math.floor(s.seq) : 1;
    return { ...DEFAULT, target, desired, seq };
  } catch {
    return { ...DEFAULT };
  }
}

function read(): TraitState {
  if (cache) return cache;
  if (typeof window === "undefined") return DEFAULT;
  const raw = window.localStorage.getItem(KEY);
  if (raw !== null) {
    cache = sanitize(raw);
    return cache;
  }
  const v1 = window.localStorage.getItem(V1_KEY);
  cache = v1 !== null ? migrateV1(v1) : { ...DEFAULT };
  return cache;
}

function persist(next: TraitState) {
  cache = next;
  try {
    const stored: Stored = {
      target: next.target?.internal ?? null,
      desired: next.desired,
      ivGoals: next.ivGoals,
      hatched: next.hatched.map((h) => ({ pal: h.pal.internal, copyId: h.copyId })),
      avoidSpecies: next.avoidSpecies,
      avoidCopies: next.avoidCopies,
      specialCake: next.specialCake,
      seq: next.seq,
    };
    window.localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    // storage full or blocked: the in-memory state still works this session
  }
  listeners.forEach((l) => l());
}

export function useTraitState(): TraitState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => DEFAULT
  );
}

export function updateTraitState(up: (s: TraitState) => TraitState) {
  persist(up(read()));
}

export function resetTraitState() {
  cache = { ...DEFAULT };
  try {
    window.localStorage.removeItem(KEY);
    window.localStorage.removeItem(V1_KEY);
  } catch {
    // the in-memory state is already cleared
  }
  listeners.forEach((l) => l());
}
