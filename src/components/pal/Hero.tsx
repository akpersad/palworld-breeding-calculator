import type { Pal } from "@/lib/data";
import { ELEMENT_COLOR } from "@/lib/elements";
import { tierOf, type Dossier, type Tier } from "@/lib/paldex";

const TIER_LABEL: Record<Tier, string> = {
  common: "Common",
  rare: "Rare",
  epic: "Epic",
  legendary: "Legendary",
};

const TIER_CHIP: Record<Tier, string> = {
  common: "bg-surface border border-line text-ink-muted",
  rare: "bg-tier-rare-soft text-tier-rare",
  epic: "bg-tier-epic-soft text-tier-epic",
  legendary: "bg-tier-legendary-soft text-tier-legendary",
};

/** ring geometry: normalized path (pathLength=1), small gap at each color boundary */
const GAP = 0.01;

function GenderRing({ male }: { male: number }) {
  const arcs: { len: number; off: number; color: string; late?: boolean }[] = [];
  if (male <= 0 || male >= 1) {
    arcs.push({ len: 1, off: 0, color: male >= 1 ? "var(--male)" : "var(--female)" });
  } else {
    arcs.push({ len: Math.max(male - 2 * GAP, 0.004), off: -GAP, color: "var(--male)" });
    arcs.push({
      len: Math.max(1 - male - 2 * GAP, 0.004),
      off: -(male + GAP),
      color: "var(--female)",
      late: true,
    });
  }
  return (
    <svg viewBox="0 0 176 176" className="absolute inset-0" aria-hidden="true">
      <g transform="rotate(-90 88 88)">
        {arcs.map((a, i) => (
          <circle
            key={i}
            cx="88"
            cy="88"
            r="84"
            pathLength={1}
            fill="none"
            stroke={a.color}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={`${a.len} ${1 - a.len}`}
            className={`ring-arc ${a.late ? "ring-arc-late" : ""}`}
            style={
              {
                "--o": String(a.off),
                strokeDashoffset: "var(--o)",
              } as React.CSSProperties
            }
          />
        ))}
      </g>
    </svg>
  );
}

export function Hero({ pal, d }: { pal: Pal; d: Dossier }) {
  const tier = tierOf(pal);
  const pctMale = Math.round(pal.male * 100);
  const chips: { text: string; className?: string; dot?: string }[] = [
    ...d.elements.map((el) => ({ text: el, dot: ELEMENT_COLOR[el] })),
    { text: TIER_LABEL[tier], className: TIER_CHIP[tier] },
    { text: `Size ${d.size}` },
    { text: d.nocturnal ? "Nocturnal" : "Daytime" },
    { text: d.wild ? `Wild Lv ${d.wild[0]}–${d.wild[1]}` : "Not in the wild" },
  ];

  return (
    <section className="rise-in flex flex-col items-center text-center pt-3">
      <div className="relative w-[176px] h-[176px]">
        <div className="absolute inset-[14px] rounded-full bg-accent-soft blur-xl" />
        <GenderRing male={pal.male} />
        {/* eslint-disable-next-line @next/next/no-img-element -- local static PNG, no optimizer needed */}
        <img
          src={`/pals/${pal.icon}.png`}
          alt=""
          width={140}
          height={140}
          className="absolute inset-[18px] w-[140px] h-[140px] rounded-full bg-surface-2 border border-line"
        />
      </div>

      <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-ink-muted">
        Hatches
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[13px] font-semibold leading-none bg-male-soft text-male">
          ♂
        </span>
        <span className="tnum">{pctMale}%</span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[13px] font-semibold leading-none bg-female-soft text-female">
          ♀
        </span>
        <span className="tnum">{100 - pctMale}%</span>
      </p>

      <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.18em] text-ink-muted">
        {pal.dex >= 10000 ? "Terraria crossover" : `Paldex No. ${pal.label}`}
      </p>
      <h1 className="font-display text-4xl mt-1 text-balance">{pal.name}</h1>

      <ul className="mt-3 flex flex-wrap justify-center gap-1.5">
        {chips.map((c) => (
          <li
            key={c.text}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
              c.className ?? "bg-surface border border-line text-ink-muted"
            }`}
          >
            {c.dot && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full"
                style={{ background: c.dot }}
              />
            )}
            {c.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
