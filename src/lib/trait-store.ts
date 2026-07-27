"use client";

import { useSyncExternalStore } from "react";
import { byInternal, type Gender, type Pal } from "./data";

/**
 * The Traits tab's working state: carriers with their full passive lists,
 * the goal pal, extras noted on plain partners, and hatches logged along the
 * way. Device-local by design (localStorage only, no server sync): a breeding
 * session lives on the device running the game session.
 */

/** One passive on a pal: wanted passives pass to the goal, the rest ride
 * along and dilute the odds. Unnamed slots carry a stable "#n" id so a
 * hatched child can reference the same trait later. */
export interface PassiveSlot {
  name: string;
  wanted: boolean;
}

export interface HolderRow {
  pal: Pal;
  gender: Gender;
  passives: PassiveSlot[];
  /** logged from a plan checkpoint rather than entered as a starting carrier */
  hatched: boolean;
}

export interface TraitState {
  target: Pal | null;
  holders: HolderRow[];
  /** extras on plain partners, keyed by the pal's internal name */
  partnerJunk: Record<string, string[]>;
  /** next id for an unnamed trait ("#n") */
  seq: number;
}

const KEY = "hatchery.traits.v1";
const DEFAULT: TraitState = { target: null, holders: [], partnerJunk: {}, seq: 1 };

let cache: TraitState | null = null;
const listeners = new Set<() => void>();

interface StoredHolder {
  pal: string;
  gender: Gender;
  passives: PassiveSlot[];
  hatched: boolean;
}
interface Stored {
  target: string | null;
  holders: StoredHolder[];
  partnerJunk: Record<string, string[]>;
  seq: number;
}

function sanitize(raw: string | null): TraitState {
  if (!raw) return { ...DEFAULT };
  try {
    const s = JSON.parse(raw) as Partial<Stored>;
    const holders: HolderRow[] = [];
    for (const h of Array.isArray(s.holders) ? s.holders : []) {
      const pal = byInternal.get(String(h?.pal));
      if (!pal) continue;
      const passives: PassiveSlot[] = [];
      for (const p of Array.isArray(h?.passives) ? h.passives : [])
        if (typeof p?.name === "string" && passives.length < 4)
          passives.push({ name: p.name, wanted: !!p.wanted });
      holders.push({
        pal,
        gender: h?.gender === "FEMALE" ? "FEMALE" : "MALE",
        passives,
        hatched: !!h?.hatched,
      });
    }
    const target = typeof s.target === "string" ? (byInternal.get(s.target) ?? null) : null;
    const partnerJunk: Record<string, string[]> = {};
    if (s.partnerJunk && typeof s.partnerJunk === "object")
      for (const [k, v] of Object.entries(s.partnerJunk))
        if (byInternal.has(k) && Array.isArray(v)) {
          const names = v.filter((x): x is string => typeof x === "string").slice(0, 4);
          if (names.length) partnerJunk[k] = names;
        }
    const seq = typeof s.seq === "number" && s.seq >= 1 ? Math.floor(s.seq) : 1;
    return { target, holders, partnerJunk, seq };
  } catch {
    return { ...DEFAULT };
  }
}

function read(): TraitState {
  if (cache) return cache;
  if (typeof window === "undefined") return DEFAULT;
  cache = sanitize(window.localStorage.getItem(KEY));
  return cache;
}

function persist(next: TraitState) {
  cache = next;
  try {
    const stored: Stored = {
      target: next.target?.internal ?? null,
      holders: next.holders.map((h) => ({
        pal: h.pal.internal,
        gender: h.gender,
        passives: h.passives,
        hatched: h.hatched,
      })),
      partnerJunk: next.partnerJunk,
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
  } catch {
    // the in-memory state is already cleared
  }
  listeners.forEach((l) => l());
}
