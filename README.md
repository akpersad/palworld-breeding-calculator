# Hatchery

A personal Palworld 1.0 breeding planner PWA. What it does that public calculators don't:
your owned pals (with genders) live on-device with no account, and every suggestion is
gender-aware, because a pair of males breeds nothing.

## Tabs

- **Breed** — pick two parents, see the child. Flags whether your box can actually make the pair.
- **Find** — pick a target, see every parent pair, grouped: ready now / own both but wrong
  genders (with exactly which gender you're missing) / own one / own neither.
- **Plan** — shortest breeding chain from your box to a target. Bred intermediates count as
  either gender (re-hatch the egg); owned pals only count as the genders you have.
- **Box** — mark owned pals per gender, search, export/import JSON, clear.

## Data

1.0 breeding data (v26) from [PalCalc](https://github.com/tylercamp/palcalc) release v1.17.4,
datamined from the game files. Raw dumps live in `data/` (pinned inputs, committed);
`npm run data` regenerates `src/data/pals.json` (roster + gender ratios + a compact 299×299
child matrix + the two gendered Katress/Wixen combos) and copies pal icons to `public/pals/`.
When a game patch lands, replace `data/db.json` + `data/breeding.json` from a newer PalCalc
release and rerun.

Engine checks: `npx tsx scripts/verify-engine.mts`.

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

## Develop / deploy

```bash
npm run dev      # local, no login gate, in-memory store
npm run build    # production build
npm run e2e      # auth + sync smoke: signup, toggle, sign out, second account
vercel           # or push to a git repo linked to Vercel
```

PWA: on iPhone open the deployed URL in Safari → Share → Add to Home Screen. Offline works
after first load (service worker caches the shell, data ships in the JS bundle). Box data
lives in localStorage and syncs to the account's server box when signed in; Export still
makes a portable backup.
