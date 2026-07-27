/* Trait-planner verification: run with `npx tsx scripts/verify-trait-planner.mts`
 *
 * Checks, per scenario and under a seeded fuzz:
 * 1. Plans execute: prep steps run from the box; every trait step's pairing
 *    really produces its child; bred parents appear as earlier children with
 *    the same trait load; missing partners are covered by prep.
 * 2. Trait bookkeeping: child trait bits are the union of the parents' (so
 *    shared named passives fill one slot), the final step lands on the
 *    target with every distinct desired trait, holder parents point at real
 *    input holders with their real trait bits and junk.
 * 3. Odds: pKeep matches the inheritance model recomputed independently here
 *    (exact keeper for intermediates, covering roll for the final child),
 *    with the pool diluted by the parents' deduped junk.
 * 4. Odds sanity: pKeep in (0,1], eggs and totals finite and >= 1 per step.
 * 5. Determinism: same inputs, same plan.
 */
import { childOf, childrenOf, N, PALS } from "../src/lib/data";
import { M, F, type GenderMask } from "../src/lib/planner";
import {
  distinctTraitKeys,
  planTraits,
  type TraitHolder,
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

const popcount = (m: number) => {
  let c = 0;
  while (m) {
    c += m & 1;
    m >>= 1;
  }
  return c;
};

/** Per-holder trait bits, mirroring the planner's assignment. */
function holderBitsOf(holders: readonly TraitHolder[]): number[] {
  const traitKeys = distinctTraitKeys(holders);
  const namedIndex = new Map<string, number>();
  traitKeys.forEach((k, i) => {
    if (k !== null) namedIndex.set(k, i);
  });
  let blankAt = 0;
  return holders.map((h) => {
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
}

/** A holder's junk after dedupe, minus its own wanted names. */
function normalJunk(h: TraitHolder): { names: string[]; nulls: number } {
  const own = new Set(h.traits.filter((t): t is string => t !== null));
  const names: string[] = [];
  let nulls = 0;
  for (const j of h.junk ?? []) {
    if (j === null) nulls++;
    else if (!own.has(j) && !names.includes(j)) names.push(j);
  }
  return { names, nulls };
}

function validatePlan(
  label: string,
  result: TraitPlan,
  holders: readonly TraitHolder[],
  target: number,
  owned: ReadonlyMap<number, GenderMask>,
  partnerJunk?: ReadonlyMap<number, readonly (string | null)[]>
): boolean {
  if (result.kind !== "plan") {
    failures++;
    console.error(`FAIL ${label} :: expected plan, got ${result.kind}`);
    return false;
  }
  const active = holders.filter((h) => h.traits.length > 0);
  const activeIdx = holders.map((h, i) => (h.traits.length > 0 ? i : -1)).filter((i) => i >= 0);
  const T = distinctTraitKeys(active).length;
  const bitsOf = holderBitsOf(active);
  const traitKeys = distinctTraitKeys(active);
  const boxAvail = new Uint8Array(N);
  for (const [i, m] of owned) boxAvail[i] = m;
  const avail = new Uint8Array(boxAvail);
  for (const h of active) avail[h.species] |= h.gender === "MALE" ? M : F;

  const err = (msg: string) => {
    failures++;
    console.error(`FAIL ${label} :: ${msg}`);
    return false;
  };

  // prep executes from the box + holders
  for (const st of result.prep) {
    if (!(avail[st.father] & M) || !(avail[st.mother] & F))
      return err(`prep step for ${PALS[st.child].name} not executable`);
    if (childOf(st.father, "MALE", st.mother, "FEMALE") !== st.child)
      return err(`prep step wrong child`);
    avail[st.child] = M | F;
  }

  // names wanted by a trait mask (junk lists must already be netted of them)
  const maskNames = (mask: number): Set<string> => {
    const s = new Set<string>();
    traitKeys.forEach((k, i) => {
      if (k !== null && mask & (1 << i)) s.add(k);
    });
    return s;
  };

  // the junk one parent is expected to bring into a pairing with this mask
  const expectedJunk = (side: TraitParent, mask: number): { names: string[]; nulls: number } => {
    if (side.kind === "holder") {
      const at = activeIdx.indexOf(side.holder ?? -1);
      const h = at >= 0 ? active[at] : undefined;
      if (!h) return { names: [], nulls: 0 };
      const nj = normalJunk(h);
      const wanted = maskNames(mask);
      return { names: nj.names.filter((n) => !wanted.has(n)), nulls: nj.nulls };
    }
    if (side.kind === "partner") {
      const list = partnerJunk?.get(side.species) ?? [];
      const names: string[] = [];
      let nulls = 0;
      const wanted = maskNames(mask);
      for (const j of list) {
        if (j === null) nulls++;
        else if (!wanted.has(j) && !names.includes(j)) names.push(j);
      }
      return { names, nulls };
    }
    return { names: [], nulls: 0 };
  };

  // trait steps: structural + trait + odds accounting
  const bred: { species: number; bits: number }[] = [];
  for (const [i, st] of result.steps.entries()) {
    for (const side of [st.a, st.b]) {
      if (side.traits !== popcount(side.traitBits))
        return err(`step ${i + 1}: parent traits ${side.traits} != bits ${side.traitBits}`);
      if (side.kind === "holder") {
        const at = activeIdx.indexOf(side.holder ?? -1);
        const h = at >= 0 ? active[at] : undefined;
        if (!h) return err(`step ${i + 1}: holder index ${side.holder} unknown`);
        if (h.species !== side.species || h.gender !== side.gender)
          return err(`step ${i + 1}: holder parent mismatches holder ${side.holder}`);
        if (bitsOf[at] !== side.traitBits)
          return err(`step ${i + 1}: holder bits ${side.traitBits}, input has ${bitsOf[at]}`);
        if ((side.traitBits | st.childTraitBits) !== st.childTraitBits)
          return err(`step ${i + 1}: holder traits outside the child's set`);
      } else if (side.kind === "bred") {
        const j = bred.findIndex((b) => b.species === side.species && b.bits === side.traitBits);
        if (j === -1)
          return err(`step ${i + 1}: bred parent ${PALS[side.species].name} not bred earlier`);
        if (side.junk.length > 0) return err(`step ${i + 1}: bred parent with junk`);
      } else {
        if (side.traitBits !== 0) return err(`step ${i + 1}: partner with traits`);
        const coveredByPrep = result.prep.some((p) => p.child === side.species);
        if (!side.owned && !coveredByPrep)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} neither owned nor in prep`);
        if (side.owned && boxAvail[side.species] === 0)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} marked owned but is not`);
      }
      // the junk the planner reports for this parent matches the inputs
      const want = expectedJunk(side, st.childTraitBits);
      const gotNames = side.junk.filter((j): j is string => j !== null);
      const gotNulls = side.junk.filter((j) => j === null).length;
      if (
        gotNulls !== want.nulls ||
        gotNames.length !== want.names.length ||
        gotNames.some((n) => !want.names.includes(n))
      )
        return err(
          `step ${i + 1}: ${side.kind} junk [${side.junk}] != expected [${[...want.names, ...Array<null>(want.nulls).fill(null)]}]`
        );
    }
    if (!childrenOf(st.a.species, st.b.species).some((r) => r.child === st.child))
      return err(`step ${i + 1}: pairing cannot produce ${PALS[st.child].name}`);
    if (st.childTraitBits !== (st.a.traitBits | st.b.traitBits))
      return err(
        `step ${i + 1}: trait bits ${st.childTraitBits} != ${st.a.traitBits} | ${st.b.traitBits}`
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
    const want = st.final ? pFinal(st.childTraits, J) : pExact(st.childTraits, J);
    if (Math.abs(st.pKeep - want) > 1e-9)
      return err(`step ${i + 1}: pKeep ${st.pKeep}, expected ${want} (D=${st.childTraits} J=${J})`);
    if (!(st.pKeep > 0 && st.pKeep <= 1)) return err(`step ${i + 1}: pKeep ${st.pKeep}`);
    if (!(st.eggs >= 1 && Number.isFinite(st.eggs))) return err(`step ${i + 1}: eggs ${st.eggs}`);
    if (st.final !== (i === result.steps.length - 1)) return err(`step ${i + 1}: final flag`);
    bred.push({ species: st.child, bits: st.childTraitBits });
  }
  const last = result.steps[result.steps.length - 1];
  if (!last) return err("no steps");
  if (last.child !== target) return err(`ends at ${PALS[last.child].name}, not the target`);
  if (last.childTraits !== T) return err(`target carries ${last.childTraits}/${T} traits`);
  if (result.traitKeys.length !== T) return err(`traitKeys ${result.traitKeys.length} != ${T}`);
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

{
  // holder is already the target
  const r = planTraits(
    [{ species: lamball, gender: "MALE", traits: ["Swift", null] }],
    lamball,
    new Map()
  );
  check("holder == target -> done", r.kind === "done");
  if (r.kind === "done") {
    check("done: knows only the male is on hand", r.pair.have === M);
  }
}

{
  // a junky holder that is already the target is still done (extras are fine
  // on the goal itself)
  const r = planTraits(
    [{ species: lamball, gender: "MALE", traits: ["Swift"], junk: ["Coward", null] }],
    lamball,
    new Map()
  );
  check("junky holder == target -> done", r.kind === "done");
}

{
  // one merge step: two holders of opposite gender, target their direct child
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: [null] },
    { species: chikipi, gender: "FEMALE", traits: [null] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("direct merge", r, holders, child, new Map()) && r.kind === "plan") {
    check("direct merge is one step", r.steps.length === 1);
    check("direct merge final odds are 60%", Math.abs(r.steps[0].pKeep - 0.6) < 1e-9);
  }
}

{
  // the same pairing with junk on one parent: the pool dilutes, odds drop to
  // the covering-roll probability for a 2-wanted, 1-junk pool
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: [null], junk: ["Coward"] },
    { species: chikipi, gender: "FEMALE", traits: [null] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("merge with junk", r, holders, child, new Map()) && r.kind === "plan") {
    check("junk merge is one step", r.steps.length === 1);
    check("junk merge counts the junk", r.steps[0].junk === 1);
    check("junk merge final odds are 40%", Math.abs(r.steps[0].pKeep - 0.4) < 1e-9);
  }
}

{
  // shared junk name on both parents fills ONE pool slot
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: [null], junk: ["Coward"] },
    { species: chikipi, gender: "FEMALE", traits: [null], junk: ["Coward"] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("shared junk dedupes", r, holders, child, new Map()) && r.kind === "plan") {
    check("shared junk: one junk slot", r.steps[0].junk === 1);
    check("shared junk: final odds are 40%", Math.abs(r.steps[0].pKeep - 0.4) < 1e-9);
  }
}

{
  // junk that IS a wanted skill on the other parent stops being junk: the
  // pool slot is desired, not dilution
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: ["Swift"] },
    { species: chikipi, gender: "FEMALE", traits: ["Runner"], junk: ["Swift"] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("junk matching a wanted name", r, holders, child, new Map()) && r.kind === "plan") {
    check("wanted-name junk nets out", r.steps[0].junk === 0);
    check("wanted-name junk: final odds are 60%", Math.abs(r.steps[0].pKeep - 0.6) < 1e-9);
  }
}

{
  // unnamed junk never dedupes: two nulls are two pool slots
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: [null], junk: [null] },
    { species: chikipi, gender: "FEMALE", traits: [null], junk: [null] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("unnamed junk stays distinct", r, holders, child, new Map()) && r.kind === "plan") {
    check("unnamed junk: two junk slots", r.steps[0].junk === 2);
    // D=2 J=2, pool 4: k=2: .3/C(4,2)=.05, k=3: .2*C(2,1)/C(4,3)=.1, k=4: .1
    check("unnamed junk: final odds are 25%", Math.abs(r.steps[0].pKeep - 0.25) < 1e-9);
  }
}

{
  // the same named passive on both parents fills ONE slot: guaranteed pass
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: ["Swift"] },
    { species: chikipi, gender: "FEMALE", traits: ["Swift"] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("shared named trait dedupes", r, holders, child, new Map()) && r.kind === "plan") {
    check("shared trait: one distinct trait", r.traitKeys.length === 1);
    check("shared trait: final odds are 100%", Math.abs(r.steps[0].pKeep - 1) < 1e-9);
  }
}

{
  // partial overlap: Swift + Runner + one unnamed = 3 distinct, not 4
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: ["Swift", "Runner"] },
    { species: chikipi, gender: "FEMALE", traits: ["Swift", null] },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("partial name overlap", r, holders, child, new Map()) && r.kind === "plan") {
    check("overlap: three distinct traits", r.traitKeys.length === 3);
    check("overlap: final odds are 30%", Math.abs(r.steps[0].pKeep - 0.3) < 1e-9);
  }
}

{
  // duplicate name on one pal collapses
  const keys = distinctTraitKeys([
    { species: lamball, gender: "MALE", traits: ["Swift", "Swift", null, null] },
  ]);
  check("same name twice on one pal is one trait", keys.length === 3);
}

{
  // same-gender holders, empty box: no female anywhere, nothing can breed
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: [null] },
    { species: chikipi, gender: "MALE", traits: [null] },
  ];
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const r = planTraits(holders, child, new Map());
  check("same-gender holders, empty box -> unreachable", r.kind === "unreachable");

  // a female filler unlocks a route
  const owned = new Map<number, GenderMask>([[cattiva, F as GenderMask]]);
  const r2 = planTraits(holders, child, owned);
  validatePlan("same-gender holders + female filler", r2, holders, child, owned);
}

{
  // trait budget: 5 distinct traits can't fit one pal
  const r = planTraits(
    [
      { species: lamball, gender: "MALE", traits: ["Swift", "Runner", "Lucky"] },
      { species: chikipi, gender: "FEMALE", traits: [null, null] },
    ],
    anubis,
    new Map()
  );
  check("5 distinct traits -> too-many-traits", r.kind === "too-many-traits" && r.total === 5);

  // ...but name overlap can bring the same slots back under the cap
  const r2 = planTraits(
    [
      { species: lamball, gender: "MALE", traits: ["Swift", "Runner", "Lucky"] },
      { species: chikipi, gender: "FEMALE", traits: ["Swift", "Runner"] },
    ],
    childOf(lamball, "MALE", chikipi, "FEMALE")!,
    new Map()
  );
  check("overlapping names fit the cap", r2.kind === "plan");
}

{
  // self-only target that no holder is: traits can never funnel in
  const holders: TraitHolder[] = [{ species: lamball, gender: "MALE", traits: [null] }];
  const owned = new Map<number, GenderMask>(
    [lamball, chikipi, cattiva, anubis].map((i) => [i, (M | F) as GenderMask])
  );
  const r = planTraits(holders, jetragon, owned);
  check("self-only target -> unreachable", r.kind === "unreachable" && r.selfOnly);

  // even a jetragon holder can't absorb another pal's traits
  const r2 = planTraits(
    [
      { species: jetragon, gender: "MALE", traits: [null] },
      { species: lamball, gender: "FEMALE", traits: [null] },
    ],
    jetragon,
    owned
  );
  check("merging into a self-only target -> unreachable", r2.kind === "unreachable");
}

{
  // longer route: single holder far from target, rich box
  const holders: TraitHolder[] = [{ species: chikipi, gender: "FEMALE", traits: [null, null] }];
  const owned = new Map<number, GenderMask>();
  for (let i = 0; i < N; i += 7) owned.set(i, (M | F) as GenderMask);
  const r = planTraits(holders, anubis, owned);
  validatePlan("carry two traits to Anubis", r, holders, anubis, owned);
}

{
  // junk pays once: a junky holder's dilution hits its first pairing, then
  // every downstream step breeds from clean keepers
  const holders: TraitHolder[] = [
    { species: chikipi, gender: "FEMALE", traits: [null, null], junk: ["Coward"] },
  ];
  const owned = new Map<number, GenderMask>();
  for (let i = 0; i < N; i += 7) owned.set(i, (M | F) as GenderMask);
  const r = planTraits(holders, anubis, owned);
  if (validatePlan("junky holder to Anubis", r, holders, anubis, owned) && r.kind === "plan") {
    const holderSteps = r.steps.filter((s) => s.a.kind === "holder" || s.b.kind === "holder");
    check(
      "junk taxes only the holder's pairings",
      r.steps.every((s) => {
        const touchesHolder = s.a.kind === "holder" || s.b.kind === "holder";
        return touchesHolder ? s.junk === 1 : s.junk === 0;
      }),
      `junk per step: ${r.steps.map((s) => s.junk).join(",")}`
    );
    check("junky holder appears at least once", holderSteps.length >= 1);
  }
}

{
  // partner junk: annotating the plain partner dilutes that pairing
  const child = childOf(lamball, "MALE", cattiva, "FEMALE")!;
  const holders: TraitHolder[] = [{ species: lamball, gender: "MALE", traits: ["Swift"] }];
  const owned = new Map<number, GenderMask>([[cattiva, F as GenderMask]]);
  const clean = planTraits(holders, child, owned);
  const annotated = planTraits(holders, child, owned, new Map([[cattiva, ["Brave"]]]));
  if (
    validatePlan("clean partner baseline", clean, holders, child, owned) &&
    validatePlan(
      "annotated partner",
      annotated,
      holders,
      child,
      owned,
      new Map([[cattiva, ["Brave"]]])
    ) &&
    clean.kind === "plan" &&
    annotated.kind === "plan"
  ) {
    check("clean partner: guaranteed pass", Math.abs(clean.steps[0].pKeep - 1) < 1e-9);
    const st = annotated.steps[annotated.steps.length - 1];
    check(
      "annotated partner: junk counted when the partner is used",
      st.junk === (st.a.kind === "partner" || st.b.kind === "partner" ? 1 : 0)
    );
    check("annotated partner: total no better than clean", annotated.totalEggs >= clean.totalEggs);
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

const NAME_POOL = ["Swift", "Runner", "Lucky", "Brave", "Artisan"];
const JUNK_POOL = ["Coward", "Clumsy", "Slacker", "Brave"];
let fuzzFail = 0;
const ROUNDS = 40;
for (let round = 0; round < ROUNDS; round++) {
  const rnd = mulberry32(0xbeef + round);
  const owned = new Map<number, GenderMask>();
  const boxSize = 1 + Math.floor(rnd() * 12);
  for (let i = 0; i < boxSize; i++) {
    const s = Math.floor(rnd() * N);
    owned.set(s, ((1 + Math.floor(rnd() * 3)) & (M | F)) as GenderMask);
  }
  const nHolders = 1 + Math.floor(rnd() * 3);
  const holders: TraitHolder[] = [];
  const usedNames = new Set<string>();
  let budget = 4; // distinct-trait budget; reusing a name is free
  for (let i = 0; i < nHolders; i++) {
    const slots = 1 + Math.floor(rnd() * 2);
    const traits: (string | null)[] = [];
    for (let j = 0; j < slots; j++) {
      if (rnd() < 0.4 && usedNames.size > 0 && rnd() < 0.5) {
        traits.push([...usedNames][Math.floor(rnd() * usedNames.size)]);
      } else if (budget > 0) {
        if (rnd() < 0.5) {
          traits.push(null);
          budget--;
        } else {
          const name = NAME_POOL[Math.floor(rnd() * NAME_POOL.length)];
          if (!usedNames.has(name)) budget--;
          usedNames.add(name);
          traits.push(name);
        }
      }
    }
    const junk: (string | null)[] = [];
    const junkSlots = Math.floor(rnd() * 3); // 0..2
    for (let j = 0; j < junkSlots && traits.length + junk.length < 4; j++)
      junk.push(rnd() < 0.3 ? null : JUNK_POOL[Math.floor(rnd() * JUNK_POOL.length)]);
    if (traits.length > 0)
      holders.push({
        species: Math.floor(rnd() * N),
        gender: rnd() < 0.5 ? "MALE" : "FEMALE",
        traits,
        junk,
      });
  }
  if (holders.length === 0) continue;
  let partnerJunk: Map<number, (string | null)[]> | undefined;
  if (rnd() < 0.3 && owned.size > 0) {
    const species = [...owned.keys()][Math.floor(rnd() * owned.size)];
    partnerJunk = new Map([[species, [JUNK_POOL[Math.floor(rnd() * JUNK_POOL.length)]]]]);
  }
  const target = Math.floor(rnd() * N);
  const r = planTraits(holders, target, owned, partnerJunk);
  const r2 = planTraits(holders, target, owned, partnerJunk);
  if (JSON.stringify(r) !== JSON.stringify(r2)) {
    fuzzFail++;
    console.error(`FAIL fuzz ${round}: nondeterministic`);
    continue;
  }
  if (r.kind === "plan") {
    const before = failures;
    validatePlan(`fuzz ${round}`, r, holders, target, owned, partnerJunk);
    if (failures > before) {
      fuzzFail++;
      console.error(
        `  box=${JSON.stringify([...owned])} holders=${JSON.stringify(holders)} target=${target} partnerJunk=${JSON.stringify(partnerJunk ? [...partnerJunk] : null)}`
      );
    }
  }
}
check(`fuzz: ${ROUNDS} rounds`, fuzzFail === 0, `${fuzzFail} failing rounds`);

console.log(failures === 0 ? "\nall trait-planner checks passed" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
