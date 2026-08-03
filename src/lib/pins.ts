"use client";

import { useSyncExternalStore } from "react";
import {
  EMPTY_PINS,
  sanitizePins,
  type PinMode,
  type PinnedPlan,
  type PinsData,
  type PinsRecord,
} from "./pins-shared";
import { getSessionUser } from "./box";

/**
 * Pinned plans with checklist progress, account-synced the same way settings
 * are: localStorage is the source of truth and works offline; /api/pins syncs
 * across devices, last-write-wins by updatedAt. Sync failures leave the app
 * local-only, silently. Identity rides on the box store's session-user stamp,
 * exactly like settings.ts (see there for the pull/push/409 choreography).
 */

const KEY = "hatchery.pins.v1";
const UPDATED_KEY = "hatchery.pins.updatedAt";
const USER_KEY = "hatchery.pins.user";

let cache: PinsData | null = null;
let updatedAt: number | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

function read(): PinsData {
  if (cache) return cache;
  if (typeof window === "undefined") return EMPTY_PINS;
  try {
    cache = sanitizePins(JSON.parse(window.localStorage.getItem(KEY) ?? "{}"));
  } catch {
    cache = { plans: [] };
  }
  return cache;
}

function readUpdatedAt(): number {
  if (updatedAt !== null) return updatedAt;
  if (typeof window === "undefined") return 0;
  updatedAt = Number(window.localStorage.getItem(UPDATED_KEY)) || 0;
  return updatedAt;
}

function persist(data: PinsData, stamp: number) {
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

// ---------------------------------------------------------------------------
// Server sync, the same machinery as settings.ts.

let syncStarted = false;
let syncEnabled = true;
let pushTimer: ReturnType<typeof setTimeout> | null = null;

function startSync() {
  if (syncStarted || typeof window === "undefined") return;
  syncStarted = true;
  if (!readUpdatedAt() && localStorage.getItem(KEY)) {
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

function readUser(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(USER_KEY);
}

function writeUser(username: string) {
  try {
    window.localStorage.setItem(USER_KEY, username);
  } catch {
    // best effort; mismatch then resolves via the server's 409 + pull
  }
}

async function push() {
  if (!syncEnabled) return;
  try {
    const record: PinsRecord = { data: read(), updatedAt: readUpdatedAt() };
    const res = await fetch("/api/pins", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...record, user: readUser() ?? getSessionUser() ?? undefined }),
      keepalive: true,
    });
    // 401 is box.ts's cue to bounce to /login; pins can just go quiet.
    if (res.status === 401) return void (syncEnabled = false);
    if (res.status === 409) return void pull();
    if (!res.ok) return;
    const json = (await res.json()) as { enabled: boolean; record?: PinsRecord | null };
    if (!json.enabled) {
      syncEnabled = false;
      return;
    }
    if (json.record && json.record.updatedAt > readUpdatedAt()) adoptRemote(json.record);
  } catch {
    // offline: the next change or foreground pull retries
  }
}

async function pull() {
  if (!syncEnabled) return;
  try {
    const res = await fetch("/api/pins");
    if (res.status === 401) return void (syncEnabled = false);
    if (!res.ok) return;
    const json = (await res.json()) as {
      enabled: boolean;
      user?: string;
      record?: PinsRecord | null;
    };
    if (!json.enabled) {
      syncEnabled = false;
      return;
    }
    const remote = json.record ?? null;
    if (typeof json.user === "string") {
      const localUser = readUser();
      if (localUser && localUser !== json.user) {
        // Another account's session: take its pins wholesale.
        writeUser(json.user);
        persist(remote ? sanitizePins(remote.data) : { plans: [] }, remote?.updatedAt ?? 0);
        return;
      }
      if (!localUser) writeUser(json.user);
    }
    const local = readUpdatedAt();
    if (!remote) {
      if (local > 0) void push();
      return;
    }
    if (remote.updatedAt > local) adoptRemote(remote);
    else if (remote.updatedAt < local) void push();
  } catch {
    // offline: retried on next foreground
  }
}

function adoptRemote(record: PinsRecord) {
  persist(sanitizePins(record.data), record.updatedAt);
}

// ---------------------------------------------------------------------------

export function usePins(): PinsData {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      startSync();
      return () => listeners.delete(cb);
    },
    read,
    () => EMPTY_PINS
  );
}

function write(next: PinsData) {
  persist(sanitizePins(next), Date.now());
  schedulePush();
}

/**
 * Pin (or re-pin) a plan. One pin per target and mode: a fresh pin of the
 * same chain keeps its checklist; a changed chain starts over, keeping only
 * the checks whose steps survived.
 */
export function pinPlan(target: string, mode: PinMode, steps: [string, string, string][]) {
  const { plans } = read();
  const id = `${mode}:${target}`;
  const prev = plans.find((p) => p.id === id);
  const children = new Set(steps.map((s) => s[2]));
  const pinned: PinnedPlan = {
    id,
    target,
    mode,
    steps,
    done: prev ? prev.done.filter((n) => children.has(n)) : [],
    createdAt: Date.now(),
  };
  write({ plans: [pinned, ...plans.filter((p) => p.id !== id)] });
}

export function unpinPlan(id: string) {
  write({ plans: read().plans.filter((p) => p.id !== id) });
}

export function toggleStepDone(id: string, child: string) {
  write({
    plans: read().plans.map((p) =>
      p.id === id
        ? {
            ...p,
            done: p.done.includes(child) ? p.done.filter((n) => n !== child) : [...p.done, child],
          }
        : p
    ),
  });
}
