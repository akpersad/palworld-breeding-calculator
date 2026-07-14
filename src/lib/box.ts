"use client";

import { useSyncExternalStore } from "react";
import { byInternal, PALS, type Gender } from "./data";
import { M, F, type GenderMask } from "./planner";

/**
 * The user's box: which pals they own, by gender. Keyed by internal name so
 * saved data survives future dataset updates. Persisted to localStorage.
 */
const KEY = "hatchery.box.v1";

type BoxData = Record<string, { m: boolean; f: boolean }>;

let cache: BoxData | null = null;
const listeners = new Set<() => void>();

function read(): BoxData {
  if (cache) return cache;
  if (typeof window === "undefined") return {};
  try {
    cache = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as BoxData;
  } catch {
    cache = {};
  }
  return cache;
}

function write(next: BoxData) {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage full or blocked: keep in-memory state so the session still works
  }
  listeners.forEach((l) => l());
}

const EMPTY: BoxData = {};

export function useBox(): BoxData {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => EMPTY
  );
}

/** Synchronous read of the current box, for non-reactive snapshots. */
export function getBox(): BoxData {
  return read();
}

export function toggleOwned(internal: string, gender: Gender) {
  const data = read();
  const cur = data[internal] ?? { m: false, f: false };
  const next = gender === "MALE" ? { ...cur, m: !cur.m } : { ...cur, f: !cur.f };
  const copy = { ...data };
  if (!next.m && !next.f) delete copy[internal];
  else copy[internal] = next;
  write(copy);
}

export function clearBox() {
  write({});
}

export function importBox(json: string): number {
  const parsed = JSON.parse(json) as BoxData;
  const clean: BoxData = {};
  for (const [internal, v] of Object.entries(parsed)) {
    if (!byInternal.has(internal)) continue;
    const m = Boolean(v?.m);
    const f = Boolean(v?.f);
    if (m || f) clean[internal] = { m, f };
  }
  const n = Object.keys(clean).length;
  // Refuse imports with zero recognizable pals rather than wiping the box
  // with whatever stray JSON happened to be in a file or on the clipboard.
  if (n === 0) throw new Error("no pals in import");
  write(clean);
  return n;
}

export function exportBox(): string {
  return JSON.stringify(read(), null, 2);
}

/** Box as an idx → GenderMask map, the shape the planner and Find tab consume. */
export function toOwnedMap(data: BoxData): Map<number, GenderMask> {
  const map = new Map<number, GenderMask>();
  for (const [internal, v] of Object.entries(data)) {
    const pal = byInternal.get(internal);
    if (!pal) continue;
    const mask = ((v.m ? M : 0) | (v.f ? F : 0)) as GenderMask;
    if (mask) map.set(pal.idx, mask);
  }
  return map;
}

export function ownedCount(data: BoxData): number {
  return Object.keys(data).length;
}

export { PALS };
