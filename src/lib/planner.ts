import { childOf, EXCEPTIONS, N, PALS, parentsOf, type Gender } from "./data";

/** bitmask: 1 = male owned/obtainable, 2 = female */
export const M = 1;
export const F = 2;
export type GenderMask = 0 | 1 | 2 | 3;

/**
 * What the planner optimizes:
 * - "steps": fewest breed steps total (default)
 * - "generations": fewest sequential generations, then fewest steps, so
 *   traits from the box survive with the least dilution
 * - "rarity": weave rare not-yet-owned species into the chain, within a step
 *   budget of max(min + 1, ceil(min * 1.5)) over the fewest-steps plan
 */
export type PlanMode = "steps" | "generations" | "rarity";

export interface PlanStep {
  /** parent supplying the male */
  father: number;
  /** parent supplying the female */
  mother: number;
  child: number;
  /** true when the box supplies this parent in the gender the step uses */
  fatherOwned: boolean;
  motherOwned: boolean;
}

export interface Plan {
  steps: PlanStep[];
  target: number;
}

/** child of (father ♂) × (mother ♀), null when the pair can't breed */
const sire = (father: number, mother: number) => childOf(father, "MALE", mother, "FEMALE");

const RARITY = Uint8Array.from(PALS, (p) => p.rarity);

const WORDS = (N + 31) >> 5;

const popcnt = (v: number) => {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** Egg pricing for one plan step: what the hatch must supply, and its cost. */
export interface StepEggs {
  /** genders later steps consume from this child (0 = any one egg will do) */
  needs: GenderMask;
  /** expected eggs hatched at this pairing to supply those genders */
  eggs: number;
}

/**
 * Expected eggs per step, from the gender odds of each bred child. A step
 * must re-hatch until every gender downstream steps consume has dropped:
 * a male costs 1/p eggs, a female 1/(1-p), both genders 1/p + 1/(1-p) - 1
 * (the first need is covered while chasing the second). The target itself
 * needs one egg of either gender. Steps must be in breed order.
 */
export function planEggs(steps: readonly PlanStep[], target: number): StepEggs[] {
  const needs = new Map<number, number>();
  for (const st of steps) {
    if (!st.fatherOwned) needs.set(st.father, (needs.get(st.father) ?? 0) | M);
    if (!st.motherOwned) needs.set(st.mother, (needs.get(st.mother) ?? 0) | F);
  }
  return steps.map((st) => {
    const need = (needs.get(st.child) ?? 0) as GenderMask;
    const p = PALS[st.child].male;
    let eggs = 1;
    if (need === M) eggs = p > 0 ? 1 / p : Infinity;
    else if (need === F) eggs = p < 1 ? 1 / (1 - p) : Infinity;
    else if (need === (M | F))
      eggs = p > 0 && p < 1 ? 1 / p + 1 / (1 - p) - 1 : Infinity;
    // need === 0 only for the target (neededOnly keeps ancestors only)
    return { needs: st.child === target && need === 0 ? 0 : need, eggs };
  });
}

/** Total expected eggs of a plan (sum of planEggs). */
export function planEggTotal(steps: readonly PlanStep[], target: number): number {
  let total = 0;
  for (const se of planEggs(steps, target)) total += se.eggs;
  return total;
}

/** Longest parent chain in a plan; steps must be in breed order. */
export function planDepth(steps: readonly PlanStep[]): number {
  const depth = new Map<number, number>();
  let max = 0;
  for (const st of steps) {
    const d =
      Math.max(
        st.fatherOwned ? 0 : depth.get(st.father) ?? 0,
        st.motherOwned ? 0 : depth.get(st.mother) ?? 0
      ) + 1;
    depth.set(st.child, d);
    if (d > max) max = d;
  }
  return max;
}

/** Summed rarity of bred species the box lacks entirely, target excluded. */
export function planGain(
  steps: readonly PlanStep[],
  owned: ReadonlyMap<number, GenderMask>,
  target: number
): number {
  let gain = 0;
  for (const st of steps)
    if (st.child !== target && (owned.get(st.child) ?? 0) === 0) gain += RARITY[st.child];
  return gain;
}

/** how simulate/pickPair break ties between equally executable parent pairs */
type PairBias = "plain" | "depth" | "rare";

/**
 * Fewest-total-steps planner over (species, gender) availability, with mode
 * variants (see PlanMode).
 *
 * Owned pals contribute exactly the genders the user has; every bred species
 * counts as both genders afterwards, because eggs can be re-hatched until the
 * desired gender drops.
 *
 * The step count of a plan is the number of *distinct* species it breeds, so
 * the relaxation tracks, per species, the smallest known set of bred
 * intermediates (a bitset) rather than a scalar cost: a child's set is the
 * union of its parents' sets plus itself, which prices shared intermediates
 * once instead of once per branch. Beams only ever improve under a
 * well-founded order, so the fixpoint terminates. Minimizing steps this way
 * also keeps plans monotone in practice: growing the box adds zero-cost
 * starting material, which can only make the cheapest plan cheaper. (The
 * wave-BFS this replaces minimized generations, so adding pals could unlock
 * a shallower-but-bushier route and *increase* the step count.)
 *
 * The union relaxation is a heuristic (the problem is a minimum hypergraph
 * derivation, which is NP-hard), so three refinements close the gap. Each
 * species keeps a small beam of candidate sets rather than a single best:
 * whether two subplans combine cheaply depends on how they *overlap*, not
 * just their sizes, so runner-up sets often produce the shorter union. The
 * generation-minimal wave closure (the v1 algorithm) contributes one more
 * candidate, which makes this planner never worse than v1. Then each plan is
 * locally pruned: any member whose removal keeps the target derivable is
 * dropped, until no single removal survives.
 *
 * Exactness caveat: growing the box can still occasionally land the heuristic
 * on a slightly longer plan. reviveSteps + the plan cache (plan-cache.ts)
 * paper over that at the UI layer by remembering the best plan ever shown.
 */
export function makePlanner(
  owned: ReadonlyMap<number, GenderMask>,
  mode: PlanMode = "steps"
): (target: number) => Plan | null {
  const ownedMask = new Uint8Array(N);
  for (const [idx, mask] of owned) ownedMask[idx] = mask;

  const ownedHas = (idx: number, g: number) => (ownedMask[idx] & g) !== 0;

  const BEAM = 4;
  interface Cand {
    set: Uint32Array;
    size: number;
    depth: number;
    gain: number;
  }
  const EMPTY_CAND: Cand[] = [{ set: new Uint32Array(WORDS), size: 0, depth: 0, gain: 0 }];
  /** best-first candidate sets of species to breed (incl. itself) to obtain s by breeding */
  const bredSets: Cand[][] = Array.from({ length: N }, () => []);

  // what breeding must supply for s to serve as ♂ / ♀; empty when owned
  const needM = (i: number) => (ownedMask[i] & M ? EMPTY_CAND : bredSets[i]);
  const needF = (i: number) => (ownedMask[i] & F ? EMPTY_CAND : bredSets[i]);

  const setGain = (set: Uint32Array): number => {
    let gain = 0;
    for (let w = 0; w < WORDS; w++) {
      let bits = set[w];
      while (bits) {
        const b = bits & -bits;
        const i = (w << 5) + (31 - Math.clz32(b));
        if (ownedMask[i] === 0) gain += RARITY[i];
        bits ^= b;
      }
    }
    return gain;
  };

  // Total order on candidates keeps beams deterministic. "generations" ranks
  // depth first; the other modes share one order so their beams (and thus
  // the fewest-steps baseline the rarity budget hangs off) are identical.
  const cmpCand = (a: Cand, b: Cand): number => {
    if (mode === "generations" && a.depth !== b.depth) return a.depth - b.depth;
    if (a.size !== b.size) return a.size - b.size;
    if (a.gain !== b.gain) return b.gain - a.gain;
    for (let w = 0; w < WORDS; w++) if (a.set[w] !== b.set[w]) return a.set[w] - b.set[w];
    return 0;
  };

  const tryInsert = (child: number, fc: Cand, mc: Cand): boolean => {
    const cw = child >> 5;
    const cb = 1 << (child & 31);
    let size = 0;
    for (let w = 0; w < WORDS; w++) size += popcnt(fc.set[w] | mc.set[w] | (w === cw ? cb : 0));
    const depth = Math.max(fc.depth, mc.depth) + 1;
    const beam = bredSets[child];
    if (beam.length === BEAM) {
      // cheap reject on the primary keys before allocating the union
      const worst = beam[BEAM - 1];
      if (mode === "generations" && depth > worst.depth) return false;
      if ((mode !== "generations" || depth === worst.depth) && size > worst.size) return false;
    }
    const set = new Uint32Array(WORDS);
    for (let w = 0; w < WORDS; w++) set[w] = fc.set[w] | mc.set[w];
    set[cw] |= cb;
    const cand: Cand = { set, size, depth, gain: setGain(set) };
    let at = beam.length;
    for (let i = 0; i < beam.length; i++) {
      const c = cmpCand(cand, beam[i]);
      if (c === 0) return false; // already known
      if (c < 0) {
        at = i;
        break;
      }
    }
    if (at >= BEAM) return false;
    beam.splice(at, 0, cand);
    if (beam.length > BEAM) beam.pop();
    return true;
  };

  // Relax to a fixpoint: every insertion strictly improves a beam under a
  // well-founded order, so this terminates. The pass cap is defensive
  // (partial results are still valid derivations); convergence takes a
  // handful of passes.
  for (let pass = 0, changed = true; changed && pass < 64; pass++) {
    changed = false;
    for (let f = 0; f < N; f++) {
      const fCands = needM(f);
      if (fCands.length === 0) continue;
      for (let m = 0; m < N; m++) {
        const mCands = needF(m);
        if (mCands.length === 0) continue;
        const child = sire(f, m);
        if (child === null) continue;
        for (const fc of fCands)
          for (const mc of mCands) if (tryInsert(child, fc, mc)) changed = true;
      }
    }
  }

  const mkStep = (father: number, mother: number, child: number): PlanStep => ({
    father,
    mother,
    child,
    fatherOwned: ownedHas(father, M),
    motherOwned: ownedHas(mother, F),
  });

  // Expected gender re-hatches an orientation demands of its bred parents
  // (owned parents supply their gender for free). Used only to break exact
  // ties between the two orientations of one unordered pair, which never
  // changes the needed-step set, only which gender each parent hatches as.
  const orientationEggs = (father: number, mother: number): number => {
    let cost = 0;
    if (!ownedHas(father, M)) {
      const p = PALS[father].male;
      cost += p > 0 ? 1 / p : 1e9;
    }
    if (!ownedHas(mother, F)) {
      const p = PALS[mother].male;
      cost += p < 1 ? 1 / (1 - p) : 1e9;
    }
    return cost;
  };

  // Cheapest executable pair producing s given current availability. Base
  // preference is parents straight from the box; "depth" favors shallow
  // parents so generations stay few; "rare" favors rare bred parents so rare
  // members actually get used (and survive the needed-steps filter).
  const pickPair = (
    s: number,
    avail: Uint8Array,
    bias: PairBias,
    depthOf?: Map<number, number>
  ): { father: number; mother: number } | null => {
    const effDepth = (p: number, g: number) => (ownedHas(p, g) ? 0 : depthOf?.get(p) ?? 0);
    const rareVal = (p: number) => (ownedMask[p] === 0 ? RARITY[p] : 0);
    let best: { father: number; mother: number } | null = null;
    let bestA = 0;
    let bestB = 0;
    for (const pair of parentsOf(s)) {
      const orientations = pair.requires
        ? [
            pair.requires.aGender === "MALE"
              ? { father: pair.requires.a, mother: pair.requires.b }
              : { father: pair.requires.b, mother: pair.requires.a },
          ]
        : pair.a === pair.b
          ? [{ father: pair.a, mother: pair.a }]
          : [
              { father: pair.a, mother: pair.b },
              { father: pair.b, mother: pair.a },
            ];
      // best orientation of THIS pair: (a, b) as below, egg cost on exact ties
      let cand: { father: number; mother: number } | null = null;
      let candA = 0;
      let candB = 0;
      let candE = 0;
      for (const c of orientations) {
        if (!(avail[c.father] & M) || !(avail[c.mother] & F)) continue;
        const ownedScore = (ownedHas(c.father, M) ? 1 : 0) + (ownedHas(c.mother, F) ? 1 : 0);
        // lexicographic (a, b), larger is better
        let a = 0;
        if (bias === "depth") a = -Math.max(effDepth(c.father, M), effDepth(c.mother, F));
        else if (bias === "rare") a = rareVal(c.father) + rareVal(c.mother);
        const b = ownedScore;
        const e = orientationEggs(c.father, c.mother);
        if (!cand || a > candA || (a === candA && (b > candB || (b === candB && e < candE)))) {
          cand = c;
          candA = a;
          candB = b;
          candE = e;
        }
      }
      if (!cand) continue;
      if (!best || candA > bestA || (candA === bestA && candB > bestB)) {
        best = cand;
        bestA = candA;
        bestB = candB;
      }
    }
    return best;
  };

  // Breed members greedily until nothing progresses. For a valid derivation
  // set this always finishes: availability only grows, so the earliest
  // not-yet-bred member of any witnessing order is always breedable.
  //
  // With the "depth" bias, each round only uses parents from previous rounds
  // (true BFS waves). Letting a member serve as a parent within the round it
  // was bred can lock a species onto a deep same-round chain even though a
  // shallower pair surfaces that very round, and once bred it never re-pairs.
  const simulate = (members: readonly number[], bias: PairBias): PlanStep[] => {
    const avail = new Uint8Array(ownedMask);
    const depthOf = new Map<number, number>();
    const pending = new Set(members);
    const steps: PlanStep[] = [];
    const synchronous = bias === "depth";
    for (let progressed = true; progressed && pending.size; ) {
      progressed = false;
      const bredThisRound: { s: number; pick: { father: number; mother: number }; d: number }[] = [];
      for (const s of [...pending]) {
        const pick = pickPair(s, avail, bias, depthOf);
        if (!pick) continue;
        const d =
          Math.max(
            ownedHas(pick.father, M) ? 0 : depthOf.get(pick.father) ?? 0,
            ownedHas(pick.mother, F) ? 0 : depthOf.get(pick.mother) ?? 0
          ) + 1;
        steps.push(mkStep(pick.father, pick.mother, s));
        pending.delete(s);
        progressed = true;
        if (synchronous) {
          bredThisRound.push({ s, pick, d });
        } else {
          depthOf.set(s, d);
          avail[s] = 3;
        }
      }
      for (const b of bredThisRound) {
        depthOf.set(b.s, b.d);
        avail[b.s] = 3;
      }
    }
    return steps;
  };

  // Re-pick each step's parents with full availability (rare bias), then
  // rebuild a valid breed order, reverting choices that deadlock. Lets rare
  // members be used by steps that greedy ordering bred before them.
  const reweave = (steps: readonly PlanStep[]): PlanStep[] => {
    const full = new Uint8Array(ownedMask);
    for (const st of steps) full[st.child] = 3;
    const desired = new Map<number, { father: number; mother: number }>();
    for (const st of steps)
      desired.set(st.child, pickPair(st.child, full, "rare") ?? { father: st.father, mother: st.mother });
    const avail = new Uint8Array(ownedMask);
    const pending = new Set(desired.keys());
    const out: PlanStep[] = [];
    for (let guard = steps.length * 4; pending.size && guard > 0; guard--) {
      let progressed = false;
      for (const child of [...pending]) {
        const p = desired.get(child)!;
        if ((avail[p.father] & M) && (avail[p.mother] & F)) {
          out.push(mkStep(p.father, p.mother, child));
          avail[child] = 3;
          pending.delete(child);
          progressed = true;
        }
      }
      if (!progressed) {
        // desired pairs deadlocked: point one stuck child at a pair that
        // works right now (exists, since the member set is derivable)
        let fixed = false;
        for (const child of pending) {
          const alt = pickPair(child, avail, "rare");
          if (alt) {
            desired.set(child, alt);
            fixed = true;
            break;
          }
        }
        if (!fixed) return [...steps];
      }
    }
    return pending.size ? [...steps] : out;
  };

  // Keep only steps the target actually needs, gender-aware: a parent's
  // step is required only when the box doesn't supply the used gender.
  const neededOnly = (all: readonly PlanStep[], target: number): PlanStep[] => {
    const byChild = new Map(all.map((st) => [st.child, st]));
    const needed = new Set<number>();
    const visit = (idx: number, gender: number) => {
      if (ownedMask[idx] & gender) return;
      if (needed.has(idx)) return;
      const st = byChild.get(idx);
      if (!st) return;
      needed.add(idx);
      visit(st.father, M);
      visit(st.mother, F);
    };
    visit(target, M | F);
    return all.filter((st) => needed.has(st.child));
  };

  // members → the filtered steps the target needs, or null when underivable
  const deriveFiltered = (
    members: readonly number[],
    target: number,
    bias: PairBias
  ): PlanStep[] | null => {
    let steps = simulate(members, bias);
    if (!steps.some((st) => st.child === target)) return null;
    if (bias === "rare") steps = reweave(steps);
    return neededOnly(steps, target);
  };

  const gainOf = (steps: readonly PlanStep[], target: number): number => {
    let gain = 0;
    for (const st of steps)
      if (st.child !== target && ownedMask[st.child] === 0) gain += RARITY[st.child];
    return gain;
  };

  // Local pruning: drop any member whose removal keeps the target derivable
  // without making the plan worse for the mode (whatever else strands with a
  // dropped member goes too). Members shrink strictly, so this terminates.
  const planFromMembers = (seed: readonly number[], target: number): PlanStep[] | null => {
    const bias: PairBias = mode === "generations" ? "depth" : "plain";
    let members = [...seed];
    let cur = deriveFiltered(members, target, bias);
    if (!cur) return null;
    for (let improved = true; improved; ) {
      improved = false;
      for (const s of [...members].sort((x, y) => y - x)) {
        if (s === target || !members.includes(s)) continue;
        const sim = simulate(members.filter((v) => v !== s), bias);
        if (!sim.some((st) => st.child === target)) continue;
        const trial = neededOnly(sim, target);
        if (trial.length > cur.length) continue;
        if (
          mode === "generations" &&
          (planDepth(trial) > planDepth(cur) ||
            (planDepth(trial) === planDepth(cur) && trial.length > cur.length))
        )
          continue;
        members = sim.map((st) => st.child).sort((x, y) => x - y);
        cur = trial;
        improved = true;
      }
    }
    return cur;
  };

  // The v1 planner's bred set as one more seed: the generation-minimal chain
  // occasionally beats every beam candidate after pruning, and including it
  // guarantees this planner never returns a longer plan than v1 did.
  const waveSeed = (target: number): number[] | null => {
    const avail = new Uint8Array(ownedMask);
    if (avail[target]) return [];
    const producedBy = new Map<number, { father: number; mother: number }>();
    let hit = false;
    for (let wave = 0; wave < N && !hit; wave++) {
      const species: number[] = [];
      for (let i = 0; i < N; i++) if (avail[i]) species.push(i);
      const additions: { idx: number; father: number; mother: number }[] = [];
      for (let x = 0; x < species.length; x++) {
        for (let y = x; y < species.length; y++) {
          const i = species[x];
          const j = species[y];
          for (const [father, mother] of [
            [i, j],
            [j, i],
          ] as const) {
            if (!(avail[father] & M) || !(avail[mother] & F)) continue;
            const child = sire(father, mother);
            if (child === null) continue;
            if (avail[child] === 3 || producedBy.has(child)) continue;
            if (child === father || child === mother) continue;
            additions.push({ idx: child, father, mother });
            break;
          }
        }
      }
      if (additions.length === 0) break;
      for (const a of additions) {
        if (!producedBy.has(a.idx)) producedBy.set(a.idx, a);
        avail[a.idx] = 3;
        if (a.idx === target) hit = true;
      }
    }
    if (!hit) return null;
    const members = new Set<number>();
    const visit = (idx: number, gender: number) => {
      if (ownedMask[idx] & gender) return;
      if (members.has(idx)) return;
      const step = producedBy.get(idx);
      if (!step) return;
      members.add(idx);
      visit(step.father, M);
      visit(step.mother, F);
    };
    visit(target, M | F);
    return [...members].sort((x, y) => x - y);
  };

  // Rarity mode: greedily weave rare not-owned species into the plan while
  // the step budget holds. A species only counts once it survives the
  // needed-steps filter, i.e. the chain genuinely uses it.
  const enrich = (start: PlanStep[], target: number, budget: number): PlanStep[] => {
    let cur = start;
    let curGain = gainOf(cur, target);
    // rare-biased pair choices alone sometimes lift the gain for free
    const rewoven = deriveFiltered(cur.map((st) => st.child), target, "rare");
    if (rewoven && rewoven.length <= budget) {
      const g = gainOf(rewoven, target);
      if (g > curGain || (g === curGain && rewoven.length <= cur.length)) {
        cur = rewoven;
        curGain = g;
      }
    }
    const rares: number[] = [];
    for (let i = 0; i < N; i++) if (ownedMask[i] === 0 && i !== target) rares.push(i);
    rares.sort((a, b) => RARITY[b] - RARITY[a] || a - b);
    for (let round = 0; round < 24; round++) {
      const members = new Set(cur.map((st) => st.child));
      const memberBits = new Uint32Array(WORDS);
      for (const s of members) memberBits[s >> 5] |= 1 << (s & 31);
      const room = budget - cur.length;
      if (room <= 0) break;
      let improved = false;
      let tries = 0;
      for (const r of rares) {
        if (members.has(r) || bredSets[r].length === 0) continue;
        const seedR = bredSets[r][0].set;
        let extra = 0;
        for (let w = 0; w < WORDS; w++) extra += popcnt(seedR[w] & ~memberBits[w]);
        if (extra > room) continue;
        if (++tries > 40) break;
        const trial: number[] = [];
        for (let i = 0; i < N; i++)
          if ((memberBits[i >> 5] | seedR[i >> 5]) & (1 << (i & 31))) trial.push(i);
        const steps = deriveFiltered(trial, target, "rare");
        if (!steps || steps.length > budget) continue;
        const g = gainOf(steps, target);
        if (g > curGain) {
          cur = steps;
          curGain = g;
          improved = true;
          break;
        }
      }
      if (!improved) break;
    }
    return cur;
  };

  return (target: number): Plan | null => {
    if (ownedMask[target]) return { steps: [], target };
    const seeds: number[][] = [];
    for (const cand of bredSets[target]) {
      const members: number[] = [];
      for (let i = 0; i < N; i++) if (cand.set[i >> 5] & (1 << (i & 31))) members.push(i);
      seeds.push(members);
    }
    const wave = waveSeed(target);
    if (wave && wave.length > 0) seeds.push(wave);
    const plans: PlanStep[][] = [];
    for (const seed of seeds) {
      const steps = planFromMembers(seed, target);
      if (steps) plans.push(steps);
    }
    if (plans.length === 0) return null;

    if (mode === "generations") {
      let best = plans[0];
      let bestDepth = planDepth(best);
      let bestEggs = planEggTotal(best, target);
      for (const p of plans) {
        const d = planDepth(p);
        const e = planEggTotal(p, target);
        if (
          d < bestDepth ||
          (d === bestDepth && (p.length < best.length || (p.length === best.length && e < bestEggs)))
        ) {
          best = p;
          bestDepth = d;
          bestEggs = e;
        }
      }
      return { steps: best, target };
    }

    // equal-length candidates differ in gender odds; prefer the cheaper hatch
    let shortest = plans[0];
    let shortestEggs = planEggTotal(shortest, target);
    for (const p of plans) {
      const e = planEggTotal(p, target);
      if (p.length < shortest.length || (p.length === shortest.length && e < shortestEggs)) {
        shortest = p;
        shortestEggs = e;
      }
    }
    if (mode === "steps") return { steps: shortest, target };

    // rarity: budget hangs off the fewest-steps baseline
    const budget = Math.max(shortest.length + 1, Math.ceil(shortest.length * 1.5));
    let start = shortest;
    let startGain = gainOf(start, target);
    for (const p of plans) {
      if (p.length > budget) continue;
      const g = gainOf(p, target);
      if (g > startGain || (g === startGain && p.length < start.length)) {
        start = p;
        startGain = g;
      }
    }
    return { steps: enrich(start, target, budget), target };
  };
}

/** Fewest-total-steps chain to the target, or null when unreachable. */
export function planFor(
  target: number,
  owned: ReadonlyMap<number, GenderMask>,
  mode: PlanMode = "steps"
): Plan | null {
  return makePlanner(owned, mode)(target);
}

/** A plan step without ownership flags, the shape the plan cache persists. */
export interface RawStep {
  father: number;
  mother: number;
  child: number;
}

/**
 * Re-validate stored steps against the current box. Returns the steps with
 * fresh ownership flags when the plan still executes and reaches the target,
 * null otherwise. Tolerant of stale or tampered storage: anything that does
 * not execute step by step is rejected rather than trusted.
 */
export function reviveSteps(
  raw: readonly RawStep[],
  owned: ReadonlyMap<number, GenderMask>,
  target: number
): PlanStep[] | null {
  const avail = new Uint8Array(N);
  for (const [idx, mask] of owned) avail[idx] = mask;
  const steps: PlanStep[] = [];
  const bred = new Set<number>();
  for (const st of raw) {
    if (!Number.isInteger(st.father) || st.father < 0 || st.father >= N) return null;
    if (!Number.isInteger(st.mother) || st.mother < 0 || st.mother >= N) return null;
    if (!Number.isInteger(st.child) || st.child < 0 || st.child >= N) return null;
    if (bred.has(st.child)) return null;
    if (!(avail[st.father] & M) || !(avail[st.mother] & F)) return null;
    if (sire(st.father, st.mother) !== st.child) return null;
    steps.push({
      father: st.father,
      mother: st.mother,
      child: st.child,
      fatherOwned: ((owned.get(st.father) ?? 0) & M) !== 0,
      motherOwned: ((owned.get(st.mother) ?? 0) & F) !== 0,
    });
    bred.add(st.child);
    avail[st.child] = 3;
  }
  return bred.has(target) ? steps : null;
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
