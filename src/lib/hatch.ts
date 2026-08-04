import type { Pal } from "./data";

/**
 * Egg identity and expected-time math (ROADMAP 1.8 + 5.4). Pure, no storage.
 *
 * Model, verified 2026-08-03 against PalCalc's scraped constants
 * (EggSizeMinRarity + the game's PalEggRankInfoArray structure), paldb.cc
 * pal pages, and palworld.wiki.gg:
 * - Egg size follows the child's rarity: regular below 5, Large 5-7, Huge 8+
 *   (legendaries are 20). The name stem comes from the primary element and
 *   ships per pal in pals.json.
 * - Hatch time = the world setting "Time (h) to Incubate Massive Egg"
 *   (range 0-240; the 1.0 difficulty presets use 0.5/1/2) ÷ the size divisor
 *   (regular 12, Large 2, Huge 1) ÷ the comfort bonus. We assume the incubator
 *   is kept comfortable (×2 speed, the community-measured max); a fully
 *   uncomfortable incubator runs at a 0.75× rate, roughly 2.7× the shown time.
 * - The breeding farm produces one egg per 5 minutes (base rate, unchanged
 *   in 1.0; passives like Philanthropist can speed it up, not modeled).
 * - A step's wall-clock: eggs hatch while the next one is bred, so the wait
 *   is the egg production run plus one incubation tail for the last keeper.
 */

/** Divisor into the world incubation setting, by egg size. */
const SIZE_DIVISOR = { regular: 12, large: 2, huge: 1 } as const;
export type EggSize = keyof typeof SIZE_DIVISOR;

/** Comfort bonus assumed on the incubator (max temperature match = ×2 speed). */
const COMFORT_SPEED = 2;

/** Base minutes per egg at the breeding farm. */
export const EGG_INTERVAL_MIN = 5;

export function eggSizeOf(pal: Pal): EggSize {
  return pal.rarity >= 8 ? "huge" : pal.rarity >= 5 ? "large" : "regular";
}

/** Full egg item name, e.g. "Huge Dragon Egg", "Large Damp Egg", "Common Egg". */
export function eggNameOf(pal: Pal): string {
  const size = eggSizeOf(pal);
  const prefix = size === "huge" ? "Huge " : size === "large" ? "Large " : "";
  return `${prefix}${pal.egg} Egg`;
}

/** Hours to hatch one egg of this species under the given world setting. */
export function hatchHours(pal: Pal, settingHours: number): number {
  return settingHours / SIZE_DIVISOR[eggSizeOf(pal)] / COMFORT_SPEED;
}

/** Expected minutes for one plan step: breed `eggs` eggs, hatch the last. */
export function stepMinutes(eggs: number, child: Pal, settingHours: number): number {
  return eggs * EGG_INTERVAL_MIN + hatchHours(child, settingHours) * 60;
}

/** "~40 min", "~3.2 h", "~2 d 5 h": coarse on purpose, these are estimates. */
export function fmtDuration(minutes: number): string {
  if (!Number.isFinite(minutes)) return "forever";
  if (minutes < 0.5) return "instant"; // a 0-incubation world setting
  if (minutes < 90) return `~${Math.max(1, Math.round(minutes))} min`;
  const hours = minutes / 60;
  if (hours < 10) return `~${hours.toFixed(1).replace(/\.0$/, "")} h`;
  if (hours < 48) return `~${Math.round(hours)} h`;
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours - days * 24);
  return rest > 0 ? `~${days} d ${rest} h` : `~${days} d`;
}
