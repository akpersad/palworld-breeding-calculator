// Item catalog for the Items tab. Import only from the lazily loaded
// ItemsScreen chunk: this pulls the items dataset into whichever bundle
// imports it (see scripts/build-items.mjs for the file's provenance).
import raw from "@/data/items.json";

export interface Recipe {
  /** units produced per craft batch (e.g. one Arrow craft makes 10) */
  yield: number;
  /** work amount per batch */
  work: number;
  /** material item code -> count per batch, in-game order */
  materials: Record<string, number>;
  /** stations that can craft it */
  stations: string[];
  /** tech tree unlock level, null when not in the tech tree */
  level: number | null;
}

export interface ItemDef {
  code: string;
  name: string;
  /** basename under /items/, null when paldb had no icon */
  icon: string | null;
  rarity: number;
  recipe: Recipe | null;
}

export interface StructureDef {
  code: string;
  name: string;
  icon: string | null;
  category: string;
  /** tech tree unlock level */
  level: number | null;
  /** build cost: item code -> count */
  materials: Record<string, number>;
}

interface RawItem {
  n: string;
  i?: string;
  r?: number;
  rec?: { y: number; w: number; m: Record<string, number>; s?: string[]; l?: number };
}
interface RawStructure {
  n: string;
  i?: string;
  c: string;
  l?: number;
  m: Record<string, number>;
}

export const ITEMS = new Map<string, ItemDef>(
  Object.entries(raw.items as Record<string, RawItem>).map(([code, v]) => [
    code,
    {
      code,
      name: v.n,
      icon: v.i ?? null,
      rarity: v.r ?? 0,
      recipe: v.rec
        ? {
            yield: v.rec.y,
            work: v.rec.w,
            materials: v.rec.m,
            stations: v.rec.s ?? [],
            level: v.rec.l ?? null,
          }
        : null,
    },
  ])
);

export const STRUCTURES = new Map<string, StructureDef>(
  Object.entries(raw.structures as Record<string, RawStructure>).map(([code, v]) => [
    code,
    { code, name: v.n, icon: v.i ?? null, category: v.c, level: v.l ?? null, materials: v.m },
  ])
);

/** Craftable items, the searchable half of the catalog (base materials only
 * ever appear inside trees). */
export const CRAFTABLE: ItemDef[] = [...ITEMS.values()]
  .filter((i) => i.recipe)
  .sort((a, b) => a.name.localeCompare(b.name));

export const STRUCTURE_LIST: StructureDef[] = [...STRUCTURES.values()].sort((a, b) =>
  a.name.localeCompare(b.name)
);
