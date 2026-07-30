import type { ItemDef, StructureDef } from "./items";

/**
 * Crafting math for the Items tab. Two views of the same plan:
 *
 *  - The TREE mirrors the in-game breakdown per branch: each node shows the
 *    quantity that branch alone requires.
 *  - The TOTALS pool demand per item across the whole plan before rounding
 *    up to whole craft batches, because batching makes per-branch sums
 *    overcount (two branches needing 5 arrows each = one 10-arrow batch,
 *    not two). Totals are the exact cost of crafting the plan sensibly.
 *
 * `gather` holds item codes the user will farm instead of craft: those stop
 * expanding and count as base materials. It applies per item, not per node;
 * "I'll gather ingots" means all ingots.
 *
 * The catalog is passed in rather than imported so the math stays pure and
 * verifiable from scripts (scripts/verify-crafting.mts) without bundler help.
 */

export interface Catalog {
  items: ReadonlyMap<string, ItemDef>;
  structures: ReadonlyMap<string, StructureDef>;
}

export type Target =
  | { kind: "item"; code: string; qty: number }
  | { kind: "structure"; code: string; qty: number };

export interface TreeNode {
  code: string;
  /** quantity this branch requires */
  need: number;
  /** craft batches this branch runs; null when the node is a leaf here */
  crafts: number | null;
  /** leaf because the user chose to gather it */
  gathered: boolean;
  /** leaf because expanding would recurse (defensive; the dataset is acyclic) */
  cycle: boolean;
  children: TreeNode[];
}

export interface Totals {
  /** shopping list: leaf materials */
  base: { code: string; qty: number }[];
  /** everything crafted along the way (excluding the target itself) */
  intermediate: { code: string; qty: number; crafts: number }[];
  /** total work amount across all batches */
  work: number;
}

export interface Plan {
  root: TreeNode;
  totals: Totals;
}

const expandable = (item: ItemDef | undefined, gather: ReadonlySet<string>): boolean =>
  !!item?.recipe && !gather.has(item.code);

function buildTree(
  catalog: Catalog,
  code: string,
  need: number,
  gather: ReadonlySet<string>,
  path: Set<string>
): TreeNode {
  const item = catalog.items.get(code);
  const gathered = !!item?.recipe && gather.has(code);
  if (!expandable(item, gather) || path.has(code)) {
    return { code, need, crafts: null, gathered, cycle: path.has(code), children: [] };
  }
  const recipe = item!.recipe!;
  const crafts = Math.ceil(need / recipe.yield);
  path.add(code);
  const children = Object.entries(recipe.materials).map(([mat, count]) =>
    buildTree(catalog, mat, crafts * count, gather, path)
  );
  path.delete(code);
  return { code, need, crafts, gathered, cycle: false, children };
}

/**
 * Pooled totals: accumulate demand per item in dependency order, converting
 * each crafted item's total demand into batches exactly once. Dependency
 * order comes from a DFS post-order over the reachable subgraph (the dataset
 * is verified acyclic; a path guard keeps this terminating regardless).
 * Codes in `exclude` (the target itself) stay out of the report.
 */
function computeTotals(
  catalog: Catalog,
  seed: ReadonlyMap<string, number>,
  gather: ReadonlySet<string>,
  exclude: ReadonlySet<string>
): Totals {
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (code: string) => {
    if (state.has(code)) return;
    state.set(code, "visiting");
    const item = catalog.items.get(code);
    if (expandable(item, gather)) {
      for (const mat of Object.keys(item!.recipe!.materials)) {
        if (state.get(mat) !== "visiting") visit(mat);
      }
    }
    state.set(code, "done");
    order.push(code); // post-order: dependencies last in reversed order
  };
  for (const code of seed.keys()) visit(code);
  order.reverse(); // consumers first, so demand is complete before conversion

  const need = new Map(seed);
  const crafted = new Map<string, number>(); // code -> batches
  let work = 0;
  for (const code of order) {
    const qty = need.get(code);
    if (!qty) continue;
    const item = catalog.items.get(code);
    if (!expandable(item, gather)) continue;
    const recipe = item!.recipe!;
    const batches = Math.ceil(qty / recipe.yield);
    crafted.set(code, batches);
    work += batches * recipe.work;
    for (const [mat, count] of Object.entries(recipe.materials)) {
      // A cycle would re-add demand to an already-converted item; the
      // verifier forbids cycles, so guard by skipping such back-edges.
      if (crafted.has(mat)) continue;
      need.set(mat, (need.get(mat) ?? 0) + batches * count);
    }
  }

  const base: Totals["base"] = [];
  const intermediate: Totals["intermediate"] = [];
  for (const code of order) {
    const qty = need.get(code) ?? 0;
    if (!qty || exclude.has(code)) continue;
    const batches = crafted.get(code);
    if (batches === undefined) base.push({ code, qty });
    else intermediate.push({ code, qty, crafts: batches });
  }
  return { base, intermediate, work };
}

export function plan(catalog: Catalog, target: Target, gather: ReadonlySet<string>): Plan | null {
  if (!Number.isFinite(target.qty) || target.qty < 1) return null;
  // Gathering the target itself would make the plan a no-op; ignore that bit.
  const effGather = new Set(gather);
  effGather.delete(target.code);

  if (target.kind === "structure") {
    const s = catalog.structures.get(target.code);
    if (!s) return null;
    const seed = new Map<string, number>();
    for (const [mat, count] of Object.entries(s.materials)) {
      seed.set(mat, (seed.get(mat) ?? 0) + target.qty * count);
    }
    const root: TreeNode = {
      code: target.code,
      need: target.qty,
      crafts: target.qty,
      gathered: false,
      cycle: false,
      children: Object.entries(s.materials).map(([mat, count]) =>
        buildTree(catalog, mat, target.qty * count, effGather, new Set())
      ),
    };
    return { root, totals: computeTotals(catalog, seed, effGather, new Set()) };
  }

  const item = catalog.items.get(target.code);
  if (!item) return null;
  return {
    root: buildTree(catalog, target.code, target.qty, effGather, new Set()),
    totals: computeTotals(
      catalog,
      new Map([[target.code, target.qty]]),
      effGather,
      new Set([target.code])
    ),
  };
}
