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

## Auth

The whole app sits behind a password when `APP_PASSWORD` is set (unset = gate off, e.g. local
dev). Login stores a hashed long-lived cookie so you enter it once per device. On Vercel:
Project → Settings → Environment Variables → `APP_PASSWORD`.

## Develop / deploy

```bash
npm run dev      # local, no password
npm run build    # production build
vercel           # or push to a git repo linked to Vercel
```

PWA: on iPhone open the deployed URL in Safari → Share → Add to Home Screen. Offline works
after first load (service worker caches the shell, data ships in the JS bundle). Box data is
localStorage only, so use Export for backups before clearing Safari data.
