import raw from "@/data/pals.json";

export type Gender = "MALE" | "FEMALE";

export interface Pal {
  idx: number;
  name: string;
  internal: string;
  dex: number;
  label: string;
  variant: boolean;
  icon: string;
  /** probability a wild/hatched one is male */
  male: number;
  /** in-game rarity tier: 1-10, 20 for legendaries */
  rarity: number;
  /** egg name stem from the primary element (e.g. "Damp" → "Large Damp Egg") */
  egg: string;
  /** cosmetic duplicate (Gumoss Special): selectable as owned, hidden from results */
  dup?: boolean;
  /**
   * excluded from breeding entirely (the game flags it IgnoreCombi): never a
   * parent, never a child, but still in the roster/dex with a dossier page
   */
  nobreed?: boolean;
}

interface GenderedException {
  a: number;
  aGender: Gender;
  b: number;
  bGender: Gender;
  child: number;
}

export const PALS: Pal[] = (raw.pals as Omit<Pal, "idx">[]).map((p, idx) => ({
  ...p,
  idx,
}));

export const N = PALS.length;

export const byInternal = new Map<string, Pal>(PALS.map((p) => [p.internal, p]));

export const EXCEPTIONS = raw.exceptions as GenderedException[];

function decodeMatrix(b64: string): Uint16Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    return new Uint16Array(buf.buffer, buf.byteOffset, buf.length / 2);
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Uint16Array(bytes.buffer);
}

/**
 * upper-triangular symmetric child matrix; 0xFFFF marks the gendered-exception
 * pair, 0xFFFE a breeding-excluded pair (one parent has `nobreed`)
 */
const TRI = decodeMatrix(raw.matrix);
const SENTINEL = 0xffff;
const NOBREED = 0xfffe;

const triIdx = (i: number, j: number) =>
  i <= j ? (j * (j + 1)) / 2 + i : (i * (i + 1)) / 2 + j;

export interface BreedResult {
  child: number;
  /** present only for gender-dependent combos (Katress × Wixen) */
  requires?: { a: number; aGender: Gender; b: number; bGender: Gender };
}

/**
 * All possible children of species a × species b, ignoring what genders the
 * user owns. Normal pairs return one result; the gendered pair returns two,
 * each tagged with the parent genders it requires.
 */
export function childrenOf(a: number, b: number): BreedResult[] {
  const v = TRI[triIdx(a, b)];
  if (v === NOBREED) return [];
  if (v !== SENTINEL) return [{ child: v }];
  return EXCEPTIONS.filter(
    (e) => (e.a === a && e.b === b) || (e.a === b && e.b === a)
  ).map((e) => ({
    child: e.child,
    requires: { a: e.a, aGender: e.aGender, b: e.b, bGender: e.bGender },
  }));
}

/**
 * Child of species a (gender aG) × species b (gender bG).
 * Returns null for invalid pairings (same gender).
 */
export function childOf(a: number, aG: Gender, b: number, bG: Gender): number | null {
  if (aG === bG) return null;
  const v = TRI[triIdx(a, b)];
  if (v === NOBREED) return null;
  if (v !== SENTINEL) return v;
  for (const e of EXCEPTIONS) {
    if (e.a === a && e.aGender === aG && e.b === b && e.bGender === bG) return e.child;
    if (e.a === b && e.aGender === bG && e.b === a && e.bGender === aG) return e.child;
  }
  return null;
}

export interface ParentPair {
  a: number;
  b: number;
  requires?: { a: number; aGender: Gender; b: number; bGender: Gender };
}

let reverseIndex: Map<number, ParentPair[]> | null = null;

/** All parent pairs (unordered, a <= b) that produce the target species. */
export function parentsOf(target: number): ParentPair[] {
  if (!reverseIndex) {
    reverseIndex = new Map();
    for (let j = 0; j < N; j++) {
      for (let i = 0; i <= j; i++) {
        const v = TRI[triIdx(i, j)];
        if (v === SENTINEL || v === NOBREED) continue;
        let list = reverseIndex.get(v);
        if (!list) reverseIndex.set(v, (list = []));
        list.push({ a: i, b: j });
      }
    }
    for (const e of EXCEPTIONS) {
      const pair: ParentPair = {
        a: Math.min(e.a, e.b),
        b: Math.max(e.a, e.b),
        requires: { a: e.a, aGender: e.aGender, b: e.b, bGender: e.bGender },
      };
      let list = reverseIndex.get(e.child);
      if (!list) reverseIndex.set(e.child, (list = []));
      list.push(pair);
    }
  }
  return reverseIndex.get(target) ?? [];
}
