"use client";

import { byInternal, PALS } from "./data";
import {
  planDepth,
  planEggTotal,
  planGain,
  reviveSteps,
  type GenderMask,
  type Plan,
  type PlanMode,
  type RawStep,
} from "./planner";

/**
 * Device-local memory of the best plan ever shown per target and mode.
 *
 * The planner's minimizer is heuristic (exact minimization is NP-hard), so
 * growing the box can occasionally shift it onto a slightly worse plan for
 * the mode's objective. A remembered plan, though, can only get cheaper or
 * break as the box changes: adding pals never invalidates it. Keeping
 * whichever of fresh/remembered scores better therefore makes what the user
 * sees monotone as their box grows. Keyed by internal names, like the box,
 * so saved plans survive dataset updates; entries that no longer execute
 * (pal removed from the box, dataset changed) are dropped.
 */
const KEY = "hatchery.plans.v1";

/** "mode:targetInternal" → [father, mother, child] internal names per step */
type Stored = Record<string, [string, string, string][]>;

function readStore(): Stored {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Stored) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Stored) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // storage full or blocked: planning still works, just without the memory
  }
}

function decode(rows: [string, string, string][] | undefined): RawStep[] | null {
  if (!Array.isArray(rows)) return null;
  const steps: RawStep[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const father = byInternal.get(row[0]);
    const mother = byInternal.get(row[1]);
    const child = byInternal.get(row[2]);
    if (!father || !mother || !child) return null;
    steps.push({ father: father.idx, mother: mother.idx, child: child.idx });
  }
  return steps;
}

function encode(steps: readonly RawStep[]): [string, string, string][] {
  return steps.map((st) => [
    PALS[st.father].internal,
    PALS[st.mother].internal,
    PALS[st.child].internal,
  ]);
}

/** Does the remembered plan beat the fresh one for this mode's objective? */
function remembersBetter(
  mode: PlanMode,
  revived: Plan,
  fresh: Plan,
  owned: ReadonlyMap<number, GenderMask>,
  target: number
): boolean {
  const a = revived.steps;
  const b = fresh.steps;
  // egg totals break exact ties: same step count, cheaper gender re-hatches
  const eggsBetter = () => planEggTotal(a, target) < planEggTotal(b, target);
  if (mode === "steps") return a.length < b.length || (a.length === b.length && eggsBetter());
  if (mode === "generations") {
    const da = planDepth(a);
    const db = planDepth(b);
    return da < db || (da === db && (a.length < b.length || (a.length === b.length && eggsBetter())));
  }
  // rarity: only swap when unambiguously at-least-as-good on both axes,
  // so the shown plan is never dominated by one shown before
  const ga = planGain(a, owned, target);
  const gb = planGain(b, owned, target);
  return ga >= gb && a.length <= b.length && (ga > gb || a.length < b.length);
}

/**
 * Fresh plan vs remembered plan: return whichever scores better for the mode
 * and still executes against the box, and remember it.
 */
export function reconcilePlan(
  target: number,
  fresh: Plan | null,
  owned: ReadonlyMap<number, GenderMask>,
  mode: PlanMode
): Plan | null {
  if (fresh && fresh.steps.length === 0) return fresh; // target owned: nothing to plan
  const key = `${mode}:${PALS[target].internal}`;
  const store = readStore();
  const raw = decode(store[key]);
  const revivedSteps = raw ? reviveSteps(raw, owned, target) : null;
  const revived = revivedSteps ? { steps: revivedSteps, target } : null;
  const plan =
    revived && (!fresh || remembersBetter(mode, revived, fresh, owned, target))
      ? revived
      : fresh;
  if (plan) store[key] = encode(plan.steps);
  else delete store[key];
  writeStore(store);
  return plan;
}
