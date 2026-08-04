# Hatchery

A personal Palworld 1.0 breeding planner PWA for a small friend group. What it does that
public calculators don't: your owned pals (with genders) live in your account's box, and
every suggestion is gender-aware, because a pair of males breeds nothing.

## Tabs

- **Breed** — pick two parents, see the child. Flags whether your box can actually make the pair.
- **Find** — pick a target, see every parent pair, grouped: ready now / own both but wrong
  genders (with exactly which gender you're missing) / own one / own neither.
- **Plan** — shortest breeding chain from your box to a target. Bred intermediates count as
  either gender (re-hatch the egg); owned pals only count as the genders you have. Every step
  says which gender to keep, the expected eggs at that pairing (real per-species gender
  odds, re-hatches included), the egg it hatches from (element + size), and an expected
  time (5 min per egg at the farm plus incubation from your world setting); the plan's
  totals sit up top, and equally short routes are broken toward the cheaper hatch. "Other
  routes" offers up to three alternative chains that start from different pals of yours,
  and lets you set any box pal the chain uses aside ("my only Anubis is my ride"): set-aside
  pals drop out of the planner's availability entirely, persist on the device
  (`hatchery.planavoid.v1`), and come back in one tap. A shown
  plan can be pinned: pinned plans are frozen checklists (one per target and mode) that
  live under the planner, with per-step check-off, one-tap "add the child to your box" in
  the gender the step needs, and progress synced to the account (`/api/pins`, same
  last-write-wins record shape as settings).
- **Traits** — funnel passive skills from the pals you own into a goal species. Declare the
  goal's desired traits once (named from the game list, or tracked unnamed; the same named
  passive on two pals fills one goal slot); every box copy that carries one becomes a carrier
  automatically. A copy's other passives ride along, dilute the inheritance pool, and the odds
  price that honestly; copies whose passives aren't entered yet, and plain partners the plan
  breeds fresh, are assumed to carry 2 ride-alongs, so a pal that only exists on paper never
  looks artificially cheaper than one you actually hatched and entered (logging a hatch with
  junk at or below the assumption keeps the route rather than rerouting it). Per
  pairing the plan picks the most efficient copy you own (and says which), pal data is entered
  through a staged copy editor that only replans on Save, and "Other routes" offers ranked
  alternatives when you'd rather not use the suggested starters. Every pairing has a
  "Hatched it" checkpoint: log the child's real passives and gender, it joins your box, and
  the rest of the plan recalculates from it (including telling you when re-hatching beats
  carrying a stray passive forward). A "Special Cakes" toggle makes every pairing name the
  wait-optimal cake next to its odds: Special Cake only where its forced 4-passive pass-down
  more than doubles the plain odds (clean multi-trait hops), Vegetable Cake everywhere else
  (identical odds to plain, but 2 eggs per bake halve the waits, so those lines also show
  the cake count; junk-shedding steps can never benefit from a Special Cake at all). Every
  pairing also shows its expected time, and when both parents are box copies with measured
  IVs, the best each stat can inherit ("can inherit IVs up to HP 85 · ATK 90"); equally
  junky copies tiebreak toward better IVs. The goal can also demand per-stat IV floors
  ("ATK 90+"): measured copies at or above a floor become carriers of it, every pairing's
  odds include the real IV inheritance roll (5/9 chance per stat, either parent equally,
  rerolls can luck past a floor), and keepers are hatched until the stats land, so routes
  are chosen and priced IV-aware end to end. The session (goal, desired traits, IV floors, route
  choices, cake toggle) persists per device (`src/lib/trait-store.ts`); the pals themselves
  live in the box and sync. Design and invariants: `src/lib/trait-planner.ts` header and
  `scripts/verify-trait-planner.mts`.
- **Box** — mark owned pals per gender, with optional per-copy depth: every copy you own with
  its gender, full passive list, and (optionally) measured IVs (0-100 per stat, any subset),
  edited through "Copies & passives" on a pal's page or straight from a Traits pairing.
  Search, export/import JSON, clear. Legacy exports (m/f flags) still import; each flag
  becomes one copy with passives not yet entered.
- **Pals** — the full directory: search, element and work-suitability filters, stat sorting.
  Every pal icon in the app links to its `/pal/[slug]` dossier page.
- **Items** — crafting calculator. Pick a craftable item or buildable structure plus a
  quantity; get the material tree (expand/collapse per node) and the pooled raw-material
  totals. Totals are batch-exact: demand per item is pooled across the whole plan before
  rounding up to craft batches (one 10-arrow craft covers two branches needing 5 each),
  which is why a node's per-branch number and the bottom totals can legitimately differ.
  The pickaxe toggle on any craftable node means "I'll gather this instead of crafting":
  it stops expanding everywhere in the plan and joins the raw totals. The working plan
  persists per device. Math and the tree/totals distinction: `src/lib/crafting.ts` header;
  checks: `scripts/verify-crafting.mts`.
- **Settings** — always the sixth tab. The bottom nav shows five of the seven tabs above;
  one ordered list picks which five and their order, and tapping any row opens that tab
  directly, so tabs below the divider stay one tap away (the nav is just the shortcut).
  Default: Breed · Plan · Traits · Box · Items. Also holds
  the world's incubation setting ("Time (h) to Incubate Massive Egg", default 72), which
  drives every time estimate. Synced to the account (`/api/settings`, last-write-wins like
  the box).

## Data

1.0 breeding data (v27) from [PalCalc](https://github.com/tylercamp/palcalc) release v1.18.3,
datamined from the game files (audited against it 2026-07-31; v27 also carries the scraped
`BreedingMechanics` inheritance weights that confirm the trait planner's constants). Raw dumps live in `data/` (pinned inputs, committed);
`npm run data` regenerates `src/data/pals.json` (roster + gender ratios + per-pal egg name
stems + a compact 299×299 child matrix + the two gendered Katress/Wixen combos),
`src/data/passives.json` (the 115
standard passive skills for the Traits tab), the server-side dossier/directory datasets, and
copies pal icons to `public/pals/`. When a game patch lands, replace `data/db.json` +
`data/breeding.json` from a newer PalCalc release and rerun.

Item and structure data (Items tab) comes from `scripts/fetch-items.mjs`, a two-source
scrape: paldb.cc owns internal codes, icons, and current-patch material lists;
palworld.kimpton.io supplies what paldb doesn't render (batch yields, work amounts,
stations, tech levels). Output is committed (`data/items.json` + `data/item-icons/`);
`npm run data` also compacts it into `src/data/items.json` and `public/items/` via
`scripts/build-items.mjs`. After a game patch, rerun the scrape too — its join and
validation steps fail loudly on drift (renamed ids, unresolvable materials, recipe
cycles). Scrape gotchas are documented in the script header and AGENTS.md.

Engine checks: `npx tsx scripts/verify-engine.mts`. Planner fuzz: `scripts/verify-planner.mts`
(breeding chains) and `scripts/verify-trait-planner.mts` (trait lineages). Crafting math and
dataset: `scripts/verify-crafting.mts`.

## Auth & accounts

Homegrown, invite-only accounts. Two env vars turn the gate on (unset = gate off, e.g. local
dev); on Vercel: Project → Settings → Environment Variables.

- `AUTH_SECRET` — signs the stateless session cookies (`openssl rand -hex 32`). Rotating it
  signs every device out.
- `INVITE_CODE` — required to create an account on /login; share it with the friend group.

Account records live at `hatchery:user:<name>` (scrypt-hashed passwords); each account has
its own box at `hatchery:box:<name>:default`, app settings (tab layout, incubation hours) at
`hatchery:settings:<name>`, and pinned plans at `hatchery:pins:<name>`. Session cookies are HMAC-signed usernames, so the proxy verifies
them without touching Redis. `scripts/migrate-box.mts` copies the pre-accounts
`hatchery:box` record into an account's box (dry run by default; see its header).

## Analytics

PostHog, armed only when `NEXT_PUBLIC_POSTHOG_KEY` is set at build time (Vercel env var;
unset = every hook is a no-op). Events are identified by account username. Besides
autocapture, the explicit signals: `tab_viewed`, `plan_viewed`, `trait_plan_viewed`,
`trait_hatch_logged`, `trait_alts_viewed`, `trait_alt_picked`, `trait_cake_toggled`,
`trait_reset`, `box_copies_saved`, `item_target_picked`, `settings_tabs_changed`,
`settings_egg_hours_changed`, `plan_pinned`, `plan_unpinned`, `plan_step_toggled`,
`plan_child_added`, `plan_alts_viewed`, `plan_alt_picked`, `plan_pal_set_aside`,
`plan_asides_cleared`.
Traffic proxies through `/ingest` (rewrites in `next.config.ts`) so content blockers keep it;
`/ingest` is exempt from the auth gate in `src/proxy.ts`, and must stay that way or the login
page's own pageviews bounce to /login. Wrappers live in `src/lib/analytics.ts`, boot in
`src/instrumentation-client.ts`. Note for tests: PostHog drops events from
webdriver/headless browsers, so Playwright runs must mask `navigator.webdriver` and
`navigator.userAgentData` to observe anything.

## Develop / deploy

```bash
npm run dev      # local, no login gate, in-memory store
npm run build    # production build
npm run e2e      # auth + sync smoke: signup, toggle, sign out, second account, items plan, settings sync, pinned plan checklist, plan other-routes
npm run e2e:traits  # Traits tab drive: staged copy entry, junk odds, IV ceilings, alternatives, hatch logging, reset
vercel           # or push to a git repo linked to Vercel
```

CI (`.github/workflows/ci.yml`) runs all of the above on every PR and push
to main: lint + build + the four verify scripts in one job, both Playwright
e2e drives in another. No secrets involved; the e2e servers force the
in-memory store.

PWA: on iPhone open the deployed URL in Safari → Share → Add to Home Screen. Offline works
after first load (service worker caches the shell, data ships in the JS bundle). Box data
lives in localStorage and syncs to the account's server box when signed in; Export still
makes a portable backup.
