/* Trait-planner verification: run with `npx tsx scripts/verify-trait-planner.mts`
 *
 * Checks, per scenario and under a seeded fuzz:
 * 1. Plans execute: prep steps run from the box; every trait step's pairing
 *    really produces its child; bred parents appear as earlier children with
 *    the same trait load; missing partners are covered by prep.
 * 2. Trait bookkeeping: child trait bits are the union of the parents' (so
 *    shared named passives fill one slot), the final step lands on the
 *    target with every distinct desired trait, and pKeep matches the
 *    inheritance table for the pool size.
 * 3. Odds sanity: pKeep in (0,1], eggs and totals finite and >= 1 egg per step.
 * 4. Determinism: same inputs, same plan.
 */
import { childOf, childrenOf, N, PALS } from "../src/lib/data";
import { M, F, type GenderMask } from "../src/lib/planner";
import {
  distinctTraitKeys,
  planTraits,
  type TraitHolder,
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

const INHERIT_ALL = [0, 1, 0.6, 0.3, 0.1];
const popcount = (m: number) => {
  let c = 0;
  while (m) {
    c += m & 1;
    m >>= 1;
  }
  return c;
};

function validatePlan(
  label: string,
  result: TraitPlan,
  holders: readonly TraitHolder[],
  target: number,
  owned: ReadonlyMap<number, GenderMask>
): boolean {
  if (result.kind !== "plan") {
    failures++;
    console.error(`FAIL ${label} :: expected plan, got ${result.kind}`);
    return false;
  }
  const T = distinctTraitKeys(holders).length;
  const avail = new Uint8Array(N);
  for (const [i, m] of owned) avail[i] = m;
  for (const h of holders) avail[h.species] |= h.gender === "MALE" ? M : F;

  // prep executes from the box + holders
  for (const st of result.prep) {
    if (!(avail[st.father] & M) || !(avail[st.mother] & F)) {
      failures++;
      console.error(`FAIL ${label} :: prep step for ${PALS[st.child].name} not executable`);
      return false;
    }
    if (childOf(st.father, "MALE", st.mother, "FEMALE") !== st.child) {
      failures++;
      console.error(`FAIL ${label} :: prep step wrong child`);
      return false;
    }
    avail[st.child] = M | F;
  }

  // trait steps: structural + trait accounting
  const bred: { species: number; bits: number }[] = [];
  const err = (msg: string) => {
    failures++;
    console.error(`FAIL ${label} :: ${msg}`);
    return false;
  };
  for (const [i, st] of result.steps.entries()) {
    for (const side of [st.a, st.b]) {
      if (side.traits !== popcount(side.traitBits))
        return err(`step ${i + 1}: parent traits ${side.traits} != bits ${side.traitBits}`);
      if (side.kind === "holder") {
        const h = holders.find(
          (x) =>
            x.species === side.species &&
            x.gender === side.gender &&
            distinctTraitKeys([x]).length === side.traits
        );
        if (!h) return err(`step ${i + 1}: holder parent ${PALS[side.species].name} unknown`);
      } else if (side.kind === "bred") {
        const j = bred.findIndex((b) => b.species === side.species && b.bits === side.traitBits);
        if (j === -1)
          return err(`step ${i + 1}: bred parent ${PALS[side.species].name} not bred earlier`);
      } else {
        if (side.traitBits !== 0) return err(`step ${i + 1}: partner with traits`);
        const coveredByPrep = result.prep.some((p) => p.child === side.species);
        if (!side.owned && !coveredByPrep)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} neither owned nor in prep`);
        if (side.owned && avail[side.species] === 0)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} marked owned but is not`);
      }
    }
    if (!childrenOf(st.a.species, st.b.species).some((r) => r.child === st.child))
      return err(`step ${i + 1}: pairing cannot produce ${PALS[st.child].name}`);
    if (st.childTraitBits !== (st.a.traitBits | st.b.traitBits))
      return err(
        `step ${i + 1}: trait bits ${st.childTraitBits} != ${st.a.traitBits} | ${st.b.traitBits}`
      );
    if (st.childTraits !== popcount(st.childTraitBits))
      return err(`step ${i + 1}: trait count ${st.childTraits} != bits ${st.childTraitBits}`);
    const want = st.final
      ? INHERIT_ALL[st.childTraits]
      : 0.4 * INHERIT_ALL[st.childTraits];
    if (Math.abs(st.pKeep - want) > 1e-9)
      return err(`step ${i + 1}: pKeep ${st.pKeep}, expected ${want}`);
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
    if (traits.length > 0)
      holders.push({
        species: Math.floor(rnd() * N),
        gender: rnd() < 0.5 ? "MALE" : "FEMALE",
        traits,
      });
  }
  if (holders.length === 0) continue;
  const target = Math.floor(rnd() * N);
  const r = planTraits(holders, target, owned);
  const r2 = planTraits(holders, target, owned);
  if (JSON.stringify(r) !== JSON.stringify(r2)) {
    fuzzFail++;
    console.error(`FAIL fuzz ${round}: nondeterministic`);
    continue;
  }
  if (r.kind === "plan") {
    const before = failures;
    validatePlan(`fuzz ${round}`, r, holders, target, owned);
    if (failures > before) {
      fuzzFail++;
      console.error(
        `  box=${JSON.stringify([...owned])} holders=${JSON.stringify(holders)} target=${target}`
      );
    }
  }
}
check(`fuzz: ${ROUNDS} rounds`, fuzzFail === 0, `${fuzzFail} failing rounds`);

console.log(failures === 0 ? "\nall trait-planner checks passed" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
