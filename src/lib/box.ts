"use client";

import { useSyncExternalStore } from "react";
import { byInternal, PALS, type Gender } from "./data";
import { M, F, type GenderMask } from "./planner";
import { sanitizeBox, type BoxCopy, type BoxData, type BoxIv, type BoxRecord } from "./box-shared";
import type { OwnedCopy } from "./trait-planner";

/**
 * The user's box: the pal copies they own, each with a gender and optionally
 * its full passive list (see box-shared.ts). Keyed by internal name so
 * saved data survives future dataset updates. localStorage is the source of
 * truth and works offline; when the server has a store configured (/api/box),
 * changes also sync across devices, last-write-wins by updatedAt.
 *
 * Boxes are per-account: USER_KEY remembers which account this device's cache
 * belongs to, every push is stamped with it (the server rejects mismatches),
 * and logging in as a different account resets the local cache.
 */
const KEY = "hatchery.box.v1";
const UPDATED_KEY = "hatchery.box.updatedAt";
const USER_KEY = "hatchery.box.user";

let cache: BoxData | null = null;
let updatedAt: number | null = null;
let user: string | null | undefined; // undefined = not read yet
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

function read(): BoxData {
  if (cache) return cache;
  if (typeof window === "undefined") return {};
  try {
    // sanitize also migrates a stored legacy v1 box ({m,f} flags) to copies
    cache = sanitizeBox(JSON.parse(window.localStorage.getItem(KEY) ?? "{}"));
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

function readUser(): string | null {
  if (user !== undefined) return user;
  if (typeof window === "undefined") return null;
  user = window.localStorage.getItem(USER_KEY);
  return user;
}

function writeUser(username: string) {
  user = username;
  try {
    window.localStorage.setItem(USER_KEY, username);
  } catch {
    // in-memory value still applies for this session
  }
  notify();
}

/**
 * Called by the login screen after a successful sign-in. Signing in as a
 * different account than the cache belongs to resets the local box so the
 * first pull loads the new account's data; a first-ever sign-in on this
 * device (no stamp) keeps any pre-auth local data, which the sync then
 * claims for the account.
 */
export function adoptSessionUser(username: string) {
  const prev = readUser();
  writeUser(username);
  if (prev && prev !== username) persist({}, 0);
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

/** The cookie no longer verifies (rotated secret, cleared cookie): stop
 * syncing and let the login screen re-establish who this is. */
function sessionExpired() {
  syncEnabled = false;
  window.location.assign("/login");
}

async function push() {
  if (!syncEnabled) return;
  try {
    const record: BoxRecord = { data: read(), updatedAt: readUpdatedAt() };
    const res = await fetch("/api/box", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...record, user: readUser() ?? undefined }),
      keepalive: true,
    });
    if (res.status === 401) return sessionExpired();
    // The session belongs to a different account than this cache; a pull
    // reconciles (adopts the account's box) instead of writing over it.
    if (res.status === 409) return void pull();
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
    if (res.status === 401) return sessionExpired();
    if (!res.ok) return;
    const json = (await res.json()) as {
      enabled: boolean;
      user?: string;
      record?: BoxRecord | null;
    };
    if (!json.enabled) {
      syncEnabled = false;
      return;
    }
    const remote = json.record ?? null;
    if (typeof json.user === "string") {
      const localUser = readUser();
      if (localUser && localUser !== json.user) {
        // The session is another account's; drop this cache and take that
        // account's box wholesale rather than merging by timestamp.
        writeUser(json.user);
        persist(remote ? sanitizeBox(remote.data) : {}, remote?.updatedAt ?? 0);
        return;
      }
      if (!localUser) writeUser(json.user);
    }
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

/** The account this device's cache belongs to; null before any sign-in. */
export function getSessionUser(): string | null {
  return readUser();
}

/** Reactive version of getSessionUser, safe across hydration. */
export function useSessionUser(): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readUser,
    () => null
  );
}

/** Fresh copy id, unique within the species entry. */
function nextCopyId(copies: readonly BoxCopy[]): string {
  let n = copies.length;
  let id = `c${n}`;
  while (copies.some((c) => c.id === id)) id = `c${++n}`;
  return id;
}

/**
 * Coarse gender toggle (box list, pal pages): ON adds one uncataloged copy of
 * that gender, OFF removes every copy of that gender, entered passives and all.
 */
export function toggleOwned(internal: string, gender: Gender) {
  const data = read();
  const g = gender === "MALE" ? "m" : "f";
  const cur = data[internal] ?? [];
  const next = cur.some((c) => c.g === g)
    ? cur.filter((c) => c.g !== g)
    : [...cur, { id: nextCopyId(cur), g, p: null } as BoxCopy];
  const copy = { ...data };
  if (next.length === 0) delete copy[internal];
  else copy[internal] = next;
  write(copy);
}

/** Replace one species' copies wholesale (the copy editor's single commit). */
export function setCopies(internal: string, copies: readonly BoxCopy[]) {
  const data = read();
  const copy = { ...data };
  if (copies.length === 0) delete copy[internal];
  else copy[internal] = [...copies];
  write(copy);
}

/** Add one copy (e.g. a logged hatch) and return its id. */
export function addCopy(
  internal: string,
  gender: Gender,
  passives: string[] | null,
  iv?: BoxIv
): string {
  const data = read();
  const cur = data[internal] ?? [];
  const id = nextCopyId(cur);
  write({
    ...data,
    [internal]: [...cur, { id, g: gender === "MALE" ? "m" : "f", p: passives, ...(iv ? { iv } : {}) }],
  });
  return id;
}

/** Which genders an entry covers, for the coarse toggles. */
export function ownedGenders(copies: readonly BoxCopy[] | undefined): { m: boolean; f: boolean } {
  return {
    m: copies?.some((c) => c.g === "m") ?? false,
    f: copies?.some((c) => c.g === "f") ?? false,
  };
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
  for (const [internal, copies] of Object.entries(data)) {
    const pal = byInternal.get(internal);
    if (!pal) continue;
    let mask = 0;
    for (const c of copies) mask |= c.g === "m" ? M : F;
    if (mask) map.set(pal.idx, mask as GenderMask);
  }
  return map;
}

/** Box as an idx → copies map, the shape the trait planner consumes. */
export function toCopiesMap(data: BoxData): Map<number, OwnedCopy[]> {
  const map = new Map<number, OwnedCopy[]>();
  for (const [internal, copies] of Object.entries(data)) {
    const pal = byInternal.get(internal);
    if (!pal || copies.length === 0) continue;
    map.set(
      pal.idx,
      copies.map((c) => ({
        id: c.id,
        gender: c.g === "m" ? "MALE" : "FEMALE",
        passives: c.p,
        ...(c.iv ? { iv: c.iv } : {}),
      }))
    );
  }
  return map;
}

export function ownedCount(data: BoxData): number {
  return Object.keys(data).length;
}

export { PALS };
