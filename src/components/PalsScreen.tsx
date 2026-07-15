"use client";

import { useMemo, useState } from "react";
import { PALS, type Pal } from "@/lib/data";
import { DEX, ELEMENT_ORDER } from "@/lib/dex";
import { ELEMENT_COLOR } from "@/lib/elements";
import { PalIcon, PalLink, PalName, SearchInput } from "./ui";
import { WORK } from "./pal/WorkCard";

const STAT_SORTS = [
  { id: "hp", label: "HP" },
  { id: "atk", label: "Attack" },
  { id: "def", label: "Defense" },
  { id: "stamina", label: "Stamina" },
  { id: "food", label: "Food" },
  { id: "run", label: "Run speed" },
  { id: "ride", label: "Mounted sprint" },
] as const;

type SortKey = "number" | "work" | (typeof STAT_SORTS)[number]["id"];
type MetricKey = "work" | (typeof STAT_SORTS)[number]["id"] | null;
type Dir = "asc" | "desc";

const defaultDir = (sort: SortKey): Dir => (sort === "number" ? "asc" : "desc");

const chipClass = (active: boolean) =>
  `pressable h-9 px-3.5 rounded-full text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
    active ? "bg-accent text-white" : "bg-surface border border-line text-ink-muted"
  }`;

export function PalsScreen() {
  const [query, setQuery] = useState("");
  const [element, setElement] = useState<string | null>(null);
  const [workIdx, setWorkIdx] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>("number");
  const [dir, setDir] = useState<Dir>("asc");

  // Picking a work chip is almost always "who does this job best", so the
  // default order follows it; clearing the chip drops back to paldex order.
  const pickWork = (i: number | null) => {
    setWorkIdx(i);
    if (i !== null && (sort === "number" || sort === "work")) {
      setSort("work");
      setDir("desc");
    } else if (i === null && sort === "work") {
      setSort("number");
      setDir("asc");
    }
  };

  const pickSort = (s: SortKey) => {
    setSort(s);
    setDir(defaultDir(s));
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = PALS.filter((p) => !p.dup);
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
    if (element) list = list.filter((p) => DEX[p.idx].elements.includes(element));
    if (workIdx !== null) list = list.filter((p) => DEX[p.idx].work[workIdx] > 0);
    const value = (p: Pal): number =>
      sort === "number" ? p.idx : sort === "work" ? DEX[p.idx].work[workIdx ?? 0] : DEX[p.idx][sort];
    const mul = dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => (value(a) - value(b)) * mul || a.idx - b.idx);
  }, [query, element, workIdx, sort, dir]);

  const work = workIdx !== null ? WORK[workIdx] : null;
  const statSort = STAT_SORTS.find((s) => s.id === sort);
  // What the row's right-hand number shows: the sorted stat, else the filtered
  // work's level, else nothing (paldex order needs no annotation).
  const metric: MetricKey = statSort ? statSort.id : workIdx !== null ? "work" : null;

  return (
    <div className="flex flex-col gap-3">
      <SearchInput value={query} onChange={setQuery} />

      <div
        role="group"
        aria-label="Filter by element"
        className="flex gap-1.5 overflow-x-auto -mx-4 px-4"
      >
        {ELEMENT_ORDER.map((el) => {
          const active = element === el;
          return (
            <button
              key={el}
              aria-pressed={active}
              onClick={() => setElement(active ? null : el)}
              className={chipClass(active)}
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full"
                style={{ background: ELEMENT_COLOR[el] }}
              />
              {el}
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label="Filter by work suitability"
        className="flex gap-1.5 overflow-x-auto -mx-4 px-4"
      >
        {WORK.map((w, i) => {
          const active = workIdx === i;
          return (
            <button
              key={w.key}
              aria-pressed={active}
              onClick={() => pickWork(active ? null : i)}
              className={chipClass(active)}
            >
              <svg
                viewBox="0 0 24 24"
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {w.icon}
              </svg>
              {w.label}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <label htmlFor="pals-sort" className="text-sm text-ink-muted shrink-0">
          Sort
        </label>
        <select
          id="pals-sort"
          value={sort}
          onChange={(e) => pickSort(e.target.value as SortKey)}
          className="h-9 min-w-0 px-3 rounded-full bg-surface border border-line text-sm font-medium"
        >
          <option value="number">Paldex number</option>
          {work && <option value="work">{work.label} level</option>}
          {STAT_SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => setDir(dir === "asc" ? "desc" : "asc")}
          aria-label={dir === "asc" ? "Lowest first. Tap for highest first" : "Highest first. Tap for lowest first"}
          className="pressable w-9 h-9 rounded-full bg-surface border border-line flex items-center justify-center text-ink-muted shrink-0"
        >
          <svg
            viewBox="0 0 24 24"
            className={`w-4 h-4 transition-transform ${dir === "asc" ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 5v14m0 0-5-5m5 5 5-5" />
          </svg>
        </button>
        <span className="ml-auto tnum text-sm text-ink-muted shrink-0">
          {rows.length} {rows.length === 1 ? "pal" : "pals"}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="p-6 text-center text-ink-muted">
          No pal matches these filters. Clear one and try again.
        </p>
      ) : (
        <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
          {rows.map((p) => (
            <li key={p.internal} className="not-first:border-t not-first:border-line">
              <Row pal={p} workIdx={workIdx} metric={metric} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ pal, workIdx, metric }: { pal: Pal; workIdx: number | null; metric: MetricKey }) {
  const d = DEX[pal.idx];
  return (
    <PalLink pal={pal} className="flex items-center gap-3 p-3 min-w-0 hover:bg-bg">
      <PalIcon pal={pal} size={40} />
      <PalName pal={pal} />
      <span className="ml-auto flex items-center gap-2.5 shrink-0">
        <span className="flex gap-1" aria-hidden="true">
          {d.elements.map((el) => (
            <span
              key={el}
              className="w-2 h-2 rounded-full"
              style={{ background: ELEMENT_COLOR[el] }}
            />
          ))}
        </span>
        <span className="sr-only">{d.elements.join(", ")}</span>
        {metric === "work" && workIdx !== null && (
          <span className="tnum font-mono text-sm text-ink-muted">Lv {d.work[workIdx]}</span>
        )}
        {metric && metric !== "work" && (
          <span className="tnum font-mono text-sm text-ink-muted">
            {metric === "ride" && d.ride === 0 ? "–" : d[metric]}
          </span>
        )}
      </span>
    </PalLink>
  );
}
