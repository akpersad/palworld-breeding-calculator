import { byInternal } from "./data";

/**
 * Pinned plan types and validation shared by the client store (pins.ts) and
 * the sync API route. No "use client" here so the server can import it.
 *
 * A pinned plan is a frozen snapshot of a plan the user chose to run: the
 * steps as shown when pinned (internal-name triples, breed order, same
 * encoding as the plan cache) plus a checklist of completed steps. One pin
 * per target and mode (`id` = "mode:target"), so re-pinning after the box
 * changed replaces the stale snapshot instead of stacking duplicates.
 * Progress is keyed by the step's child internal name, which is unique
 * within a plan (a plan breeds each species once) and survives re-pins that
 * keep the same chain.
 */

export type PinMode = "steps" | "generations" | "rarity";
const MODES: readonly PinMode[] = ["steps", "generations", "rarity"];

export interface PinnedPlan {
  /** "mode:targetInternal", the replace-on-re-pin identity */
  id: string;
  /** target internal name */
  target: string;
  mode: PinMode;
  /** [father, mother, child] internal names per step, in breed order */
  steps: [string, string, string][];
  /** child internal names of completed steps */
  done: string[];
  createdAt: number;
}

export interface PinsData {
  plans: PinnedPlan[];
}

/** Pins plus a last-write-wins timestamp, as stored on the server. */
export type PinsRecord = { data: PinsData; updatedAt: number };

export const EMPTY_PINS: PinsData = { plans: [] };

/** Sanity caps: a hoarder's wishlist, not a database. */
const MAX_PLANS = 12;
const MAX_STEPS = 48;

/** Drop malformed plans and unknown pals; never trust imported/synced JSON. */
export function sanitizePins(input: unknown): PinsData {
  const plans: PinnedPlan[] = [];
  const raw = (input as { plans?: unknown })?.plans;
  if (!Array.isArray(raw)) return { plans };
  const seen = new Set<string>();
  for (const p of raw.slice(0, MAX_PLANS)) {
    const plan = p as Partial<PinnedPlan>;
    if (typeof plan.target !== "string" || !byInternal.has(plan.target)) continue;
    if (!MODES.includes(plan.mode as PinMode)) continue;
    if (!Array.isArray(plan.steps) || plan.steps.length === 0) continue;
    const id = `${plan.mode}:${plan.target}`;
    if (seen.has(id)) continue;
    const steps: [string, string, string][] = [];
    const children = new Set<string>();
    let ok = true;
    for (const row of plan.steps.slice(0, MAX_STEPS)) {
      if (
        !Array.isArray(row) ||
        row.length !== 3 ||
        row.some((n) => typeof n !== "string" || !byInternal.has(n)) ||
        children.has(row[2])
      ) {
        ok = false;
        break;
      }
      children.add(row[2]);
      steps.push([row[0], row[1], row[2]]);
    }
    if (!ok || steps.length === 0) continue;
    const done = Array.isArray(plan.done)
      ? [...new Set(plan.done.filter((n): n is string => typeof n === "string" && children.has(n)))]
      : [];
    const createdAt =
      typeof plan.createdAt === "number" && Number.isFinite(plan.createdAt) ? plan.createdAt : 0;
    seen.add(id);
    plans.push({ id, target: plan.target, mode: plan.mode as PinMode, steps, done, createdAt });
  }
  return { plans };
}
