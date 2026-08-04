/**
 * Verifies the crafting dataset and calculator:
 *  1. dataset invariants: names, resolvable materials, yields, acyclic graph
 *  2. exact math on a synthetic catalog (batch pooling, gather overrides,
 *     cycle termination) where expected numbers are hand-computed
 *  3. spot checks against known in-game recipes (arrow batches of 10)
 *  4. fuzz: random targets and gather sets; totals must terminate, cover
 *     every leaf, and never beat the theoretical fractional lower bound
 *
 *   npx tsx scripts/verify-crafting.mts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { plan, type Catalog, type Target, type TreeNode } from "../src/lib/crafting";
import type { ItemDef, StructureDef } from "../src/lib/items";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const raw = JSON.parse(fs.readFileSync(path.join(root, "src/data/items.json"), "utf8"));

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

// --- decode the compact dataset the same way src/lib/items.ts does ---------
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

// --- 1. dataset invariants --------------------------------------------------
for (const [code, it] of items) {
  if (!it.name) fail(`item ${code} unnamed`);
  if (it.recipe) {
    if (!(it.recipe.yield >= 1)) fail(`item ${code} yield ${it.recipe.yield}`);
    const mats = Object.entries(it.recipe.materials);
    if (mats.length === 0) fail(`item ${code} empty recipe`);
    for (const [m, c] of mats) {
      if (!items.has(m)) fail(`item ${code} references unknown material ${m}`);
      if (!(c >= 1)) fail(`item ${code} material ${m} count ${c}`);
    }
  }
}
for (const [code, s] of structures) {
  if (!s.name) fail(`structure ${code} unnamed`);
  const mats = Object.entries(s.materials);
  if (mats.length === 0) fail(`structure ${code} has no build cost`);
  for (const [m, c] of mats) {
    if (!items.has(m)) fail(`structure ${code} references unknown material ${m}`);
    if (!(c >= 1)) fail(`structure ${code} material ${m} count ${c}`);
  }
}
{
  // acyclic
  const state = new Map<string, 0 | 1>();
  const visit = (code: string, path_: string[]) => {
    if (state.get(code) === 1) return;
    if (state.get(code) === 0) fail(`recipe cycle: ${[...path_, code].join(" -> ")}`);
    state.set(code, 0);
    const rec = items.get(code)?.recipe;
    if (rec) for (const m of Object.keys(rec.materials)) visit(m, [...path_, code]);
    state.set(code, 1);
  };
  for (const code of items.keys()) visit(code, []);
}
console.log(
  `dataset ok: ${items.size} items (${[...items.values()].filter((i) => i.recipe).length} craftable), ${structures.size} structures`
);

// --- 2. synthetic exactness -------------------------------------------------
const syn = (defs: Record<string, { y?: number; m?: Record<string, number> }>): Catalog => ({
  items: new Map(
    Object.entries(defs).map(([code, d]) => [
      code,
      {
        code,
        name: code,
        icon: null,
        rarity: 0,
        recipe: d.m ? { yield: d.y ?? 1, work: 0, materials: d.m, level: null } : null,
      },
    ])
  ),
  structures: new Map([
    [
      "Base",
      { code: "Base", name: "Base", icon: null, category: "test", level: null, materials: { A: 3, B: 2 } },
    ],
  ]),
});

const baseMap = (t: ReturnType<typeof plan>) =>
  Object.fromEntries(t!.totals.base.map((b) => [b.code, b.qty]));

{
  // pooling: two branches each need 5 C (yield 10) -> one batch, not two
  const c = syn({
    T: { m: { A: 1, B: 1 } },
    A: { m: { C: 5 } },
    B: { m: { C: 5 } },
    C: { y: 10, m: { D: 3 } },
    D: {},
  });
  const p = plan(c, { kind: "item", code: "T", qty: 1 }, new Set());
  const got = baseMap(p);
  if (got.D !== 3) fail(`pooling: expected 3 D, got ${got.D}`);
  // the tree, by contrast, shows 5 per branch
  const [a, b] = p!.root.children;
  if (a.children[0].need !== 5 || b.children[0].need !== 5) fail("tree branch needs wrong");
  // intermediates report pooled quantity and batches
  const inter = Object.fromEntries(p!.totals.intermediate.map((i) => [i.code, i]));
  if (inter.C.qty !== 10 || inter.C.crafts !== 1) fail(`intermediate C wrong: ${JSON.stringify(inter.C)}`);
}
{
  // batch rounding cascades: need 7 of N (yield 5) -> 2 batches -> 2 I
  const c = syn({ T: { m: { N: 7 } }, N: { y: 5, m: { I: 1 } }, I: {} });
  const got = baseMap(plan(c, { kind: "item", code: "T", qty: 1 }, new Set()));
  if (got.I !== 2) fail(`nail math: expected 2 I, got ${got.I}`);
}
{
  // gather override stops expansion and lands in base totals
  const c = syn({ T: { m: { A: 4 } }, A: { m: { D: 2 } }, D: {} });
  const got = baseMap(plan(c, { kind: "item", code: "T", qty: 2 }, new Set(["A"])));
  if (got.A !== 8 || got.D !== undefined) fail(`gather: got ${JSON.stringify(got)}`);
  // gathering the target itself is ignored: 2 T -> 8 A -> 16 D
  const self = baseMap(plan(c, { kind: "item", code: "T", qty: 2 }, new Set(["T"])));
  if (self.D !== 16) fail(`self-gather: got ${JSON.stringify(self)}`);
}
{
  // structure targets multiply build costs and expand them
  const c = syn({ A: { m: { D: 2 } }, B: {}, D: {} });
  const p = plan(c, { kind: "structure", code: "Base", qty: 2 }, new Set());
  const got = baseMap(p);
  if (got.D !== 12 || got.B !== 4) fail(`structure: got ${JSON.stringify(got)}`);
  const inter = Object.fromEntries(p!.totals.intermediate.map((i) => [i.code, i]));
  if (inter.A?.qty !== 6) fail(`structure intermediates: ${JSON.stringify(p!.totals.intermediate)}`);
}
{
  // a cycle terminates and flags the repeat (defensive; real data is a DAG)
  const c = syn({ X: { m: { Y: 1 } }, Y: { m: { X: 1 } } });
  const p = plan(c, { kind: "item", code: "X", qty: 1 }, new Set());
  const leaf = p!.root.children[0].children[0];
  if (!leaf.cycle) fail("cycle leaf not flagged");
  // termination is the guarantee; Y still shows up as crafted along the way
  if (!p!.totals.intermediate.some((i) => i.code === "Y")) fail("cycle totals lost Y");
}
console.log("synthetic exactness ok");

// --- 3. real-data spot checks ------------------------------------------------
{
  const arrow = items.get("Arrow");
  if (!arrow?.recipe) fail("Arrow missing or uncraftable");
  if (arrow.recipe.yield !== 10) fail(`Arrow yield ${arrow.recipe.yield}, expected 10`);
  const p = plan(catalog, { kind: "item", code: "Arrow", qty: 25 }, new Set());
  const got = baseMap(p);
  // 25 arrows -> 3 batches -> 3x the per-batch materials
  for (const [m, c] of Object.entries(arrow.recipe.materials)) {
    if (got[m] !== 3 * c) fail(`Arrow x25: expected ${3 * c} ${m}, got ${got[m]}`);
  }
  if (structures.size < 100) fail(`suspiciously few structures: ${structures.size}`);
  if (!structures.has("AncientBlastFurnace")) fail("Ancient Furnace missing");

  // Gunpowder legacy-code merge (data audit 2026-08-04): the recipe rides the
  // current code the ammo recipes reference; the dead legacy code is gone, and
  // ammo trees expand through gunpowder down to Charcoal + Sulfur.
  const gp = items.get("Gunpowder2");
  if (!gp?.recipe) fail("Gunpowder2 missing or uncraftable");
  if (gp.recipe.materials.Charcoal !== 2 || gp.recipe.materials.Sulfur !== 1)
    fail(`Gunpowder2 recipe wrong: ${JSON.stringify(gp.recipe.materials)}`);
  if (items.has("Gunpowder")) fail("legacy Gunpowder code still shipped");
  const ammo = plan(catalog, { kind: "item", code: "HandgunBullet", qty: 1 }, new Set());
  const ammoBase = baseMap(ammo);
  if (!(ammoBase.Sulfur >= 1)) fail(`ammo tree does not reach Sulfur: ${JSON.stringify(ammoBase)}`);
}
console.log("real-data spot checks ok");

// --- 4. fuzz -----------------------------------------------------------------
{
  let rng = 42;
  const rand = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const craftables = [...items.values()].filter((i) => i.recipe);
  const structList = [...structures.values()];
  const leaves = (n: TreeNode): TreeNode[] =>
    n.children.length === 0 ? [n] : n.children.flatMap(leaves);

  for (let i = 0; i < 400; i++) {
    const asStructure = rand() < 0.3;
    const target: Target = asStructure
      ? { kind: "structure", code: structList[Math.floor(rand() * structList.length)].code, qty: 1 + Math.floor(rand() * 9) }
      : { kind: "item", code: craftables[Math.floor(rand() * craftables.length)].code, qty: 1 + Math.floor(rand() * 200) };
    const gather = new Set<string>();
    for (const c of craftables) if (rand() < 0.05) gather.add(c.code);

    const p = plan(catalog, target, gather);
    if (!p) fail(`plan null for ${JSON.stringify(target)}`);
    const got = baseMap(p);
    // mirror the planner's rule that the target itself can't be gathered
    const effGather = new Set(gather);
    effGather.delete(target.code);

    // every tree leaf that isn't the bare root must appear in base totals
    for (const leaf of leaves(p.root)) {
      if (leaf.code === target.code) continue;
      if (leaf.cycle) fail(`cycle leaf in real data: ${leaf.code}`);
      if (!(got[leaf.code] >= 1)) fail(`leaf ${leaf.code} missing from totals for ${JSON.stringify(target)}`);
    }
    // base totals only contain non-expanded items
    for (const b of p.totals.base) {
      const def = items.get(b.code);
      if (def?.recipe && !effGather.has(b.code)) fail(`crafted item ${b.code} in base totals`);
    }
    // pooled totals sit between the fractional lower bound and the tree sum
    const frac = new Map<string, number>();
    const walkFrac = (code: string, qty: number) => {
      const def = items.get(code);
      if (!def?.recipe || effGather.has(code)) {
        frac.set(code, (frac.get(code) ?? 0) + qty);
        return;
      }
      for (const [m, c] of Object.entries(def.recipe.materials)) walkFrac(m, (qty / def.recipe.yield) * c);
    };
    if (target.kind === "structure") {
      for (const [m, c] of Object.entries(structures.get(target.code)!.materials)) walkFrac(m, target.qty * c);
    } else {
      walkFrac(target.code, target.qty);
    }
    const treeSum = new Map<string, number>();
    for (const leaf of leaves(p.root)) {
      if (leaf.code === target.code && p.root.children.length === 0) continue;
      treeSum.set(leaf.code, (treeSum.get(leaf.code) ?? 0) + leaf.need);
    }
    for (const [code, lower] of frac) {
      const v = got[code] ?? 0;
      if (v < lower - 1e-6) fail(`totals ${v} ${code} below lower bound ${lower} for ${JSON.stringify(target)}`);
      const upper = treeSum.get(code) ?? 0;
      if (v > upper) fail(`totals ${v} ${code} above per-branch sum ${upper} for ${JSON.stringify(target)}`);
    }
  }
  console.log("fuzz ok (400 plans)");
}

console.log("verify-crafting: all good");
