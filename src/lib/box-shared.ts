import { byInternal } from "./data";

/**
 * Box types and validation shared by the client store (box.ts) and the sync
 * API route. No "use client" here so the server can import it.
 */
export type BoxData = Record<string, { m: boolean; f: boolean }>;

/** The box plus a last-write-wins timestamp, as stored on the server. */
export type BoxRecord = { data: BoxData; updatedAt: number };

/** Drop unknown pals and normalize flags; never trust imported/synced JSON. */
export function sanitizeBox(input: unknown): BoxData {
  const clean: BoxData = {};
  if (typeof input !== "object" || input === null) return clean;
  for (const [internal, v] of Object.entries(input as Record<string, { m?: unknown; f?: unknown }>)) {
    if (!byInternal.has(internal)) continue;
    const m = Boolean(v?.m);
    const f = Boolean(v?.f);
    if (m || f) clean[internal] = { m, f };
  }
  return clean;
}
