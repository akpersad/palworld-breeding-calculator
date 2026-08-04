"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { childrenOf, parentsOf, PALS, type Gender, type Pal } from "@/lib/data";
import { toOwnedMap, useBox } from "@/lib/box";
import { pairStatus, type PairStatus } from "@/lib/planner";
import { GenderMark, PalIcon, PalLink, PalName, SearchInput } from "@/components/ui";

const PREVIEW = 12;

const STATUS_ORDER: Record<PairStatus, number> = {
  ready: 0,
  "gender-mismatch": 1,
  partial: 2,
  missing: 3,
};

type Mode = "parents" | "partners";

interface PartnerRow {
  partner: Pal;
  child: Pal;
  requires?: { a: number; aGender: Gender; b: number; bGender: Gender };
}

export function BreedingDossier({ palIdx, power }: { palIdx: number; power: number }) {
  const pal = PALS[palIdx];
  if (pal.nobreed) return <NoBreedDossier pal={pal} />;
  return <BreedingDossierBody palIdx={palIdx} power={power} />;
}

/** The game bars this pal from breeding (data audit 2026-08-04); rather than
 * show children the game would never produce, say so plainly. */
function NoBreedDossier({ pal }: { pal: Pal }) {
  return (
    <section className="rise-in-late">
      <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Breeding</h2>
      <div className="rounded-(--radius-card) bg-surface border border-line p-4">
        <p className="text-sm text-ink">
          Breeding is not available for this pal. Game data is disputed, so we exclude it rather
          than show results that may be wrong.
        </p>
        <p className="text-xs text-ink-muted mt-1.5">
          {pal.name} never appears as a parent or a child in Hatchery&apos;s breeding results.
        </p>
      </div>
    </section>
  );
}

function BreedingDossierBody({ palIdx, power }: { palIdx: number; power: number }) {
  const pal = PALS[palIdx];
  const [mode, setMode] = useState<Mode>("parents");
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);

  const pickMode = (m: Mode) => {
    setMode(m);
    setQuery("");
    setShowAll(false);
  };

  const parents = useMemo(() => {
    const pairs = parentsOf(palIdx).map((pair) => ({
      pair,
      status: pairStatus(pair.a, pair.b, owned, pair.requires),
    }));
    pairs.sort((x, y) => STATUS_ORDER[x.status] - STATUS_ORDER[y.status]);
    return pairs;
  }, [palIdx, owned]);

  const selfOnly =
    parents.length > 0 && parents.every(({ pair }) => pair.a === palIdx && pair.b === palIdx);

  const partners = useMemo(() => {
    const rows: PartnerRow[] = [];
    for (const q of PALS) {
      if (q.dup || q.nobreed) continue;
      for (const r of childrenOf(palIdx, q.idx)) {
        rows.push({ partner: q, child: PALS[r.child], requires: r.requires });
      }
    }
    rows.sort(
      (x, y) => Number(Boolean(owned.get(y.partner.idx))) - Number(Boolean(owned.get(x.partner.idx)))
    );
    return rows;
  }, [palIdx, owned]);

  const q = query.trim().toLowerCase();
  const filteredParents = q
    ? parents.filter(
        ({ pair }) =>
          PALS[pair.a].name.toLowerCase().includes(q) ||
          PALS[pair.b].name.toLowerCase().includes(q)
      )
    : parents;
  const filteredPartners = q
    ? partners.filter(
        (r) => r.partner.name.toLowerCase().includes(q) || r.child.name.toLowerCase().includes(q)
      )
    : partners;

  const filtered = mode === "parents" ? filteredParents.length : filteredPartners.length;
  const visibleParents = showAll ? filteredParents : filteredParents.slice(0, PREVIEW);
  const visiblePartners = showAll ? filteredPartners : filteredPartners.slice(0, PREVIEW);
  const showList = !(mode === "parents" && selfOnly);

  return (
    <section className="rise-in-late">
      <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Breeding</h2>
      <div className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
        <div className="p-4 flex items-center justify-between gap-4 border-b border-line">
          <div className="min-w-0">
            <p className="font-medium">Breeding power</p>
            <p className="text-xs text-ink-muted mt-0.5">
              A pair&apos;s child is the species whose power is closest to the pair&apos;s average.
            </p>
          </div>
          <span className="tnum font-mono text-2xl shrink-0">{power}</span>
        </div>

        <div className="p-3 pb-0 flex gap-1.5" role="radiogroup" aria-label="Breeding view">
          {(
            [
              { id: "parents", label: `Parents · ${parents.length}` },
              { id: "partners", label: `Partners · ${partners.length}` },
            ] as { id: Mode; label: string }[]
          ).map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => pickMode(m.id)}
              className={`pressable tnum h-9 px-3.5 rounded-full text-sm font-medium ${
                mode === m.id
                  ? "bg-accent text-white"
                  : "bg-surface border border-line text-ink-muted"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {showList ? (
          <>
            <div className="p-3">
              <SearchInput value={query} onChange={setQuery} fieldClassName="bg-bg" />
            </div>
            <ul className="border-t border-line">
              {filtered === 0 && (
                <li className="p-6 text-center text-ink-muted">
                  No pal matches &ldquo;{query}&rdquo;. Check the spelling.
                </li>
              )}
              {mode === "parents"
                ? visibleParents.map(({ pair, status }) => (
                    <ParentRow
                      key={`${pair.a}-${pair.b}-${pair.requires?.aGender ?? ""}`}
                      a={PALS[pair.a]}
                      b={PALS[pair.b]}
                      ready={status === "ready"}
                      requires={pair.requires}
                    />
                  ))
                : visiblePartners.map((r) => (
                    <PartnerRowItem
                      key={`${r.partner.idx}-${r.requires?.aGender ?? ""}`}
                      row={r}
                      inBox={Boolean(owned.get(r.partner.idx))}
                    />
                  ))}
              {!showAll && filtered > PREVIEW && (
                <li>
                  <button
                    onClick={() => setShowAll(true)}
                    className="pressable w-full p-3 border-t border-line text-sm font-medium text-accent text-center"
                  >
                    Show all {filtered} {mode === "parents" ? "pairs" : "partners"}
                  </button>
                </li>
              )}
            </ul>
          </>
        ) : (
          <p className="p-4 text-sm text-ink">
            <span className="font-medium">{pal.name}</span> only breeds with another {pal.name}.
            Catch one first, then pair a male and a female.
          </p>
        )}
      </div>

      <Link
        href={`/?plan=${pal.icon}`}
        className="pressable mt-3 flex items-center justify-center h-12 rounded-full bg-accent text-white font-medium"
      >
        Plan a breeding path
      </Link>
    </section>
  );
}

function ParentRow({
  a,
  b,
  ready,
  requires,
}: {
  a: Pal;
  b: Pal;
  ready: boolean;
  requires?: { a: number; aGender: Gender; b: number; bGender: Gender };
}) {
  return (
    <li className="p-3 not-first:border-t not-first:border-line">
      <div className="flex items-center gap-2.5 min-w-0">
        <PalLink pal={a} decorative>
          <PalIcon pal={a} size={36} />
        </PalLink>
        <span className="text-ink-muted shrink-0">×</span>
        <PalLink pal={b} decorative>
          <PalIcon pal={b} size={36} />
        </PalLink>
        <span className="min-w-0 flex flex-col text-sm leading-snug">
          <PalLink pal={a}>
            <PalName pal={a} />
          </PalLink>
          <PalLink pal={b}>
            <PalName pal={b} />
          </PalLink>
        </span>
        {ready && (
          <span className="ml-auto shrink-0 text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
            ready
          </span>
        )}
      </div>
      {requires && (
        <p className="text-xs text-ink-muted mt-1.5 flex items-center gap-1 flex-wrap">
          only from
          <GenderMark gender={requires.aGender} />
          {PALS[requires.a].name} +
          <GenderMark gender={requires.bGender} />
          {PALS[requires.b].name}
        </p>
      )}
    </li>
  );
}

function PartnerRowItem({ row, inBox }: { row: PartnerRow; inBox: boolean }) {
  return (
    <li className="p-3 not-first:border-t not-first:border-line">
      <div className="flex items-center gap-2 min-w-0">
        <PalLink pal={row.partner} className="flex items-center gap-2 min-w-0 flex-1">
          <PalIcon pal={row.partner} size={36} />
          <span className="min-w-0 flex flex-col text-sm leading-snug">
            <PalName pal={row.partner} />
            {inBox && <span className="text-xs text-ink-muted">in your box</span>}
          </span>
        </PalLink>
        <svg
          viewBox="0 0 24 24"
          className="w-4 h-4 text-ink-muted shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14m0 0-5-5m5 5-5 5" />
        </svg>
        <PalLink pal={row.child} className="flex items-center gap-2 min-w-0 flex-1">
          <PalIcon pal={row.child} size={36} />
          <span className="min-w-0 text-sm leading-snug">
            <PalName pal={row.child} />
          </span>
        </PalLink>
      </div>
      {row.requires && (
        <p className="text-xs text-ink-muted mt-1.5 flex items-center gap-1 flex-wrap">
          only from
          <GenderMark gender={row.requires.aGender} />
          {PALS[row.requires.a].name} +
          <GenderMark gender={row.requires.bGender} />
          {PALS[row.requires.b].name}
        </p>
      )}
    </li>
  );
}
