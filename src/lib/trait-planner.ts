import { childOf, childrenOf, N, PALS, parentsOf, type Gender } from "./data";
import { M, F, makePlanner, type GenderMask, type PlanStep } from "./planner";

/**
 * Trait breeding planner: funnel desired passive skills, spread across the
 * copies in the user's box, into one target species.
 *
 * The caller declares the DESIRED traits once (passive names, or "#n" for a
 * trait the user tracks without naming it) and hands over the box as COPIES:
 * each copy has a gender and either its full passive list or null when the
 * user hasn't entered it yet. The planner derives the rest:
 * - a cataloged copy carrying at least one desired passive is a CARRIER
 *   (a search source); its remaining passives are junk that dilutes the
 *   inheritance pool of every pairing it joins.
 * - a copy with no desired passives is a plain-partner candidate; its
 *   passives are junk at the pairing that uses it. An uncataloged copy
 *   (passives null) is assumed to carry ASSUMED_PASSIVES ride-alongs, so an
 *   unentered pal never looks artificially cheaper than a cataloged one.
 * - per species and gender, the cheapest copy (fewest junk passives, known
 *   beating assumed on ties, then the higher measured IV total — equal cost,
 *   better stats) is the one a pairing uses, and the plan reports which copy
 *   that is (TraitParent.copyId).
 * Intermediate keepers stay modeled as clean: a keeper is hatched until it
 * carries exactly the desired set and nothing else, and its egg cost prices
 * those retries. A plain partner the plan breeds fresh is NOT clean: a real
 * hatch picks up random extras, so it is assumed to carry ASSUMED_PASSIVES
 * ride-alongs, exactly like an uncataloged copy. This keeps the plan stable
 * as the user logs what they bred: a partner the plan invents never looks
 * cheaper than the real copy it asked for, so entering a hatch with junk at
 * or below the assumption can only hold or improve the chosen route (it
 * used to flip the route on every entry, because hypothetical partners were
 * priced clean and always beat the real, junky pal just hatched). `avoid`
 * removes specific species or copies from the user's side of the search
 * (sources and partners); breeding chains may still produce an avoided
 * species fresh.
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
 * Desired names never appear as junk: a copy's passive matching a desired
 * trait counts into its trait bits instead, so junk pools only ever dedupe
 * against each other (same named ride-along on both parents fills one slot;
 * every assumed/unnamed ride-along is its own slot).
 *
 * State space: (species, subset of the desired traits the pal carries), for
 * pals bred by the plan; these are always junk-free, because intermediate
 * keepers hatch clean. Carrier copies are separate SOURCES, not nodes: a
 * source feeds pairings at cost 0 with its junk taxing the pool, so a clean
 * bred pal at the source's own (species, traits) remains a distinct,
 * reachable state (that pairing is the "wash" that breeds the junk out).
 * Move kinds:
 * - carry: a carrier (node or source) breeds with a plain partner to shift
 *   species toward the target. Partners come from the box (their chosen
 *   copy's junk priced, per gender) or are breedable from it (clean);
 *   sources do not double as plain partners (their desired passives would
 *   silently pollute the pool), though a source whose desired traits all fit
 *   inside the pairing's trait set may serve as the partner, junk priced.
 *   When a species' male and female loads differ (different copies, or one
 *   gender owned and the other bred), the pairing is priced per gender.
 * - merge: two carriers breed so the child carries both trait sets.
 * Masks only ever grow, so masks are processed in ascending popcount order
 * with a Dijkstra over species inside each mask (carry moves keep the mask).
 * Costs are expected eggs and monotone, so the settled-first order is sound.
 *
 * The last hop is special: any pairing landing on (all traits, target) is
 * also priced with the lenient final-child odds and tracked separately, so
 * the route into the goal is chosen by what the final hatch really costs.
 *
 * Special Cake (1.0, tech 74): replaces the inherit-count roll with a forced
 * pick of min(4, pool) passives from the parents' pool. The passive cap
 * stays 4 (PalCalc's scraped constants keep MaxTotalPassives = 4; the "cap
 * of 6" claim traces to one unreliable source), so a full pick leaves no
 * room for random extras. Forced-4 is datamine-attributed (palmods, build
 * 24088745) but not independently confirmed; it is the best available model
 * and matches the in-game "more likely to inherit multiple passives" copy.
 * Two consequences the pricing respects:
 * - a clean pairing pool of exactly 4 desired traits becomes a guaranteed
 *   keeper (vs 4% with a plain cake);
 * - a junky pool can never hatch a clean keeper below 4 desired traits (the
 *   forced pick drags junk along), so wash steps still want a plain cake.
 *
 * The Vegetable Cake (tech 47, below Special's 74, so anyone baking Special
 * has it) changes no odds but yields 2 eggs per bake, halving the waits per
 * egg. Baking the best cake per step therefore compares WAITS, not eggs: a
 * Special Cake wins a pairing only when its odds more than double the plain
 * odds; otherwise Vegetable is faster and far cheaper. With `specialCake`
 * enabled each pairing prices and labels itself by that rule
 * (TraitStep.cake: "special" or "vegetable"; "plain" when the toggle is
 * off), and costs stay in expected eggs of the chosen cake.
 *
 * IV-aware search (1.9 full routing): `ivGoals` declares per-stat floors on
 * the goal (e.g. ATK >= 90). Each floor is one extra mask bit AFTER the
 * passive bits: a measured copy at or above the floor carries it, a kept
 * child holds it by selection ("keep hatching until the stat lands"). Per
 * pairing each floor multiplies pKeep by the real inheritance odds: a stat
 * slot inherits from the parents with probability IV_STAT_INHERIT (5/9),
 * evenly split between them, and a slot that rerolls still clears the floor
 * with (101-min)/101. So a floor carried by both parents costs 5/9 + luck,
 * by one parent 5/18 + luck, by neither just the luck term — which is why,
 * unlike passives, IV bits can appear on a child NEITHER parent has: every
 * pairing also relaxes into the iv-superset layers at those long odds
 * (that's the "hatch and hope" bootstrap when nothing measured reaches a
 * floor). Passive-pool math is untouched: junk and cleanliness price
 * exactly as before on the passive part, and a pairing whose mask has no
 * passive bits needs a junk-free pool to hatch a clean keeper (with no
 * desired passives anywhere, passives are irrelevant and that part is 1).
 * The cake choice compares passive parts only; the iv factor is common to
 * both cakes.
 */

/**
 * Ride-along passives assumed on a copy whose passives aren't entered yet,
 * and on a plain partner the plan breeds fresh (a hatch is never clean by
 * default: the game rolls 0-3 random extras on top of the inherited pool).
 */
export const ASSUMED_PASSIVES = 2;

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

/** pKeepExact under a Special Cake: forced pick of min(4, pool) from the pool. */
function pKeepExactSpecial(D: number, J: number): number {
  // clean pool: it is inherited whole; extras only fit while slots remain
  if (J === 0) return D === 4 ? 1 : NO_RANDOM_EXTRA;
  // junk in the pool: a sub-4 desired set can't hatch clean (the forced
  // pick fills up with junk); a full 4 needs the pick to be exactly it
  if (D < 4) return 0;
  return 1 / CHOOSE[4 + J][4];
}

/** pKeepFinal under a Special Cake: all D wanted among the forced pick. */
function pKeepFinalSpecial(D: number, J: number): number {
  const P = D + J;
  if (P <= 4) return 1;
  return CHOOSE[P - D][4 - D] / CHOOSE[P][4];
}

/**
 * IV inheritance (1.9): the game rolls how many of the 3 IV stats (HP/ATK/DEF)
 * the child inherits from its parents with weights 3/2/1 for 1..3 — scraped
 * from the game files (db v27 `BreedingMechanics.IVInheritanceWeights`, which
 * corrected PalCalc's older hand-measured 50/25/25). An inherited stat comes
 * from either parent evenly; a stat that isn't inherited rerolls fresh.
 */
export const IV_ROLL = [0, 3 / 6, 2 / 6, 1 / 6];
/** P(a specific stat is inherited from a parent rather than rerolled): E[stats]/3. */
export const IV_STAT_INHERIT = (IV_ROLL[1] + 2 * IV_ROLL[2] + 3 * IV_ROLL[3]) / 3;

/** One copy from the user's box, as the planner sees it. */
export interface OwnedCopy {
  /** stable id, unique within its species */
  id: string;
  gender: Gender;
  /** full passive list when entered; null = not cataloged yet */
  passives: readonly string[] | null;
  /** measured IVs (0-100 per stat), when known; only ever a tiebreaker */
  iv?: { h?: number; a?: number; d?: number };
}

export const IV_STATS = ["h", "a", "d"] as const;
export type IvStat = (typeof IV_STATS)[number];
/** One desired IV floor on the goal, as the plan reports it (bit = traitKeys.length + its index). */
export interface IvGoal {
  stat: IvStat;
  min: number;
}

export interface PlanOptions {
  /** species (idx) the user steered away from; excluded as sources/partners */
  avoidSpecies?: ReadonlySet<number>;
  /** copies ("<species>:<id>") the user steered away from */
  avoidCopies?: ReadonlySet<string>;
  /** Special Cakes on hand: each pairing prices at whichever cake is cheaper */
  specialCake?: boolean;
  /** per-stat IV floors the goal (and every keeper) must reach; 0/absent = any */
  ivGoals?: Partial<Record<IvStat, number>>;
}

export interface TraitParent {
  species: number;
  /** desired traits this parent carries into the pairing (0 = plain partner) */
  traits: number;
  /** which traits, as bits into the plan's traitKeys */
  traitBits: number;
  kind: "holder" | "bred" | "partner";
  /** fixed gender when one is forced (carrier copies; per-gender-priced partners) */
  gender: Gender | null;
  /** true when the box supplies it directly */
  owned: boolean;
  /** the box copy this parent is (holder) or should use (partner), when pinned */
  copyId?: string;
  /** unwanted passives this parent drags into the pairing's pool (null = assumed unknown) */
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
  /**
   * The cake to bake at this pairing, chosen by waiting time ("plain" when
   * the toggle is off; Vegetable's 2 eggs per bake beat a Special Cake
   * unless the special odds more than double the plain odds).
   */
  cake: "plain" | "vegetable" | "special";
  final: boolean;
}

export type TraitPlan =
  | {
      kind: "plan";
      /** the distinct desired traits, index-aligned with the traitBits fields */
      traitKeys: string[];
      /** the desired IV floors; goal i owns bit traitKeys.length + i */
      ivKeys: IvGoal[];
      /** plain breeding steps that produce partners the box lacks */
      prep: PlanStep[];
      steps: TraitStep[];
      /** search-cost estimate incl. gender re-hatches and prep eggs */
      totalEggs: number;
    }
  | {
      kind: "done";
      /** the copy that already is the goal, traits and all */
      copyId: string;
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

/** A parent's unwanted-passive load: names dedupe across parents, nulls never. */
interface JunkLoad {
  names: string[];
  nulls: number;
}

/** Standalone junk slots a load brings, before cross-parent dedupe. */
const loadSize = (l: JunkLoad | null): number => (l ? l.names.length + l.nulls : 0);

const sameLoad = (a: JunkLoad | null, b: JunkLoad | null): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.nulls !== b.nulls || a.names.length !== b.names.length) return false;
  return a.names.every((n) => b.names.includes(n));
};

/** A carrier copy as a search source: fixed gender, cost 0, junk taxes its pairings. */
interface Source {
  copyId: string;
  species: number;
  bits: number;
  gender: Gender;
  junk: JunkLoad | null;
}

/**
 * One search layer (a trait mask): per-species costs and back-pointers on
 * flat arrays, so pairing math stays allocation-free. Nodes are always
 * junk-free (kept children hatch clean); carrier copies live outside as
 * sources.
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
  /** desired bits this side carries into the pairing (traits + IV floors) */
  bits: number;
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
  desired: readonly string[],
  target: number,
  copies: ReadonlyMap<number, readonly OwnedCopy[]>,
  opts?: PlanOptions
): TraitPlan {
  // Distinct desired traits, in first-seen order. "#n" keys are ordinary
  // names here: distinct strings are distinct traits.
  const traitKeys: string[] = [];
  for (const k of desired) if (k && !traitKeys.includes(k)) traitKeys.push(k);
  const Tp = traitKeys.length;
  if (Tp > 4) return { kind: "too-many-traits", total: Tp };
  const ivKeys: IvGoal[] = [];
  for (const stat of IV_STATS) {
    const min = opts?.ivGoals?.[stat];
    if (typeof min === "number" && Number.isFinite(min) && min > 0)
      ivKeys.push({ stat, min: Math.min(100, Math.max(1, Math.round(min))) });
  }
  const Ti = ivKeys.length;
  if (Tp + Ti === 0) return { kind: "unreachable", selfOnly: false };
  const namedIndex = new Map<string, number>();
  traitKeys.forEach((k, i) => namedIndex.set(k, i));
  const CHILD = getChildTable();
  const FULL = (1 << (Tp + Ti)) - 1;
  const PASSIVE_MASK = (1 << Tp) - 1;
  const IV_MASK = FULL & ~PASSIVE_MASK;

  // Per floor: pKeep multiplier by how many parents carry it (0/1/2). The
  // luck term is a reroll clearing the floor: (1 - 5/9) * (101-min)/101.
  const ivMult: number[][] = ivKeys.map(({ min }) => {
    const luck = (1 - IV_STAT_INHERIT) * ((101 - min) / 101);
    return [luck, IV_STAT_INHERIT / 2 + luck, IV_STAT_INHERIT + luck];
  });
  /** product of the mask's floor multipliers given each parent's carried bits */
  const ivFactor = (mask: number, aBits: number, bBits: number): number => {
    let f = 1;
    for (let i = 0; i < Ti; i++) {
      const bit = 1 << (Tp + i);
      if (!(mask & bit)) continue;
      f *= ivMult[i][(aBits & bit ? 1 : 0) + (bBits & bit ? 1 : 0)];
    }
    return f;
  };
  /** bits of a copy's measured floors */
  const ivBitsOf = (iv: OwnedCopy["iv"]): number => {
    if (!iv) return 0;
    let bits = 0;
    for (let i = 0; i < Ti; i++) {
      const v = iv[ivKeys[i].stat];
      if (typeof v === "number" && v >= ivKeys[i].min) bits |= 1 << (Tp + i);
    }
    return bits;
  };

  // With Special Cakes on hand, every pairing bakes the wait-optimal cake:
  // Special only when its odds more than double the plain odds (Vegetable's
  // 2 eggs per bake cover anything short of that), so costs are expected
  // eggs of the cake the step actually recommends. The epsilon absorbs
  // float noise like the 0.4+0.3+0.2+0.1 sum. These are the PASSIVE parts
  // of pKeep (Dp = desired passives in the mask): with no desired passives
  // anywhere the part is 1; a pure-IV mask inside a passive-chasing plan
  // needs a clean keeper, which only a junk-free pool can hatch (the
  // inherit roll always takes at least one passive from a non-empty pool).
  const special = opts?.specialCake === true;
  const specialWins = (plain: number, sp: number): boolean => sp > 2 * plain + 1e-12;
  const plainExactP = (Dp: number, J: number): number =>
    Tp === 0 ? 1 : Dp === 0 ? (J === 0 ? NO_RANDOM_EXTRA : 0) : pKeepExact(Dp, J);
  const specialExactP = (Dp: number, J: number): number =>
    Tp === 0 ? 1 : Dp === 0 ? (J === 0 ? NO_RANDOM_EXTRA : 0) : pKeepExactSpecial(Dp, J);
  const plainFinalP = (Dp: number, J: number): number => (Dp === 0 ? 1 : pKeepFinal(Dp, J));
  const specialFinalP = (Dp: number, J: number): number =>
    Dp === 0 ? 1 : pKeepFinalSpecial(Dp, J);
  const exactP = (Dp: number, J: number): number => {
    const p = plainExactP(Dp, J);
    if (!special) return p;
    const s = specialExactP(Dp, J);
    return specialWins(p, s) ? s : p;
  };
  const finalP = (Dp: number, J: number): number => {
    const p = plainFinalP(Dp, J);
    if (!special) return p;
    const s = specialFinalP(Dp, J);
    return specialWins(p, s) ? s : p;
  };

  const junkOf = (list: readonly string[]): JunkLoad | null => {
    const names = list.filter((p) => !namedIndex.has(p));
    return names.length ? { names, nulls: 0 } : null;
  };
  const ASSUMED_LOAD: JunkLoad = { names: [], nulls: ASSUMED_PASSIVES };

  // ---------------------------------------------------------------------
  // Split the box into sources (carriers) and plain-partner candidates, and
  // pick the cheapest partner copy per species and gender. Ties prefer a
  // cataloged copy over an assumed one, then higher measured IVs (equal cost
  // either way, so the child can inherit better stats), then the earlier
  // copy, so the choice is stable.
  const sources: Source[] = [];
  const boxMask = new Uint8Array(N);
  const chainMask = new Uint8Array(N);
  const loadM: (JunkLoad | null)[] = new Array<JunkLoad | null>(N).fill(null);
  const loadF: (JunkLoad | null)[] = new Array<JunkLoad | null>(N).fill(null);
  const copyM: (string | null)[] = new Array<string | null>(N).fill(null);
  const copyF: (string | null)[] = new Array<string | null>(N).fill(null);
  for (const [s, list] of copies) {
    if (s < 0 || s >= N) continue;
    if (opts?.avoidSpecies?.has(s)) continue;
    interface BestPick {
      eff: number;
      cat: boolean;
      ivSum: number;
      load: JunkLoad | null;
      id: string;
    }
    let bestM: BestPick | null = null;
    let bestF: BestPick | null = null;
    for (const c of list) {
      if (opts?.avoidCopies?.has(`${s}:${c.id}`)) continue;
      const gbit = c.gender === "MALE" ? M : F;
      chainMask[s] |= gbit;
      // a copy carrying a desired passive OR meeting an IV floor is a source
      let bits = ivBitsOf(c.iv);
      if (c.passives) {
        for (const p of c.passives) {
          const i = namedIndex.get(p);
          if (i !== undefined) bits |= 1 << i;
        }
      }
      if (bits) {
        sources.push({
          copyId: c.id,
          species: s,
          bits,
          gender: c.gender,
          junk: c.passives ? junkOf(c.passives) : ASSUMED_LOAD,
        });
        continue;
      }
      boxMask[s] |= gbit;
      const cat = c.passives !== null;
      const load = cat ? junkOf(c.passives as readonly string[]) : ASSUMED_LOAD;
      const eff = loadSize(load);
      const ivSum = (c.iv?.h ?? 0) + (c.iv?.a ?? 0) + (c.iv?.d ?? 0);
      const best: BestPick | null = c.gender === "MALE" ? bestM : bestF;
      if (
        !best ||
        eff < best.eff ||
        (eff === best.eff &&
          (cat !== best.cat ? cat : ivSum > best.ivSum))
      ) {
        const pick: BestPick = { eff, cat, ivSum, load, id: c.id };
        if (c.gender === "MALE") bestM = pick;
        else bestF = pick;
      }
    }
    loadM[s] = bestM?.load ?? null;
    copyM[s] = bestM?.id ?? null;
    loadF[s] = bestF?.load ?? null;
    copyF[s] = bestF?.id ?? null;
  }
  if (sources.length === 0) return { kind: "unreachable", selfOnly: false };

  {
    // A copy already is the target with every trait. Nothing to funnel;
    // offer the opposite-gender route so a breeding pair is in reach.
    const done = sources.find((s) => s.bits === FULL && s.species === target);
    if (done) {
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
      return { kind: "done", copyId: done.copyId, pair: { have, steps } };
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
  // Junk bookkeeping: desired names never appear in a load (they'd be trait
  // bits instead), so pooling is just cross-parent name dedupe plus nulls.
  const junkScratch = new Set<string>();
  const junkCount = (a: JunkLoad | null, b: JunkLoad | null): number => {
    if (!a && !b) return 0;
    const n = (a?.nulls ?? 0) + (b?.nulls ?? 0);
    junkScratch.clear();
    if (a) for (const nm of a.names) junkScratch.add(nm);
    if (b) for (const nm of b.names) junkScratch.add(nm);
    return n + junkScratch.size;
  };

  // -------------------------------------------------------------------------
  // Main search. Masks are over the distinct desired traits, so copies
  // sharing a passive land in overlapping layers and the shared trait fills
  // one pool slot, not two.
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
  // partners: -1 - (species * 3 + g) with g 0 = either gender, 1 = male,
  // 2 = female (per-gender pricing when a species' loads differ).
  const HB = (FULL + 1) * N;

  const sideOfNode = (mask: number, s: number): Side => {
    const L = layers[mask];
    return {
      species: s,
      bits: mask,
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
    bits: src.bits,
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
  const tryGoal = (pre: number, p: number, steps: number, fromA: number, fromB: number) => {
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

  // One physical pairing relaxed into its union layer and, through lucky IV
  // rerolls, into every iv-superset layer: a kept child can be held to
  // floors NEITHER parent meets, each missing stat multiplying in its
  // carry-0 odds. Also the single place goal candidates are tried (any
  // relaxation landing on (FULL, target) gets the lenient final odds).
  const relaxAll = (
    base: number,
    child: number,
    aBits: number,
    bBits: number,
    J: number,
    pre: number,
    steps: number,
    refA: number,
    refB: number,
    fill: Uint32Array | null,
    settledBase: Uint8Array | null
  ): void => {
    const missing = IV_MASK & ~base;
    for (let s = missing; ; s = (s - 1) & missing) {
      const mask = base | s;
      const Dp = traitCount(mask & PASSIVE_MASK);
      const f = ivFactor(mask, aBits, bBits);
      if (mask === FULL && child === target) tryGoal(pre, finalP(Dp, J) * f, steps, refA, refB);
      const pk = exactP(Dp, J) * f;
      // settled only guards the base layer (the mask whose Dijkstra runs)
      if (pk > 0 && !(s === 0 && settledBase !== null && settledBase[child] !== 0))
        relax(layers[mask], pk, child, pre, steps, refA, refB, fill);
      if (s === 0) break;
    }
  };

  // Ceiling of any[c] across the base layer and its iv-supersets, for cheap
  // rejects: superset relaxations only cost more than the base one, so a
  // pairing that cannot beat the ceiling improves none of its targets.
  const anyCeil = (base: number, c: number): number => {
    const missing = IV_MASK & ~base;
    let m = layers[base].any[c];
    for (let s = missing; s; s = (s - 1) & missing) {
      const v = layers[base | s].any[c];
      if (v > m) m = v;
    }
    return m;
  };

  /** the pairing could land on the goal via some (possibly superset) mask */
  const couldReachGoal = (base: number, c: number): boolean =>
    c === target && (base & PASSIVE_MASK) === PASSIVE_MASK;

  // Pair two carrier sides into `mask`, resolving the gendered-exception
  // combos (which force specific parent genders) through childrenOf.
  const mergeSides = (a: Side, b: Side, mask: number) => {
    const Dp = traitCount(mask & PASSIVE_MASK);
    const J = junkCount(a.junk, b.junk);
    // upper bound on pk over every target layer: the base mask's own product
    const pkBase = exactP(Dp, J) * ivFactor(mask, a.bits, b.bits);
    const steps = a.steps + b.steps + 1;
    const c = CHILD[a.species * N + b.species];
    if (c !== NONE) {
      // cheap reject before the pairUp arithmetic
      if (!couldReachGoal(mask, c)) {
        if (pkBase <= 0) return;
        if (a.bound + b.bound + 1 / pkBase > anyCeil(mask, c)) return;
      }
      const pre = pairUp(a.atM, a.atF, a.free, a.pm, b.atM, b.atF, b.free, b.pm);
      if (pre === Infinity) return;
      relaxAll(mask, c, a.bits, b.bits, J, pre, steps, a.ref, b.ref, unionFill(a.fill, b.fill), null);
      return;
    }
    for (const r of childrenOf(a.species, b.species)) {
      if (!r.requires) continue;
      const aG = r.requires.a === a.species ? r.requires.aGender : r.requires.bGender;
      const pre = (aG === "MALE" ? a.atM : a.atF) + (aG === "MALE" ? b.atF : b.atM);
      if (pre === Infinity) continue;
      relaxAll(mask, r.child, a.bits, b.bits, J, pre, steps, a.ref, b.ref, unionFill(a.fill, b.fill), null);
    }
  };

  // Carry edges from one carrier: plain fillers (and, for bred carriers, any
  // source whose desired traits all sit inside the mask, junk priced) shift
  // the species while the mask stays put.
  const carryEdges = (
    car: Side,
    mask: number,
    settled: Uint8Array | null,
    withSourcePartners: boolean
  ) => {
    const Dp = traitCount(mask & PASSIVE_MASK);
    const noMissing = (IV_MASK & ~mask) === 0;
    const stepsA = car.steps + 1;
    const base = car.species * N;

    // One priced pairing attempt of `car` x species `f`, with the partner
    // side's costs, junk load, carried bits, and back-ref supplied by the
    // caller (per gender when the species' loads differ).
    const attempt = (
      f: number,
      bAtM: number,
      bAtF: number,
      bFree: number,
      load: JunkLoad | null,
      fillB: Uint32Array | null,
      refB: number,
      bBits: number
    ) => {
      const pm = pMale(f);
      const J = junkCount(car.junk, load);
      const pkBase = exactP(Dp, J) * ivFactor(mask, car.bits, bBits);
      const c = CHILD[base + f];
      if (c !== NONE) {
        if (!couldReachGoal(mask, c)) {
          if (pkBase <= 0) return;
          if (noMissing && settled && settled[c]) return;
          if (car.bound + 1 / pkBase > anyCeil(mask, c)) return; // lower bound on any pairing
        }
        const pre = pairUp(car.atM, car.atF, car.free, car.pm, bAtM, bAtF, bFree, pm);
        if (pre === Infinity) return;
        relaxAll(mask, c, car.bits, bBits, J, pre, stepsA, car.ref, refB, unionFill(car.fill, fillB), settled);
        return;
      }
      for (const r of childrenOf(car.species, f)) {
        if (!r.requires) continue;
        if (!couldReachGoal(mask, r.child)) {
          if (pkBase <= 0) continue;
          if (noMissing && settled && settled[r.child]) continue;
        }
        const aG = r.requires.a === car.species ? r.requires.aGender : r.requires.bGender;
        const pre = (aG === "MALE" ? car.atM : car.atF) + (aG === "MALE" ? bAtF : bAtM);
        if (pre === Infinity) continue;
        relaxAll(mask, r.child, car.bits, bBits, J, pre, stepsA, car.ref, refB, unionFill(car.fill, fillB), settled);
      }
    };

    for (const f of fillers) {
      // Partner costs, marginal against what this carrier's plan already
      // breeds: chains shared with earlier partners price only once. A
      // fully shared partner costs just the gendered re-hatch.
      const set = bredSet[f];
      const pm = pMale(f);
      const marg = set ? margSize(set, car.fill) : 0;
      const bm = boxMask[f];
      let pAtM = Infinity;
      let pAtF = Infinity;
      if (bm & M) pAtM = 0;
      else if (set && pm > 0) pAtM = marg + 1 / pm - 1;
      if (bm & F) pAtF = 0;
      else if (set && pm < 1) pAtF = marg + 1 / (1 - pm) - 1;
      const pFree = bm === 0 && set ? marg : Infinity;
      const pFill = bm === 0 ? set : null;
      // The chosen copy's junk applies to the owned gender; a bred pal of the
      // missing gender is assumed to hatch with ASSUMED_PASSIVES ride-alongs,
      // like any pal whose passives aren't entered. When the two loads differ
      // the pairing is priced per gender (the carrier-hatches-first pathway
      // drops out of the restricted variants; a negligible overestimate in
      // that corner).
      const lm = bm & M ? loadM[f] : ASSUMED_LOAD;
      const lf = bm & F ? loadF[f] : ASSUMED_LOAD;
      if (sameLoad(lm, lf)) {
        attempt(f, pAtM, pAtF, pFree, lm, pFill, -1 - f * 3, 0);
      } else {
        if (pAtM < Infinity) attempt(f, pAtM, Infinity, Infinity, lm, pFill, -1 - (f * 3 + 1), 0);
        if (pAtF < Infinity) attempt(f, Infinity, pAtF, Infinity, lf, pFill, -1 - (f * 3 + 2), 0);
      }
    }
    if (!withSourcePartners) return;
    for (let i = 0; i < sourceSides.length; i++) {
      const sp = sourceSides[i];
      if ((sources[i].bits | mask) !== mask) continue; // off-mask desired traits would pollute
      attempt(sp.species, sp.atM, sp.atF, Infinity, sp.junk, null, sp.ref, sources[i].bits);
    }
  };

  const masksByPop: number[] = [];
  for (let m = 1; m <= FULL; m++) masksByPop.push(m);
  masksByPop.sort((a, b) => popcount(a) - popcount(b) || a - b);

  for (const mask of masksByPop) {
    const L = layers[mask];
    // upper bound on any pk this mask's pairings can produce (junk and iv
    // multipliers only shrink it), for the cheap pre-Side reject below
    const pKeepClean = exactP(traitCount(mask & PASSIVE_MASK), 0);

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
            if (c !== NONE && !couldReachGoal(mask, c)) {
              // cheap reject without building the side
              if (A.any[s1] + B.any[s2] + 1 / pKeepClean > anyCeil(mask, c)) continue;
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

    // merges of two sources (covers the wash: two junky carriers pair and
    // the child hatches clean)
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
      !sources.some((s) => s.species === target);
    return { kind: "unreachable", selfOnly };
  }

  // ---------------------------------------------------------------------
  // Extract the route (parents before children), and gather plain partners
  // the box lacks so the real planner can show how to breed them.
  const steps: TraitStep[] = [];
  const missingPartners = new Set<number>();

  const junkDisplay = (load: JunkLoad | null): (string | null)[] => {
    if (!load) return [];
    const out: (string | null)[] = [...load.names];
    for (let i = 0; i < load.nulls; i++) out.push(null);
    return out;
  };

  const parentFromRef = (ref: number): { p: TraitParent; load: JunkLoad | null } => {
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
          copyId: src.copyId,
          junk: junkDisplay(src.junk),
        },
        load: src.junk,
      };
    }
    if (ref < 0) {
      const enc = -1 - ref;
      const f = Math.floor(enc / 3);
      const gc = enc % 3;
      // mirrors the pricing loads: the owned gender's chosen copy, assumed
      // ride-alongs when the gender would be bred fresh
      const load =
        gc === 1
          ? boxMask[f] & M
            ? loadM[f]
            : ASSUMED_LOAD
          : gc === 2
            ? boxMask[f] & F
              ? loadF[f]
              : ASSUMED_LOAD
            : boxMask[f] & M
              ? loadM[f]
              : boxMask[f] & F
                ? loadF[f]
                : ASSUMED_LOAD;
      const owned =
        gc === 1 ? (boxMask[f] & M) !== 0 : gc === 2 ? (boxMask[f] & F) !== 0 : boxMask[f] !== 0;
      // Either-gender refs still attribute a copy when only one gender is
      // owned (gender null = "this copy, or breed the other gender fresh").
      const copyId =
        gc === 1
          ? copyM[f]
          : gc === 2
            ? copyF[f]
            : boxMask[f] === M
              ? copyM[f]
              : boxMask[f] === F
                ? copyF[f]
                : null;
      return {
        p: {
          species: f,
          traits: 0,
          traitBits: 0,
          kind: "partner",
          gender: gc === 1 ? "MALE" : gc === 2 ? "FEMALE" : null,
          owned,
          ...(copyId !== null && owned ? { copyId } : {}),
          junk: junkDisplay(load),
        },
        load,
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
    if (ref < 0) return; // plain partners resolve in emitStep, where genders are known
    if (ref >= HB) return; // carrier copies come as-is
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
    const A = parentFromRef(refA);
    const B = parentFromRef(refB);
    // An either-gender partner still breeds fresh when the other side's
    // fixed gender forces the one the box lacks (either-gender pricing only
    // survives when both genders carry the same load, e.g. an uncataloged
    // copy vs a fresh hatch, both assumed; differing loads split per gender
    // upstream, so the flip never changes the junk already priced).
    const forceFresh = (p: TraitParent, other: TraitParent): void => {
      if (p.kind !== "partner" || p.gender !== null || other.gender === null) return;
      const need: Gender = other.gender === "MALE" ? "FEMALE" : "MALE";
      if (boxMask[p.species] & (need === "MALE" ? M : F)) return;
      p.gender = need;
      p.owned = false;
      delete p.copyId;
    };
    forceFresh(A.p, B.p);
    forceFresh(B.p, A.p);
    // a partner the box can't supply in the needed gender gets bred in prep
    for (const side of [A.p, B.p])
      if (side.kind === "partner" && !side.owned) missingPartners.add(side.species);
    const D = traitCount(mask);
    const Dp = traitCount(mask & PASSIVE_MASK);
    const J = junkCount(A.load, B.load);
    const f = ivFactor(mask, A.p.traitBits, B.p.traitBits);
    const pPlain = final ? plainFinalP(Dp, J) : plainExactP(Dp, J);
    const pSpecial = special ? (final ? specialFinalP(Dp, J) : specialExactP(Dp, J)) : 0;
    // the iv factor multiplies both cakes alike, so it never flips the pick
    const useSpecial = special && specialWins(pPlain, pSpecial);
    const pKeep = (useSpecial ? pSpecial : pPlain) * f;
    steps.push({
      a: A.p,
      b: B.p,
      child: species,
      childTraits: D,
      childTraitBits: mask,
      junk: J,
      pKeep,
      eggs: 1 / pKeep,
      cake: useSpecial ? "special" : special ? "vegetable" : "plain",
      final,
    });
  };

  emitStep(FULL, target, goal.fromA, goal.fromB, true);

  let prep: PlanStep[] = [];
  if (missingPartners.size > 0) {
    const ownedPrime = maskToMap(chainMask);
    const plan = makePlanner(ownedPrime, "steps");
    const seen = new Set<number>();
    for (const f of missingPartners) {
      let p = plan(f);
      if (p && p.steps.length === 0) {
        // f is owned, just not in the gender the pairing needs; the planner
        // calls any owned species done, so re-plan without the owned entry
        // to surface the chain that breeds it fresh.
        const without = new Map(ownedPrime);
        without.delete(f);
        p = makePlanner(without, "steps")(f);
      }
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
  return { kind: "plan", traitKeys, ivKeys, prep, steps, totalEggs };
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
