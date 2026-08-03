"use client";

import { useSyncExternalStore } from "react";
import {
  DEFAULT_SETTINGS,
  sanitizeSettings,
  type SettingsData,
  type SettingsRecord,
} from "./settings-shared";
import { getSessionUser } from "./box";

/**
 * App settings (tab layout etc.), account-synced the same way the box is:
 * localStorage is the source of truth and works offline; /api/settings syncs
 * across devices, last-write-wins by updatedAt. Sync failures leave the app
 * local-only, silently.
 *
 * Account identity rides on the box store's session-user stamp (the two sync
 * as a pair): pushes carry it so the server can refuse a stale tab's write,
 * and a pull that reports a different account adopts that account's settings
 * wholesale instead of merging by timestamp.
 */

const KEY = "hatchery.settings.v1";
const UPDATED_KEY = "hatchery.settings.updatedAt";
const USER_KEY = "hatchery.settings.user";

let cache: SettingsData | null = null;
let updatedAt: number | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

function read(): SettingsData {
  if (cache) return cache;
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    cache = sanitizeSettings(JSON.parse(window.localStorage.getItem(KEY) ?? "{}"));
  } catch {
    cache = { ...DEFAULT_SETTINGS, tabs: [...DEFAULT_SETTINGS.tabs] };
  }
  return cache;
}

function readUpdatedAt(): number {
  if (updatedAt !== null) return updatedAt;
  if (typeof window === "undefined") return 0;
  updatedAt = Number(window.localStorage.getItem(UPDATED_KEY)) || 0;
  return updatedAt;
}

function persist(data: SettingsData, stamp: number) {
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
// Server sync, a lighter copy of box.ts's machinery.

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
    const record: SettingsRecord = { data: read(), updatedAt: readUpdatedAt() };
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...record, user: readUser() ?? getSessionUser() ?? undefined }),
      keepalive: true,
    });
    // 401 is box.ts's cue to bounce to /login; settings can just go quiet.
    if (res.status === 401) return void (syncEnabled = false);
    if (res.status === 409) return void pull();
    if (!res.ok) return;
    const json = (await res.json()) as { enabled: boolean; record?: SettingsRecord | null };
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
    const res = await fetch("/api/settings");
    if (res.status === 401) return void (syncEnabled = false);
    if (!res.ok) return;
    const json = (await res.json()) as {
      enabled: boolean;
      user?: string;
      record?: SettingsRecord | null;
    };
    if (!json.enabled) {
      syncEnabled = false;
      return;
    }
    const remote = json.record ?? null;
    if (typeof json.user === "string") {
      const localUser = readUser();
      if (localUser && localUser !== json.user) {
        // Another account's session: take its settings wholesale.
        writeUser(json.user);
        persist(
          remote ? sanitizeSettings(remote.data) : { ...DEFAULT_SETTINGS, tabs: [...DEFAULT_SETTINGS.tabs] },
          remote?.updatedAt ?? 0
        );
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

function adoptRemote(record: SettingsRecord) {
  persist(sanitizeSettings(record.data), record.updatedAt);
}

// ---------------------------------------------------------------------------

export function useSettings(): SettingsData {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      startSync();
      return () => listeners.delete(cb);
    },
    read,
    () => DEFAULT_SETTINGS
  );
}

export function setTabOrder(tabs: SettingsData["tabs"]) {
  persist(sanitizeSettings({ ...read(), tabs }), Date.now());
  schedulePush();
}

export function setEggHours(eggHours: number) {
  persist(sanitizeSettings({ ...read(), eggHours }), Date.now());
  schedulePush();
}
