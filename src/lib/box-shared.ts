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
export interface BoxCopy {
  /** unique within its species entry */
  id: string;
  g: "m" | "f";
  /** full passive list when entered (names or "#n" session traits); null = not entered yet */
  p: string[] | null;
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

/** Drop unknown pals and normalize copies; never trust imported/synced JSON. */
export function sanitizeBox(input: unknown): BoxData {
  const clean: BoxData = {};
  if (typeof input !== "object" || input === null) return clean;
  for (const [internal, v] of Object.entries(input as Record<string, unknown>)) {
    if (!byInternal.has(internal)) continue;
    const copies: BoxCopy[] = [];
    const used = new Set<string>();
    const push = (g: "m" | "f", p: string[] | null, id: string) => {
      let unique = id;
      for (let n = 2; used.has(unique); n++) unique = `${id}_${n}`;
      used.add(unique);
      copies.push({ id: unique, g, p });
    };
    if (Array.isArray(v)) {
      v.slice(0, MAX_COPIES).forEach((c: unknown, i) => {
        const raw = c as { id?: unknown; g?: unknown; p?: unknown };
        const g = raw?.g === "m" ? "m" : raw?.g === "f" ? "f" : null;
        if (!g) return;
        let p: string[] | null = null;
        if (Array.isArray(raw.p)) {
          p = [];
          for (const n of raw.p)
            if (typeof n === "string" && isTraitKey(n) && !p.includes(n) && p.length < 4)
              p.push(n);
        }
        push(g, p, typeof raw.id === "string" && raw.id.length <= 24 ? raw.id : `x${i}`);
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
