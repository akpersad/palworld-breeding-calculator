import { STAT_MAX, type Dossier } from "@/lib/paldex";

function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 shrink-0 text-sm text-ink-muted">{label}</span>
      <div
        className="flex-1 h-1.5 rounded-full bg-line overflow-hidden"
        role="meter"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
      >
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${Math.round((value / max) * 100)}%` }}
        />
      </div>
      <span className="w-9 shrink-0 text-right tnum font-mono text-sm">{value}</span>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="tnum mt-0.5">{children}</dd>
    </div>
  );
}

export function VitalsCard({ d }: { d: Dossier }) {
  return (
    <section className="rise-in-late">
      <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Vitals</h2>
      <div className="rounded-(--radius-card) bg-surface border border-line p-4 flex flex-col gap-3">
        <Meter label="HP" value={d.hp} max={STAT_MAX.hp} />
        <Meter label="Attack" value={d.atk} max={STAT_MAX.atk} />
        <Meter label="Defense" value={d.def} max={STAT_MAX.def} />
        <dl className="pt-3 border-t border-line grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <Fact label="Food">
            <span className="flex items-center gap-1.5">
              <span className="flex gap-[3px]" aria-hidden="true">
                {Array.from({ length: STAT_MAX.food }, (_, i) => (
                  <span
                    key={i}
                    className={`w-1.5 h-3 rounded-full ${i < d.food ? "bg-ink-muted" : "bg-line"}`}
                  />
                ))}
              </span>
              {d.food}
            </span>
          </Fact>
          <Fact label="Stamina">{d.stamina}</Fact>
          <Fact label="Run speed">{d.run}</Fact>
          <Fact label="Mounted sprint">{d.ride > 0 ? d.ride : "Not rideable"}</Fact>
          <Fact label="Merchant price">{d.price.toLocaleString("en-US")} gold</Fact>
        </dl>
      </div>
    </section>
  );
}
