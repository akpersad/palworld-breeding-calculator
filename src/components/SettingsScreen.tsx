"use client";

import { useState } from "react";
import { track } from "@/lib/analytics";
import { useSettings, setEggHours, setTabOrder } from "@/lib/settings";
import { DEFAULT_TABS, NAV_SLOTS, type TabId } from "@/lib/settings-shared";
import { TAB_META } from "./tab-meta";

/**
 * Settings tab. One list orders every selectable tab; the first NAV_SLOTS
 * are the bottom nav, everything below the divider is hidden. Moving a row
 * across the divider is how tabs get shown or hidden, so the count of
 * visible tabs can never drift from the five slots the nav has.
 */

function Arrow({ dir }: { dir: "up" | "down" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4.5 h-4.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {dir === "up" ? <path d="m6 14 6-6 6 6" /> : <path d="m6 10 6 6 6-6" />}
    </svg>
  );
}

export function SettingsScreen({ openTab }: { openTab: (tab: TabId) => void }) {
  const { tabs, eggHours } = useSettings();
  // Draft while typing, committed on blur/enter so half-typed numbers don't
  // clamp underfoot; null = not editing, show the stored value.
  const [hoursDraft, setHoursDraft] = useState<string | null>(null);

  const commitHours = () => {
    if (hoursDraft === null) return;
    const n = Number(hoursDraft);
    if (Number.isFinite(n) && hoursDraft.trim() !== "") {
      setEggHours(n);
      track("settings_egg_hours_changed", { hours: n });
    }
    setHoursDraft(null);
  };

  const move = (from: number, delta: -1 | 1) => {
    const to = from + delta;
    if (to < 0 || to >= tabs.length) return;
    const next = [...tabs];
    [next[from], next[to]] = [next[to], next[from]];
    setTabOrder(next);
    track("settings_tabs_changed", { tabs: next.slice(0, NAV_SLOTS).join(",") });
  };

  const isDefault = tabs.join() === DEFAULT_TABS.join();

  const row = (id: TabId, i: number) => {
    const meta = TAB_META[id];
    return (
      <li key={id} className="flex items-center gap-3 px-3 py-2 min-h-[56px] not-first:border-t not-first:border-line">
        <button
          onClick={() => openTab(id)}
          aria-label={`Open ${meta.label}`}
          className="pressable flex items-center gap-3 flex-1 min-w-0 text-left"
        >
          <svg
            viewBox="0 0 24 24"
            className={`w-6 h-6 shrink-0 ${i < NAV_SLOTS ? "text-accent" : "text-ink-muted"}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {meta.icon}
          </svg>
          <span className={`flex-1 truncate font-medium ${i < NAV_SLOTS ? "" : "text-ink-muted"}`}>
            {meta.label}
          </span>
        </button>
        <button
          onClick={() => move(i, -1)}
          disabled={i === 0}
          aria-label={`Move ${meta.label} up`}
          className="pressable w-11 h-11 flex items-center justify-center rounded-full text-ink-muted disabled:opacity-30"
        >
          <Arrow dir="up" />
        </button>
        <button
          onClick={() => move(i, 1)}
          disabled={i === tabs.length - 1}
          aria-label={`Move ${meta.label} down`}
          className="pressable w-11 h-11 flex items-center justify-center rounded-full text-ink-muted disabled:opacity-30"
        >
          <Arrow dir="down" />
        </button>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <section>
        <h2 className="text-xl font-semibold mb-1">Bottom navigation</h2>
        <p className="text-sm text-ink-muted mb-3">
          The first {NAV_SLOTS} tabs show in the bottom bar, in this order. Settings always keeps
          the last spot. Tap any tab here to open it, hidden ones included; the bar is just the
          shortcut. Synced to your account.
        </p>
        <ul className="rounded-(--radius-card) bg-surface border border-line">
          {tabs.slice(0, NAV_SLOTS).map((id, i) => row(id, i))}
          <li
            aria-hidden
            className="px-3 py-1.5 border-t border-line bg-bg text-xs font-semibold uppercase tracking-wide text-ink-muted"
          >
            Hidden
          </li>
          {tabs.slice(NAV_SLOTS).map((id, i) => row(id, NAV_SLOTS + i))}
        </ul>
        {tabs.length <= NAV_SLOTS && (
          <p className="text-sm text-ink-muted mt-2">Every tab is shown.</p>
        )}
        {!isDefault && (
          <button
            onClick={() => {
              setTabOrder([...DEFAULT_TABS]);
              track("settings_tabs_changed", { tabs: "default" });
            }}
            className="pressable mt-3 px-4 h-11 rounded-full border border-line text-sm font-medium"
          >
            Reset to default
          </button>
        )}
      </section>

      <section>
        <h2 className="text-xl font-semibold mb-1">Incubation time</h2>
        <p className="text-sm text-ink-muted mb-3">
          Your world&apos;s &ldquo;Time (h) to Incubate Massive Egg&rdquo; setting. Hatchery uses
          it for the time estimates on plans and breeding results. Synced to your account.
        </p>
        <div className="rounded-(--radius-card) bg-surface border border-line px-3 py-2 flex items-center gap-3 min-h-[56px]">
          <span className="flex-1 font-medium">Hours per Huge Egg</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={240}
            value={hoursDraft ?? String(eggHours)}
            onChange={(e) => setHoursDraft(e.target.value)}
            onBlur={commitHours}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            aria-label="Hours to incubate a Huge Egg"
            className="tnum w-20 h-11 text-center font-semibold bg-bg border border-line rounded-(--radius-row) [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
        </div>
        <p className="text-sm text-ink-muted mt-2">
          Match your world settings. Difficulty presets: Casual 0.5, Normal 1, Hard 2. Dedicated
          servers often use custom values; 0 means eggs hatch instantly. Large Eggs take half of
          it, regular eggs a twelfth. Estimates assume the incubator is kept comfortable, which
          doubles the speed.
        </p>
      </section>
    </div>
  );
}
