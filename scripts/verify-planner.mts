/*
 * Planner fuzz verification: run with `npx tsx scripts/verify-planner.mts`
 *
 * 1. Validity: every produced plan (all modes) executes step by step.
 * 2. Steps mode: never longer than the old wave-BFS planner.
 * 3. Generations mode: (depth, steps) never worse than the old planner.
 * 4. Rarity mode: respects the step budget, never gains less than the
 *    fewest-steps plan.
 * 5. Monotonicity via the plan-cache flow: adding a pal never makes the
 *    reported plan worse for the mode's objective (steps and generations
 *    modes tie-break on expected eggs, mirroring plan-cache.ts).
 * 6. reviveSteps rejects plans that no longer execute.
 * 7. Egg pricing: planEggs covers every step with finite estimates >= 1,
 *    and per-step needs match an independent recount of downstream demand.
 */
import { childOf, N, PALS } from "../src/lib/data";
import {
  makePlanner,
  planDepth,
  planEggs,
  planEggTotal,
  planFor,
  planGain,
  reviveSteps,
  M,
  F,
  type GenderMask,
  type Plan,
  type PlanMode,
  type PlanStep,
  type RawStep,
} from "../src/lib/planner";

// ---------------------------------------------------------------------------
// Reference: the wave-BFS planner this branch replaces (gender-aware
// ownership flags so planDepth reads it correctly; the algorithm is verbatim).
function planForOld(target: number, owned: ReadonlyMap<number, GenderMask>): Plan | null {
  const avail = new Uint8Array(N);
  for (const [idx, mask] of owned) avail[idx] = mask;
  if (avail[target]) return { steps: [], target };
  const producedBy = new Map<number, PlanStep>();
  const ownedHas = (idx: number, gender: number) => ((owned.get(idx) ?? 0) & gender) !== 0;
  let frontierHit = false;
  for (let wave = 0; wave < N && !frontierHit; wave++) {
    const species: number[] = [];
    for (let i = 0; i < N; i++) if (avail[i]) species.push(i);
    const additions: { idx: number; step: PlanStep }[] = [];
    for (let x = 0; x < species.length; x++) {
      for (let y = x; y < species.length; y++) {
        const i = species[x];
        const j = species[y];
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
              fatherOwned: ownedHas(father, M),
              motherOwned: ownedHas(mother, F),
            },
          });
          break;
        }
      }
    }
    if (additions.length === 0) break;
    for (const { idx, step } of additions) {
      if (!producedBy.has(idx)) producedBy.set(idx, step);
      avail[idx] = 3;
      if (idx === target) frontierHit = true;
    }
  }
  if (!frontierHit) return null;
  const steps: PlanStep[] = [];
  const included = new Set<number>();
  const visit = (idx: number, gender: number) => {
    if (ownedHas(idx, gender)) return;
    if (included.has(idx)) return;
    const step = producedBy.get(idx);
    if (!step) return;
    included.add(idx);
    visit(step.father, M);
    visit(step.mother, F);
    steps.push(step);
  };
  visit(target, M | F);
  return { steps, target };
}

// ---------------------------------------------------------------------------
// Seeded RNG so failures reproduce.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBox(rand: () => number): Map<number, GenderMask> {
  const box = new Map<number, GenderMask>();
  const count = 2 + Math.floor(rand() * 14);
  while (box.size < count) {
    const idx = Math.floor(rand() * N);
    const mask = (1 + Math.floor(rand() * 3)) as GenderMask;
    box.set(idx, mask);
  }
  return box;
}

/** Simulate the plan from the box; returns an error string or null when ok. */
function planError(
  plan: Plan,
  owned: ReadonlyMap<number, GenderMask>,
  target: number
): string | null {
  const avail = new Map<number, number>(owned);
  const bred = new Set<number>();
  for (const step of plan.steps) {
    if (bred.has(step.child)) return `species ${step.child} bred twice`;
    if (!((avail.get(step.father) ?? 0) & M)) return `no male ${PALS[step.father].name} available`;
    if (!((avail.get(step.mother) ?? 0) & F)) return `no female ${PALS[step.mother].name} available`;
    if (childOf(step.father, "MALE", step.mother, "FEMALE") !== step.child)
      return `pair does not produce ${PALS[step.child].name}`;
    if (step.fatherOwned !== (((owned.get(step.father) ?? 0) & M) !== 0))
      return `fatherOwned flag wrong on ${PALS[step.child].name}`;
    if (step.motherOwned !== (((owned.get(step.mother) ?? 0) & F) !== 0))
      return `motherOwned flag wrong on ${PALS[step.child].name}`;
    bred.add(step.child);
    avail.set(step.child, 3);
  }
  if (!(avail.get(target) ?? 0)) return "target not reached";
  return null;
}

let failures = 0;
function fail(label: string, detail: string) {
  failures++;
  console.error(`FAIL ${label} :: ${detail}`);
}

const describeBox = (box: Map<number, GenderMask>) =>
  [...box].map(([i, m]) => `${PALS[i].name}:${m}`).join(", ");

const rarityBudget = (minSteps: number) => Math.max(minSteps + 1, Math.ceil(minSteps * 1.5));

// ---------------------------------------------------------------------------
// 1-4: per-mode validity and objective guarantees
const rand = mulberry32(1337);
let plans = 0;
let shorter = 0;
let equal = 0;
let newOnly = 0;
let totalOld = 0;
let totalNew = 0;
let enriched = 0;
for (let trial = 0; trial < 16; trial++) {
  const box = randomBox(rand);
  const bySteps = makePlanner(box, "steps");
  const byGens = makePlanner(box, "generations");
  const byRarity = makePlanner(box, "rarity");
  for (let t = 0; t < N; t++) {
    const stepsPlan = bySteps(t);
    const gensPlan = byGens(t);
    const rarityPlan = byRarity(t);
    const old = planForOld(t, box);

    for (const [label, plan] of [
      ["steps", stepsPlan],
      ["generations", gensPlan],
      ["rarity", rarityPlan],
    ] as const) {
      if (old && !plan) {
        fail("reachability", `${label}: old reaches ${PALS[t].name}, new does not; box: ${describeBox(box)}`);
        continue;
      }
      if (!plan) continue;
      const err = planError(plan, box, t);
      if (err) fail("validity", `${label} ${PALS[t].name}: ${err}; box: ${describeBox(box)}`);
      else if (plan.steps.length > 0) {
        // 7: egg pricing sanity + independent recount of downstream needs
        const se = planEggs(plan.steps, t);
        if (se.length !== plan.steps.length)
          fail("eggs", `${label} ${PALS[t].name}: ${se.length} entries for ${plan.steps.length} steps`);
        const want = new Map<number, number>();
        for (const st of plan.steps) {
          if (!st.fatherOwned) want.set(st.father, (want.get(st.father) ?? 0) | M);
          if (!st.motherOwned) want.set(st.mother, (want.get(st.mother) ?? 0) | F);
        }
        se.forEach((s, i) => {
          const step = plan.steps[i];
          const need = want.get(step.child) ?? 0;
          if (s.needs !== need)
            fail("eggs", `${label} ${PALS[t].name}: step ${i} needs ${s.needs}, recount ${need}`);
          const p = PALS[step.child].male;
          const expect =
            need === M
              ? 1 / p
              : need === F
                ? 1 / (1 - p)
                : need === (M | F)
                  ? 1 / p + 1 / (1 - p) - 1
                  : 1;
          if (!(Number.isFinite(s.eggs) && s.eggs >= 1) || Math.abs(s.eggs - expect) > 1e-9)
            fail("eggs", `${label} ${PALS[t].name}: step ${i} eggs ${s.eggs}, expected ${expect}`);
        });
      }
    }
    if (!stepsPlan || !gensPlan || !rarityPlan || stepsPlan.steps.length === 0) continue;
    plans++;

    // generations mode: (depth, steps) never worse than the old min-depth planner
    if (old) {
      const dNew = planDepth(gensPlan.steps);
      const dOld = planDepth(old.steps);
      if (dNew > dOld || (dNew === dOld && gensPlan.steps.length > old.steps.length))
        fail(
          "generations",
          `${PALS[t].name}: (${dNew}, ${gensPlan.steps.length}) vs old (${dOld}, ${old.steps.length}); box: ${describeBox(box)}`
        );
    }

    // rarity mode: budget respected, gain never below the fewest-steps plan
    const budget = rarityBudget(stepsPlan.steps.length);
    if (rarityPlan.steps.length > budget)
      fail(
        "rarity-budget",
        `${PALS[t].name}: ${rarityPlan.steps.length} steps > budget ${budget}; box: ${describeBox(box)}`
      );
    const gRarity = planGain(rarityPlan.steps, box, t);
    const gSteps = planGain(stepsPlan.steps, box, t);
    if (gRarity < gSteps)
      fail(
        "rarity-gain",
        `${PALS[t].name}: gain ${gRarity} < steps-mode gain ${gSteps}; box: ${describeBox(box)}`
      );
    if (gRarity > gSteps) enriched++;

    if (!old) {
      newOnly++;
      continue;
    }
    totalOld += old.steps.length;
    totalNew += stepsPlan.steps.length;
    if (stepsPlan.steps.length < old.steps.length) shorter++;
    else if (stepsPlan.steps.length === old.steps.length) equal++;
    else
      fail(
        "regression",
        `${PALS[t].name}: new ${stepsPlan.steps.length} > old ${old.steps.length}; box: ${describeBox(box)}`
      );
  }
}
console.log(
  `modes: ${plans} targets checked; steps vs old: ${shorter} shorter, ${equal} equal, ${newOnly} newly reachable`
);
console.log(
  `average steps: old ${(totalOld / (plans - newOnly)).toFixed(2)} -> new ${(totalNew / (plans - newOnly)).toFixed(2)}; rarity route beat steps-mode gain on ${enriched} targets`
);

// ---------------------------------------------------------------------------
// 5: monotonicity through the plan-cache flow: adding a pal never makes the
// reported plan worse for the mode's objective (mirrors plan-cache.ts).
const rand2 = mulberry32(42);
const MODES: PlanMode[] = ["steps", "generations", "rarity"];
let comparisons = 0;
let rawDrift = 0;
for (let trial = 0; trial < 80; trial++) {
  const box = randomBox(rand2);
  const cache = new Map<string, RawStep[]>();

  const remembersBetter = (
    mode: PlanMode,
    revived: PlanStep[],
    fresh: PlanStep[],
    owned: ReadonlyMap<number, GenderMask>,
    t: number
  ): boolean => {
    const eggsBetter = () => planEggTotal(revived, t) < planEggTotal(fresh, t);
    if (mode === "steps")
      return revived.length < fresh.length || (revived.length === fresh.length && eggsBetter());
    if (mode === "generations") {
      const da = planDepth(revived);
      const db = planDepth(fresh);
      return (
        da < db ||
        (da === db && (revived.length < fresh.length || (revived.length === fresh.length && eggsBetter())))
      );
    }
    const ga = planGain(revived, owned, t);
    const gb = planGain(fresh, owned, t);
    return ga >= gb && revived.length <= fresh.length && (ga > gb || revived.length < fresh.length);
  };

  const planWithCache = (
    planner: (t: number) => Plan | null,
    mode: PlanMode,
    t: number,
    owned: ReadonlyMap<number, GenderMask>
  ) => {
    const fresh = planner(t);
    if (fresh && fresh.steps.length === 0) return { plan: fresh, fresh };
    const key = `${mode}:${t}`;
    const raw = cache.get(key);
    const revived = raw ? reviveSteps(raw, owned, t) : null;
    const plan =
      revived && (!fresh || remembersBetter(mode, revived, fresh.steps, owned, t))
        ? { steps: revived, target: t }
        : fresh;
    if (plan) cache.set(key, plan.steps.map(({ father, mother, child }) => ({ father, mother, child })));
    else cache.delete(key);
    return { plan, fresh };
  };

  const targets: number[] = [];
  while (targets.length < 10) targets.push(Math.floor(rand2() * N));

  const grown = new Map(box);
  const addIdx = Math.floor(rand2() * N);
  const addMask = (1 + Math.floor(rand2() * 3)) as GenderMask;
  grown.set(addIdx, ((grown.get(addIdx) ?? 0) | addMask) as GenderMask);
  const added = `${PALS[addIdx].name}:${addMask}`;

  for (const mode of MODES) {
    const before = makePlanner(box, mode);
    const after = makePlanner(grown, mode);
    for (const t of targets) {
      const b = planWithCache(before, mode, t, box);
      if (!b.plan) continue;
      const { plan: a, fresh } = planWithCache(after, mode, t, grown);
      comparisons++;
      if (fresh && mode === "steps" && fresh.steps.length > b.plan.steps.length) rawDrift++;
      if (!a) {
        fail("monotonicity", `${mode} ${PALS[t].name} unreachable after adding ${added}; box: ${describeBox(box)}`);
        continue;
      }
      const err = a.steps.length > 0 ? planError(a, grown, t) : null;
      if (err) {
        fail("cache-validity", `${mode} ${PALS[t].name}: ${err}; box: ${describeBox(grown)}`);
        continue;
      }
      // eggs may only worsen when a stronger objective (steps/depth) improved
      const prevSteps = b.plan.steps;
      const eggsWorse = () => planEggTotal(a.steps, t) > planEggTotal(prevSteps, t) + 1e-9;
      const worse =
        mode === "steps"
          ? a.steps.length > b.plan.steps.length ||
            (a.steps.length === b.plan.steps.length && eggsWorse())
          : mode === "generations"
            ? planDepth(a.steps) > planDepth(b.plan.steps) ||
              (planDepth(a.steps) === planDepth(b.plan.steps) &&
                (a.steps.length > b.plan.steps.length ||
                  (a.steps.length === b.plan.steps.length && eggsWorse())))
            : planGain(a.steps, grown, t) < planGain(b.plan.steps, grown, t) &&
              a.steps.length >= b.plan.steps.length;
      if (worse)
        fail(
          "monotonicity",
          `${mode} ${PALS[t].name}: (${planDepth(b.plan.steps)}d/${b.plan.steps.length}s) -> (${planDepth(a.steps)}d/${a.steps.length}s) after adding ${added}; box: ${describeBox(box)}`
        );
    }
  }
}
console.log(
  `monotonicity: ${comparisons} before/after comparisons across 3 modes (raw steps planner drifted longer in ${rawDrift}, all reconciled by the plan cache)`
);

// ---------------------------------------------------------------------------
// 6: reviveSteps rejects plans that no longer execute
{
  const lamball = PALS.findIndex((p) => p.name === "Lamball");
  const cattiva = PALS.findIndex((p) => p.name === "Cattiva");
  const child = childOf(lamball, "MALE", cattiva, "FEMALE");
  if (child !== null) {
    const okBox = new Map<number, GenderMask>([
      [lamball, M as GenderMask],
      [cattiva, F as GenderMask],
    ]);
    const raw: RawStep[] = [{ father: lamball, mother: cattiva, child }];
    if (!reviveSteps(raw, okBox, child)) fail("revive", "valid plan rejected");
    const flipped = new Map<number, GenderMask>([
      [lamball, F as GenderMask],
      [cattiva, M as GenderMask],
    ]);
    if (reviveSteps(raw, flipped, child)) fail("revive", "gender-impossible plan accepted");
    if (reviveSteps([{ father: lamball, mother: cattiva, child: (child + 1) % N }], okBox, (child + 1) % N))
      fail("revive", "wrong-child plan accepted");
    if (reviveSteps(raw, okBox, lamball)) fail("revive", "plan accepted for target it never breeds");
  }
}

// ---------------------------------------------------------------------------
// spot check: the sample box from verify-engine.mts, all three routes
const spotBox = new Map<number, GenderMask>([
  [PALS.findIndex((p) => p.name === "Penking"), M as GenderMask],
  [PALS.findIndex((p) => p.name === "Bushi"), F as GenderMask],
  [PALS.findIndex((p) => p.name === "Tanzee"), 3 as GenderMask],
  [PALS.findIndex((p) => p.name === "Eikthyrdeer"), M as GenderMask],
]);
const anubis = PALS.findIndex((p) => p.name === "Anubis");
const spotOld = planForOld(anubis, spotBox);
console.log(`\nAnubis spot check (old planner: ${spotOld?.steps.length ?? "-"} steps):`);
for (const mode of MODES) {
  const plan = planFor(anubis, spotBox, mode);
  if (!plan) continue;
  console.log(
    `  ${mode}: ${plan.steps.length} steps, ${planDepth(plan.steps)} generations, gain ${planGain(plan.steps, spotBox, anubis)}`
  );
  console.log(
    plan.steps
      .map((s) => `    ${PALS[s.father].name}♂ × ${PALS[s.mother].name}♀ -> ${PALS[s.child].name}`)
      .join("\n")
  );
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
