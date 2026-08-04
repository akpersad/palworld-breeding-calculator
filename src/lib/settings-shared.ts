/**
 * App settings types and validation shared by the client store (settings.ts)
 * and the sync API route. No "use client" here so the server can import it.
 *
 * `tabs` is an ordering of ALL selectable tab ids: the first NAV_SLOTS are
 * the bottom nav, the rest are hidden. Storing the full order (not just the
 * visible five) keeps the Settings screen's reorder list stable and makes
 * future tabs append cleanly.
 */

export const TAB_IDS = ["breed", "find", "plan", "traits", "box", "pals", "items"] as const;
export type TabId = (typeof TAB_IDS)[number];

/** visible tab count; the Settings tab itself always takes the sixth slot */
export const NAV_SLOTS = 5;

/** Items debuts in the nav; Find and Pals start hidden but stay reachable. */
export const DEFAULT_TABS: readonly TabId[] = [
  "breed",
  "plan",
  "traits",
  "box",
  "items",
  "find",
  "pals",
];

/**
 * The in-game world setting "Time (h) to Incubate Massive Egg" (0-240;
 * 0 = instant). The 1.0 difficulty presets set it to 0.5 (Casual), 1 (Normal),
 * or 2 (Hard); we default fresh installs to the Normal preset. Users who have
 * already stored a value keep it (sanitizeSettings only falls back to this
 * when no finite number is stored).
 */
export const DEFAULT_EGG_HOURS = 1;
const MIN_EGG_HOURS = 0;
const MAX_EGG_HOURS = 240;

export interface SettingsData {
  /** all tab ids in display order; the first NAV_SLOTS are shown */
  tabs: TabId[];
  /** the world's Huge-egg incubation hours, for expected-time estimates */
  eggHours: number;
}

/** Settings plus a last-write-wins timestamp, as stored on the server. */
export type SettingsRecord = { data: SettingsData; updatedAt: number };

export const DEFAULT_SETTINGS: SettingsData = {
  tabs: [...DEFAULT_TABS],
  eggHours: DEFAULT_EGG_HOURS,
};

/** Normalize untrusted JSON: keep known ids in the stored order, then append
 * anything missing (e.g. tabs added after the record was written). */
export function sanitizeSettings(input: unknown): SettingsData {
  const tabs: TabId[] = [];
  const raw = (input as { tabs?: unknown })?.tabs;
  if (Array.isArray(raw)) {
    for (const t of raw) {
      if ((TAB_IDS as readonly string[]).includes(t as string) && !tabs.includes(t as TabId)) {
        tabs.push(t as TabId);
      }
    }
  }
  for (const t of DEFAULT_TABS) if (!tabs.includes(t)) tabs.push(t);
  const rawHours = (input as { eggHours?: unknown })?.eggHours;
  const eggHours =
    typeof rawHours === "number" && Number.isFinite(rawHours)
      ? Math.min(MAX_EGG_HOURS, Math.max(MIN_EGG_HOURS, rawHours))
      : DEFAULT_EGG_HOURS;
  return { tabs, eggHours };
}
