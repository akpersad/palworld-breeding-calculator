# Hatchery

A personal Palworld 1.0 breeding planner PWA for a small friend group. What it does that
public calculators don't: your owned pals (with genders) live in your account's box, and
every suggestion is gender-aware, because a pair of males breeds nothing.

## Tabs

- **Breed** — pick two parents, see the child. Flags whether your box can actually make the pair.
- **Find** — pick a target, see every parent pair, grouped: ready now / own both but wrong
  genders (with exactly which gender you're missing) / own one / own neither.
- **Plan** — shortest breeding chain from your box to a target. Bred intermediates count as
  either gender (re-hatch the egg); owned pals only count as the genders you have.
- **Traits** — funnel passive skills from specific pals into a goal species. Enter each
  carrier's full passive list (named from the game list or left unnamed; the same named
  passive on two carriers fills one goal slot) and mark which passives should pass on; the
  rest ride along, dilute the inheritance pool, and the odds price that honestly. Plain
  partners can be annotated with the extras they actually carry. Every pairing has a
  "Hatched it" checkpoint: log the child's real passives and gender and the rest of the plan
  recalculates from it (including telling you when re-hatching beats carrying a stray passive
  forward). Progress persists per device (`src/lib/trait-store.ts`). Design and invariants:
  `src/lib/trait-planner.ts` header and `scripts/verify-trait-planner.mts`.
- **Box** — mark owned pals per gender, search, export/import JSON, clear.
- **Pals** — the full directory: search, element and work-suitability filters, stat sorting.
  Every pal icon in the app links to its `/pal/[slug]` dossier page.

## Data

1.0 breeding data (v26) from [PalCalc](https://github.com/tylercamp/palcalc) release v1.17.4,
datamined from the game files. Raw dumps live in `data/` (pinned inputs, committed);
`npm run data` regenerates `src/data/pals.json` (roster + gender ratios + a compact 299×299
child matrix + the two gendered Katress/Wixen combos), `src/data/passives.json` (the 115
standard passive skills for the Traits tab), the server-side dossier/directory datasets, and
copies pal icons to `public/pals/`. When a game patch lands, replace `data/db.json` +
`data/breeding.json` from a newer PalCalc release and rerun.

Engine checks: `npx tsx scripts/verify-engine.mts`. Planner fuzz: `scripts/verify-planner.mts`
(breeding chains) and `scripts/verify-trait-planner.mts` (trait lineages).

## Auth & accounts

Homegrown, invite-only accounts. Two env vars turn the gate on (unset = gate off, e.g. local
dev); on Vercel: Project → Settings → Environment Variables.

- `AUTH_SECRET` — signs the stateless session cookies (`openssl rand -hex 32`). Rotating it
  signs every device out.
- `INVITE_CODE` — required to create an account on /login; share it with the friend group.

Account records live at `hatchery:user:<name>` (scrypt-hashed passwords) and each account has
its own box at `hatchery:box:<name>:default`. Session cookies are HMAC-signed usernames, so
the proxy verifies them without touching Redis. `scripts/migrate-box.mts` copies the
pre-accounts `hatchery:box` record into an account's box (dry run by default; see its header).

## Analytics

PostHog, armed only when `NEXT_PUBLIC_POSTHOG_KEY` is set at build time (Vercel env var;
unset = every hook is a no-op). Events are identified by account username. Besides
autocapture, the explicit signals: `tab_viewed`, `plan_viewed`, `trait_plan_viewed`,
`trait_hatch_logged`, `trait_partner_extras`, `trait_reset`.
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
npm run e2e      # auth + sync smoke: signup, toggle, sign out, second account
npm run e2e:traits  # Traits tab drive: passive entry, junk odds, hatch logging, reset
vercel           # or push to a git repo linked to Vercel
```

PWA: on iPhone open the deployed URL in Safari → Share → Add to Home Screen. Offline works
after first load (service worker caches the shell, data ships in the JS bundle). Box data
lives in localStorage and syncs to the account's server box when signed in; Export still
makes a portable backup.
