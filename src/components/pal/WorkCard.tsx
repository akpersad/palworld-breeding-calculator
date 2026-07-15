import type { Dossier } from "@/lib/paldex";

/** canonical in-game order (matches dex.json's WORK_ORDER); icons follow the
 * app's 1.75-stroke line style. Also consumed by the Pals directory tab. */
export const WORK: { key: string; label: string; icon: React.ReactNode }[] = [
  {
    key: "kindling",
    label: "Kindling",
    icon: (
      <path d="M12 3.5c2.5 3.5 5 6 5 9.5a5 5 0 0 1-10 0c0-1.6.5-3.1 1.5-4.7.4 1.9 1.2 3 2.4 3.6-.5-2.7-.1-5.6 1.1-8.4Z" />
    ),
  },
  {
    key: "watering",
    label: "Watering",
    icon: <path d="M12 4c3 3.6 5.5 6.6 5.5 9.6a5.5 5.5 0 0 1-11 0C6.5 10.6 9 7.6 12 4Z" />,
  },
  {
    key: "planting",
    label: "Planting",
    icon: (
      <>
        <path d="M12 20.5v-7.5" />
        <path d="M12 13c0-3.2 2.4-5.2 5.7-5.2 0 3.2-2.4 5.2-5.7 5.2Z" />
        <path d="M12 10.5c0-2.7-2-4.4-4.8-4.4 0 2.7 2 4.4 4.8 4.4Z" />
      </>
    ),
  },
  {
    key: "electricity",
    label: "Electricity",
    icon: <path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12L13 3Z" />,
  },
  {
    key: "handiwork",
    label: "Handiwork",
    icon: (
      <>
        <path d="M12.5 6.5 6 3.5l-2 2 3 6.5" />
        <path d="m10.5 8.5 9 9-2.5 2.5-9-9" />
        <path d="M4 15.5 8.5 20" />
      </>
    ),
  },
  {
    key: "gathering",
    label: "Gathering",
    icon: (
      <>
        <circle cx="12" cy="14" r="5.5" />
        <path d="M12 8.5V6.5" />
        <path d="M12 6.5c1.3-1.6 2.8-2.1 4.4-1.6-.5 1.6-2 2.3-4.4 1.6Z" />
      </>
    ),
  },
  {
    key: "lumbering",
    label: "Lumbering",
    icon: (
      <>
        <path d="M7 21 16.5 8" />
        <path d="M13.5 4.5c2.2-.3 4.4.4 6 2-1 2-2.8 3.3-5 3.5-1.4.1-2.2-.4-2.6-1.2-.4-.9-.2-1.9.5-2.9.3-.5.7-1 1.1-1.4Z" />
      </>
    ),
  },
  {
    key: "mining",
    label: "Mining",
    icon: (
      <>
        <path d="m6 21 9.5-13" />
        <path d="M10 4.5c4-1.4 8.4-.3 11 2.8-1.5.3-3 .9-4.3 1.9L15.5 8 14 9.6c-.4-1.6-1.2-3-2.5-4.1-.5-.4-1-.7-1.5-1Z" />
      </>
    ),
  },
  {
    key: "medicine",
    label: "Medicine",
    icon: (
      <>
        <path d="M10 3.5v5.7l-4.4 7.9A2.4 2.4 0 0 0 7.7 20.5h8.6a2.4 2.4 0 0 0 2.1-3.4L14 9.2V3.5" />
        <path d="M9 3.5h6" />
        <path d="M7.5 15h9" />
      </>
    ),
  },
  {
    key: "cooling",
    label: "Cooling",
    icon: (
      <>
        <path d="M12 4v16M5 8l14 8M19 8 5 16" />
      </>
    ),
  },
  {
    key: "transporting",
    label: "Transporting",
    icon: (
      <>
        <rect x="4.5" y="7" width="15" height="13" rx="1.5" />
        <path d="M4.5 11h15" />
        <path d="M12 7v4" />
        <path d="m8 7 1.5-3h5L16 7" />
      </>
    ),
  },
  {
    key: "farming",
    label: "Farming",
    icon: (
      <>
        <path d="M12 21V7" />
        <path d="M12 11c-2.8 0-4.4-1.5-4.4-4 2.8 0 4.4 1.5 4.4 4Z" />
        <path d="M12 11c2.8 0 4.4-1.5 4.4-4-2.8 0-4.4 1.5-4.4 4Z" />
        <path d="M12 16c-2.8 0-4.4-1.5-4.4-4 2.8 0 4.4 1.5 4.4 4Z" />
        <path d="M12 16c2.8 0 4.4-1.5 4.4-4-2.8 0-4.4 1.5-4.4 4Z" />
      </>
    ),
  },
];

export function WorkCard({ d }: { d: Dossier }) {
  const rows = WORK.filter((w) => d.work[w.key]);
  return (
    <section className="rise-in-late">
      <h2 className="px-1 mb-1.5 text-sm font-semibold text-ink-muted">Work suitability</h2>
      <div className="rounded-(--radius-card) bg-surface border border-line p-4">
        {rows.length === 0 ? (
          <p className="text-sm text-ink-muted">This pal does no base work.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            {rows.map((w) => (
              <li key={w.key} className="flex items-center gap-2 min-w-0">
                <svg
                  viewBox="0 0 24 24"
                  className="w-5 h-5 text-accent shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {w.icon}
                </svg>
                <span className="text-sm truncate">{w.label}</span>
                <span className="ml-auto tnum font-mono text-sm text-ink-muted shrink-0">
                  Lv {d.work[w.key]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
