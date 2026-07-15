import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PALS, type Pal } from "@/lib/data";
import { bySlug, dossierOf, familyOf, neighborsOf } from "@/lib/paldex";
import { BackButton } from "@/components/pal/BackButton";
import { BoxCard } from "@/components/pal/BoxCard";
import { BreedingDossier } from "@/components/pal/BreedingDossier";
import { Hero } from "@/components/pal/Hero";
import { VitalsCard } from "@/components/pal/VitalsCard";
import { WorkCard } from "@/components/pal/WorkCard";
import { PalIcon, PalName } from "@/components/ui";

export function generateStaticParams() {
  return PALS.filter((p) => !p.dup).map((p) => ({ slug: p.icon }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const pal = bySlug.get(slug);
  if (!pal) return {};
  return {
    title: `${pal.name} · Hatchery`,
    description: `${pal.name} breeding dossier: every parent pair, all breeding partners, partner skill, vitals, and work suitability.`,
  };
}

export default async function PalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const pal = bySlug.get(slug);
  if (!pal) notFound();
  const d = dossierOf(pal);
  const family = familyOf(pal);
  const { prev, next } = neighborsOf(pal);

  return (
    <div className="w-full max-w-md mx-auto px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-10 -mx-4 px-4 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-1 flex items-center justify-between bg-bg/90 backdrop-blur-md">
        <BackButton />
        <Link href="/" className="pressable font-display text-lg text-accent select-none">
          Hatchery
        </Link>
      </header>

      <main className="flex flex-col gap-4">
        <Hero pal={pal} d={d} />

        <BoxCard pal={pal} />

        <section className="rise-in-late">
          <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Partner skill</h2>
          <div className="rounded-(--radius-card) bg-surface border border-line p-4">
            <p className="font-medium">{d.partner.name}</p>
            <p className="text-sm text-ink-muted mt-0.5">{d.partner.desc}</p>
          </div>
        </section>

        <VitalsCard d={d} />
        <WorkCard d={d} />

        {d.passives.length > 0 && (
          <section className="rise-in-late">
            <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">
              Guaranteed {d.passives.length === 1 ? "passive" : "passives"}
            </h2>
            <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
              {d.passives.map((p) => (
                <li key={p.name} className="p-4 not-first:border-t not-first:border-line">
                  <p className="font-medium">{p.name}</p>
                  {p.desc && <p className="text-sm text-ink-muted mt-0.5">{p.desc}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <BreedingDossier palIdx={pal.idx} power={d.power} />

        {family.length > 0 && (
          <section className="rise-in-late">
            <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">
              Variants of No. {pal.dex >= 10000 ? "✦" : pal.dex}
            </h2>
            <ul className="rounded-(--radius-card) bg-surface border border-line overflow-hidden">
              {family.map((p) => (
                <li key={p.internal} className="not-first:border-t not-first:border-line">
                  <FamilyRow pal={p} />
                </li>
              ))}
            </ul>
          </section>
        )}

        <nav aria-label="Paldex" className="rise-in-late grid grid-cols-2 gap-3 mt-1">
          {prev ? <NeighborLink pal={prev} dir="prev" /> : <span />}
          {next ? <NeighborLink pal={next} dir="next" /> : <span />}
        </nav>
      </main>
    </div>
  );
}

function FamilyRow({ pal }: { pal: Pal }) {
  return (
    <Link
      href={`/pal/${pal.icon}`}
      className="pressable flex items-center gap-3 p-3 min-w-0 hover:bg-bg"
    >
      <PalIcon pal={pal} size={40} />
      <PalName pal={pal} />
      <Chevron className="ml-auto" />
    </Link>
  );
}

function NeighborLink({ pal, dir }: { pal: Pal; dir: "prev" | "next" }) {
  const prev = dir === "prev";
  return (
    <Link
      href={`/pal/${pal.icon}`}
      className={`pressable flex items-center gap-2.5 p-3 min-w-0 rounded-(--radius-card) bg-surface border border-line ${
        prev ? "" : "flex-row-reverse text-right"
      }`}
    >
      <Chevron className={`shrink-0 text-ink-muted ${prev ? "rotate-180" : ""}`} />
      <span className="min-w-0 flex flex-col">
        <span className="text-xs text-ink-muted">{prev ? "Previous" : "Next"}</span>
        <span className="truncate text-sm font-medium">{pal.name}</span>
      </span>
      <PalIcon pal={pal} size={36} className={prev ? "ml-auto" : "mr-auto"} />
    </Link>
  );
}

function Chevron({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`w-4 h-4 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 5 7 7-7 7" />
    </svg>
  );
}
