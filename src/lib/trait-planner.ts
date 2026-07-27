import { childOf, childrenOf, N, PALS, parentsOf, type Gender } from "./data";
import { M, F, makePlanner, type GenderMask, type PlanStep } from "./planner";

/**
 * Trait breeding planner: funnel the passive skills of a few specific pals
 * ("holders") into one target species.
 *
 * The user marks which of their pals carry passives they want, naming each
 * one or leaving it unnamed. Names only matter for identity: the same named
 * passive on two holders is one trait (one slot on the goal pal), while every
 * unnamed slot is its own trait. Holders can also carry junk: passives the
 * user does NOT want. Junk never rides forward (kept children must hatch
 * clean), but it dilutes the inheritance pool of every pairing the holder
 * joins, so the real odds at those pairings are worse.
 *
 * Inheritance model (constants from PalCalc's GameConstants.cs, reverse-
 * engineered by /u/mgxts): the game rolls how many passives to inherit from
 * the parents' combined pool with weights 40/30/20/10% for 1..4, taking the
 * whole pool when the roll reaches it, then adds 0..3 random extra passives
 * with weights 40/30/20/10%. With a pool of D desired + J junk passives:
 * - an intermediate keeper (exactly the desired set, nothing else) needs the
 *   roll to pick the desired subset exactly — P = ROLL[D] / C(D+J, D) when
 *   junk is present, P(roll >= D) when the pool is clean — and no random
 *   extra on top;
 * - the final child just needs the desired passives present, so any covering
 *   roll counts and extras are welcome.
 *
 * State space: (species, subset of the distinct traits the pal carries), for
 * pals bred by the plan; these are always junk-free, because intermediate
 * keepers hatch clean. Holders are separate SOURCES, not nodes: a source
 * feeds pairings at cost 0 with its junk taxing the pool, so a clean bred pal
 * at the holder's own (species, traits) remains a distinct, reachable state
 * (that pairing is the "wash" that breeds the junk out). Move kinds:
 * - carry: a carrier (node or source) breeds with a plain partner to shift
 *   species toward the target. Partners come from the box or are breedable
 *   from it and are assumed passive-free unless the caller annotates them via
 *   partnerJunk; holders do not double as plain partners (their passives
 *   would silently dilute the pool), though a holder whose wanted traits all
 *   fit inside the pairing's trait set may serve as the partner, junk priced.
 * - merge: two carriers breed so the child carries both trait sets.
 * Masks only ever grow, so masks are processed in ascending popcount order
 * with a Dijkstra over species inside each mask (carry moves keep the mask).
 * Costs are expected eggs and monotone, so the settled-first order is sound.
 *
 * The last hop is special: any pairing landing on (all traits, target) is
 * also priced with the lenient final-child odds and tracked separately, so
 * the route into the goal is chosen by what the final hatch really costs.
 */

/** P(the game rolls to inherit exactly k passives), k = 1..4. */
const ROLL = [0, 0.4, 0.3, 0.2, 0.1];
/** P(child inherits a whole D-passive pool), D = 1..4: tail sums of ROLL. */
const INHERIT_ALL = [0, 1, 0.6, 0.3, 0.1];
/** P(no random extra passive gets added on top). */
const NO_RANDOM_EXTRA = 0.4;

/** Small binomial table; pools cap at 4 wanted + a few junk per side. */
const CHOOSE: number[][] = [];
for (let n = 0; n <= 16; n++) {
  CHOOSE.push([]);
  for (let k = 0; k <= n; k++)
    CHOOSE[n].push(k === 0 || k === n ? 1 : CHOOSE[n - 1][k - 1] + CHOOSE[n - 1][k]);
}

/** P(an egg keeps exactly the D wanted passives and nothing else). */
function pKeepExact(D: number, J: number): number {
  if (J === 0) return NO_RANDOM_EXTRA * INHERIT_ALL[D];
  return NO_RANDOM_EXTRA * (ROLL[D] / CHOOSE[D + J][D]);
}

/** P(an egg carries all D wanted passives, extras welcome). */
function pKeepFinal(D: number, J: number): number {
  const P = D + J;
  let p = 0;
  for (let k = D; k <= 4; k++)
    p += ROLL[k] * (k >= P ? 1 : CHOOSE[P - D][k - D] / CHOOSE[P][k]);
  return p;
}

export interface TraitHolder {
  species: number;
  gender: Gender;
  /**
   * The desirable passives this pal carries (up to 4 entries): the passive's
   * name for a known skill, or null for an unnamed "trait I'm tracking
   * myself". Equal names on different holders are the same trait (they merge
   * to one slot on the goal); every null is its own distinct trait.
   */
  traits: (string | null)[];
  /**
   * Passives on this pal that should NOT reach the goal. They dilute the
   * inheritance pool of every pairing this pal joins. Named entries dedupe
   * across parents; every null is its own distinct passive.
   */
  junk?: readonly (string | null)[];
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
  /** index into the holders passed to planTraits, when kind is "holder" */
  holder?: number;
  /** unwanted passives this parent drags into the pairing's pool */
  junk: (string | null)[];
}

export interface TraitStep {
  a: TraitParent;
  b: TraitParent;
  child: number;
  childTraits: number;
  /** which traits the kept child carries, as bits into traitKeys */
  childTraitBits: number;
  /** distinct unwanted passives diluting this pairing's pool */
  junk: number;
  /**
   * P(an egg is a keeper): all desired traits, and on intermediate steps
   * nothing else (junk or random extras would dilute the next step's odds).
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

/** A parent's unwanted-passive load, normalized: names deduped, nulls counted. */
interface JunkLoad {
  names: string[];
  nulls: number;
}

function normalizeJunk(
  list: readonly (string | null)[] | undefined,
  ownNames: ReadonlySet<string>
): JunkLoad | null {
  if (!list || list.length === 0) return null;
  const names: string[] = [];
  let nulls = 0;
  for (const j of list) {
    if (j === null) nulls++;
    else if (!ownNames.has(j) && !names.includes(j)) names.push(j);
  }
  return names.length === 0 && nulls === 0 ? null : { names, nulls };
}

/** A holder as a search source: fixed gender, cost 0, junk taxes its pairings. */
interface Source {
  holder: number;
  species: number;
  bits: number;
  gender: Gender;
  junk: JunkLoad | null;
}

/**
 * One search layer (a trait mask): per-species costs and back-pointers on
 * flat arrays, so pairing math stays allocation-free. Nodes are always
 * junk-free (kept children hatch clean); holders live outside as sources.
 *
 * any = expected eggs for one carrier of whatever gender hatches;
 * atM/atF = expected eggs for one carrier of that specific gender;
 * free = eggs for the "hatch once, partner adapts" pathway.
 */
interface Layer {
  pre: Float64Array;
  any: Float64Array;
  atM: Float64Array;
  atF: Float64Array;
  free: Float64Array;
  steps: Int32Array;
  /** creation back-pointers; see the ref encoding in planTraits */
  fromA: Int32Array;
  fromB: Int32Array;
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
    fill: new Array<Uint32Array | null>(N).fill(null),
  };
}

/** One side of a pairing: a layer node, a source, or a priced plain partner. */
interface Side {
  species: number;
  atM: number;
  atF: number;
  free: number;
  pm: number;
  steps: number;
  /** back-pointer encoding for this side */
  ref: number;
  junk: JunkLoad | null;
  /** cheapest any-gender cost, a lower bound for cheap rejects */
  bound: number;
  fill: Uint32Array | null;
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
  owned: ReadonlyMap<number, GenderMask>,
  partnerJunk?: ReadonlyMap<number, readonly (string | null)[]>
): TraitPlan {
  const holderIdx: number[] = [];
  const holders: TraitHolder[] = [];
  allHolders.forEach((h, i) => {
    if (h.traits.length > 0) {
      holders.push(h);
      holderIdx.push(i);
    }
  });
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
  const FULL = (1 << T) - 1;

  const sources: Source[] = holders.map((h, i) => {
    const ownNames = new Set<string>();
    for (const t of h.traits) if (t !== null) ownNames.add(t);
    return {
      holder: holderIdx[i],
      species: h.species,
      bits: holderBits[i],
      gender: h.gender,
      junk: normalizeJunk(h.junk, ownNames),
    };
  });

  // Species availability. Trait pairings pick plain partners from the box
  // only (assumed passive-free unless annotated); breeding CHAINS may lean on
  // the holders too, since a chain's eggs are plain and their passives moot.
  const boxMask = new Uint8Array(N);
  for (const [idx, mask] of owned) boxMask[idx] = mask;
  const chainMask = new Uint8Array(boxMask);
  for (const h of holders) chainMask[h.species] |= h.gender === "MALE" ? M : F;

  if (T <= 4) {
    // The single holder already is the target with every trait. Nothing to
    // funnel; offer the opposite-gender route so a breeding pair is in reach.
    const isDone = sources.some((s) => s.bits === FULL && s.species === target);
    if (isDone) {
      const have = (chainMask[target] & (M | F)) as GenderMask;
      let steps: PlanStep[] | null = null;
      if (have !== (M | F)) {
        const ownedPrime = maskToMap(chainMask);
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
  }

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
      const fSet = chainMask[f] & M ? ZERO : bredSet[f];
      if (!fSet) continue;
      const fSize = chainMask[f] & M ? 0 : bredSize[f];
      for (let m = 0; m < N; m++) {
        const mSet = chainMask[m] & F ? ZERO : bredSet[m];
        if (!mSet) continue;
        const c = CHILD[f * N + m] !== NONE ? CHILD[f * N + m] : childOf(f, "MALE", m, "FEMALE");
        if (c === null) continue;
        // cheap reject: the union can't be smaller than either input
        if (fSize >= bredSize[c] || (chainMask[m] & F ? 0 : bredSize[m]) >= bredSize[c]) continue;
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
  for (let s = 0; s < N; s++) if (boxMask[s] !== 0 || bredSet[s]) fillers.push(s);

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
  // Junk bookkeeping. A junk name stops counting once the pairing's own trait
  // set wants that very skill (the pool slot is desired, not dilution).
  const EMPTY_NAMES = new Set<string>();
  const maskNamed: Set<string>[] = Array.from({ length: FULL + 1 }, () => new Set<string>());
  for (let m = 1; m <= FULL; m++)
    traitKeys.forEach((k, i) => {
      if (k !== null && m & (1 << i)) maskNamed[m].add(k);
    });
  const partnerLoad: (JunkLoad | null)[] = new Array<JunkLoad | null>(N).fill(null);
  if (partnerJunk)
    for (const [s, list] of partnerJunk) {
      if (s >= 0 && s < N) partnerLoad[s] = normalizeJunk(list, EMPTY_NAMES);
    }

  const junkScratch = new Set<string>();
  const junkCount = (mask: number, a: JunkLoad | null, b: JunkLoad | null): number => {
    if (!a && !b) return 0;
    const n = (a?.nulls ?? 0) + (b?.nulls ?? 0);
    const named = maskNamed[mask];
    junkScratch.clear();
    if (a) for (const nm of a.names) if (!named.has(nm)) junkScratch.add(nm);
    if (b) for (const nm of b.names) if (!named.has(nm)) junkScratch.add(nm);
    return n + junkScratch.size;
  };

  // -------------------------------------------------------------------------
  // Main search. Masks are over the distinct traits, so holders sharing a
  // named passive land in overlapping layers and the shared trait fills one
  // pool slot, not two.
  const popcount = (m: number) => {
    let c = 0;
    while (m) {
      c += m & 1;
      m >>= 1;
    }
    return c;
  };
  const traitCount = popcount;

  const layers: Layer[] = Array.from({ length: FULL + 1 }, makeLayer);

  // Back-pointer encoding: refs >= HB are sources (HB + source index), refs
  // in [0, HB) are layer nodes (mask * N + species), refs < 0 are plain
  // partners (-1 - species).
  const HB = (FULL + 1) * N;

  const sideOfNode = (mask: number, s: number): Side => {
    const L = layers[mask];
    return {
      species: s,
      atM: L.atM[s],
      atF: L.atF[s],
      free: L.free[s],
      pm: pMale(s),
      steps: L.steps[s],
      ref: mask * N + s,
      junk: null,
      bound: L.any[s],
      fill: L.fill[s],
    };
  };
  const sourceSides: Side[] = sources.map((src, i) => ({
    species: src.species,
    atM: src.gender === "MALE" ? 0 : Infinity,
    atF: src.gender === "FEMALE" ? 0 : Infinity,
    free: Infinity,
    pm: pMale(src.species),
    steps: 0,
    ref: HB + i,
    junk: src.junk,
    bound: 0,
    fill: null,
  }));

  // The best pairing landing on (FULL, target), priced with the lenient
  // final-child odds. Tracked apart from the strict node because the strict
  // and lenient orderings diverge as soon as pools differ in junk.
  const goal = { cost: Infinity, pre: Infinity, p: 0, steps: 0, fromA: -1, fromB: -1 };
  const tryGoal = (pre: number, J: number, steps: number, fromA: number, fromB: number) => {
    const p = pKeepFinal(T, J);
    if (p <= 0) return;
    const cost = pre + 1 / p;
    if (cost > goal.cost || (cost === goal.cost && steps >= goal.steps)) return;
    goal.cost = cost;
    goal.pre = pre;
    goal.p = p;
    goal.steps = steps;
    goal.fromA = fromA;
    goal.fromB = fromB;
  };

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
  ): void => {
    const cost = pre + 1 / pKeep;
    const cur = L.any[child];
    if (cost > cur || (cost === cur && steps >= L.steps[child])) return;
    const pm = pMale(child);
    L.pre[child] = pre;
    L.any[child] = cost;
    L.atM[child] = pm > 0 ? pre + 1 / (pKeep * pm) : Infinity;
    L.atF[child] = pm < 1 ? pre + 1 / (pKeep * (1 - pm)) : Infinity;
    L.free[child] = cost;
    L.steps[child] = steps;
    L.fromA[child] = fromA;
    L.fromB[child] = fromB;
    L.fill[child] = fill;
  };

  // Pair two carrier sides into `mask`, resolving the gendered-exception
  // combos (which force specific parent genders) through childrenOf.
  const mergeSides = (a: Side, b: Side, mask: number) => {
    const L = layers[mask];
    const D = traitCount(mask);
    const J = junkCount(mask, a.junk, b.junk);
    const pKeep = pKeepExact(D, J);
    const steps = a.steps + b.steps + 1;
    const c = CHILD[a.species * N + b.species];
    if (c !== NONE) {
      const isGoal = mask === FULL && c === target;
      // cheap reject before the pairUp arithmetic
      if (!isGoal && a.bound + b.bound + 1 / pKeep > L.any[c]) return;
      const pre = pairUp(a.atM, a.atF, a.free, a.pm, b.atM, b.atF, b.free, b.pm);
      if (pre === Infinity) return;
      if (isGoal) tryGoal(pre, J, steps, a.ref, b.ref);
      relax(L, pKeep, c, pre, steps, a.ref, b.ref, unionFill(a.fill, b.fill));
      return;
    }
    for (const r of childrenOf(a.species, b.species)) {
      if (!r.requires) continue;
      const aG = r.requires.a === a.species ? r.requires.aGender : r.requires.bGender;
      const pre = (aG === "MALE" ? a.atM : a.atF) + (aG === "MALE" ? b.atF : b.atM);
      if (pre === Infinity) continue;
      if (mask === FULL && r.child === target) tryGoal(pre, J, steps, a.ref, b.ref);
      relax(L, pKeep, r.child, pre, steps, a.ref, b.ref, unionFill(a.fill, b.fill));
    }
  };

  // Carry edges from one carrier: plain fillers (and, for bred carriers, any
  // holder whose wanted traits all sit inside the mask, junk priced) shift
  // the species while the mask stays put.
  const carryEdges = (
    car: Side,
    mask: number,
    settled: Uint8Array | null,
    withSourcePartners: boolean
  ) => {
    const L = layers[mask];
    const D = traitCount(mask);
    const stepsA = car.steps + 1;
    const base = car.species * N;
    for (const f of fillers) {
      // Partner costs, marginal against what this carrier's plan already
      // breeds: chains shared with earlier partners price only once. A
      // fully shared partner costs just the gendered re-hatch.
      const set = bredSet[f];
      const pm = pMale(f);
      const marg = set ? margSize(set, car.fill) : 0;
      let pAtM = Infinity;
      let pAtF = Infinity;
      if (boxMask[f] & M) pAtM = 0;
      else if (set && pm > 0) pAtM = marg + 1 / pm - 1;
      if (boxMask[f] & F) pAtF = 0;
      else if (set && pm < 1) pAtF = marg + 1 / (1 - pm) - 1;
      const pFree = boxMask[f] === 0 && set ? marg : Infinity;
      const pFill = boxMask[f] === 0 ? set : null;
      const J = junkCount(mask, car.junk, partnerLoad[f]);
      const pKeep = pKeepExact(D, J);
      const c = CHILD[base + f];
      if (c !== NONE) {
        const isGoal = mask === FULL && c === target;
        if (!isGoal) {
          if (settled && settled[c]) continue;
          if (car.bound + 1 / pKeep > L.any[c]) continue; // lower bound on any pairing
        }
        const pre = pairUp(car.atM, car.atF, car.free, car.pm, pAtM, pAtF, pFree, pm);
        if (pre === Infinity) continue;
        if (isGoal) tryGoal(pre, J, stepsA, car.ref, -1 - f);
        if (!settled || !settled[c])
          relax(L, pKeep, c, pre, stepsA, car.ref, -1 - f, unionFill(car.fill, pFill));
      } else {
        for (const r of childrenOf(car.species, f)) {
          if (!r.requires) continue;
          const isGoal = mask === FULL && r.child === target;
          if (!isGoal && settled && settled[r.child]) continue;
          const aG = r.requires.a === car.species ? r.requires.aGender : r.requires.bGender;
          const pre = (aG === "MALE" ? car.atM : car.atF) + (aG === "MALE" ? pAtF : pAtM);
          if (pre === Infinity) continue;
          if (isGoal) tryGoal(pre, J, stepsA, car.ref, -1 - f);
          if (!settled || !settled[r.child])
            relax(L, pKeep, r.child, pre, stepsA, car.ref, -1 - f, unionFill(car.fill, pFill));
        }
      }
    }
    if (!withSourcePartners) return;
    for (let i = 0; i < sourceSides.length; i++) {
      const sp = sourceSides[i];
      const bits = sources[i].bits;
      if ((bits | mask) !== mask) continue; // off-mask wanted traits would pollute
      const J = junkCount(mask, car.junk, sp.junk);
      const pKeep = pKeepExact(D, J);
      const c = CHILD[base + sp.species];
      if (c !== NONE) {
        const isGoal = mask === FULL && c === target;
        if (!isGoal) {
          if (settled && settled[c]) continue;
          if (car.bound + 1 / pKeep > L.any[c]) continue;
        }
        const pre = pairUp(car.atM, car.atF, car.free, car.pm, sp.atM, sp.atF, sp.free, sp.pm);
        if (pre === Infinity) continue;
        if (isGoal) tryGoal(pre, J, stepsA, car.ref, sp.ref);
        if (!settled || !settled[c]) relax(L, pKeep, c, pre, stepsA, car.ref, sp.ref, car.fill);
      } else {
        for (const r of childrenOf(car.species, sp.species)) {
          if (!r.requires) continue;
          const isGoal = mask === FULL && r.child === target;
          if (!isGoal && settled && settled[r.child]) continue;
          const aG = r.requires.a === car.species ? r.requires.aGender : r.requires.bGender;
          const pre = (aG === "MALE" ? car.atM : car.atF) + (aG === "MALE" ? sp.atF : sp.atM);
          if (pre === Infinity) continue;
          if (isGoal) tryGoal(pre, J, stepsA, car.ref, sp.ref);
          if (!settled || !settled[r.child])
            relax(L, pKeep, r.child, pre, stepsA, car.ref, sp.ref, car.fill);
        }
      }
    }
  };

  const masksByPop: number[] = [];
  for (let m = 1; m <= FULL; m++) masksByPop.push(m);
  masksByPop.sort((a, b) => popcount(a) - popcount(b) || a - b);

  for (const mask of masksByPop) {
    const L = layers[mask];
    const D = traitCount(mask);
    const pKeepClean = pKeepExact(D, 0);

    // merges of two strictly smaller node layers: both sides junk-free, so
    // the clean pKeep holds across the whole double loop
    for (let m1 = 1; m1 < FULL; m1++) {
      if ((m1 | mask) !== mask || m1 === mask) continue;
      for (let m2 = m1 + 1; m2 <= FULL; m2++) {
        if ((m1 | m2) !== mask || m2 === mask) continue;
        const A = layers[m1];
        const B = layers[m2];
        for (let s1 = 0; s1 < N; s1++) {
          if (A.any[s1] === Infinity) continue;
          const a = sideOfNode(m1, s1);
          for (let s2 = 0; s2 < N; s2++) {
            if (B.any[s2] === Infinity) continue;
            const c = CHILD[s1 * N + s2];
            if (c !== NONE && !(mask === FULL && c === target)) {
              // cheap reject without building the side
              if (A.any[s1] + B.any[s2] + 1 / pKeepClean > L.any[c]) continue;
            }
            mergeSides(a, sideOfNode(m2, s2), mask);
          }
        }
      }
    }

    // merges of a source with a strictly smaller node layer
    for (let i = 0; i < sources.length; i++) {
      const sb = sources[i].bits;
      if ((sb | mask) !== mask) continue;
      for (let m1 = 1; m1 <= FULL; m1++) {
        if (m1 === mask || (m1 | sb) !== mask) continue;
        const A = layers[m1];
        for (let s1 = 0; s1 < N; s1++) {
          if (A.any[s1] === Infinity) continue;
          mergeSides(sideOfNode(m1, s1), sourceSides[i], mask);
        }
      }
    }

    // merges of two sources (covers the wash: two junky holders pair and the
    // child hatches clean)
    for (let i = 0; i < sources.length; i++) {
      for (let j = i + 1; j < sources.length; j++) {
        if ((sources[i].bits | sources[j].bits) !== mask) continue;
        mergeSides(sourceSides[i], sourceSides[j], mask);
      }
    }

    // sources whose traits are exactly this mask carry toward the target
    // (source-with-source pairings were all covered by the merges above)
    for (let i = 0; i < sources.length; i++)
      if (sources[i].bits === mask) carryEdges(sourceSides[i], mask, null, false);

    // carries: Dijkstra over species within the mask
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
      carryEdges(sideOfNode(mask, s), mask, settled, true);
    }
  }

  if (goal.cost === Infinity) {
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

  const junkDisplay = (mask: number, load: JunkLoad | null): (string | null)[] => {
    if (!load) return [];
    const out: (string | null)[] = load.names.filter((n) => !maskNamed[mask].has(n));
    for (let i = 0; i < load.nulls; i++) out.push(null);
    return out;
  };

  const parentFromRef = (ref: number, mask: number): { p: TraitParent; load: JunkLoad | null } => {
    if (ref >= HB) {
      const src = sources[ref - HB];
      return {
        p: {
          species: src.species,
          traits: traitCount(src.bits),
          traitBits: src.bits,
          kind: "holder",
          gender: src.gender,
          owned: true,
          holder: src.holder,
          junk: junkDisplay(mask, src.junk),
        },
        load: src.junk,
      };
    }
    if (ref < 0) {
      const f = -1 - ref;
      return {
        p: {
          species: f,
          traits: 0,
          traitBits: 0,
          kind: "partner",
          gender: null,
          owned: boxMask[f] !== 0,
          junk: junkDisplay(mask, partnerLoad[f]),
        },
        load: partnerLoad[f],
      };
    }
    const m = Math.floor(ref / N);
    const s = ref % N;
    return {
      p: {
        species: s,
        traits: traitCount(m),
        traitBits: m,
        kind: "bred",
        gender: null,
        owned: false,
        junk: [],
      },
      load: null,
    };
  };

  const emitNode = (ref: number): void => {
    if (ref < 0) {
      const f = -1 - ref;
      if (boxMask[f] === 0) missingPartners.add(f);
      return;
    }
    if (ref >= HB) return; // holders come as-is
    const mask = Math.floor(ref / N);
    const species = ref % N;
    const L = layers[mask];
    if (L.fromA[species] === -1) return; // defensive: never bred, nothing to emit
    emitStep(mask, species, L.fromA[species], L.fromB[species], false);
  };

  const emitStep = (
    mask: number,
    species: number,
    refA: number,
    refB: number,
    final: boolean
  ): void => {
    emitNode(refA);
    emitNode(refB);
    const A = parentFromRef(refA, mask);
    const B = parentFromRef(refB, mask);
    const D = traitCount(mask);
    const J = junkCount(mask, A.load, B.load);
    const pKeep = final ? pKeepFinal(D, J) : pKeepExact(D, J);
    steps.push({
      a: A.p,
      b: B.p,
      child: species,
      childTraits: D,
      childTraitBits: mask,
      junk: J,
      pKeep,
      eggs: 1 / pKeep,
      final,
    });
  };

  emitStep(FULL, target, goal.fromA, goal.fromB, true);

  let prep: PlanStep[] = [];
  if (missingPartners.size > 0) {
    const plan = makePlanner(maskToMap(chainMask), "steps");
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
    prep = orderSteps(prep, chainMask);
  }

  // Total: everything upstream of the last pairing plus its own final-step
  // hatches, which get the relaxed odds (extra passives on the target are
  // fine, they dilute nothing downstream).
  const totalEggs = goal.pre + 1 / goal.p;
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
