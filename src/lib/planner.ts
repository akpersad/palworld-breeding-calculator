import { childOf, EXCEPTIONS, N, type Gender } from "./data";

/** bitmask: 1 = male owned/obtainable, 2 = female */
export const M = 1;
export const F = 2;
export type GenderMask = 0 | 1 | 2 | 3;

export interface PlanStep {
  /** parent supplying the male */
  father: number;
  /** parent supplying the female */
  mother: number;
  child: number;
  /** true when that parent comes from the user's box (depth 0) */
  fatherOwned: boolean;
  motherOwned: boolean;
}

export interface Plan {
  steps: PlanStep[];
  target: number;
}

/**
 * Breadth-first closure over (species, gender) availability.
 *
 * Owned pals contribute exactly the genders the user has. Every bred species
 * counts as both genders afterwards, because eggs can be re-hatched until the
 * desired gender drops. Availability only grows, so waves of expansion reach a
 * fixpoint quickly. Returns the fewest-generations chain to the target, or
 * null when unreachable from the current box.
 */
export function planFor(target: number, owned: ReadonlyMap<number, GenderMask>): Plan | null {
  const avail = new Uint8Array(N);
  for (const [idx, mask] of owned) avail[idx] = mask;

  if (avail[target]) return { steps: [], target };

  // first step that produced each species
  const producedBy = new Map<number, PlanStep>();

  const listAvailable = () => {
    const out: number[] = [];
    for (let i = 0; i < N; i++) if (avail[i]) out.push(i);
    return out;
  };

  let frontierHit = avail[target] !== 0;
  for (let wave = 0; wave < N && !frontierHit; wave++) {
    const species = listAvailable();
    const additions: { idx: number; step: PlanStep }[] = [];
    for (let x = 0; x < species.length; x++) {
      for (let y = x; y < species.length; y++) {
        const i = species[x];
        const j = species[y];
        // try both gender orientations
        for (const [father, mother] of [
          [i, j],
          [j, i],
        ] as const) {
          if (!(avail[father] & M) || !(avail[mother] & F)) continue;
          const child = childOf(father, "MALE", mother, "FEMALE");
          if (child === null) continue;
          if (avail[child] === 3 || producedBy.has(child)) continue;
          if (child === father || child === mother) continue;
          additions.push({
            idx: child,
            step: {
              father,
              mother,
              child,
              fatherOwned: (owned.get(father) ?? 0) !== 0,
              motherOwned: (owned.get(mother) ?? 0) !== 0,
            },
          });
          break;
        }
      }
    }
    if (additions.length === 0) break;
    for (const { idx, step } of additions) {
      if (!producedBy.has(idx)) producedBy.set(idx, step);
      avail[idx] = 3; // bred species can be hatched as either gender
      if (idx === target) frontierHit = true;
    }
  }

  if (!frontierHit) return null;

  // Reconstruct only the steps the target actually needs, parents first.
  // Gender-aware: a parent's production step is included only when the box
  // doesn't already supply the gender this step uses, otherwise plans grow
  // spurious "breed the other gender" chains (and can even go cyclic).
  const steps: PlanStep[] = [];
  const included = new Set<number>();
  const ownedHas = (idx: number, gender: number) => ((owned.get(idx) ?? 0) & gender) !== 0;
  const visit = (idx: number, gender: number) => {
    if (ownedHas(idx, gender)) return;
    if (included.has(idx)) return; // once bred, both genders are hatchable
    const step = producedBy.get(idx);
    if (!step) return;
    included.add(idx);
    visit(step.father, M);
    visit(step.mother, F);
    steps.push(step);
  };
  visit(target, M | F); // target: either gender is fine (not owned, checked above)
  return { steps, target };
}

/** How a candidate parent pair relates to the user's box (for the Find tab). */
export type PairStatus =
  | "ready" // both owned with compatible genders
  | "gender-mismatch" // both owned, no male+female split
  | "partial" // one species owned
  | "missing"; // neither owned

export function pairStatus(
  a: number,
  b: number,
  owned: ReadonlyMap<number, GenderMask>,
  requires?: { a: number; aGender: Gender; b: number; bGender: Gender }
): PairStatus {
  const ma = owned.get(a) ?? 0;
  const mb = owned.get(b) ?? 0;
  if (ma === 0 && mb === 0) return "missing";
  if (ma === 0 || mb === 0) return "partial";
  if (requires) {
    const need = (idx: number, g: Gender) =>
      ((owned.get(idx) ?? 0) & (g === "MALE" ? M : F)) !== 0;
    return need(requires.a, requires.aGender) && need(requires.b, requires.bGender)
      ? "ready"
      : "gender-mismatch";
  }
  if (a === b) return ma === 3 ? "ready" : "gender-mismatch";
  const ok = (ma & M && mb & F) || (ma & F && mb & M);
  return ok ? "ready" : "gender-mismatch";
}

/** Human explanation for a gender mismatch, e.g. "You need a female Ragnahawk." */
export function mismatchNeeds(
  a: number,
  b: number,
  owned: ReadonlyMap<number, GenderMask>
): { idx: number; gender: Gender }[] {
  const ma = owned.get(a) ?? 0;
  const mb = owned.get(b) ?? 0;
  const needs: { idx: number; gender: Gender }[] = [];
  if (a === b) {
    if (!(ma & M)) needs.push({ idx: a, gender: "MALE" });
    if (!(ma & F)) needs.push({ idx: a, gender: "FEMALE" });
    return needs;
  }
  // both owned but same-gender-only: suggest the cheaper flip (either works)
  if (!(ma & F) && !(mb & F)) needs.push({ idx: ma & M ? b : a, gender: "FEMALE" });
  if (!(ma & M) && !(mb & M)) needs.push({ idx: ma & F ? b : a, gender: "MALE" });
  return needs;
}

/** Sanity re-export so EXCEPTIONS-dependent UI copy can reference the pair. */
export const GENDERED_EXCEPTIONS = EXCEPTIONS;
