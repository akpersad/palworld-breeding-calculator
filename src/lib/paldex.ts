// Rich per-pal dossier for the /pal/[slug] info pages. Server-side only:
// importing this from a client component would pull the 67KB paldex.json into
// the client bundle, which nothing interactive needs.
import raw from "@/data/paldex.json";
import { PALS, type Pal } from "./data";

export interface Dossier {
  /** element type(s), 1-2, canonical in-game names */
  elements: string[];
  partner: { name: string; desc: string };
  hp: number;
  atk: number;
  def: number;
  food: number;
  stamina: number;
  run: number;
  /** mounted sprint speed; 0 = not rideable */
  ride: number;
  price: number;
  /** breeding power: a pair's child is the species nearest the pair's average */
  power: number;
  size: string;
  nocturnal: boolean;
  /** wild spawn level range; null = never spawns in the wild */
  wild: [number, number] | null;
  /** nonzero work suitability levels, keyed by short name */
  work: Record<string, number>;
  passives: { name: string; desc: string }[];
}

const DOSSIERS = raw as unknown as Record<string, Dossier>;

export function dossierOf(pal: Pal): Dossier {
  return DOSSIERS[pal.internal];
}

/** URL slug (= icon name) → pal. The cosmetic Gumoss duplicate is excluded. */
export const bySlug = new Map<string, Pal>(
  PALS.filter((p) => !p.dup).map((p) => [p.icon, p])
);

/** dataset-wide maxima, for normalizing the vitals meters */
export const STAT_MAX = PALS.reduce(
  (m, p) => {
    const d = DOSSIERS[p.internal];
    return {
      hp: Math.max(m.hp, d.hp),
      atk: Math.max(m.atk, d.atk),
      def: Math.max(m.def, d.def),
      food: Math.max(m.food, d.food),
    };
  },
  { hp: 0, atk: 0, def: 0, food: 0 }
);

/** previous/next pal in paldex order, skipping the cosmetic duplicate */
export function neighborsOf(pal: Pal): { prev: Pal | null; next: Pal | null } {
  const step = (from: number, dir: -1 | 1): Pal | null => {
    for (let i = from + dir; i >= 0 && i < PALS.length; i += dir) {
      if (!PALS[i].dup) return PALS[i];
    }
    return null;
  };
  return { prev: step(pal.idx, -1), next: step(pal.idx, 1) };
}

/** other pals sharing this dex number (variant family), duplicate excluded */
export function familyOf(pal: Pal): Pal[] {
  return PALS.filter((p) => p.dex === pal.dex && p.idx !== pal.idx && !p.dup);
}

export type Tier = "common" | "rare" | "epic" | "legendary";

export function tierOf(pal: Pal): Tier {
  if (pal.rarity >= 20) return "legendary";
  if (pal.rarity >= 8) return "epic";
  if (pal.rarity >= 5) return "rare";
  return "common";
}
