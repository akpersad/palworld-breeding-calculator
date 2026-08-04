/* Engine verification: run with `npx tsx scripts/verify-engine.mts` */
import { PALS, childOf, childrenOf, parentsOf } from "../src/lib/data";
import { planFor, pairStatus, M, F, type GenderMask } from "../src/lib/planner";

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
const name = (i: number) => PALS[i].name;

// 1. Known 1.0 combos
check("Penking + Bushi = Sibelyx", name(childOf(idx("Penking"), "MALE", idx("Bushi"), "FEMALE")!) === "Sibelyx");
check("Jetragon self-breeds true", name(childOf(idx("Jetragon"), "MALE", idx("Jetragon"), "FEMALE")!) === "Jetragon");
check("same-gender pair rejected", childOf(idx("Lamball"), "MALE", idx("Cattiva"), "MALE") === null);

// 2. Gendered exception
const katress = idx("Katress");
const wixen = idx("Wixen");
check("F Katress + M Wixen = Katress Ignis", name(childOf(katress, "FEMALE", wixen, "MALE")!) === "Katress Ignis");
check("M Katress + F Wixen = Wixen Noct", name(childOf(katress, "MALE", wixen, "FEMALE")!) === "Wixen Noct");
check("childrenOf(Katress, Wixen) has both", childrenOf(katress, wixen).length === 2);

// 3. Reverse index consistency: every parentsOf pair reproduces the target
let reverseOk = true;
const anubis = idx("Anubis");
for (const pair of parentsOf(anubis)) {
  const child = pair.requires
    ? childOf(pair.requires.a, pair.requires.aGender, pair.requires.b, pair.requires.bGender)
    : childOf(pair.a, "MALE", pair.b, "FEMALE");
  if (child !== anubis) reverseOk = false;
}
check(`parentsOf(Anubis) all valid (${parentsOf(anubis).length} pairs)`, reverseOk);

// 4. pairStatus gender logic
const owned = new Map<number, GenderMask>([
  [idx("Penking"), M as GenderMask], // male only
  [idx("Bushi"), M as GenderMask], // male only -> mismatch
]);
check("two males = gender-mismatch", pairStatus(idx("Penking"), idx("Bushi"), owned) === "gender-mismatch");
owned.set(idx("Bushi"), F as GenderMask);
check("male + female = ready", pairStatus(idx("Penking"), idx("Bushi"), owned) === "ready");

// 5. Planner: plan must be executable step by step
const box = new Map<number, GenderMask>([
  [idx("Penking"), M as GenderMask],
  [idx("Bushi"), F as GenderMask],
  [idx("Tanzee"), 3 as GenderMask],
  [idx("Eikthyrdeer"), M as GenderMask],
]);
const target = idx("Anubis");
const plan = planFor(target, box);
if (!plan) {
  console.log("note: Anubis unreachable from sample box (may be correct in 1.0)");
} else {
  const avail = new Map<number, number>(box);
  let valid = true;
  for (const step of plan.steps) {
    const fMask = avail.get(step.father) ?? 0;
    const mMask = avail.get(step.mother) ?? 0;
    if (!(fMask & M) || !(mMask & F)) valid = false;
    const child = childOf(step.father, "MALE", step.mother, "FEMALE");
    if (child !== step.child) valid = false;
    avail.set(step.child, 3);
  }
  check(
    `plan for Anubis executes (${plan.steps.length} steps: ${plan.steps
      .map((s) => `${name(s.father)}♂×${name(s.mother)}♀→${name(s.child)}`)
      .join(", ")})`,
    valid && (avail.get(target) ?? 0) !== 0
  );
}

// 6. Planner refuses the impossible: Jetragon without owning one
check("Jetragon unreachable without one", planFor(idx("Jetragon"), box) === null);

// 7. Gender-blocked box: male-only same species pair reaches nothing
const maleOnly = new Map<number, GenderMask>([
  [idx("Lamball"), M as GenderMask],
  [idx("Cattiva"), M as GenderMask],
]);
check("all-male box plans nothing", planFor(idx("Chikipi"), maleOnly) === null);

// 8. Gendered exception respected by planner: own M Katress + F Wixen only
const kwBox = new Map<number, GenderMask>([
  [katress, M as GenderMask],
  [wixen, F as GenderMask],
]);
const noct = planFor(idx("Wixen Noct"), kwBox);
const ignis = planFor(idx("Katress Ignis"), kwBox);
check("M Katress + F Wixen reaches Wixen Noct directly", noct !== null && noct.steps.length === 1);
check(
  "…and reaches Katress Ignis only via a longer chain (or not at all)",
  ignis === null || ignis.steps.length > 1
);

// 9. Panthalus (KingWhale) is fully excluded from breeding (data audit
// 2026-08-04: the game flags it IgnoreCombi=1; PalCalc's generator ignored
// that, so the exclusion happens in build-data.mjs). Roster/dex presence must
// be untouched.
const panthalus = PALS.find((p) => p.internal === "KingWhale");
if (!panthalus) throw new Error("Panthalus missing from roster");
check("Panthalus keeps its dex entry", panthalus.dex === 203 && panthalus.name === "Panthalus");
check("Panthalus is flagged nobreed", panthalus.nobreed === true);
check(
  "Panthalus is never a parent",
  PALS.every((q) => childrenOf(panthalus.idx, q.idx).length === 0) &&
    childOf(panthalus.idx, "MALE", idx("Lamball"), "FEMALE") === null &&
    childOf(panthalus.idx, "MALE", panthalus.idx, "FEMALE") === null
);
check("Panthalus has no parent pairs", parentsOf(panthalus.idx).length === 0);
{
  let asChild = false;
  outer: for (let j = 0; j < PALS.length; j++) {
    for (let i = 0; i <= j; i++) {
      for (const r of childrenOf(i, j)) {
        if (r.child === panthalus.idx) {
          asChild = true;
          break outer;
        }
      }
    }
  }
  check("Panthalus is never a child of any pair", !asChild);
}
check(
  "planner never plans toward Panthalus",
  planFor(panthalus.idx, new Map<number, GenderMask>([[idx("Lamball"), 3 as GenderMask]])) === null
);

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
