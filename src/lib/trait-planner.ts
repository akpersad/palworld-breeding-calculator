import { childOf, childrenOf, N, PALS, parentsOf, type Gender } from "./data";
import { M, F, makePlanner, type GenderMask, type PlanStep } from "./planner";

/**
 * Trait breeding planner: funnel the passive skills of a few specific pals
 * ("holders") into one target species.
 *
 * The user marks which of their pals carry passives they want, naming each
 * one or leaving it unnamed. Names only matter for identity: the same named
 * passive on two holders is one trait (one slot on the goal pal), while every
 * unnamed slot is its own trait. What the planner models is the lineage: a
 * child can only carry a desired passive if a parent did, so every desired
 * passive must ride an unbroken chain of parent-child steps from a holder to
 * the final target-species child.
 *
 * State space: (species, subset of the distinct traits the pal carries).
 * Two move kinds:
 * - carry: breed a carrier with a plain partner (from the box, or breedable
 *   from it) to shift the carrier's species toward the target.
 * - merge: breed two carriers so the child carries both trait sets.
 * Masks only ever grow, so masks are processed in ascending popcount order
 * with a Dijkstra over species inside each mask (carry moves keep the mask).
 * Costs are monotone (a child always costs more than its parents), so the
 * settled-first order is sound.
 *
 * Costs are expected eggs. Inheritance constants come from PalCalc
 * (GameConstants.cs, reverse-engineered by /u/mgxts): the game rolls how many
 * passives to inherit from the parents' combined pool with weights
 * 40/30/20/10% for 1..4 and takes the whole pool when the roll reaches it, so
 * with parents carrying only the D desired passives the child inherits all of
 * them when the roll is >= D. Random extra passives get added with weights
 * 40/30/20/10% for 0..3 extras; an intermediate keeper must dodge those too
 * (extras would dilute the next step's pool), while the final child just
 * needs the desired passives present. Parents are assumed to carry only the
 * desired passives; extras on a parent lower the real odds.
 */

/** P(child inherits the whole D-passive pool), D = 1..4. */
const INHERIT_ALL = [0, 1, 0.6, 0.3, 0.1];
/** P(no random extra passive gets added on top). */
const NO_RANDOM_EXTRA = 0.4;

export interface TraitHolder {
  species: number;
  gender: Gender;
  /**
   * The desirable passives this pal carries (1-4 entries): the passive's name
   * for a known skill, or null for an unnamed "trait I'm tracking myself".
   * Equal names on different holders are the same trait (they merge to one
   * slot on the goal); every null is its own distinct trait.
   */
  traits: (string | null)[];
}

export interface TraitParent {
  species: number;
  /** desired traits this parent carries into the pairing (0 = plain partner) */
  traits: number;
  /** which traits, as bits into the plan's traitKeys */
  traitBits: number;
  kind: "holder" | "bred" | "partner";
  /** fixed gender when one is forced (holders; gendered-exception pairs) */
  gender: Gender | null;
  /** true when the box (or the holder list) supplies it directly */
  owned: boolean;
}

export interface TraitStep {
  a: TraitParent;
  b: TraitParent;
  child: number;
  childTraits: number;
  /** which traits the kept child carries, as bits into traitKeys */
  childTraitBits: number;
  /**
   * P(an egg is a keeper): all desired traits, and on intermediate steps no
   * random extras either (extras would dilute the next step's odds).
   */
  pKeep: number;
  /** expected eggs at this pairing for one keeper, gender re-hatches excluded */
  eggs: number;
  final: boolean;
}

export type TraitPlan =
  | {
      kind: "plan";
      /** the distinct traits, index-aligned with the traitBits fields */
      traitKeys: (string | null)[];
      /** plain breeding steps that produce partners the box lacks */
      prep: PlanStep[];
      steps: TraitStep[];
      /** search-cost estimate incl. gender re-hatches and prep eggs */
      totalEggs: number;
    }
  | {
      kind: "done";
      /** how to get an opposite-gender target for a breeding pair, if wanted */
      pair: { have: GenderMask; steps: PlanStep[] | null };
    }
  | { kind: "too-many-traits"; total: number }
  | { kind: "unreachable"; selfOnly: boolean };

const pMale = (s: number) => PALS[s].male;

/**
 * Flat child-species table for the hot loops; NONE marks the gendered
 * exception pair (resolved through childrenOf, which is off the hot path).
 */
const NONE = 0xffff;
let childTable: Uint16Array | null = null;
function getChildTable(): Uint16Array {
  if (childTable) return childTable;
  const t = new Uint16Array(N * N).fill(NONE);
  for (let i = 0; i < N; i++) {
    for (let j = i; j < N; j++) {
      const r = childrenOf(i, j);
      if (r.length === 1 && !r[0].requires) {
        t[i * N + j] = r[0].child;
        t[j * N + i] = r[0].child;
      }
    }
  }
  childTable = t;
  return t;
}

/**
 * One search layer (a holder mask): per-species costs and back-pointers on
 * flat arrays, so pairing math stays allocation-free.
 *
 * any = expected eggs for one carrier of whatever gender hatches;
 * atM/atF = expected eggs for one carrier of that specific gender;
 * free = eggs for the "hatch once, partner adapts" pathway (Infinity for
 * holders, whose gender is fixed and already priced into atM/atF).
 */
interface Layer {
  pre: Float64Array;
  any: Float64Array;
  atM: Float64Array;
  atF: Float64Array;
  free: Float64Array;
  steps: Int32Array;
  /** creation back-pointer, mask * N + species; -1 for holders/none */
  fromA: Int32Array;
  fromB: Int32Array;
  holder: Int8Array;
  /** plain species already priced into this node's plan, so partners whose
   * chains overlap what the plan breeds anyway cost only the difference */
  fill: (Uint32Array | null)[];
}

function makeLayer(): Layer {
  return {
    pre: new Float64Array(N).fill(Infinity),
    any: new Float64Array(N).fill(Infinity),
    atM: new Float64Array(N).fill(Infinity),
    atF: new Float64Array(N).fill(Infinity),
    free: new Float64Array(N).fill(Infinity),
    steps: new Int32Array(N),
    fromA: new Int32Array(N).fill(-1),
    fromB: new Int32Array(N).fill(-1),
    holder: new Int8Array(N).fill(-1),
    fill: new Array<Uint32Array | null>(N).fill(null),
  };
}

/**
 * Cheapest way to stand a pair up with opposite genders, given each side's
 * gendered costs and its "hatch first, other side adapts" pathway. The free
 * pathway weighs the other side's gendered cost by this side's hatch odds.
 */
function pairUp(
  aAtM: number,
  aAtF: number,
  aFree: number,
  aPM: number,
  bAtM: number,
  bAtF: number,
  bFree: number,
  bPM: number
): number {
  let best = Math.min(aAtM + bAtF, aAtF + bAtM);
  if (aFree < Infinity) {
    const rest = (aPM > 0 ? aPM * bAtF : 0) + (aPM < 1 ? (1 - aPM) * bAtM : 0);
    if (aFree + rest < best) best = aFree + rest;
  }
  if (bFree < Infinity) {
    const rest = (bPM > 0 ? bPM * aAtF : 0) + (bPM < 1 ? (1 - bPM) * aAtM : 0);
    if (bFree + rest < best) best = bFree + rest;
  }
  return best;
}

export function planTraits(
  allHolders: readonly TraitHolder[],
  target: number,
  owned: ReadonlyMap<number, GenderMask>
): TraitPlan {
  const holders = allHolders.filter((h) => h.traits.length > 0);
  const H = holders.length;
  // Distinct traits across holders: named passives dedupe (the same skill on
  // two pals is one slot on the goal), unnamed ones are each their own.
  const traitKeys = distinctTraitKeys(holders);
  const T = traitKeys.length;
  if (T > 4) return { kind: "too-many-traits", total: T };
  if (H === 0) return { kind: "unreachable", selfOnly: false };
  const namedIndex = new Map<string, number>();
  traitKeys.forEach((k, i) => {
    if (k !== null) namedIndex.set(k, i);
  });
  let blankAt = 0;
  const holderBits = holders.map((h) => {
    let bits = 0;
    for (const t of h.traits) {
      if (t !== null) bits |= 1 << namedIndex.get(t)!;
      else {
        while (traitKeys[blankAt] !== null) blankAt++;
        bits |= 1 << blankAt++;
      }
    }
    return bits;
  });
  const CHILD = getChildTable();

  // Availability the trait chain can lean on: the box plus the holders
  // themselves (a holder is a real owned pal; used as a plain parent it
  // breeds like any other).
  const ownedMask = new Uint8Array(N);
  for (const [idx, mask] of owned) ownedMask[idx] = mask;
  for (const h of holders) ownedMask[h.species] |= h.gender === "MALE" ? M : F;

  // -------------------------------------------------------------------------
  // Plain-partner costs: for every species, the expected eggs to have one
  // available as a specific gender. Same union-of-bitsets relaxation as the
  // main planner (beam of 1): a species' cost is the smallest known *set* of
  // bred intermediates, so shared sub-chains price once. Scalar tree cost was
  // tried first and blew up exponentially on deep chains, exactly as
  // PLANNER.md warns. Steps price at ~1 egg each; the shown prep steps come
  // from the real planner below.
  const WORDS = (N + 31) >> 5;
  const popcnt32 = (v: number) => {
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  };
  /** smallest known set of species to breed (incl. itself) to obtain s */
  const bredSet: (Uint32Array | null)[] = new Array<Uint32Array | null>(N).fill(null);
  const bredSize = new Int32Array(N).fill(0x7fffffff);
  const scratch = new Uint32Array(WORDS);
  const ZERO = new Uint32Array(WORDS);
  for (let changed = true, pass = 0; changed && pass < 64; pass++) {
    changed = false;
    for (let f = 0; f < N; f++) {
      const fSet = ownedMask[f] & M ? ZERO : bredSet[f];
      if (!fSet) continue;
      const fSize = ownedMask[f] & M ? 0 : bredSize[f];
      for (let m = 0; m < N; m++) {
        const mSet = ownedMask[m] & F ? ZERO : bredSet[m];
        if (!mSet) continue;
        const c = CHILD[f * N + m] !== NONE ? CHILD[f * N + m] : childOf(f, "MALE", m, "FEMALE");
        if (c === null) continue;
        // cheap reject: the union can't be smaller than either input
        if (fSize >= bredSize[c] || (ownedMask[m] & F ? 0 : bredSize[m]) >= bredSize[c]) continue;
        let size = 0;
        const cw = c >> 5;
        const cb = 1 << (c & 31);
        for (let w = 0; w < WORDS; w++) {
          scratch[w] = fSet[w] | mSet[w] | (w === cw ? cb : 0);
          size += popcnt32(scratch[w]);
        }
        if (size < bredSize[c]) {
          bredSet[c] = scratch.slice();
          bredSize[c] = size;
          changed = true;
        }
      }
    }
  }
  const fillers: number[] = [];
  for (let s = 0; s < N; s++) if (ownedMask[s] !== 0 || bredSet[s]) fillers.push(s);

  /** breed steps in `set` not already priced into `fill` */
  const margSize = (set: Uint32Array, fill: Uint32Array | null): number => {
    let c = 0;
    for (let w = 0; w < WORDS; w++) c += popcnt32(set[w] & ~(fill ? fill[w] : 0));
    return c;
  };
  const unionFill = (a: Uint32Array | null, b: Uint32Array | null): Uint32Array | null => {
    if (!b) return a;
    if (!a) return b;
    const u = new Uint32Array(WORDS);
    for (let w = 0; w < WORDS; w++) u[w] = a[w] | b[w];
    return u;
  };

  // -------------------------------------------------------------------------
  // Main search. Masks are over the distinct traits, so holders sharing a
  // named passive land in overlapping layers and the shared trait fills one
  // pool slot, not two.
  const FULL = (1 << T) - 1;
  const popcount = (m: number) => {
    let c = 0;
    while (m) {
      c += m & 1;
      m >>= 1;
    }
    return c;
  };
  const traitCount = popcount;
  const keepP = (mask: number) => NO_RANDOM_EXTRA * INHERIT_ALL[traitCount(mask)];

  const layers: Layer[] = Array.from({ length: FULL + 1 }, makeLayer);
  for (let i = 0; i < H; i++) {
    const h = holders[i];
    const L = layers[holderBits[i]];
    if (L.holder[h.species] !== -1) {
      // a second individual with the same traits and species: its gender is
      // also on hand for free
      if (h.gender === "MALE") L.atM[h.species] = 0;
      else L.atF[h.species] = 0;
      continue;
    }
    L.pre[h.species] = 0;
    L.any[h.species] = 0;
    L.atM[h.species] = h.gender === "MALE" ? 0 : Infinity;
    L.atF[h.species] = h.gender === "FEMALE" ? 0 : Infinity;
    L.holder[h.species] = i;
  }

  // Improve a node if the candidate is cheaper (steps break exact ties).
  const relax = (
    L: Layer,
    pKeep: number,
    child: number,
    pre: number,
    steps: number,
    fromA: number,
    fromB: number,
    fill: Uint32Array | null
  ): boolean => {
    const cost = pre + 1 / pKeep;
    const cur = L.any[child];
    if (cost > cur || (cost === cur && steps >= L.steps[child])) return false;
    const pm = pMale(child);
    L.pre[child] = pre;
    L.any[child] = cost;
    L.atM[child] = pm > 0 ? pre + 1 / (pKeep * pm) : Infinity;
    L.atF[child] = pm < 1 ? pre + 1 / (pKeep * (1 - pm)) : Infinity;
    L.free[child] = cost;
    L.steps[child] = steps;
    L.fromA[child] = fromA;
    L.fromB[child] = fromB;
    L.holder[child] = -1;
    L.fill[child] = fill;
    return true;
  };

  // Pair two carrier nodes, resolving the gendered-exception combos (which
  // force specific parent genders) through childrenOf.
  const relaxPair = (
    A: Layer,
    s1: number,
    B: Layer,
    s2: number,
    out: Layer,
    pKeep: number,
    steps: number,
    fromA: number,
    fromB: number
  ) => {
    const c = CHILD[s1 * N + s2];
    if (c !== NONE) {
      // cheap reject before the pairUp arithmetic
      if (A.any[s1] + B.any[s2] + 1 / pKeep > out.any[c]) return;
      const pre = pairUp(
        A.atM[s1],
        A.atF[s1],
        A.free[s1],
        pMale(s1),
        B.atM[s2],
        B.atF[s2],
        B.free[s2],
        pMale(s2)
      );
      if (pre < Infinity)
        relax(out, pKeep, c, pre, steps, fromA, fromB, unionFill(A.fill[s1], B.fill[s2]));
      return;
    }
    for (const r of childrenOf(s1, s2)) {
      if (!r.requires) continue;
      const aG = r.requires.a === s1 ? r.requires.aGender : r.requires.bGender;
      const pre =
        (aG === "MALE" ? A.atM[s1] : A.atF[s1]) + (aG === "MALE" ? B.atF[s2] : B.atM[s2]);
      if (pre < Infinity)
        relax(out, pKeep, r.child, pre, steps, fromA, fromB, unionFill(A.fill[s1], B.fill[s2]));
    }
  };

  const masksByPop: number[] = [];
  for (let m = 1; m <= FULL; m++) masksByPop.push(m);
  masksByPop.sort((a, b) => popcount(a) - popcount(b) || a - b);

  for (const mask of masksByPop) {
    const L = layers[mask];
    const pKeep = keepP(mask);

    // merges: any two strictly smaller masks whose union is this mask
    for (let m1 = 1; m1 < FULL; m1++) {
      if ((m1 | mask) !== mask || m1 === mask) continue;
      for (let m2 = m1 + 1; m2 <= FULL; m2++) {
        if ((m1 | m2) !== mask || m2 === mask) continue;
        const A = layers[m1];
        const B = layers[m2];
        for (let s1 = 0; s1 < N; s1++) {
          if (A.any[s1] === Infinity) continue;
          const fromA = m1 * N + s1;
          const stepsA = A.steps[s1];
          for (let s2 = 0; s2 < N; s2++) {
            if (B.any[s2] === Infinity) continue;
            relaxPair(A, s1, B, s2, L, pKeep, stepsA + B.steps[s2] + 1, fromA, m2 * N + s2);
          }
        }
      }
    }

    // carries: Dijkstra over species within the mask, partners are plain
    // fillers (traits ride only the carrier side)
    const settled = new Uint8Array(N);
    for (;;) {
      let s = -1;
      let sc = Infinity;
      for (let i = 0; i < N; i++) {
        if (!settled[i] && L.any[i] < sc) {
          sc = L.any[i];
          s = i;
        }
      }
      if (s === -1) break;
      settled[s] = 1;
      const fromA = mask * N + s;
      const stepsA = L.steps[s] + 1;
      const base = s * N;
      const fill = L.fill[s];
      for (const f of fillers) {
        // Partner costs, marginal against what this node's plan already
        // breeds: chains shared with earlier partners price only once. A
        // fully shared partner costs just the gendered re-hatch.
        const set = bredSet[f];
        const pm = pMale(f);
        const marg = set ? margSize(set, fill) : 0;
        let pAtM = Infinity;
        let pAtF = Infinity;
        if (ownedMask[f] & M) pAtM = 0;
        else if (set && pm > 0) pAtM = marg + 1 / pm - 1;
        if (ownedMask[f] & F) pAtF = 0;
        else if (set && pm < 1) pAtF = marg + 1 / (1 - pm) - 1;
        const pFree = ownedMask[f] === 0 && set ? marg : Infinity;
        const pFill = ownedMask[f] === 0 ? set : null;
        const c = CHILD[base + f];
        if (c !== NONE) {
          if (settled[c]) continue;
          if (L.any[s] + 1 / pKeep > L.any[c]) continue; // lower bound on any pairing
          const pre = pairUp(L.atM[s], L.atF[s], L.free[s], pMale(s), pAtM, pAtF, pFree, pm);
          if (pre < Infinity)
            relax(L, pKeep, c, pre, stepsA, fromA, -1 - f, unionFill(fill, pFill));
        } else {
          for (const r of childrenOf(s, f)) {
            if (!r.requires || settled[r.child]) continue;
            const aG = r.requires.a === s ? r.requires.aGender : r.requires.bGender;
            const pre = (aG === "MALE" ? L.atM[s] : L.atF[s]) + (aG === "MALE" ? pAtF : pAtM);
            if (pre < Infinity)
              relax(L, pKeep, r.child, pre, stepsA, fromA, -1 - f, unionFill(fill, pFill));
          }
        }
      }
    }
  }

  const goalLayer = layers[FULL];

  if (goalLayer.holder[target] !== -1) {
    // The single holder already is the target. Nothing to funnel; offer the
    // opposite-gender route so a breeding pair is within reach.
    const have = (ownedMask[target] & (M | F)) as GenderMask;
    let steps: PlanStep[] | null = null;
    if (have !== (M | F)) {
      const ownedPrime = maskToMap(ownedMask);
      const plan = makePlanner(ownedPrime, "steps")(target);
      // The planner returns [] for owned species; plan without the owned
      // entry so the pair route shows how to actually breed one.
      if (plan && plan.steps.length === 0) {
        const without = new Map(ownedPrime);
        without.delete(target);
        const alt = makePlanner(without, "steps")(target);
        steps = alt ? alt.steps : null;
      } else {
        steps = plan ? plan.steps : null;
      }
    }
    return { kind: "done", pair: { have, steps } };
  }

  if (goalLayer.any[target] === Infinity) {
    const selfOnly =
      parentsOf(target).every((p) => p.a === target && p.b === target) &&
      !holders.some((h) => h.species === target);
    return { kind: "unreachable", selfOnly };
  }

  // ---------------------------------------------------------------------
  // Extract the route (parents before children), and gather plain partners
  // the box lacks so the real planner can show how to breed them.
  const steps: TraitStep[] = [];
  const missingPartners = new Set<number>();
  const parentInfo = (mask: number, species: number): TraitParent => {
    const h = layers[mask].holder[species];
    return h !== -1
      ? {
          species,
          traits: traitCount(mask),
          traitBits: mask,
          kind: "holder",
          gender: holders[h].gender,
          owned: true,
        }
      : {
          species,
          traits: traitCount(mask),
          traitBits: mask,
          kind: "bred",
          gender: null,
          owned: false,
        };
  };
  const partnerInfo = (species: number): TraitParent => ({
    species,
    traits: 0,
    traitBits: 0,
    kind: "partner",
    gender: null,
    owned: ownedMask[species] !== 0,
  });
  const emit = (mask: number, species: number): void => {
    const L = layers[mask];
    if (L.fromA[species] === -1) return; // holder: nothing to breed
    const aMask = Math.floor(L.fromA[species] / N);
    const aSpecies = L.fromA[species] % N;
    emit(aMask, aSpecies);
    const rawB = L.fromB[species];
    let b: TraitParent;
    if (rawB < 0) {
      const f = -1 - rawB;
      if (ownedMask[f] === 0) missingPartners.add(f);
      b = partnerInfo(f);
    } else {
      const bMask = Math.floor(rawB / N);
      const bSpecies = rawB % N;
      emit(bMask, bSpecies);
      b = parentInfo(bMask, bSpecies);
    }
    const final = mask === FULL && species === target;
    const pKeep = final ? INHERIT_ALL[traitCount(mask)] : keepP(mask);
    steps.push({
      a: parentInfo(aMask, aSpecies),
      b,
      child: species,
      childTraits: traitCount(mask),
      childTraitBits: mask,
      pKeep,
      eggs: 1 / pKeep,
      final,
    });
  };
  emit(FULL, target);

  let prep: PlanStep[] = [];
  if (missingPartners.size > 0) {
    const plan = makePlanner(maskToMap(ownedMask), "steps");
    const seen = new Set<number>();
    for (const f of missingPartners) {
      const p = plan(f);
      if (!p) continue; // priced as breedable, so this should not happen
      for (const st of p.steps) {
        if (seen.has(st.child)) continue;
        seen.add(st.child);
        prep.push(st);
      }
    }
    prep = orderSteps(prep, ownedMask);
  }

  // Total: everything upstream of the last pairing plus its own final-step
  // hatches, which get the relaxed odds (extra passives on the target are
  // fine, they dilute nothing downstream).
  const totalEggs = goalLayer.pre[target] + 1 / INHERIT_ALL[traitCount(FULL)];
  return { kind: "plan", traitKeys, prep, steps, totalEggs };
}

function maskToMap(ownedMask: Uint8Array): Map<number, GenderMask> {
  const map = new Map<number, GenderMask>();
  for (let i = 0; i < ownedMask.length; i++)
    if (ownedMask[i]) map.set(i, ownedMask[i] as GenderMask);
  return map;
}

/** Re-order merged prep steps so every step's parents come before it. */
function orderSteps(steps: PlanStep[], ownedMask: Uint8Array): PlanStep[] {
  const avail = new Uint8Array(ownedMask);
  const pending = [...steps];
  const out: PlanStep[] = [];
  for (let guard = steps.length + 1; pending.length && guard > 0; guard--) {
    for (let i = 0; i < pending.length; i++) {
      const st = pending[i];
      if (avail[st.father] & M && avail[st.mother] & F) {
        out.push(st);
        avail[st.child] = M | F;
        pending.splice(i, 1);
        i--;
      }
    }
  }
  return pending.length ? steps : out;
}

/**
 * The distinct traits across holders, in first-seen order: named passives
 * dedupe by name, unnamed slots are each their own trait. The goal pal needs
 * one passive slot per entry, so more than 4 is unplannable.
 */
export function distinctTraitKeys(holders: readonly TraitHolder[]): (string | null)[] {
  const keys: (string | null)[] = [];
  const seen = new Set<string>();
  for (const h of holders)
    for (const t of h.traits) {
      if (t === null) keys.push(null);
      else if (!seen.has(t)) {
        seen.add(t);
        keys.push(t);
      }
    }
  return keys;
}
