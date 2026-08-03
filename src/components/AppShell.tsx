"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { identify, track } from "@/lib/analytics";
import { useSessionUser } from "@/lib/box";
import { useSettings } from "@/lib/settings";
import { NAV_SLOTS, type TabId } from "@/lib/settings-shared";
import { PALS, type Pal } from "@/lib/data";
import { BreedScreen } from "./BreedScreen";
import { FindScreen } from "./FindScreen";
import { PlanScreen } from "./PlanScreen";
import { TraitScreen } from "./TraitScreen";
import { BoxScreen } from "./BoxScreen";
import { AccountMenu } from "./AccountMenu";
import { TAB_META } from "./tab-meta";

// Lazy: keeps the directory's stats table (dex.json) and the item catalog
// (items.json) out of the main bundle. Mounted on first visit to the tab,
// then kept alive like the other screens.
const PalsScreen = dynamic(() => import("./PalsScreen").then((m) => m.PalsScreen), {
  loading: () => <p className="p-6 text-center text-ink-muted">Loading…</p>,
});
const ItemsScreen = dynamic(() => import("./ItemsScreen").then((m) => m.ItemsScreen), {
  loading: () => <p className="p-6 text-center text-ink-muted">Loading…</p>,
});
const SettingsScreen = dynamic(() => import("./SettingsScreen").then((m) => m.SettingsScreen), {
  loading: () => <p className="p-6 text-center text-ink-muted">Loading…</p>,
});

type Tab = TabId | "settings";

// Survives the unmount when a pal link navigates away from "/", so coming
// back lands on the same tab. Module state resets on a full reload, which
// keeps the first client render identical to the server-rendered default.
const session: { tab: Tab } = { tab: "breed" };

export function AppShell() {
  const [tab, setTabState] = useState<Tab>(() => session.tab);
  const [seen, setSeen] = useState<Set<Tab>>(() => new Set([session.tab]));
  const setTab = (t: Tab) => {
    session.tab = t;
    setTabState(t);
    setSeen((prev) => (prev.has(t) ? prev : new Set(prev).add(t)));
    track("tab_viewed", { tab: t });
  };
  const [planTarget, setPlanTarget] = useState<Pal | null>(null);

  // The five chosen tabs; Settings always takes the sixth slot.
  const navTabs: Tab[] = [...useSettings().tabs.slice(0, NAV_SLOTS), "settings"];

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

  // A hidden tab is still reachable (deep link, module-state default); only
  // the nav is customized. But if the DEFAULT landing tab isn't in this
  // account's nav, hop to their first chosen tab once settings are known.
  // One-shot so a mid-session layout change never yanks the active screen.
  const navKey = navTabs.join();
  /* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */
  useEffect(() => {
    if (session.tab === "breed" && tab === "breed" && !navTabs.includes("breed")) {
      setTab(navTabs[0]);
    }
  }, [navKey]);
  /* eslint-enable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

  // Non-lazy screens stay mounted so picks survive tab hops mid-game; lazy
  // ones (pals, items, settings) mount on first visit, then stay.
  const mounted = (t: Tab) => seen.has(t) || tab === t;

  return (
    <div className="flex flex-col min-h-dvh w-full max-w-md mx-auto">
      <header className="flex items-center justify-between px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2">
        <h1 className="text-2xl font-semibold">{TAB_META[tab].label}</h1>
        <div className="flex items-center gap-2.5">
          <span className="font-display text-lg text-accent select-none">Hatchery</span>
          <AccountMenu />
        </div>
      </header>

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
        {mounted("pals") && (
          <div hidden={tab !== "pals"}>
            <PalsScreen />
          </div>
        )}
        {mounted("items") && (
          <div hidden={tab !== "items"}>
            <ItemsScreen />
          </div>
        )}
        {mounted("settings") && (
          <div hidden={tab !== "settings"}>
            <SettingsScreen openTab={setTab} />
          </div>
        )}
      </main>

      <nav
        aria-label="Main"
        className="fixed bottom-0 inset-x-0 border-t border-line bg-surface-2/95 backdrop-blur-md"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="max-w-md mx-auto grid grid-cols-6">
          {navTabs.map((t) => {
            const active = tab === t;
            return (
              <button
                key={t}
                onClick={() => setTab(t)}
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
                  {TAB_META[t].icon}
                </svg>
                {TAB_META[t].label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
