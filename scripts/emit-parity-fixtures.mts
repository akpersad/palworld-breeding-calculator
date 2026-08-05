/*
 * Emit JSON parity fixtures for the Paladex iOS engine port (its ROADMAP
 * Phase 3): this web engine is the reference implementation, and the Swift
 * engine must reproduce these outputs. Species are referenced by internal
 * name so fixtures survive roster index reshuffles.
 *
 *   npx tsx scripts/emit-parity-fixtures.mts [outDir]
 *
 * Everything is seeded (mulberry32), so regeneration is deterministic for a
 * given dataset. Files written:
 *   meta.json        provenance (pals version, counts, seeds)
 *   hatch.json       egg size/name, hatch hours, step minutes, fmtDuration
 *   graph.json       childrenOf / childOf / parentsOf samples
 *   planner.json     boxes x targets x 3 modes -> plans + eggs/depth/gain
 *   revive.json      reviveSteps accept/reject cases
 *   pairstatus.json  pairStatus + mismatchNeeds cases
 *   reconcile.json   plan-cache remembered-vs-fresh decisions
 *   traits.json      trait planner scenarios (cakes, IV floors, avoids)
 *   crafting.json    crafting trees + pooled totals over the real catalog
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { childOf, childrenOf, EXCEPTIONS, N, PALS, parentsOf, type Gender } from "../src/lib/data";
import {
  eggNameOf,
  eggSizeOf,
  fmtDuration,
  hatchHours,
  stepMinutes,
} from "../src/lib/hatch";
import {
  M,
  F,
  makePlanner,
  mismatchNeeds,
  pairStatus,
  planDepth,
  planEggs,
  planEggTotal,
  planGain,
  reviveSteps,
  type GenderMask,
  type Plan,
  type PlanMode,
  type PlanStep,
  type RawStep,
} from "../src/lib/planner";
import {
  planTraits,
  type OwnedCopy,
  type PlanOptions,
  type TraitPlan,
} from "../src/lib/trait-planner";
import { plan as craftPlan, type Catalog, type Target } from "../src/lib/crafting";
import type { ItemDef, StructureDef } from "../src/lib/items";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.resolve(process.argv[2] ?? path.join(root, "parity-fixtures"));
fs.mkdirSync(outDir, { recursive: true });

const name = (i: number) => PALS[i].internal;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const write = (file: string, data: unknown) => {
  const p = path.join(outDir, file);
  fs.writeFileSync(p, JSON.stringify(data));
  console.log(`wrote ${file} (${(fs.statSync(p).size / 1024).toFixed(0)} KB)`);
};

// ---------------------------------------------------------------------------
// meta
{
  let sha = "unknown";
  try {
    sha = execSync("git rev-parse HEAD", { cwd: root }).toString().trim();
  } catch {}
  const raw = JSON.parse(fs.readFileSync(path.join(root, "src/data/pals.json"), "utf8"));
  write("meta.json", {
    source: "palworld-breeding-calculator",
    commit: sha,
    palsVersion: raw.version,
    rosterCount: N,
    exceptionCount: EXCEPTIONS.length,
  });
}

// ---------------------------------------------------------------------------
// hatch.json
{
  const settings = [0.5, 1, 2, 72, 240];
  const pals = PALS.map((p, i) => ({
    pal: name(i),
    size: eggSizeOf(p),
    eggName: eggNameOf(p),
    hours: settings.map((s) => hatchHours(p, s)),
  }));
  const rand = mulberry32(0x4a7c);
  const steps: { pal: string; eggs: number; setting: number; minutes: number }[] = [];
  for (let k = 0; k < 200; k++) {
    const i = Math.floor(rand() * N);
    const eggs = 1 + rand() * 25;
    const setting = settings[Math.floor(rand() * settings.length)];
    steps.push({ pal: name(i), eggs, setting, minutes: stepMinutes(eggs, PALS[i], setting) });
  }
  const minutesCases = [
    0, 0.2, 0.49, 0.5, 0.51, 1, 1.49, 1.5, 40, 89.4, 89.5, 90, 95, 130.2, 599, 600,
    601, 750.5, 2879, 2880, 2881, 4319, 4320, 4321, 10000, 100000, 525600,
  ];
  const durations = minutesCases.map((m) => ({ m, s: fmtDuration(m) }));
  durations.push({ m: null as unknown as number, s: fmtDuration(Infinity) });
  for (const st of steps.slice(0, 60)) durations.push({ m: st.minutes, s: fmtDuration(st.minutes) });
  write("hatch.json", { settings, pals, steps, durations });
}

// ---------------------------------------------------------------------------
// graph.json
{
  const rand = mulberry32(0x9e01);
  const reqName = (r: { a: number; aGender: Gender; b: number; bGender: Gender }) => ({
    a: name(r.a),
    aGender: r.aGender,
    b: name(r.b),
    bGender: r.bGender,
  });
  const childrenCases: {
    a: string;
    b: string;
    results: { child: string; requires?: ReturnType<typeof reqName> }[];
  }[] = [];
  const pushChildren = (a: number, b: number) =>
    childrenCases.push({
      a: name(a),
      b: name(b),
      results: childrenOf(a, b).map((r) => ({
        child: name(r.child),
        ...(r.requires ? { requires: reqName(r.requires) } : {}),
      })),
    });
  for (const e of EXCEPTIONS) pushChildren(e.a, e.b);
  const nobreed = PALS.flatMap((p, i) => (p.nobreed ? [i] : []));
  for (const nb of nobreed) {
    pushChildren(nb, nb);
    pushChildren(nb, Math.floor(rand() * N));
  }
  for (let k = 0; k < 4000; k++) {
    const a = Math.floor(rand() * N);
    const b = Math.floor(rand() * N);
    pushChildren(a, b);
  }
  const childOfCases: { a: string; aG: Gender; b: string; bG: Gender; child: string | null }[] = [];
  const G: Gender[] = ["MALE", "FEMALE"];
  for (let k = 0; k < 2000; k++) {
    const a = Math.floor(rand() * N);
    const b = Math.floor(rand() * N);
    const aG = G[Math.floor(rand() * 2)];
    const bG = G[Math.floor(rand() * 2)];
    const c = childOf(a, aG, b, bG);
    childOfCases.push({ a: name(a), aG, b: name(b), bG, child: c === null ? null : name(c) });
  }
  for (const e of EXCEPTIONS) {
    childOfCases.push({
      a: name(e.a), aG: e.aGender, b: name(e.b), bG: e.bGender,
      child: name(e.child),
    });
    childOfCases.push({
      a: name(e.a), aG: e.bGender, b: name(e.b), bG: e.aGender,
      child: (() => { const c = childOf(e.a, e.bGender, e.b, e.aGender); return c === null ? null : name(c); })(),
    });
  }
  // parentsOf: full lists for a deterministic sample, counts for everyone
  const parentCounts = PALS.map((_, t) => parentsOf(t).length);
  const parentLists: { target: string; pairs: { a: string; b: string; requires?: ReturnType<typeof reqName> }[] }[] = [];
  const sampled = new Set<number>();
  for (const e of EXCEPTIONS) sampled.add(e.child);
  for (let t = 0; t < N; t += 5) sampled.add(t);
  for (const t of [...sampled].sort((x, y) => x - y)) {
    parentLists.push({
      target: name(t),
      pairs: parentsOf(t).map((p) => ({
        a: name(p.a),
        b: name(p.b),
        ...(p.requires ? { requires: reqName(p.requires) } : {}),
      })),
    });
  }
  write("graph.json", {
    childrenOf: childrenCases,
    childOf: childOfCases,
    parentCounts: Object.fromEntries(parentCounts.map((c, t) => [name(t), c])),
    parentsOf: parentLists,
  });
}

// ---------------------------------------------------------------------------
// shared helpers for planner-family fixtures
type BoxJson = Record<string, number>;
const boxToJson = (box: Map<number, GenderMask>): BoxJson =>
  Object.fromEntries([...box].map(([i, m]) => [name(i), m]));
const stepJson = (st: PlanStep) => ({
  f: name(st.father),
  m: name(st.mother),
  c: name(st.child),
  fo: st.fatherOwned,
  mo: st.motherOwned,
});
const planJson = (p: Plan | null, box: Map<number, GenderMask>) =>
  p === null
    ? null
    : {
        steps: p.steps.map(stepJson),
        eggs: planEggTotal(p.steps, p.target),
        depth: planDepth(p.steps),
        gain: planGain(p.steps, box, p.target),
        stepEggs: planEggs(p.steps, p.target).map((se) => ({ n: se.needs, e: se.eggs })),
      };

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

// ---------------------------------------------------------------------------
// planner.json
const MODES: PlanMode[] = ["steps", "generations", "rarity"];
{
  const rand = mulberry32(0x50a7);
  const cases: unknown[] = [];
  const keptPlans: { box: Map<number, GenderMask>; target: number; steps: PlanStep[] }[] = [];
  const BOXES = 48;
  for (let trial = 0; trial < BOXES; trial++) {
    const box = randomBox(rand);
    const planners = MODES.map((mode) => makePlanner(box, mode));
    const targets = new Set<number>();
    while (targets.size < 12) targets.add(Math.floor(rand() * N));
    // exercise the "target owned" and nobreed paths too
    targets.add([...box.keys()][0]);
    if (trial % 6 === 0) for (let i = 0; i < N; i++) if (PALS[i].nobreed) targets.add(i);
    for (const t of [...targets].sort((x, y) => x - y)) {
      for (let mi = 0; mi < MODES.length; mi++) {
        const p = planners[mi](t);
        cases.push({ box: boxToJson(box), target: name(t), mode: MODES[mi], plan: planJson(p, box) });
        if (p && p.steps.length > 0 && MODES[mi] === "steps" && keptPlans.length < 220)
          keptPlans.push({ box, target: t, steps: p.steps });
      }
    }
    if (trial % 8 === 0) console.log(`planner: box ${trial + 1}/${BOXES}`);
  }
  write("planner.json", { cases });

  // -------------------------------------------------------------------------
  // revive.json — valid plans plus deterministic corruptions
  const rrand = mulberry32(0xdead);
  const rcases: unknown[] = [];
  const emitRevive = (
    label: string,
    raw: RawStep[],
    box: Map<number, GenderMask>,
    target: number
  ) => {
    const got = reviveSteps(raw, box, target);
    rcases.push({
      label,
      box: boxToJson(box),
      target: name(target),
      raw: raw.map((st) => ({ f: name(st.father), m: name(st.mother), c: name(st.child) })),
      steps: got === null ? null : got.map(stepJson),
    });
  };
  for (const [i, kp] of keptPlans.entries()) {
    const raw: RawStep[] = kp.steps.map(({ father, mother, child }) => ({ father, mother, child }));
    emitRevive("valid", raw, kp.box, kp.target);
    const kind = i % 5;
    if (kind === 0 && raw.length >= 2) {
      emitRevive("reversed", [...raw].reverse(), kp.box, kp.target);
    } else if (kind === 1) {
      const mut = raw.map((st, j) =>
        j === raw.length - 1 ? { ...st, child: (st.child + 1) % N } : st
      );
      emitRevive("wrong-child", mut, kp.box, kp.target);
    } else if (kind === 2) {
      // flip every owned gender in the box: most plans stop executing
      const flipped = new Map<number, GenderMask>();
      for (const [idx, mask] of kp.box)
        flipped.set(idx, (mask === 3 ? 3 : mask === M ? F : M) as GenderMask);
      emitRevive("gender-flipped", raw, flipped, kp.target);
    } else if (kind === 3 && raw.length >= 2) {
      emitRevive("truncated", raw.slice(0, -1), kp.box, kp.target);
    } else {
      const drop = [...kp.box.keys()][Math.floor(rrand() * kp.box.size)];
      const shrunk = new Map(kp.box);
      shrunk.delete(drop);
      emitRevive("pal-removed", raw, shrunk, kp.target);
    }
  }
  write("revive.json", { cases: rcases });

  // -------------------------------------------------------------------------
  // reconcile.json — plan-cache decision parity (mirrors plan-cache.ts)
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
        (da === db &&
          (revived.length < fresh.length || (revived.length === fresh.length && eggsBetter())))
      );
    }
    const ga = planGain(revived, owned, t);
    const gb = planGain(fresh, owned, t);
    return ga >= gb && revived.length <= fresh.length && (ga > gb || revived.length < fresh.length);
  };
  const crand = mulberry32(0xcafe);
  const ccases: unknown[] = [];
  for (let trial = 0; trial < 30; trial++) {
    const box = randomBox(crand);
    const grown = new Map(box);
    const addIdx = Math.floor(crand() * N);
    const addMask = (1 + Math.floor(crand() * 3)) as GenderMask;
    grown.set(addIdx, ((grown.get(addIdx) ?? 0) | addMask) as GenderMask);
    const targets = new Set<number>();
    while (targets.size < 6) targets.add(Math.floor(crand() * N));
    for (const mode of MODES) {
      const before = makePlanner(box, mode);
      const after = makePlanner(grown, mode);
      for (const t of targets) {
        const b = before(t);
        if (!b || b.steps.length === 0) continue;
        const stored: RawStep[] = b.steps.map(({ father, mother, child }) => ({
          father,
          mother,
          child,
        }));
        const fresh = after(t);
        const revived = reviveSteps(stored, grown, t);
        let chosen: PlanStep[] | null;
        if (fresh && fresh.steps.length === 0) chosen = fresh.steps;
        else if (revived && (!fresh || remembersBetter(mode, revived, fresh.steps, grown, t)))
          chosen = revived;
        else chosen = fresh ? fresh.steps : null;
        ccases.push({
          mode,
          target: name(t),
          box: boxToJson(grown),
          stored: stored.map((st) => ({ f: name(st.father), m: name(st.mother), c: name(st.child) })),
          fresh: fresh === null ? null : fresh.steps.map(stepJson),
          chosen: chosen === null ? null : chosen.map(stepJson),
        });
      }
    }
  }
  write("reconcile.json", { cases: ccases });
}

// ---------------------------------------------------------------------------
// pairstatus.json
{
  const rand = mulberry32(0x57a7);
  const cases: unknown[] = [];
  for (let k = 0; k < 1500; k++) {
    const box = new Map<number, GenderMask>();
    const size = Math.floor(rand() * 5);
    for (let i = 0; i < size; i++)
      box.set(Math.floor(rand() * N), (1 + Math.floor(rand() * 3)) as GenderMask);
    let a: number;
    let b: number;
    let requires: { a: number; aGender: Gender; b: number; bGender: Gender } | undefined;
    if (k % 10 === 0) {
      const e = EXCEPTIONS[k % EXCEPTIONS.length];
      a = e.a;
      b = e.b;
      requires = { a: e.a, aGender: e.aGender, b: e.b, bGender: e.bGender };
      // make sure both-owned shows up often for the requires branch
      if (rand() < 0.7) {
        box.set(a, (1 + Math.floor(rand() * 3)) as GenderMask);
        box.set(b, (1 + Math.floor(rand() * 3)) as GenderMask);
      }
    } else if (k % 10 === 1) {
      a = Math.floor(rand() * N);
      b = a; // self pair
      if (rand() < 0.7) box.set(a, (1 + Math.floor(rand() * 3)) as GenderMask);
    } else {
      a = Math.floor(rand() * N);
      b = Math.floor(rand() * N);
      if (rand() < 0.5) box.set(a, (1 + Math.floor(rand() * 3)) as GenderMask);
      if (rand() < 0.5) box.set(b, (1 + Math.floor(rand() * 3)) as GenderMask);
    }
    const status = pairStatus(a, b, box, requires);
    const needs =
      status === "gender-mismatch" && !requires
        ? mismatchNeeds(a, b, box).map((n) => ({ pal: name(n.idx), gender: n.gender }))
        : undefined;
    cases.push({
      a: name(a),
      b: name(b),
      box: boxToJson(box),
      ...(requires
        ? {
            requires: {
              a: name(requires.a),
              aGender: requires.aGender,
              b: name(requires.b),
              bGender: requires.bGender,
            },
          }
        : {}),
      status,
      ...(needs ? { needs } : {}),
    });
  }
  write("pairstatus.json", { cases });
}

// ---------------------------------------------------------------------------
// traits.json
{
  const KEY_POOL = ["Swift", "Runner", "Lucky", "Legend", "#1", "#2"];
  const JUNK_POOL = ["Coward", "Clumsy", "Slacker", "Brave", "Hooligan"];
  const copyJson = (c: OwnedCopy) => ({
    id: c.id,
    g: c.gender,
    p: c.passives === null ? null : [...c.passives],
    ...(c.iv ? { iv: c.iv } : {}),
  });
  const parentJson = (p: {
    species: number;
    traits: number;
    traitBits: number;
    kind: string;
    gender: Gender | null;
    owned: boolean;
    copyId?: string;
    junk: (string | null)[];
  }) => ({
    species: name(p.species),
    traits: p.traits,
    traitBits: p.traitBits,
    kind: p.kind,
    gender: p.gender,
    owned: p.owned,
    ...(p.copyId !== undefined ? { copyId: p.copyId } : {}),
    junk: p.junk,
  });
  const resultJson = (r: TraitPlan) => {
    if (r.kind === "plan")
      return {
        kind: r.kind,
        traitKeys: r.traitKeys,
        ivKeys: r.ivKeys,
        prep: r.prep.map(stepJson),
        steps: r.steps.map((st) => ({
          a: parentJson(st.a),
          b: parentJson(st.b),
          child: name(st.child),
          childTraits: st.childTraits,
          childTraitBits: st.childTraitBits,
          junk: st.junk,
          pKeep: st.pKeep,
          eggs: st.eggs,
          cake: st.cake,
          final: st.final,
        })),
        totalEggs: r.totalEggs,
      };
    if (r.kind === "done")
      return {
        kind: r.kind,
        copyId: r.copyId,
        pair: { have: r.pair.have, steps: r.pair.steps === null ? null : r.pair.steps.map(stepJson) },
      };
    if (r.kind === "too-many-traits") return { kind: r.kind, total: r.total };
    return { kind: r.kind, selfOnly: r.selfOnly };
  };

  const cases: unknown[] = [];
  const emit = (
    label: string,
    desired: string[],
    target: number,
    copies: Map<number, OwnedCopy[]>,
    opts?: PlanOptions
  ) => {
    const r = planTraits(desired, target, copies, opts);
    cases.push({
      label,
      desired,
      target: name(target),
      copies: [...copies].map(([s, list]) => ({ species: name(s), copies: list.map(copyJson) })),
      opts: {
        ...(opts?.specialCake ? { specialCake: true } : {}),
        ...(opts?.ivGoals ? { ivGoals: opts.ivGoals } : {}),
        ...(opts?.avoidSpecies?.size
          ? { avoidSpecies: [...opts.avoidSpecies].map((s) => name(s)) }
          : {}),
        ...(opts?.avoidCopies?.size
          ? {
              avoidCopies: [...opts.avoidCopies].map((k) => {
                const [s, id] = k.split(":");
                return `${name(Number(s))}:${id}`;
              }),
            }
          : {}),
      },
      result: resultJson(r),
    });
  };

  const idx = (nm: string) => {
    const p = PALS.find((p) => p.name === nm && !p.dup);
    if (!p) throw new Error(`no pal ${nm}`);
    return p.idx;
  };
  const mk = (
    id: string,
    gender: Gender,
    passives: string[] | null,
    iv?: { h?: number; a?: number; d?: number }
  ): OwnedCopy => ({ id, gender, passives, ...(iv ? { iv } : {}) });

  // Deterministic scenarios from verify-trait-planner.mts, for coverage of
  // every result kind and the cake/IV corners.
  const lamball = idx("Lamball");
  const chikipi = idx("Chikipi");
  const cattiva = idx("Cattiva");
  const jetragon = idx("Jetragon");
  const anubis = idx("Anubis");
  const teaChild = childOf(lamball, "MALE", chikipi, "FEMALE")!;
  emit("done", ["Swift", "#1"], lamball, new Map([[lamball, [mk("a", "MALE", ["Swift", "#1"])]]]));
  emit("done-junky", ["Swift"], lamball, new Map([[lamball, [mk("a", "MALE", ["Swift", "Coward"])]]]));
  emit(
    "done-pair-route",
    ["Swift"],
    lamball,
    new Map([
      [lamball, [mk("a", "MALE", ["Swift"])]],
      [chikipi, [mk("b", "FEMALE", [])]],
      [cattiva, [mk("c", "FEMALE", [])]],
    ])
  );
  emit(
    "direct-merge",
    ["#1", "#2"],
    teaChild,
    new Map([
      [lamball, [mk("a", "MALE", ["#1"])]],
      [chikipi, [mk("b", "FEMALE", ["#2"])]],
    ])
  );
  emit(
    "merge-junk",
    ["#1", "#2"],
    teaChild,
    new Map([
      [lamball, [mk("a", "MALE", ["#1", "Coward"])]],
      [chikipi, [mk("b", "FEMALE", ["#2"])]],
    ])
  );
  emit(
    "special-cake-4",
    ["#1", "#2", "#3", "#4"],
    teaChild,
    new Map([
      [lamball, [mk("a", "MALE", ["#1", "#2"])]],
      [chikipi, [mk("b", "FEMALE", ["#3", "#4"])]],
    ]),
    { specialCake: true }
  );
  emit(
    "veg-cake-2",
    ["#1", "#2"],
    teaChild,
    new Map([
      [lamball, [mk("a", "MALE", ["#1"])]],
      [chikipi, [mk("b", "FEMALE", ["#2"])]],
    ]),
    { specialCake: true }
  );
  emit("too-many", ["Swift", "Runner", "Lucky", "#1", "#2"], anubis, new Map([[lamball, [mk("a", "MALE", ["Swift"])]]]));
  emit("no-carrier", ["Swift"], teaChild, new Map([[lamball, [mk("a", "MALE", ["Brave"])]]]));
  {
    const copies = new Map<number, OwnedCopy[]>([
      [lamball, [mk("a", "MALE", ["#1"])]],
      [chikipi, [mk("b", "MALE", []), mk("c", "FEMALE", [])]],
      [anubis, [mk("f", "MALE", []), mk("g", "FEMALE", [])]],
    ]);
    emit("self-only", ["#1"], jetragon, copies);
  }
  {
    const copies = new Map<number, OwnedCopy[]>([[chikipi, [mk("a", "FEMALE", ["#1", "#2"])]]]);
    for (let i = 0; i < N; i += 7)
      copies.set(i, [...(copies.get(i) ?? []), mk(`m${i}`, "MALE", []), mk(`f${i}`, "FEMALE", [])]);
    emit("carry-anubis", ["#1", "#2"], anubis, copies);
    emit("carry-anubis-cake", ["#1", "#2"], anubis, copies, { specialCake: true });
    emit("carry-anubis-iv", ["#1", "#2"], anubis, copies, { ivGoals: { a: 85 } });
  }
  {
    const copies = new Map<number, OwnedCopy[]>([
      [lamball, [mk("a", "MALE", ["#1"], { a: 95 })]],
      [chikipi, [mk("b", "FEMALE", [])]],
    ]);
    emit("iv-one-carrier", ["#1"], teaChild, copies, { ivGoals: { a: 90 } });
    emit("iv-only-goal", [], teaChild, copies, { ivGoals: { a: 90 } });
  }

  // Seeded fuzz mirroring verify-trait-planner.mts shapes
  let emitted = 0;
  for (let round = 0; round < 160; round++) {
    const rnd = mulberry32(0xbee5 + round);
    const desired: string[] = [];
    const dWant = 1 + Math.floor(rnd() * 4);
    while (desired.length < dWant) {
      const k = KEY_POOL[Math.floor(rnd() * KEY_POOL.length)];
      if (!desired.includes(k)) desired.push(k);
    }
    const copies = new Map<number, OwnedCopy[]>();
    const speciesCount = 1 + Math.floor(rnd() * 12);
    let copySeq = 0;
    for (let i = 0; i < speciesCount; i++) {
      const s = Math.floor(rnd() * N);
      const list = copies.get(s) ?? [];
      const nCopies = 1 + Math.floor(rnd() * 3);
      for (let c = 0; c < nCopies; c++) {
        const gender: Gender = rnd() < 0.5 ? "MALE" : "FEMALE";
        const iv =
          rnd() < 0.3 ? { h: Math.floor(rnd() * 101), a: Math.floor(rnd() * 101) } : undefined;
        if (rnd() < 0.25) {
          list.push(mk(`u${copySeq++}`, gender, null, iv));
          continue;
        }
        const passives: string[] = [];
        const slots = Math.floor(rnd() * 4);
        for (let j = 0; j < slots; j++) {
          const pool = rnd() < 0.45 ? desired : JUNK_POOL;
          const p = pool[Math.floor(rnd() * pool.length)];
          if (!passives.includes(p)) passives.push(p);
        }
        list.push(mk(`k${copySeq++}`, gender, passives, iv));
      }
      copies.set(s, list);
    }
    const target = Math.floor(rnd() * N);
    const opts: PlanOptions = {};
    if (rnd() < 0.5) opts.specialCake = true;
    if (rnd() < 0.4) {
      opts.ivGoals = { a: 50 + Math.floor(rnd() * 51) };
      if (rnd() < 0.4) opts.ivGoals.h = 50 + Math.floor(rnd() * 51);
    }
    emit(`fuzz-${round}`, desired, target, copies, opts);
    emitted++;
    // avoid a used copy on some rounds, mirroring the verifier's avoid check
    const last = cases[cases.length - 1] as { result: { kind: string; steps?: { a: { species: string; copyId?: string }; b: { species: string; copyId?: string } }[] } };
    if (last.result.kind === "plan" && rnd() < 0.5) {
      const used: string[] = [];
      for (const st of last.result.steps!)
        for (const side of [st.a, st.b]) if (side.copyId !== undefined) used.push(`${side.species}:${side.copyId}`);
      if (used.length > 0) {
        const banned = used[Math.floor(rnd() * used.length)];
        const [bs, bid] = banned.split(":");
        const bIdx = PALS.findIndex((p) => p.internal === bs);
        emit(`fuzz-${round}-avoid`, desired, target, copies, {
          ...opts,
          avoidCopies: new Set([`${bIdx}:${bid}`]),
        });
        emitted++;
      }
    }
    if (round % 40 === 0) console.log(`traits: round ${round}/160`);
  }
  console.log(`traits: ${emitted} fuzz cases + scenarios`);
  write("traits.json", { cases });
}

// ---------------------------------------------------------------------------
// crafting.json
{
  const raw = JSON.parse(fs.readFileSync(path.join(root, "src/data/items.json"), "utf8"));
  type RawItem = {
    n: string;
    i?: string;
    r?: number;
    rec?: { y: number; w: number; m: Record<string, number>; l?: number };
  };
  type RawStructure = { n: string; i?: string; c: string; l?: number; m: Record<string, number> };
  const items = new Map<string, ItemDef>(
    Object.entries(raw.items as Record<string, RawItem>).map(([code, v]) => [
      code,
      {
        code,
        name: v.n,
        icon: v.i ?? null,
        rarity: v.r ?? 0,
        recipe: v.rec
          ? { yield: v.rec.y, work: v.rec.w, materials: v.rec.m, level: v.rec.l ?? null }
          : null,
      },
    ])
  );
  const structures = new Map<string, StructureDef>(
    Object.entries(raw.structures as Record<string, RawStructure>).map(([code, v]) => [
      code,
      { code, name: v.n, icon: v.i ?? null, category: v.c, level: v.l ?? null, materials: v.m },
    ])
  );
  const catalog: Catalog = { items, structures };

  type TreeJson = {
    code: string;
    need: number;
    crafts: number | null;
    gathered: boolean;
    cycle: boolean;
    children: TreeJson[];
  };
  const treeJson = (n: {
    code: string;
    need: number;
    crafts: number | null;
    gathered: boolean;
    cycle: boolean;
    children: unknown[];
  }): TreeJson => ({
    code: n.code,
    need: n.need,
    crafts: n.crafts,
    gathered: n.gathered,
    cycle: n.cycle,
    children: (n.children as typeof n[]).map(treeJson),
  });

  const cases: unknown[] = [];
  const emit = (target: Target, gather: Set<string>) => {
    const p = craftPlan(catalog, target, gather);
    cases.push({
      target,
      gather: [...gather].sort(),
      plan:
        p === null
          ? null
          : { root: treeJson(p.root), totals: p.totals },
    });
  };

  emit({ kind: "item", code: "Arrow", qty: 25 }, new Set());
  emit({ kind: "item", code: "HandgunBullet", qty: 1 }, new Set());
  emit({ kind: "item", code: "Missing_Code_X", qty: 1 }, new Set());
  emit({ kind: "item", code: "Arrow", qty: 0 }, new Set());

  const rand = mulberry32(0xc4a7);
  const craftables = [...items.values()].filter((i) => i.recipe);
  const structList = [...structures.values()];
  for (let i = 0; i < 300; i++) {
    const asStructure = rand() < 0.3;
    const target: Target = asStructure
      ? {
          kind: "structure",
          code: structList[Math.floor(rand() * structList.length)].code,
          qty: 1 + Math.floor(rand() * 9),
        }
      : {
          kind: "item",
          code: craftables[Math.floor(rand() * craftables.length)].code,
          qty: 1 + Math.floor(rand() * 200),
        };
    const gather = new Set<string>();
    for (const c of craftables) if (rand() < 0.05) gather.add(c.code);
    // gather the target itself sometimes, to pin the self-gather rule
    if (rand() < 0.1) gather.add(target.code);
    emit(target, gather);
  }
  write("crafting.json", { cases });
}

console.log("emit-parity-fixtures: done");
