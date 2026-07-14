"use client";

import { useSyncExternalStore } from "react";
import { byInternal, PALS, type Gender } from "./data";
import { M, F, type GenderMask } from "./planner";
import { sanitizeBox, type BoxData, type BoxRecord } from "./box-shared";

/**
 * The user's box: which pals they own, by gender. Keyed by internal name so
 * saved data survives future dataset updates. localStorage is the source of
 * truth and works offline; when the server has a store configured (/api/box),
 * changes also sync across devices, last-write-wins by updatedAt.
 */
const KEY = "hatchery.box.v1";
const UPDATED_KEY = "hatchery.box.updatedAt";

let cache: BoxData | null = null;
let updatedAt: number | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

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

function readUpdatedAt(): number {
  if (updatedAt !== null) return updatedAt;
  if (typeof window === "undefined") return 0;
  updatedAt = Number(window.localStorage.getItem(UPDATED_KEY)) || 0;
  return updatedAt;
}

function persist(data: BoxData, stamp: number) {
  cache = data;
  updatedAt = stamp;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(data));
    window.localStorage.setItem(UPDATED_KEY, String(stamp));
  } catch {
    // storage full or blocked: keep in-memory state so the session still works
  }
  notify();
}

function write(next: BoxData) {
  persist(next, Date.now());
  schedulePush();
}

// ---------------------------------------------------------------------------
// Server sync. Silent by design: any failure just leaves the app local-only,
// exactly as it behaved before sync existed.

let syncStarted = false;
let syncEnabled = true; // optimistic until the server reports no store
let pushTimer: ReturnType<typeof setTimeout> | null = null;

function startSync() {
  if (syncStarted || typeof window === "undefined") return;
  syncStarted = true;
  // Pre-sync installs have data but no stamp; stamp it now so an established
  // box beats an empty or older server record on first contact.
  if (!readUpdatedAt() && Object.keys(read()).length > 0) {
    updatedAt = Date.now();
    try {
      window.localStorage.setItem(UPDATED_KEY, String(updatedAt));
    } catch {
      // in-memory stamp still applies
    }
  }
  void pull();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void pull();
  });
  // Flush a pending debounced push when the app is backgrounded or closed.
  window.addEventListener("pagehide", () => {
    if (pushTimer) {
      clearTimeout(pushTimer);
      pushTimer = null;
      void push();
    }
  });
}

function schedulePush() {
  if (!syncEnabled || typeof window === "undefined") return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void push();
  }, 1500);
}

async function push() {
  if (!syncEnabled) return;
  try {
    const record: BoxRecord = { data: read(), updatedAt: readUpdatedAt() };
    const res = await fetch("/api/box", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(record),
      keepalive: true,
    });
    if (!res.ok) return;
    const json = (await res.json()) as { enabled: boolean; record?: BoxRecord | null };
    if (!json.enabled) {
      syncEnabled = false;
      return;
    }
    // The server had a newer box (this device was offline while another wrote).
    if (json.record && json.record.updatedAt > readUpdatedAt()) adoptRemote(json.record);
  } catch {
    // offline: the next toggle or foreground pull retries
  }
}

async function pull() {
  if (!syncEnabled) return;
  try {
    const res = await fetch("/api/box");
    if (!res.ok) return;
    const json = (await res.json()) as { enabled: boolean; record?: BoxRecord | null };
    if (!json.enabled) {
      syncEnabled = false;
      return;
    }
    const remote = json.record ?? null;
    const local = readUpdatedAt();
    if (!remote) {
      if (Object.keys(read()).length > 0) void push();
      return;
    }
    if (remote.updatedAt > local) adoptRemote(remote);
    else if (remote.updatedAt < local) void push();
  } catch {
    // offline: retried on next foreground
  }
}

function adoptRemote(record: BoxRecord) {
  persist(sanitizeBox(record.data), record.updatedAt);
}

// ---------------------------------------------------------------------------

const EMPTY: BoxData = {};

export function useBox(): BoxData {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      startSync();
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
  const clean = sanitizeBox(JSON.parse(json));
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
