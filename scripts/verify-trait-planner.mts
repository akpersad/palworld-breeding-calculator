/* Trait-planner verification: run with `npx tsx scripts/verify-trait-planner.mts`
 *
 * Checks, per scenario and under a seeded fuzz:
 * 1. Plans execute: prep steps run from the box; every trait step's pairing
 *    really produces its child; bred parents appear as earlier children with
 *    the same trait load; missing partners are covered by prep.
 * 2. Trait bookkeeping: child trait counts are the sum of the parents',
 *    the final step lands on the target with every desired trait.
 * 3. Odds sanity: pKeep in (0,1], eggs and totals finite and >= 1 egg per step.
 * 4. Determinism: same inputs, same plan.
 */
import { childOf, childrenOf, N, PALS } from "../src/lib/data";
import { M, F, type GenderMask } from "../src/lib/planner";
import { planTraits, type TraitHolder, type TraitPlan } from "../src/lib/trait-planner";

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
  const totalTraits = holders.reduce((s, h) => s + h.traits, 0);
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
  const bred: { species: number; traits: number }[] = [];
  const holdersLeft = holders.map((h) => ({ ...h, used: false }));
  const err = (msg: string) => {
    failures++;
    console.error(`FAIL ${label} :: ${msg}`);
    return false;
  };
  for (const [i, st] of result.steps.entries()) {
    for (const side of [st.a, st.b]) {
      if (side.kind === "holder") {
        const h = holdersLeft.find(
          (x) => x.species === side.species && x.gender === side.gender && x.traits === side.traits
        );
        if (!h) return err(`step ${i + 1}: holder parent ${PALS[side.species].name} unknown`);
      } else if (side.kind === "bred") {
        const j = bred.findIndex((b) => b.species === side.species && b.traits === side.traits);
        if (j === -1)
          return err(`step ${i + 1}: bred parent ${PALS[side.species].name} not bred earlier`);
      } else {
        if (side.traits !== 0) return err(`step ${i + 1}: partner with traits`);
        const coveredByPrep = result.prep.some((p) => p.child === side.species);
        if (!side.owned && !coveredByPrep)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} neither owned nor in prep`);
        if (side.owned && avail[side.species] === 0)
          return err(`step ${i + 1}: partner ${PALS[side.species].name} marked owned but is not`);
      }
    }
    if (!childrenOf(st.a.species, st.b.species).some((r) => r.child === st.child))
      return err(`step ${i + 1}: pairing cannot produce ${PALS[st.child].name}`);
    if (st.childTraits !== st.a.traits + st.b.traits)
      return err(`step ${i + 1}: trait count ${st.childTraits} != ${st.a.traits} + ${st.b.traits}`);
    if (!(st.pKeep > 0 && st.pKeep <= 1)) return err(`step ${i + 1}: pKeep ${st.pKeep}`);
    if (!(st.eggs >= 1 && Number.isFinite(st.eggs))) return err(`step ${i + 1}: eggs ${st.eggs}`);
    if (st.final !== (i === result.steps.length - 1)) return err(`step ${i + 1}: final flag`);
    bred.push({ species: st.child, traits: st.childTraits });
  }
  const last = result.steps[result.steps.length - 1];
  if (!last) return err("no steps");
  if (last.child !== target) return err(`ends at ${PALS[last.child].name}, not the target`);
  if (last.childTraits !== totalTraits)
    return err(`target carries ${last.childTraits}/${totalTraits} traits`);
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
  const r = planTraits([{ species: lamball, gender: "MALE", traits: 2 }], lamball, new Map());
  check("holder == target -> done", r.kind === "done");
  if (r.kind === "done") {
    check("done: knows only the male is on hand", r.pair.have === M);
  }
}

{
  // one merge step: two holders of opposite gender, target their direct child
  const child = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: 1 },
    { species: chikipi, gender: "FEMALE", traits: 1 },
  ];
  const r = planTraits(holders, child, new Map());
  if (validatePlan("direct merge", r, holders, child, new Map()) && r.kind === "plan") {
    check("direct merge is one step", r.steps.length === 1);
    check("direct merge final odds are 60%", Math.abs(r.steps[0].pKeep - 0.6) < 1e-9);
  }
}

{
  // same-gender holders, empty box: no female anywhere, nothing can breed
  const holders: TraitHolder[] = [
    { species: lamball, gender: "MALE", traits: 1 },
    { species: chikipi, gender: "MALE", traits: 1 },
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
  // trait budget
  const r = planTraits(
    [
      { species: lamball, gender: "MALE", traits: 3 },
      { species: chikipi, gender: "FEMALE", traits: 2 },
    ],
    anubis,
    new Map()
  );
  check("5 traits -> too-many-traits", r.kind === "too-many-traits");
}

{
  // self-only target that no holder is: traits can never funnel in
  const holders: TraitHolder[] = [{ species: lamball, gender: "MALE", traits: 1 }];
  const owned = new Map<number, GenderMask>(
    [lamball, chikipi, cattiva, anubis].map((i) => [i, (M | F) as GenderMask])
  );
  const r = planTraits(holders, jetragon, owned);
  check("self-only target -> unreachable", r.kind === "unreachable" && r.selfOnly);

  // even a jetragon holder can't absorb another pal's traits
  const r2 = planTraits(
    [
      { species: jetragon, gender: "MALE", traits: 1 },
      { species: lamball, gender: "FEMALE", traits: 1 },
    ],
    jetragon,
    owned
  );
  check("merging into a self-only target -> unreachable", r2.kind === "unreachable");
}

{
  // longer route: single holder far from target, rich box
  const holders: TraitHolder[] = [{ species: chikipi, gender: "FEMALE", traits: 2 }];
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
  let budget = 4;
  for (let i = 0; i < nHolders && budget > 0; i++) {
    const t = 1 + Math.floor(rnd() * Math.min(2, budget));
    budget -= t;
    holders.push({
      species: Math.floor(rnd() * N),
      gender: rnd() < 0.5 ? "MALE" : "FEMALE",
      traits: t,
    });
  }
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
