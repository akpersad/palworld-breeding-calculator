import { byInternal } from "./data";
import passivesRaw from "../data/passives.json";

/**
 * Box types and validation shared by the client store (box.ts) and the sync
 * API route. No "use client" here so the server can import it.
 *
 * v2: a box entry is a list of COPIES, each with a gender and (optionally)
 * its full passive list. `p: null` means the copy's passives haven't been
 * entered yet ("uncataloged"); the trait planner assumes such copies carry a
 * couple of ride-along passives rather than pretending they're clean. The
 * legacy v1 shape ({m,f} booleans) still parses: each flag becomes one
 * uncataloged copy with a deterministic id, so re-sanitizing the same old
 * record never churns ids.
 */
/** A copy's IVs (0-100 each); a missing stat just hasn't been measured. */
export interface BoxIv {
  h?: number;
  a?: number;
  d?: number;
}
export interface BoxCopy {
  /** unique within its species entry */
  id: string;
  g: "m" | "f";
  /** full passive list when entered (names or "#n" session traits); null = not entered yet */
  p: string[] | null;
  /** IVs when measured; absent = unknown */
  iv?: BoxIv;
}
export type BoxData = Record<string, BoxCopy[]>;

/** The box plus a last-write-wins timestamp, as stored on the server. */
export type BoxRecord = { data: BoxData; updatedAt: number };

const PASSIVE_NAMES = new Set(
  (passivesRaw as { passives: { name: string }[] }).passives.map((p) => p.name)
);
/** A known passive name, or a session-scoped unnamed trait ("#n"). */
export const isTraitKey = (s: string) => PASSIVE_NAMES.has(s) || /^#\d+$/.test(s);

/** Sanity cap on copies of one species; the game caps party+box well below this. */
const MAX_COPIES = 30;

/** Keep only valid stats (integers 0-100); undefined when none survive. */
function sanitizeIv(input: unknown): BoxIv | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const raw = input as Record<string, unknown>;
  const iv: BoxIv = {};
  for (const k of ["h", "a", "d"] as const) {
    const v = raw[k];
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100) iv[k] = v;
  }
  return Object.keys(iv).length > 0 ? iv : undefined;
}

/** Drop unknown pals and normalize copies; never trust imported/synced JSON. */
export function sanitizeBox(input: unknown): BoxData {
  const clean: BoxData = {};
  if (typeof input !== "object" || input === null) return clean;
  for (const [internal, v] of Object.entries(input as Record<string, unknown>)) {
    if (!byInternal.has(internal)) continue;
    const copies: BoxCopy[] = [];
    const used = new Set<string>();
    const push = (g: "m" | "f", p: string[] | null, id: string, iv?: BoxIv) => {
      let unique = id;
      for (let n = 2; used.has(unique); n++) unique = `${id}_${n}`;
      used.add(unique);
      copies.push({ id: unique, g, p, ...(iv ? { iv } : {}) });
    };
    if (Array.isArray(v)) {
      v.slice(0, MAX_COPIES).forEach((c: unknown, i) => {
        const raw = c as { id?: unknown; g?: unknown; p?: unknown; iv?: unknown };
        const g = raw?.g === "m" ? "m" : raw?.g === "f" ? "f" : null;
        if (!g) return;
        let p: string[] | null = null;
        if (Array.isArray(raw.p)) {
          p = [];
          for (const n of raw.p)
            if (typeof n === "string" && isTraitKey(n) && !p.includes(n) && p.length < 4)
              p.push(n);
        }
        push(g, p, typeof raw.id === "string" && raw.id.length <= 24 ? raw.id : `x${i}`, sanitizeIv(raw.iv));
      });
    } else if (typeof v === "object" && v !== null) {
      // legacy v1 entry: one uncataloged copy per owned gender
      const flags = v as { m?: unknown; f?: unknown };
      if (flags.m) push("m", null, "m0");
      if (flags.f) push("f", null, "f0");
    }
    if (copies.length) clean[internal] = copies;
  }
  return clean;
}
