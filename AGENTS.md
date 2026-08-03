# ⚠️ **DO NOT OVERWRITE THE REDIS DB. EVER. EVEN DURING TESTING.** ⚠️

**`.env.local` CONTAINS PRODUCTION KV/UPSTASH CREDENTIALS. ANY `next dev` SERVER OR TEST RUN AGAINST IT CAN SILENTLY WRITE TO THE REAL `hatchery:box` RECORD AND DESTROY THE USER'S SAVED PALS. THIS HAPPENED ONCE (2026-07-15) AND THE DATA WAS UNRECOVERABLE.**

**BEFORE running any dev server, test, or script that loads the app:**

- **NEVER seed or modify box localStorage in a browser pointed at a server using `.env.local`. The sync path (`src/lib/box.ts` → `/api/box`) will push it to production Redis last-write-wins.**
- **Run test servers with the KV env vars stripped, or with `BOX_STORE=memory` and no KV vars, so `/api/box` cannot reach production. The guard lives in `src/lib/server-store.ts` and covers account records (`hatchery:user:*`) and per-user boxes (`hatchery:box:*:default`) alike.**
- **NEVER write to, delete, or "clean up" the production Redis keys without the user's explicit approval in that conversation.**

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# CI

`.github/workflows/ci.yml` runs lint, build, all four verify scripts, and
both e2e drives on every PR and push to main. It uses no secrets and cannot
reach production Redis (the e2e servers force `BOX_STORE=memory`). If you
change a verify script's name or add one, update the workflow too.

# Breeding planner

Before touching `src/lib/planner.ts` or `src/lib/plan-cache.ts`, read
`PLANNER.md`: it maps the design, lists the invariants the fuzz harness
enforces, and gives the verification workflow. Any planner change must pass
`npx tsx scripts/verify-planner.mts` and `npx tsx scripts/verify-engine.mts`.

# Items tab (crafting calculator)

Item and structure data comes from a two-source scrape,
`scripts/fetch-items.mjs` (paldb.cc owns codes, icons, and current-patch
material lists; palworld.kimpton.io supplies batch yields, work, stations,
and tech levels, which paldb doesn't render). Its checked-in output is
`data/items.json` + `data/item-icons/`; `scripts/build-items.mjs` (part of
`npm run data`) compacts that into `src/data/items.json` and `public/items/`.
Re-scrape only when the game data version changes. The crafting math lives in
`src/lib/crafting.ts` (per-branch tree + pooled batch-exact totals; header
comment explains why those differ). Any change to it or to the dataset must
pass `npx tsx scripts/verify-crafting.mts`.

The bottom nav is user-configurable (Settings tab): `src/lib/settings.ts`
syncs a per-account record via `/api/settings` (`hatchery:settings:*`,
covered by the same server-store dev guard as the box). Settings also carry
`eggHours`, the world incubation setting behind every time estimate
(`src/lib/hatch.ts`: egg size from rarity, name stem from the primary
element shipped in `pals.json`). Pinned plan checklists follow the same
pattern via `/api/pins` (`hatchery:pins:*`, `src/lib/pins.ts` +
`src/lib/pins-shared.ts`), rendered by `PlanScreen`.

The Traits tab has its own planner, `src/lib/trait-planner.ts` (design notes
in its header; inheritance constants sourced from PalCalc). It plans from the
box's per-copy data (`src/lib/box-shared.ts`: copies with gender + passive
list + optional measured IVs, `p: null` = not entered yet): desired traits
and per-stat IV floors (`ivGoals`) go in, carriers and the cheapest partner
copies come out derived, with every pairing priced by the passive-pool AND
IV-inheritance rolls. Any change to it must pass
`npx tsx scripts/verify-trait-planner.mts`. The tab's UI flow (staged copy
entry via `src/components/CopySheet.tsx`, replanning only on Save,
alternatives, hatch checkpoints, persistence) has an end-to-end drive in
`scripts/e2e-traits.mts` (`npm run e2e:traits`; forces `BOX_STORE=memory`
like the smoke, so it is safe to run).
