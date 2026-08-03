/* Trait-planner verification: run with `npx tsx scripts/verify-trait-planner.mts`
 *
 * Checks, per scenario and under a seeded fuzz:
 * 1. Plans execute: prep steps run from the box; every trait step's pairing
 *    really produces its child; bred parents appear as earlier children with
 *    the same trait load; fully missing partners are covered by prep.
 * 2. Trait bookkeeping: child trait bits are the union of the parents' (so
 *    shared named passives fill one slot), the final step lands on the
 *    target with every distinct desired trait, carrier parents point at real
 *    box copies with their real trait bits and junk.
 * 3. Copy selection: a partner parent that names a copy names the cheapest
 *    one of that species and gender (fewest junk passives, cataloged beating
 *    assumed on ties); uncataloged copies AND partners bred fresh are priced
 *    at ASSUMED_PASSIVES (a fresh hatch is never assumed clean, so a real,
 *    entered copy never loses to a hypothetical one and the plan stays put
 *    as hatches get logged).
 * 4. Odds: pKeep matches the inheritance model recomputed independently here
 *    (exact keeper for intermediates, covering roll for the final child),
 *    with the pool diluted by the parents' deduped junk. With specialCake
 *    enabled, each step bakes the wait-optimal cake: Special only when its
 *    odds more than double the plain odds (a Vegetable Cake's 2 eggs per
 *    bake cover anything short of that), Vegetable otherwise, and pKeep is
 *    the chosen cake's odds. With ivGoals set, each floor in the child's
 *    bits multiplies pKeep by the IV roll for the parents' carry count
 *    (5/9 + luck both, 5/18 + luck one, luck alone neither, luck =
 *    (4/9)(101-min)/101), and child bits may exceed the parents' union by
 *    iv bits only (lucky-reroll bootstrap).
 * 5. Odds sanity: pKeep in (0,1], eggs and totals finite and >= 1 per step.
 * 6. Avoids: species/copies passed via `avoid` never appear in the plan.
 * 7. Determinism: same inputs, same plan.
 */
import { childOf, childrenOf, N, PALS, type Gender } from "../src/lib/data";
import { M, F } from "../src/lib/planner";
import {
  ASSUMED_PASSIVES,
  planTraits,
  type OwnedCopy,
  type TraitParent,
  type TraitPlan,
} from "../src/lib/trait-planner";

let failures = 0;
function check(label: string, cond: boolean, detail?: string) {
  if (!cond) {
    failures++;
    console.error(`FAIL ${label}${detail ? ` :: ${detail}` : ""}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

const idx = (name: string) => {
  const p = PALS.find((p) => p.name === name && !p.dup);
  if (!p) throw new Error(`no pal ${name}`);
  return p.idx;
};

// Independent reimplementation of the inheritance model (PalCalc constants).
const ROLL = [0, 0.4, 0.3, 0.2, 0.1];
const INHERIT_ALL = [0, 1, 0.6, 0.3, 0.1];
const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
};
const pExact = (D: number, J: number) =>
  J === 0 ? 0.4 * INHERIT_ALL[D] : 0.4 * (ROLL[D] / choose(D + J, D));
const pFinal = (D: number, J: number) => {
  const P = D + J;
  let p = 0;
  for (let k = D; k <= 4; k++) p += ROLL[k] * (k >= P ? 1 : choose(P - D, k - D) / choose(P, k));
  return p;
};
// Special Cake model: forced pick of min(4, pool) from the parents' pool.
const pExactSpecial = (D: number, J: number) => {
  if (J === 0) return D === 4 ? 1 : 0.4;
  if (D < 4) return 0;
  return 1 / choose(4 + J, 4);
};
const pFinalSpecial = (D: number, J: number) => {
  const P = D + J;
  return P <= 4 ? 1 : choose(P - D, 4 - D) / choose(P, 4);
};

const popcount = (m: number) => {
  let c = 0;
  while (m) {
    c += m & 1;
    m >>= 1;
  }
  return c;
};

type Copies = Map<number, OwnedCopy[]>;
interface Avoid {
  avoidSpecies?: ReadonlySet<number>;
  avoidCopies?: ReadonlySet<string>;
  specialCake?: boolean;
  ivGoals?: Partial<Record<"h" | "a" | "d", number>>;
}

const copy = (
  id: string,
  gender: Gender,
  passives: string[] | null,
  iv?: { h?: number; a?: number; d?: number }
): OwnedCopy => ({
  id,
  gender,
  passives,
  ...(iv ? { iv } : {}),
});

/** Multisets equal, order-free (nulls compare as a sentinel). */
const sameJunk = (a: readonly (string | null)[], b: readonly (string | null)[]) => {
  const key = (x: string | null) => x ?? "\0null";
  const sa = a.map(key).sort();
  const sb = b.map(key).sort();
  return sa.length === sb.length && sa.every((x, i) => x === sb[i]);
};

function validatePlan(
  label: string,
  result: TraitPlan,
  desired: readonly string[],
  target: number,
  copies: Copies,
  avoid?: Avoid
): boolean {
  if (result.kind !== "plan") {
    failures++;
    console.error(`FAIL ${label} :: expected plan, got ${result.kind}`);
    return false;
  }
  const err = (msg: string) => {
    failures++;
    console.error(`FAIL ${label} :: ${msg}`);
    return false;
  };

  const traitKeys: string[] = [];
  for (const k of desired) if (k && !traitKeys.includes(k)) traitKeys.push(k);
  const T = traitKeys.length;
  const traitSet = new Set(traitKeys);
  const bitOf = (passives: readonly string[]): number => {
    let bits = 0;
    passives.forEach((p) => {
      const i = traitKeys.indexOf(p);
      if (i >= 0) bits |= 1 << i;
    });
    return bits;
  };

  // Independent IV-goal model: floors are bits after the passive bits; per
  // floor the pKeep multiplier is carry2 = 5/9 + luck, carry1 = 5/18 + luck,
  // carry0 = luck, with luck = (4/9) * (101-min)/101 (a reroll clearing it).
  const ivKeys: { stat: "h" | "a" | "d"; min: number }[] = [];
  for (const stat of ["h", "a", "d"] as const) {
    const min = avoid?.ivGoals?.[stat];
    if (typeof min === "number" && min > 0)
      ivKeys.push({ stat, min: Math.min(100, Math.max(1, Math.round(min))) });
  }
  const TB = T + ivKeys.length;
  const FULLBITS = (1 << TB) - 1;
  const PASSIVE_MASK = (1 << T) - 1;
  const ivBitsOf = (c: OwnedCopy): number => {
    let bits = 0;
    ivKeys.forEach((g, i) => {
      const v = c.iv?.[g.stat];
      if (typeof v === "number" && v >= g.min) bits |= 1 << (T + i);
    });
    return bits;
  };
  const ivFactor = (mask: number, aBits: number, bBits: number): number => {
    let f = 1;
    ivKeys.forEach((g, i) => {
      const bit = 1 << (T + i);
      if (!(mask & bit)) return;
      const luck = (4 / 9) * ((101 - g.min) / 101);
      const carry = (aBits & bit ? 1 : 0) + (bBits & bit ? 1 : 0);
      f *= carry === 2 ? 5 / 9 + luck : carry === 1 ? 5 / 18 + luck : luck;
    });
    return f;
  };

  // Mirror the planner's classification: excluded copies vanish; a copy with
  // a desired passive OR a met IV floor is a source; everything else is a
  // partner candidate, its junk assumed when uncataloged.
  const excluded = (s: number, c: OwnedCopy) =>
    (avoid?.avoidSpecies?.has(s) ?? false) || (avoid?.avoidCopies?.has(`${s}:${c.id}`) ?? false);
  const isSource = (c: OwnedCopy) =>
    (c.passives !== null && c.passives.some((p) => traitSet.has(p))) || ivBitsOf(c) !== 0;
  const boxAvail = new Uint8Array(N);
  const chainAvail = new Uint8Array(N);
  interface Pick {
    id: string;
    eff: number;
    cat: boolean;
    ivSum: number;
    junk: (string | null)[];
  }
  const best = new Map<string, Pick>(); // `${species}:${M|F}` -> cheapest partner copy
  for (const [s, list] of copies) {
    for (const c of list) {
      if (excluded(s, c)) continue;
      const gbit = c.gender === "MALE" ? M : F;
      chainAvail[s] |= gbit;
      if (isSource(c)) continue;
      boxAvail[s] |= gbit;
      const cat = c.passives !== null;
      const junk: (string | null)[] = cat
        ? c.passives!.filter((p) => !traitSet.has(p))
        : Array<null>(ASSUMED_PASSIVES).fill(null);
      const eff = junk.length;
      const ivSum = (c.iv?.h ?? 0) + (c.iv?.a ?? 0) + (c.iv?.d ?? 0);
      const key = `${s}:${c.gender}`;
      const cur = best.get(key);
      if (!cur || eff < cur.eff || (eff === cur.eff && (cat !== cur.cat ? cat : ivSum > cur.ivSum)))
        best.set(key, { id: c.id, eff, cat, ivSum, junk });
    }
  }

  // prep executes from the box (chains may lean on carrier copies too)
  const avail = new Uint8Array(chainAvail);
  for (const st of result.prep) {
    if (!(avail[st.father] & M) || !(avail[st.mother] & F))
      return err(`prep step for ${PALS[st.child].name} not executable`);
    if (childOf(st.father, "MALE", st.mother, "FEMALE") !== st.child)
      return err(`prep step wrong child`);
    avail[st.child] = M | F;
  }

  // the junk one parent is expected to bring into a pairing
  const expectedJunk = (side: TraitParent): (string | null)[] => {
    if (side.kind === "holder") {
      const c = copies.get(side.species)?.find((x) => x.id === side.copyId);
      if (!c) return [];
      // an iv-only source can be uncataloged: its junk is assumed
      return c.passives
        ? c.passives.filter((p) => !traitSet.has(p))
        : Array<null>(ASSUMED_PASSIVES).fill(null);
    }
    if (side.kind === "partner") {
      // a partner bred fresh is assumed junky, same as an uncataloged copy
      if (!side.owned) return Array<null>(ASSUMED_PASSIVES).fill(null);
      const g =
        side.gender ?? (boxAvail[side.species] & M ? "MALE" : "FEMALE");
      return best.get(`${side.species}:${g}`)?.junk ?? [];
    }
    return [];
  };

  // trait steps: structural + trait + odds accounting
  const bred: { species: number; bits: number }[] = [];
  for (const [i, st] of result.steps.entries()) {
    for (const side of [st.a, st.b]) {
      if (side.traits !== popcount(side.traitBits))
        return err(`step ${i + 1}: parent traits ${side.traits} != bits ${side.traitBits}`);
      if (side.kind === "holder") {
        const c = copies.get(side.species)?.find((x) => x.id === side.copyId);
        if (!c) return err(`step ${i + 1}: carrier copy ${side.copyId} unknown`);
        if (excluded(side.species, c)) return err(`step ${i + 1}: avoided copy used`);
        if (!isSource(c)) return err(`step ${i + 1}: carrier copy carries nothing desired`);
        if (c.gender !== side.gender)
          return err(`step ${i + 1}: carrier parent mismatches copy ${side.copyId}`);
        const wantBits = (c.passives ? bitOf(c.passives) : 0) | ivBitsOf(c);
        if (wantBits !== side.traitBits)
          return err(`step ${i + 1}: carrier bits ${side.traitBits}, copy has ${wantBits}`);
        if ((side.traitBits | st.childTraitBits) !== st.childTraitBits)
          return err(`step ${i + 1}: carrier traits outside the child's set`);
      } else if (side.kind === "bred") {
        const j = bred.findIndex((b) => b.species === side.species && b.bits === side.traitBits);
        if (j === -1)
          return err(`step ${i + 1}: bred parent ${PALS[side.species].name} not bred earlier`);
        if (side.junk.length > 0) return err(`step ${i + 1}: bred parent with junk`);
      } else {
        if (side.traitBits !== 0) return err(`step ${i + 1}: partner with traits`);
        if (side.copyId !== undefined) {
          // gender null is allowed only when a single owned gender makes the
          // attribution unambiguous ("this copy, or breed the other gender")
          const g =
            side.gender ??
            (boxAvail[side.species] === M
              ? "MALE"
              : boxAvail[side.species] === F
                ? "FEMALE"
                : null);
          if (g === null) return err(`step ${i + 1}: pinned copy with ambiguous gender`);
          const pick = best.get(`${side.species}:${g}`);
          if (!pick) return err(`step ${i + 1}: partner copy for unavailable gender`);
          if (pick.id !== side.copyId)
            return err(
              `step ${i + 1}: partner uses copy ${side.copyId}, cheapest is ${pick.id}`
            );
        }
        // any partner not supplied by the box (owned covers the needed
        // gender) must have its breeding chain shown in prep
        const coveredByPrep = result.prep.some((p) => p.child === side.species);
        if (!side.owned && !coveredByPrep)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} bred fresh but not in prep`);
        const has =
          side.gender === "MALE"
            ? boxAvail[side.species] & M
            : side.gender === "FEMALE"
              ? boxAvail[side.species] & F
              : boxAvail[side.species];
        if (side.owned && !has)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} marked owned but is not`);
      }
      // the junk the planner reports for this parent matches the inputs
      const want = expectedJunk(side);
      if (!sameJunk(side.junk, want))
        return err(`step ${i + 1}: ${side.kind} junk [${side.junk}] != expected [${want}]`);
    }
    if (!childrenOf(st.a.species, st.b.species).some((r) => r.child === st.child))
      return err(`step ${i + 1}: pairing cannot produce ${PALS[st.child].name}`);
    // child bits cover the parents' union; extras are IV floors only (a
    // lucky reroll can land a floor neither parent carries, never a passive)
    const union = st.a.traitBits | st.b.traitBits;
    if ((st.childTraitBits & union) !== union || (st.childTraitBits & ~union & PASSIVE_MASK) !== 0)
      return err(
        `step ${i + 1}: trait bits ${st.childTraitBits} vs parents ${st.a.traitBits} | ${st.b.traitBits}`
      );
    if (st.childTraits !== popcount(st.childTraitBits))
      return err(`step ${i + 1}: trait count ${st.childTraits} != bits ${st.childTraitBits}`);
    // pool junk: parents' junk deduped by name, nulls all distinct
    const names = new Set<string>();
    let J = 0;
    for (const side of [st.a, st.b])
      for (const j of side.junk) {
        if (j === null) J++;
        else names.add(j);
      }
    J += names.size;
    if (st.junk !== J) return err(`step ${i + 1}: junk ${st.junk}, expected ${J}`);
    // passive part: Dp = 0 needs a clean pool for a clean keeper (and is
    // free on finals); with no desired passives anywhere the part is 1
    const Dp = popcount(st.childTraitBits & PASSIVE_MASK);
    const passivePart = (sp: boolean): number => {
      if (T === 0) return 1;
      if (Dp === 0) return st.final ? 1 : J === 0 ? 0.4 : 0;
      if (st.final) return sp ? pFinalSpecial(Dp, J) : pFinal(Dp, J);
      return sp ? pExactSpecial(Dp, J) : pExact(Dp, J);
    };
    const f = ivFactor(st.childTraitBits, st.a.traitBits, st.b.traitBits);
    const wantPlain = passivePart(false);
    const wantSpecial = passivePart(true);
    // wait-optimal cake: special only when it more than doubles the plain
    // odds (the iv factor multiplies both cakes alike)
    const chooseSpecial = (avoid?.specialCake ?? false) && wantSpecial > 2 * wantPlain + 1e-12;
    const want = (chooseSpecial ? wantSpecial : wantPlain) * f;
    if (Math.abs(st.pKeep - want) > 1e-9)
      return err(`step ${i + 1}: pKeep ${st.pKeep}, expected ${want} (Dp=${Dp} J=${J})`);
    const wantCake = chooseSpecial ? "special" : avoid?.specialCake ? "vegetable" : "plain";
    if (st.cake !== wantCake)
      return err(`step ${i + 1}: cake ${st.cake}, expected ${wantCake} (Dp=${Dp} J=${J})`);
    if (!(st.pKeep > 0 && st.pKeep <= 1)) return err(`step ${i + 1}: pKeep ${st.pKeep}`);
    if (!(st.eggs >= 1 && Number.isFinite(st.eggs))) return err(`step ${i + 1}: eggs ${st.eggs}`);
    if (st.final !== (i === result.steps.length - 1)) return err(`step ${i + 1}: final flag`);
    bred.push({ species: st.child, bits: st.childTraitBits });
  }
  const last = result.steps[result.steps.length - 1];
  if (!last) return err("no steps");
  if (last.child !== target) return err(`ends at ${PALS[last.child].name}, not the target`);
  if (last.childTraitBits !== FULLBITS)
    return err(`target carries bits ${last.childTraitBits}, want ${FULLBITS}`);
  if (result.traitKeys.length !== T || result.traitKeys.some((k, i) => k !== traitKeys[i]))
    return err(`traitKeys [${result.traitKeys}] != [${traitKeys}]`);
  if (
    result.ivKeys.length !== ivKeys.length ||
    result.ivKeys.some((g, i) => g.stat !== ivKeys[i].stat || g.min !== ivKeys[i].min)
  )
    return err(`ivKeys ${JSON.stringify(result.ivKeys)} != ${JSON.stringify(ivKeys)}`);
  if (!(Number.isFinite(result.totalEggs) && result.totalEggs >= result.steps.length))
    return err(`totalEggs ${result.totalEggs} < ${result.steps.length} steps`);
  console.log(
    `ok   ${label} (${result.steps.length} trait steps, ${result.prep.length} prep, ~${result.totalEggs.toFixed(1)} eggs)`
  );
  return true;
}

// ---------------------------------------------------------------------------
// Scenarios

const lamball = idx("Lamball");
const chikipi = idx("Chikipi");
const cattiva = idx("Cattiva");
const jetragon = idx("Jetragon");
const anubis = idx("Anubis");
const teaChild = childOf(lamball, "MALE", chikipi, "FEMALE")!;

{
  // a copy already is the target with every trait
  const copies: Copies = new Map([[lamball, [copy("a", "MALE", ["Swift", "#1"])]]]);
  const r = planTraits(["Swift", "#1"], lamball, copies);
  check("copy == target -> done", r.kind === "done" && r.copyId === "a");
  if (r.kind === "done") check("done: knows only the male is on hand", r.pair.have === M);
}

{
  // a junky copy that is already the target is still done (extras are fine
  // on the goal itself)
  const copies: Copies = new Map([[lamball, [copy("a", "MALE", ["Swift", "Coward"])]]]);
  const r = planTraits(["Swift"], lamball, copies);
  check("junky copy == target -> done", r.kind === "done");
}

{
  // one merge step: two carrier copies of opposite gender, target their child
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "FEMALE", ["#2"])]],
  ]);
  const r = planTraits(["#1", "#2"], teaChild, copies);
  if (validatePlan("direct merge", r, ["#1", "#2"], teaChild, copies) && r.kind === "plan") {
    check("direct merge is one step", r.steps.length === 1);
    check("direct merge final odds are 60%", Math.abs(r.steps[0].pKeep - 0.6) < 1e-9);
  }
}

{
  // the same pairing with junk on one parent: the pool dilutes, odds drop to
  // the covering-roll probability for a 2-wanted, 1-junk pool
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1", "Coward"])]],
    [chikipi, [copy("b", "FEMALE", ["#2"])]],
  ]);
  const r = planTraits(["#1", "#2"], teaChild, copies);
  if (validatePlan("merge with junk", r, ["#1", "#2"], teaChild, copies) && r.kind === "plan") {
    check("junk merge is one step", r.steps.length === 1);
    check("junk merge counts the junk", r.steps[0].junk === 1);
    check("junk merge final odds are 40%", Math.abs(r.steps[0].pKeep - 0.4) < 1e-9);
  }
}

{
  // shared junk name on both parents fills ONE pool slot
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1", "Coward"])]],
    [chikipi, [copy("b", "FEMALE", ["#2", "Coward"])]],
  ]);
  const r = planTraits(["#1", "#2"], teaChild, copies);
  if (validatePlan("shared junk dedupes", r, ["#1", "#2"], teaChild, copies) && r.kind === "plan") {
    check("shared junk: one junk slot", r.steps[0].junk === 1);
    check("shared junk: final odds are 40%", Math.abs(r.steps[0].pKeep - 0.4) < 1e-9);
  }
}

{
  // Special Cake toggle, 2 clean traits: a Special Cake would guarantee the
  // final (100% vs 60%) but that is less than double, so Vegetable's 2 eggs
  // per bake win the waits and the step keeps the plain odds
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "FEMALE", ["#2"])]],
  ]);
  const cake: Avoid = { specialCake: true };
  const r = planTraits(["#1", "#2"], teaChild, copies, cake);
  if (validatePlan("cake toggle: modest special edge", r, ["#1", "#2"], teaChild, copies, cake) && r.kind === "plan") {
    check("sub-2x special edge keeps plain odds", Math.abs(r.steps[0].pKeep - 0.6) < 1e-9);
    check("sub-2x special edge bakes Vegetable", r.steps[0].cake === "vegetable");
  }

  // same pairing without the toggle: plain odds, plain label
  const r2 = planTraits(["#1", "#2"], teaChild, copies);
  if (validatePlan("no cake toggle: plain", r2, ["#1", "#2"], teaChild, copies) && r2.kind === "plan")
    check("plain merge stays labeled plain", r2.steps[0].cake === "plain");
}

{
  // 4 clean traits: special turns a 10% covering roll into a guarantee,
  // far past the 2x bar, so the Special Cake wins the final
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1", "#2"])]],
    [chikipi, [copy("b", "FEMALE", ["#3", "#4"])]],
  ]);
  const cake: Avoid = { specialCake: true };
  const r = planTraits(["#1", "#2", "#3", "#4"], teaChild, copies, cake);
  if (validatePlan("special cake: 4-trait final", r, ["#1", "#2", "#3", "#4"], teaChild, copies, cake) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    check("4-trait final is guaranteed", Math.abs(st.pKeep - 1) < 1e-9, `pKeep=${st.pKeep}`);
    check("4-trait final bakes a Special Cake", st.cake === "special");
  }
}

{
  // Special Cake with junk in the final pool: pool of 3 fits the forced
  // pick, so the goal hatch is still a guarantee (extras are welcome there)
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1", "Coward"])]],
    [chikipi, [copy("b", "FEMALE", ["#2"])]],
  ]);
  const cake: Avoid = { specialCake: true };
  const r = planTraits(["#1", "#2"], teaChild, copies, cake);
  if (validatePlan("special cake: junky final", r, ["#1", "#2"], teaChild, copies, cake) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    check("junky final pool <= 4 is guaranteed", Math.abs(st.pKeep - 1) < 1e-9, `pKeep=${st.pKeep}`);
    check("junky final bakes a Special Cake", st.cake === "special");
  }
}

{
  // Special Cake never helps a junky intermediate below 4 traits: washes
  // still price with a plain cake (the forced pick drags junk along)
  const copies: Copies = new Map([[chikipi, [copy("a", "FEMALE", ["#1", "#2", "Coward"])]]]);
  for (let i = 0; i < N; i += 7)
    copies.set(i, [
      ...(copies.get(i) ?? []),
      copy(`m${i}`, "MALE", []),
      copy(`f${i}`, "FEMALE", []),
    ]);
  const cake: Avoid = { specialCake: true };
  const r = planTraits(["#1", "#2"], anubis, copies, cake);
  if (validatePlan("special cake: junky carrier", r, ["#1", "#2"], anubis, copies, cake) && r.kind === "plan") {
    check(
      "junky sub-4 keepers never bake special",
      r.steps.every((s) => s.final || s.junk === 0 || s.cake === "vegetable"),
      `cakes: ${r.steps.map((s) => `${s.cake}/${s.junk}`).join(",")}`
    );
    const plain = planTraits(["#1", "#2"], anubis, copies);
    check(
      "special cakes never cost more eggs",
      plain.kind === "plan" && r.totalEggs <= plain.totalEggs + 1e-9,
      plain.kind === "plan" ? `${r.totalEggs} vs ${plain.totalEggs}` : plain.kind
    );
  }
}

{
  // the same named passive on both parents fills ONE slot: guaranteed pass
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["Swift"])]],
    [chikipi, [copy("b", "FEMALE", ["Swift"])]],
  ]);
  const r = planTraits(["Swift"], teaChild, copies);
  if (validatePlan("shared named trait", r, ["Swift"], teaChild, copies) && r.kind === "plan") {
    check("shared trait: one distinct trait", r.traitKeys.length === 1);
    check("shared trait: final odds are 100%", Math.abs(r.steps[0].pKeep - 1) < 1e-9);
  }
}

{
  // partial overlap: Swift + Runner + one unnamed = 3 distinct, not 4
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["Swift", "Runner"])]],
    [chikipi, [copy("b", "FEMALE", ["Swift", "#1"])]],
  ]);
  const desired = ["Swift", "Runner", "#1"];
  const r = planTraits(desired, teaChild, copies);
  if (validatePlan("partial name overlap", r, desired, teaChild, copies) && r.kind === "plan") {
    check("overlap: three distinct traits", r.traitKeys.length === 3);
    check("overlap: final odds are 30%", Math.abs(r.steps[0].pKeep - 0.3) < 1e-9);
  }
}

{
  // an uncataloged partner is assumed to carry ASSUMED_PASSIVES ride-alongs
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "FEMALE", null)]],
  ]);
  const r = planTraits(["#1"], teaChild, copies);
  if (validatePlan("uncataloged partner", r, ["#1"], teaChild, copies) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    check("assumed junk counted", st.junk === ASSUMED_PASSIVES, `junk=${st.junk}`);
    check(
      "assumed junk odds",
      Math.abs(st.pKeep - pFinal(1, ASSUMED_PASSIVES)) < 1e-9,
      `pKeep=${st.pKeep}`
    );
  }
}

{
  // THE core scenario: several copies of the partner species; the plan must
  // pick the cheapest one and say which copy that is
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [
      chikipi,
      [
        copy("c1", "FEMALE", ["Coward", "Clumsy", "Slacker"]),
        copy("c2", "FEMALE", ["Brave"]),
        copy("c3", "FEMALE", null),
      ],
    ],
  ]);
  const r = planTraits(["#1"], teaChild, copies);
  if (validatePlan("cheapest copy wins", r, ["#1"], teaChild, copies) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check("picks the 1-junk copy", partner.copyId === "c2", `used ${partner.copyId}`);
    check("prices its junk", st.junk === 1);
  }

  // a clean cataloged copy beats them all
  const withClean = new Map(copies);
  withClean.set(chikipi, [...copies.get(chikipi)!, copy("c4", "FEMALE", [])]);
  const r2 = planTraits(["#1"], teaChild, withClean);
  if (validatePlan("clean copy wins", r2, ["#1"], teaChild, withClean) && r2.kind === "plan") {
    const st = r2.steps[r2.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check("picks the clean copy", partner.copyId === "c4", `used ${partner.copyId}`);
    check("clean partner: guaranteed pass", Math.abs(st.pKeep - 1) < 1e-9);
  }

  // avoiding the good copy falls back to the junky one
  const avoid: Avoid = { avoidCopies: new Set([`${chikipi}:c2`, `${chikipi}:c3`]) };
  const r3 = planTraits(["#1"], teaChild, copies, avoid);
  if (validatePlan("avoided copy skipped", r3, ["#1"], teaChild, copies, avoid) && r3.kind === "plan") {
    const st = r3.steps[r3.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check("falls back to the 3-junk copy", partner.copyId === "c1", `used ${partner.copyId}`);
  }

  // avoiding the species starves the pairing entirely (no other females)
  const r4 = planTraits(["#1"], teaChild, copies, { avoidSpecies: new Set([chikipi]) });
  check("avoided species -> unreachable", r4.kind === "unreachable");
}

{
  // IVs break ties between equally junky copies (1.9): same junk load, the
  // higher-IV copy is the one the plan names; junk still trumps IVs outright
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [
      chikipi,
      [
        copy("low", "FEMALE", ["Brave"], { h: 10, a: 10, d: 10 }),
        copy("high", "FEMALE", ["Coward"], { h: 90, a: 80 }),
        copy("noiv", "FEMALE", ["Slacker"]),
      ],
    ],
  ]);
  const r = planTraits(["#1"], teaChild, copies);
  if (validatePlan("iv tiebreak", r, ["#1"], teaChild, copies) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check("equal junk: highest IV total wins", partner.copyId === "high", `used ${partner.copyId}`);
  }

  // a cleaner copy without IVs still beats a junkier copy with perfect IVs
  const withClean = new Map(copies);
  withClean.set(chikipi, [
    copy("junky", "FEMALE", ["Coward", "Clumsy"], { h: 100, a: 100, d: 100 }),
    copy("clean", "FEMALE", []),
  ]);
  const r2 = planTraits(["#1"], teaChild, withClean);
  if (validatePlan("junk trumps ivs", r2, ["#1"], teaChild, withClean) && r2.kind === "plan") {
    const st = r2.steps[r2.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check("fewer junk beats better IVs", partner.copyId === "clean", `used ${partner.copyId}`);
  }
}

{
  // IV-aware search (1.9 full routing): a floor multiplies pairing odds by
  // the real inheritance roll; luck is a fresh reroll clearing the floor.
  const luck = (4 / 9) * ((101 - 90) / 101);
  const ivGoal: Avoid = { ivGoals: { a: 90 } };
  const lastKeep = (r: TraitPlan) => (r.kind === "plan" ? r.steps[r.steps.length - 1].pKeep : NaN);

  // one parent meets the floor: 5/18 + luck on the (clean, covering) final
  const one: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"], { a: 95 })]],
    [chikipi, [copy("b", "FEMALE", [])]],
  ]);
  const r1 = planTraits(["#1"], teaChild, one, ivGoal);
  if (validatePlan("iv floor, one carrier", r1, ["#1"], teaChild, one, ivGoal))
    check("one-carrier floor odds", Math.abs(lastKeep(r1) - (5 / 18 + luck)) < 1e-9, `pKeep=${lastKeep(r1)}`);

  // both parents meet it: 5/9 + luck
  const both = new Map(one);
  both.set(chikipi, [copy("b", "FEMALE", [], { a: 92 })]);
  const r2 = planTraits(["#1"], teaChild, both, ivGoal);
  if (validatePlan("iv floor, both carriers", r2, ["#1"], teaChild, both, ivGoal))
    check("both-carrier floor odds", Math.abs(lastKeep(r2) - (5 / 9 + luck)) < 1e-9, `pKeep=${lastKeep(r2)}`);

  // nobody meets it: the bootstrap reroll (luck alone) still reaches the goal
  const none: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "FEMALE", [])]],
  ]);
  const r3 = planTraits(["#1"], teaChild, none, ivGoal);
  if (validatePlan("iv floor, no carrier", r3, ["#1"], teaChild, none, ivGoal))
    check("bootstrap floor odds", Math.abs(lastKeep(r3) - luck) < 1e-9, `pKeep=${lastKeep(r3)}`);

  // IV-only goal (no desired passives): passives are irrelevant, so even an
  // uncataloged (assumed-junk) source prices only the floor roll
  const ivOnly: Copies = new Map([
    [lamball, [copy("a", "MALE", null, { a: 95 })]],
    [chikipi, [copy("b", "FEMALE", [])]],
  ]);
  const r4 = planTraits([], teaChild, ivOnly, ivGoal);
  if (validatePlan("iv-only goal", r4, [], teaChild, ivOnly, ivGoal))
    check("iv-only odds ignore junk", Math.abs(lastKeep(r4) - (5 / 18 + luck)) < 1e-9, `pKeep=${lastKeep(r4)}`);

  // nothing desired at all -> unreachable, not a crash
  check("no desired anything -> unreachable", planTraits([], teaChild, ivOnly, {}).kind === "unreachable");
}

{
  // same-gender carriers, empty box: no female anywhere, nothing can breed
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "MALE", ["#2"])]],
  ]);
  const r = planTraits(["#1", "#2"], teaChild, copies);
  check("same-gender carriers, empty box -> unreachable", r.kind === "unreachable");

  // a female filler unlocks a route (uncataloged, so her junk is assumed)
  const withFiller = new Map(copies);
  withFiller.set(cattiva, [copy("f", "FEMALE", null)]);
  const r2 = planTraits(["#1", "#2"], teaChild, withFiller);
  validatePlan("same-gender carriers + female filler", r2, ["#1", "#2"], teaChild, withFiller);
}

{
  // partner owned in the WRONG gender only: the pairing needs a female
  // Chikipi, the box has a junky male, so prep must show how to breed one
  // fresh (the regression: owning any gender used to suppress the prep rows)
  const eoc = idx("Eye of Cthulhu");
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "MALE", ["Brave"])]],
    [eoc, [copy("c", "FEMALE", [])]],
  ]);
  const r = planTraits(["#1"], teaChild, copies);
  if (validatePlan("wrong-gender partner gets prep", r, ["#1"], teaChild, copies) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check(
      "partner is a fresh female, not the owned male",
      partner.gender === "FEMALE" && !partner.owned && partner.copyId === undefined,
      JSON.stringify(partner)
    );
    check(
      "prep breeds the missing female",
      r.prep.some((p) => p.child === partner.species),
      `prep=[${r.prep.map((p) => PALS[p.child].name)}]`
    );
  }

  // same box but the male is cataloged clean: the copy prices either-gender,
  // yet the male carrier still forces a female partner, so it breeds fresh
  const clean = new Map(copies);
  clean.set(chikipi, [copy("b", "MALE", [])]);
  const r2 = planTraits(["#1"], teaChild, clean);
  if (validatePlan("clean wrong-gender partner", r2, ["#1"], teaChild, clean) && r2.kind === "plan") {
    const st = r2.steps[r2.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check(
      "either-gender partner resolves to a fresh female",
      partner.gender === "FEMALE" && !partner.owned && partner.copyId === undefined,
      JSON.stringify(partner)
    );
    check(
      "prep covers the resolved partner too",
      r2.prep.some((p) => p.child === partner.species),
      `prep=[${r2.prep.map((p) => PALS[p.child].name)}]`
    );
  }
}

{
  // regression (2026-08): a partner the plan breeds fresh prices at
  // ASSUMED_PASSIVES ride-alongs, so logging the real hatch (junk at or
  // below the assumption) keeps the route and clears its prep instead of
  // flipping to a different "clean on paper" partner every time
  const eoc = idx("Eye of Cthulhu");
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "MALE", ["Brave"])]],
    [eoc, [copy("c", "FEMALE", [])]],
  ]);
  const r = planTraits(["#1"], teaChild, copies);
  if (validatePlan("fresh partner assumes junk", r, ["#1"], teaChild, copies) && r.kind === "plan") {
    const st = r.steps[r.steps.length - 1];
    const partner = st.a.kind === "partner" ? st.a : st.b;
    check(
      "fresh partner carries assumed junk",
      !partner.owned && sameJunk(partner.junk, Array<null>(ASSUMED_PASSIVES).fill(null)),
      JSON.stringify(partner)
    );
    check("fresh partner dilutes the pool", st.junk === ASSUMED_PASSIVES, `junk=${st.junk}`);
    // log the hatch: the bred partner joins the box with one ride-along
    const logged = new Map(copies);
    logged.set(partner.species, [
      ...(copies.get(partner.species) ?? []),
      copy("hatched", partner.gender ?? "FEMALE", ["Coward"]),
    ]);
    const r2 = planTraits(["#1"], teaChild, logged);
    if (validatePlan("logged hatch replan", r2, ["#1"], teaChild, logged) && r2.kind === "plan") {
      const st2 = r2.steps[r2.steps.length - 1];
      const partner2 = st2.a.kind === "partner" ? st2.a : st2.b;
      check(
        "logged hatch keeps the pairing",
        st2.a.species === st.a.species && st2.b.species === st.b.species,
        `${PALS[st2.a.species].name} x ${PALS[st2.b.species].name}`
      );
      check(
        "logged hatch is the copy the plan uses",
        partner2.owned === true && partner2.copyId === "hatched",
        JSON.stringify(partner2)
      );
      check(
        "logged hatch only improves the total",
        r2.totalEggs <= r.totalEggs + 1e-9,
        `${r2.totalEggs} vs ${r.totalEggs}`
      );
      check("logged hatch clears the prep", r2.prep.length === 0, `${r2.prep.length} prep steps`);
    }
  }
}

{
  // trait budget: 5 distinct traits can't fit one pal
  const r = planTraits(
    ["Swift", "Runner", "Lucky", "#1", "#2"],
    anubis,
    new Map([[lamball, [copy("a", "MALE", ["Swift"])]]])
  );
  check("5 distinct traits -> too-many-traits", r.kind === "too-many-traits" && r.total === 5);
}

{
  // no copy carries a desired trait: nothing to breed from
  const copies: Copies = new Map([[lamball, [copy("a", "MALE", ["Brave"])]]]);
  const r = planTraits(["Swift"], teaChild, copies);
  check("no carrier -> unreachable", r.kind === "unreachable" && !r.selfOnly);
}

{
  // self-only target that no carrier is: traits can never funnel in
  const copies: Copies = new Map([
    [lamball, [copy("a", "MALE", ["#1"])]],
    [chikipi, [copy("b", "MALE", []), copy("c", "FEMALE", [])]],
    [cattiva, [copy("d", "MALE", []), copy("e", "FEMALE", [])]],
    [anubis, [copy("f", "MALE", []), copy("g", "FEMALE", [])]],
  ]);
  const r = planTraits(["#1"], jetragon, copies);
  check("self-only target -> unreachable", r.kind === "unreachable" && r.selfOnly);
}

{
  // longer route: single carrier far from target, rich cataloged-clean box
  const copies: Copies = new Map([[chikipi, [copy("a", "FEMALE", ["#1", "#2"])]]]);
  for (let i = 0; i < N; i += 7)
    copies.set(i, [
      ...(copies.get(i) ?? []),
      copy(`m${i}`, "MALE", []),
      copy(`f${i}`, "FEMALE", []),
    ]);
  const r = planTraits(["#1", "#2"], anubis, copies);
  validatePlan("carry two traits to Anubis", r, ["#1", "#2"], anubis, copies);

  // the same box but uncataloged: still plannable, junk assumed throughout
  const rough: Copies = new Map([[chikipi, [copy("a", "FEMALE", ["#1", "#2"])]]]);
  for (let i = 0; i < N; i += 7)
    rough.set(i, [
      ...(rough.get(i) ?? []),
      copy(`m${i}`, "MALE", null),
      copy(`f${i}`, "FEMALE", null),
    ]);
  const r2 = planTraits(["#1", "#2"], anubis, rough);
  validatePlan("uncataloged box to Anubis", r2, ["#1", "#2"], anubis, rough);
}

{
  // junk pays once: a junky carrier's dilution hits its first pairing, then
  // every downstream step breeds from clean keepers
  const copies: Copies = new Map([[chikipi, [copy("a", "FEMALE", ["#1", "#2", "Coward"])]]]);
  for (let i = 0; i < N; i += 7)
    copies.set(i, [
      ...(copies.get(i) ?? []),
      copy(`m${i}`, "MALE", []),
      copy(`f${i}`, "FEMALE", []),
    ]);
  const r = planTraits(["#1", "#2"], anubis, copies);
  if (validatePlan("junky carrier to Anubis", r, ["#1", "#2"], anubis, copies) && r.kind === "plan") {
    check(
      "junk taxes only the carrier's pairings",
      r.steps.every((s) => {
        const touchesCarrier = s.a.kind === "holder" || s.b.kind === "holder";
        return touchesCarrier ? s.junk === 1 : s.junk === 0;
      }),
      `junk per step: ${r.steps.map((s) => s.junk).join(",")}`
    );
    check(
      "junky carrier appears at least once",
      r.steps.some((s) => s.a.kind === "holder" || s.b.kind === "holder")
    );
  }
}

// ---------------------------------------------------------------------------
// Seeded fuzz

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEY_POOL = ["Swift", "Runner", "Lucky", "#1", "#2"];
const JUNK_POOL = ["Coward", "Clumsy", "Slacker", "Brave"];
let fuzzFail = 0;
const ROUNDS = 40;
for (let round = 0; round < ROUNDS; round++) {
  const rnd = mulberry32(0xbeef + round);
  const desired: string[] = [];
  const dWant = 1 + Math.floor(rnd() * 4);
  while (desired.length < dWant) {
    const k = KEY_POOL[Math.floor(rnd() * KEY_POOL.length)];
    if (!desired.includes(k)) desired.push(k);
  }
  const copies: Copies = new Map();
  const speciesCount = 1 + Math.floor(rnd() * 12);
  let copySeq = 0;
  for (let i = 0; i < speciesCount; i++) {
    const s = Math.floor(rnd() * N);
    const list = copies.get(s) ?? [];
    const nCopies = 1 + Math.floor(rnd() * 3);
    for (let c = 0; c < nCopies; c++) {
      const gender: Gender = rnd() < 0.5 ? "MALE" : "FEMALE";
      // measured IVs on some copies, so the tiebreak runs under fuzz too
      const iv = rnd() < 0.3 ? { h: Math.floor(rnd() * 101), a: Math.floor(rnd() * 101) } : undefined;
      if (rnd() < 0.25) {
        list.push(copy(`u${copySeq++}`, gender, null, iv));
        continue;
      }
      const passives: string[] = [];
      const slots = Math.floor(rnd() * 4);
      for (let j = 0; j < slots; j++) {
        const pool = rnd() < 0.45 ? desired : JUNK_POOL;
        const p = pool[Math.floor(rnd() * pool.length)];
        if (!passives.includes(p)) passives.push(p);
      }
      list.push(copy(`k${copySeq++}`, gender, passives, iv));
    }
    copies.set(s, list);
  }
  const target = Math.floor(rnd() * N);
  const specialCake = rnd() < 0.5;
  // IV floors on some rounds, matching the stats the copies above measure
  let ivGoals: Avoid["ivGoals"];
  if (rnd() < 0.4) {
    ivGoals = { a: 50 + Math.floor(rnd() * 51) };
    if (rnd() < 0.4) ivGoals.h = 50 + Math.floor(rnd() * 51);
  }
  const opts: Avoid = { specialCake, ...(ivGoals ? { ivGoals } : {}) };
  const r = planTraits(desired, target, copies, opts);
  const r2 = planTraits(desired, target, copies, opts);
  if (JSON.stringify(r) !== JSON.stringify(r2)) {
    fuzzFail++;
    console.error(`FAIL fuzz ${round}: nondeterministic`);
    continue;
  }
  if (r.kind === "plan") {
    const before = failures;
    validatePlan(`fuzz ${round}`, r, desired, target, copies, opts);
    // avoid a copy the plan used: the replan must not use it
    const used: string[] = [];
    for (const st of r.steps)
      for (const side of [st.a, st.b])
        if (side.copyId !== undefined) used.push(`${side.species}:${side.copyId}`);
    if (used.length > 0) {
      const banned = used[Math.floor(rnd() * used.length)];
      const avoid: Avoid = {
        avoidCopies: new Set([banned]),
        specialCake,
        ...(ivGoals ? { ivGoals } : {}),
      };
      const ra = planTraits(desired, target, copies, avoid);
      if (ra.kind === "plan") {
        const reused = ra.steps.some((st) =>
          [st.a, st.b].some((s) => `${s.species}:${s.copyId}` === banned)
        );
        if (reused) {
          failures++;
          console.error(`FAIL fuzz ${round}: avoided copy ${banned} still used`);
        } else {
          validatePlan(`fuzz ${round} (avoid)`, ra, desired, target, copies, avoid);
        }
      }
    }
    if (failures > before) {
      fuzzFail++;
      console.error(
        `  copies=${JSON.stringify([...copies])} desired=${JSON.stringify(desired)} target=${target}`
      );
    }
  }
}
check(`fuzz: ${ROUNDS} rounds`, fuzzFail === 0, `${fuzzFail} failing rounds`);

console.log(failures === 0 ? "\nall trait-planner checks passed" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
