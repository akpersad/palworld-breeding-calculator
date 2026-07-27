"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { identify, track } from "@/lib/analytics";
import { useSessionUser } from "@/lib/box";
import { PALS, type Pal } from "@/lib/data";
import { BreedScreen } from "./BreedScreen";
import { FindScreen } from "./FindScreen";
import { PlanScreen } from "./PlanScreen";
import { TraitScreen } from "./TraitScreen";
import { BoxScreen } from "./BoxScreen";
import { AccountMenu } from "./AccountMenu";

// Lazy: keeps the directory's stats table (dex.json) out of the main bundle.
// Mounted on first visit to the tab, then kept alive like the other screens.
const PalsScreen = dynamic(() => import("./PalsScreen").then((m) => m.PalsScreen), {
  loading: () => <p className="p-6 text-center text-ink-muted">Loading…</p>,
});

type Tab = "breed" | "find" | "plan" | "traits" | "box" | "pals";

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  {
    id: "breed",
    label: "Breed",
    icon: (
      // egg
      <path d="M12 3.5c3.5 0 6.5 5 6.5 9.5a6.5 6.5 0 1 1-13 0C5.5 8.5 8.5 3.5 12 3.5Z" />
    ),
  },
  {
    id: "find",
    label: "Find",
    icon: (
      // magnifier
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="m20 20-3.8-3.8" />
      </>
    ),
  },
  {
    id: "plan",
    label: "Plan",
    icon: (
      // route
      <>
        <circle cx="6" cy="5.5" r="2" />
        <circle cx="18" cy="18.5" r="2" />
        <path d="M8 5.5h6a4 4 0 0 1 0 8H10a4 4 0 0 0 0 8h6" transform="scale(1 0.92) translate(0 1)" />
      </>
    ),
  },
  {
    id: "traits",
    label: "Traits",
    icon: (
      // sparkles
      <>
        <path d="M11 4.5l1.5 3.8 3.8 1.5-3.8 1.5L11 15.1l-1.5-3.8-3.8-1.5 3.8-1.5L11 4.5Z" />
        <path d="M17.75 14.5l.85 2.15 2.15.85-2.15.85-.85 2.15-.85-2.15-2.15-.85 2.15-.85.85-2.15Z" />
      </>
    ),
  },
  {
    id: "box",
    label: "Box",
    icon: (
      // box / archive
      <>
        <rect x="4" y="4" width="16" height="5" rx="1.5" />
        <path d="M5.5 9v8.5A2.5 2.5 0 0 0 8 20h8a2.5 2.5 0 0 0 2.5-2.5V9" />
        <path d="M10 13h4" />
      </>
    ),
  },
  {
    id: "pals",
    label: "Pals",
    icon: (
      // directory grid
      <>
        <rect x="4" y="4" width="7" height="7" rx="1.5" />
        <rect x="13" y="4" width="7" height="7" rx="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" />
        <rect x="13" y="13" width="7" height="7" rx="1.5" />
      </>
    ),
  },
];

const TITLES: Record<Tab, string> = {
  breed: "Breed",
  find: "Find",
  plan: "Plan",
  traits: "Traits",
  box: "Box",
  pals: "Pals",
};

// Survives the unmount when a pal link navigates away from "/", so coming
// back lands on the same tab. Module state resets on a full reload, which
// keeps the first client render identical to the server-rendered default.
const session: { tab: Tab } = { tab: "breed" };

export function AppShell() {
  const [tab, setTabState] = useState<Tab>(() => session.tab);
  const [palsSeen, setPalsSeen] = useState(() => session.tab === "pals");
  const setTab = (t: Tab) => {
    session.tab = t;
    setTabState(t);
    if (t === "pals") setPalsSeen(true);
    track("tab_viewed", { tab: t });
  };
  const [planTarget, setPlanTarget] = useState<Pal | null>(null);

  // Attribute events to the signed-in account (usage reads by name).
  const sessionUser = useSessionUser();
  useEffect(() => {
    if (sessionUser) identify(sessionUser);
  }, [sessionUser]);

  // A pal page's "Plan a breeding path" link lands here as /?plan=slug.
  // One-shot URL -> state sync, applied after mount (not during render)
  // so hydration matches the statically prerendered breed tab.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get("plan");
    if (!slug) return;
    const pal = PALS.find((p) => p.icon === slug && !p.dup);
    if (pal) {
      setPlanTarget(pal);
      setTab("plan");
    }
    window.history.replaceState(null, "", "/");
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  return (
    <div className="flex flex-col min-h-dvh w-full max-w-md mx-auto">
      <header className="flex items-center justify-between px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2">
        <h1 className="text-2xl font-semibold">{TITLES[tab]}</h1>
        <div className="flex items-center gap-2.5">
          <span className="font-display text-lg text-accent select-none">Hatchery</span>
          <AccountMenu />
        </div>
      </header>

      {/* all screens stay mounted so picks survive tab hops mid-game */}
      <main className="flex-1 px-4 pb-32">
        <div hidden={tab !== "breed"}>
          <BreedScreen />
        </div>
        <div hidden={tab !== "find"}>
          <FindScreen />
        </div>
        <div hidden={tab !== "plan"}>
          <PlanScreen goToBox={() => setTab("box")} initialTarget={planTarget} />
        </div>
        <div hidden={tab !== "traits"}>
          <TraitScreen />
        </div>
        <div hidden={tab !== "box"}>
          <BoxScreen active={tab === "box"} />
        </div>
        {palsSeen && (
          <div hidden={tab !== "pals"}>
            <PalsScreen />
          </div>
        )}
      </main>

      <nav
        aria-label="Main"
        className="fixed bottom-0 inset-x-0 border-t border-line bg-surface-2/95 backdrop-blur-md"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="max-w-md mx-auto grid grid-cols-6">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 pt-2.5 pb-2 min-h-[52px] text-xs font-medium ${
                  active ? "text-accent" : "text-ink-muted"
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="w-6 h-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {t.icon}
                </svg>
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
