# Hatchery — potential updates & improvements

Candidate work beyond v1, roughly ordered by leverage within each section.
Each item notes **value / effort** and hard dependencies. "Research" flags
mean the game mechanics need verification against 1.0 data before building.

North star unchanged: beat palworld.gg by knowing *your* box (genders, and
eventually passives) and planning real routes, not just showing pair tables.

**2026-07-31 research refresh.** Palworld left Early Access on 2026-07-10
(v1.0, update 1.100.427): 72 new pals (299 dataset entries), a breeding
*mutation* system, four new cake types that change egg economics and
inheritance odds, condensation cut from 116 to 48 copies, work suitability
rebalanced onto a 10-level scale, and new endgame systems (World Tree,
Awakening, Pal Surgery Table). Our dataset is already post-1.0 (db.json v26
at the time, since bumped to v27 by the 4.3 audit; 299 pals; rainbow
passives and the new cakes/structures are present in the scrapes), so the
gaps are *feature coverage*, not data staleness. Competitive
picture: PalCalc (Windows desktop, save-file import, IV-aware planning with
time estimates) is the only tool anywhere that knows your box at per-copy
fidelity; on the web nothing combines a persisted per-copy box with
probability-based planning, and **no tool anywhere ships a condensation
planner** ("copies needed" math). Sections 1.7–1.10, 4.3, and all of
section 6 come from this research pass.

---

## 1. Breeding engine & planning

### 1.1 Passive-skill planning — the headline feature ★
**Value: huge / Effort: large / Depends on: 2.1 (box model v2), research**

The reason people breed in Palworld at all is passives (Swift + Runner +
Musclehead + Ferocious, etc.). Today Hatchery plans species only. Full version:

- Track passives on owned pals (box model v2).
- Plan chains that *carry* wanted passives from source pals to the target
  species, showing per-step inheritance probability and expected egg count.
- "Cheapest source" lookup: which of my pals already hold the wanted passives.

Inheritance probabilities (chance of inheriting exactly N passives, direct vs
random pool) were datamined pre-1.0; **verify 1.0 didn't change the rates**
before implementing. Even a v1 that just tracks passives on box pals and shows
"parents share 3/4 wanted passives" beats every site that ignores your box.

**Shipped v1 (Traits tab, 2026-07-26):** per-plan trait carriers instead of
tracked passives — mark pals (species, gender, up to 4 trait slots each, each
slot a named passive from the full game list in `src/data/passives.json` or
left unnamed) plus a goal species, and `src/lib/trait-planner.ts` plans the
lineage that funnels every distinct trait into the goal. The same named
passive on two carriers is one goal slot (and two parents sharing their whole
trait set make the pass-down a guarantee); unnamed slots are each their own.
Search: carry moves (carrier × plain partner) and merge moves (carrier ×
carrier) over a (species × trait-subset) state space, priced in expected eggs
using PalCalc's reverse-engineered inheritance rates (inherit-all-of-pool:
100/60/30/10% for 1-4; ×40% no-random-extra for intermediate keepers).
Missing partners get prep chains from the main planner; partner chains price
marginally so shared intermediates count once. Verified by
`scripts/verify-trait-planner.mts`.

**Shipped v1.1 (full-passive odds + hatch checkpoints, 2026-07-27):** carriers
now take the pal's complete passive list, each entry marked pass-on or
riding-along. Unwanted passives dilute the inheritance pool and the planner
prices it exactly (hypergeometric pick over the 40/30/20/10 inherit roll), so
a junky holder taxes only the pairings it joins and the search can route
around it. Holders became search *sources* instead of layer nodes (a clean
bred copy of the same species+traits stays a distinct, reachable state), the
final hop into the goal is priced with the lenient covering-roll odds and
tracked separately, and plain partners can be annotated with the extras they
actually carry (`partnerJunk`). Every pairing has a "Hatched it" checkpoint:
log the child's real passives and gender, it joins the carriers as a hatched
pal, and the rest of the plan replans from reality, including flagging when
re-hatching beats breeding through a child that gained a stray passive.
Session state persists per device in `src/lib/trait-store.ts` with a
start-over reset; unnamed traits carry stable "#n" ids so logged hatches can
reference them. E2E drive: `scripts/e2e-traits.mts` (`npm run e2e:traits`).

**Shipped v2 (box-copies rework, 2026-07-29, PR #9):** the full version,
built on box model v2 (2.1). Desired traits are declared once on the goal;
every cataloged box copy carrying one becomes a carrier automatically, so the
"cheapest source" lookup is now just what the planner does: per species and
gender it uses the copy with the least junk and reports which one
(`TraitParent.copyId`). Copies without passives entered are assumed to carry
`ASSUMED_PASSIVES` (2) ride-alongs, so unentered pals never look artificially
cheaper than cataloged ones; when a species' male and female loads differ the
pairing is priced per gender. Passive entry stages in a copy-editor sheet
(`src/components/CopySheet.tsx`) and replans only on Save; "Other routes"
re-plans with avoid-lists (species/copies) for ranked alternatives; hatch
checkpoints log straight into the box. The per-plan carrier list, per-slot
wanted toggles, and `partnerJunk` annotations are gone. Session state moved
to `hatchery.traits.v2` (v1 carries over goal + desired traits + "#n"
counter; pal data now lives in the box). 1.1 is essentially complete.

**Shipped (2026-08-03, plan-stability fix):** plain partners the plan breeds
fresh now price at `ASSUMED_PASSIVES` (2) ride-alongs, same as uncataloged
copies. They were modeled clean, so a hypothetical partner always beat the
real one just hatched: logging a bred partner with even one passive made its
pairing look 5x worse (exact keeper, 40% -> 8%) and the optimizer rerouted
the "first, breed these partners" prep to a different species every time,
a treadmill the user could never exit. Now a logged hatch with junk at or
below the assumption keeps the route and improves its odds; regression
scenario ("fresh partner assumes junk" / "logged hatch keeps the pairing")
in `verify-trait-planner.mts`.

### 1.2 Cost-aware planning (fix the known quirk)
**Value: high / Effort: medium**

`planFor` minimizes *generations*, not effort. Two improvements:

- Minimize **total breeding steps** (count of pairs bred), not depth.
- Pluggable step costs: expected eggs to get a needed gender from
  `BreedingGenderProbability` (a 90% male species costs ~10 eggs for a female,
  and we already ship that data), plus a "you must catch this first" penalty
  for unowned parents. Surface the expected egg count on each plan step.

**Shipped (2026-07-31):** expected-egg pricing over the existing modes (the
steps-minimizing planner itself had already shipped with the beam rework).
`planEggs` prices each step from which genders later steps consume and the
child's real gender odds (1/p for a male, 1/(1-p) for a female, 1/p +
1/(1-p) - 1 for both, one egg for the target); the Plan tab shows "keep a
male · ~1.2 eggs" per step and the expected total in the header. Egg costs
are tie-breaks only, so every prior invariant holds: pair orientation within
a step (a 90%-male species fathers instead of mothers), plan selection at
equal step count (equal depth first in generations mode), and the plan
cache's remembered-vs-fresh comparison. The fuzz harness gained egg-sanity
and egg-monotonicity checks. The "catch this first" penalty is moot under
the current model: plans only ever use owned or bred parents.

### 1.3 Alternate plans and exclusions
**Value: medium-high / Effort: medium**

One plan is an answer; three plans are a decision. Show top-k distinct chains,
and let the user exclude a pal ("my only Anubis is my ride, don't breed her")
and re-plan. Exclusion is cheap: drop the pal from the availability seed.

**Shipped for the Traits tab (2026-07-29):** "Other routes" generates ranked
alternatives by re-planning with avoid-lists over box species/copies, and a
picked route persists in the session (undoable). Still open for the Plan tab.

**Shipped for the Plan tab (2026-08-04):** parity with Traits, same recipe.
"Other routes" on the plan header re-plans up to three alternatives by
setting the shown chain's first-step starters aside each round, and the same
sheet lists every box pal the chain breeds from with a one-tap "Set aside" —
the exclusion the sketch wanted ("my only Anubis is my ride"). Exclusion is
exactly the cheap version: set-aside pals drop out of the availability seed
(chains may still produce the species as an intermediate, which never
touches the owned pal). Set-asides persist per device
(`hatchery.planavoid.v1`), are surfaced under the plan header with a
"Use them again" reset, and also offered from the no-chain card. While any
are active the plan cache is bypassed both ways (a revived plan could route
through a set-aside pal, and a handicapped plan must not overwrite the
best-ever memory), so invariant 5 still holds for the full-box plan. No
planner or cache code changed; covered by a new smoke section (two disjoint
pairs to Mau: pick the alternative, persist across reload, set aside from
the sheet, bring them back). 1.3 done.

### 1.4 "What can I hatch right now?"
**Value: medium-high / Effort: small-medium**

Browse of every child producible in one step from the current box (both
genders in hand), grouped by "new species for you" vs "already owned".
The engine already computes this as wave 1 of the BFS; it just has no UI.
Pairs naturally with 1.5.

### 1.5 Paldeck completion mode
**Value: medium / Effort: medium / Depends on: 1.2 for good ordering**

Flip Plan around: instead of "how do I get X", show all unowned species ranked
by fewest steps from the box. "Best next egg" for completionists. Needs a
one-to-many variant of the planner (single BFS already reaches everything;
mostly a UI + plan-extraction problem).

### 1.6 Multi-target planning
**Value: medium / Effort: large**

Plan several wishlist targets at once, sharing intermediate parents instead of
recomputing chains independently (Steiner-tree-ish; a greedy heuristic over
shared intermediates is fine). Only worth it after 1.3/5.2 exist.

### 1.7 Cake-aware odds (Special Cake mode) ★
**Value: high / Effort: medium / Research: verify Special Cake weights**

1.0 made cake choice a real input to the inheritance model, and the trait
planner prices everything with plain-cake constants:

- **Special Cake** (tech 74): forces the inherit count to 4 (or the whole
  pool if smaller) and raises the child's passive cap to 6. That turns the
  40/30/20/10 roll into a guarantee — a "using Special Cake" toggle
  (global, or per-step for the expensive hops) collapses most funnel odds
  and would change which routes win. The passive cap of 6 also needs a
  per-copy field once children can carry it.
- **Vegetable Cake**: 2 eggs per cake. Doesn't change odds, but halves the
  material cost per egg — matters once plans price cakes (6.4) or time (1.8).
- **Mushroom / Extravagant Vegetable Cake**: IV bonus and 3% mutation rate;
  only relevant after 1.9/1.10.

Community consensus on Special Cake is "forced 4 from pool" but the exact
weight table isn't officially published — verify against game files or
paldb.cc before hardcoding. Constants live where the existing ones do
(`src/lib/trait-planner.ts`); `scripts/verify-trait-planner.mts` gains a
cake dimension.

**Shipped (2026-07-31, Special Cake mode):** research first (see the model
notes in the `trait-planner.ts` header): forced-4-from-pool is the best
available model (datamine-attributed via palmods' read of
`DA_BreedingItemEffectData`, not independently confirmed; PalCalc doesn't
model cakes at all, issue #208 open), and the "passive cap 6" claim is
debunked-leaning (single low-quality source vs PalCalc's scraped
`MaxTotalPassives = 4`), so no per-copy cap field was needed. Implementation:
a "Special Cakes" toggle on the Traits tab (persisted in the session store);
when on, every pairing states which cake to bake in its odds line. Forced-4
makes a clean pool a guaranteed keeper (4 desired: 100% vs 4% plain) but can
never hatch a clean sub-4 keeper from a junky pool, so wash steps correctly
avoid the Special Cake — this is why the toggle is effectively per-step, as
the original sketch wanted. Extended same day with Vegetable Cake awareness:
its 2 eggs per bake halve waits at unchanged odds, so cake choice compares
waiting time, not eggs — a pairing recommends the Special Cake only when its
odds more than double the plain odds, and Vegetable otherwise (it dominates
plain outright, and anyone at tech 74 has tech 47). Steps price in expected
eggs of the cake they recommend. Deeper cake material costing stays with
6.4; Mushroom/Extravagant (IV + mutation) wait on 1.9/1.10.

### 1.8 Expected-time pricing (eggs → hours)
**Value: medium-high / Effort: medium / Research: verify 1.0 incubation presets**

Plans price in expected eggs; players experience hours. The pieces are all
datamined: base egg interval 5 minutes (Philanthropist +100% per carrier and
stacking, Nocturnal on both parents keeps breeding running overnight,
Babysitter rainbow passive +30% production and incubation), and hatch time =
world setting ÷ size divisor (regular ÷12, large ÷2, huge ÷1) × comfort
multiplier. One world-setting slider (stored per account next to tab layout)
plus per-species egg size covers it. PalCalc already proves per-step time
estimates are the single most useful number on a plan step. Supersedes the
"Research" flag on 5.4; the two ship together.

**Shipped (2026-08-03, with 5.4):** research re-verified the model first
(PalCalc's `EggSizeMinRarity` + paldb.cc boundary probes + wiki.gg): egg size
is the child's rarity — regular below 5, Large 5-7, Huge 8+ (the old note's
"9+" was wrong at the 8 boundary) — the egg NAME comes from the primary
element (stems shipped per pal in `pals.json` via `build-data.mjs`), and the
divisors 12/2/1 held up. Math lives in `src/lib/hatch.ts`: hatch = setting ÷
divisor ÷ 2 (comfortable incubator assumed, the community-measured max), a
step's wall-clock = eggs × 5 min + one incubation tail, coarse `~` formatting
throughout. The world setting is `SettingsData.eggHours` (default 72, the
Settings tab's "Incubation time" field, account-synced). Surfaced on Plan
steps and totals, pinned checklist rows, Traits pairings, and Breed results.
Passive speed-ups (Philanthropist/Babysitter) deliberately unmodeled.

### 1.9 IV tracking and IV-aware tiebreaking
**Value: medium / Effort: medium-large / Depends on: box copy schema addition**

Endgame breeding is passives first, then IVs (per-stat: 30% father / 30%
mother / 40% reroll; mutated pals hatch 90–100). PalCalc's model is the right
scope ladder: (a) optional per-copy IV fields in the box (`iv: {hp, atk, def}`
on copies, null = unknown), (b) show max-possible-child IVs on pairings,
(c) IVs as a tiebreaker between otherwise-equal routes. Full IV routing
(min-parent-IV constraints in the search) only if the friend group actually
enters IV data — the entry cost is real, don't build past (b) until proven.
PalCalc v1.18.2 scraped IV inheritance probabilities from game files; use it
as the constants source like we did for passives. Concretely (from the 4.3
audit): `IVInheritanceWeights` 3/2/1 = 50% / 33.3% / 16.7% for inheriting
1/2/3 IVs, shipped in our pinned db v27's `BreedingMechanics` section; this
corrected PalCalc's older hand-measured 50/25/25 estimate.

**Shipped (2026-08-03), scope (a)+(b) plus the light half of (c):** box
copies take optional IVs (`iv: {h, a, d}`, each stat 0-100 and independently
omittable, entered behind a "+ IVs" chip in the copy sheet so the fast path
stays fast); Traits pairings whose parents are both measured box copies show
"can inherit IVs up to HP x · ATK y · DEF z" (per-stat max of the parents,
with the 5/9 per-stat inherit chance explained in the footer; constants
exported from `trait-planner.ts` as `IV_ROLL`/`IV_STAT_INHERIT`); and the
partner-copy pick tiebreaks equal junk loads toward the higher IV total, so
IV data can only improve a route, never re-price one.

**Shipped same day, full IV routing (user request: endgame optimizing for
IVs):** the Traits goal takes per-stat IV FLOORS (`PlanOptions.ivGoals`,
"ATK 90+"), each one a mask bit after the passive bits. A measured copy at
or above a floor carries it (and becomes a carrier even with no desired
passive); every pairing multiplies pKeep by the real roll — a stat slot
inherits with probability 5/9, split evenly between parents, and a rerolled
slot still clears the floor with (101-min)/101 — so floors carried by
both/one/neither parent cost 5/9 / 5/18 / ~nothing plus that luck term.
Pairings also relax into iv-superset layers at the luck odds, which is the
"hatch and hope" bootstrap when nothing measured reaches a floor. Passive
pool math is untouched (a pure-IV hop needs a junk-free pool to keep a
clean child; with no desired passives at all, passives are irrelevant), the
cake rule compares passive parts only, and hatch checkpoints log the
keeper's stats. Worst case (4 passives + 3 floors, 128 layers) plans in
~1s on desktop vs ~0.2s before; fine for replan-on-Save. Session floors
persist in `trait-store.ts`; model verified per-multiplier in
`verify-trait-planner.mts` (carry 0/1/2 scenarios, iv-only goals, fuzz
with random floors) and driven in `e2e-traits.mts`.

### 1.10 Mutation awareness
**Value: low-medium / Effort: small**

Every bred egg has a flat 1% mutation chance (3% with Extravagant Vegetable
Cake): mutated pals hatch Alpha, 90–100 IVs, condensation rank 2, and carry
one mutation-exclusive rainbow passive. No routing impact (it's a lottery),
but two cheap surfaces: an expected-mutations note on long plans ("~140 eggs:
expect 1–2 mutations"), and rainbow-passive handling in the trait planner
(they breed onward like normal passives but can never appear as random rolls —
same class as Legend, worth encoding so odds stay honest). Also note the Pal
Surgery Table (Disposable Implants) can move passives between pals outright;
at minimum the Traits tab should mention it as an escape hatch when a funnel
prices a passive absurdly high.

---

## 2. Box & data model

### 2.1 Box model v2: individuals, not species booleans ★
**Value: high (unlocks 1.1) / Effort: medium-large**

Today the box is `{ species: {m, f} }`. To plan passives (or answer "which of
my three Direhowls should I use") it needs to become a list of individuals:
`{ species, gender, passives[], nickname?, note? }` with counts. Design points:

- Migration: current data upgrades losslessly (one anonymous individual per
  owned gender). Export format gets a version field; import accepts both.
- UI cost is real: the fast ♂/♀ tap-toggle must survive. Adding an individual
  with passives should be optional depth, not required ceremony.
- Sync payload stays one JSON blob; nothing server-side changes.

**Shipped (2026-07-29, with the Traits v2 rework):** entries are per-copy
lists `{ id, g, p }` (gender + passive list; `p: null` = not entered yet, and
the trait planner then assumes 2 ride-alongs). Legacy `{m,f}` records parse as
one uncataloged copy per owned gender, so local caches and server records
migrate lazily through `sanitizeBox` with no version field needed; export/
import accepts both shapes. The ♂/♀ tap-toggle survived (on = add an
uncataloged copy, off = remove that gender's copies), and per-copy depth is
optional, entered through the CopySheet (pal pages, Traits pairings). Not
done: nickname/note fields.

### 2.2 Multiple boxes (worlds/saves)
**Value: medium / Effort: small-medium**

A second world means a second box. Local: namespace the storage key. Sync:
the Redis key already reserves the slot (`hatchery:box:<user>:default`; add
more box names). UI: a box switcher in the Box tab. Cheap now, annoying to
retrofit after passives data piles up.

### 2.3 Save-file import (desktop)
**Value: high / Effort: very large / Research**

The single biggest friction-remover: parse `Level.sav` (drag-and-drop on a
desktop browser) and populate the box automatically, with genders and passives.
PalCalc does this natively on Windows; the format is documented in
`palworld-save-tools`. Useless on iPhone, transformative for box upkeep.

Feasibility research (2026-07-31): in-browser parsing is proven —
iebb/PalworldSaveEditor (palworld.tf) parses saves fully client-side via
uesave-rs compiled to WASM. Caveat: uesave only decodes the generic UE
property tree; the pal data lives in Palworld-specific `RawData` byte blobs
that `palworld-save-tools` decodes with custom parsers, so the character-
container subset (`CharacterSaveParameterMap`) would need a TS/WASM port —
no maintained JS port exists. That port is the whole cost; scope is "read
species/gender/passives/IVs per pal", never write. 2.1 shipped, so this is
now unblocked; still gated on manual-entry pain being proven. A web app that
does this would be near-unique.

### 2.4 Undo for box edits
**Value: low-medium / Effort: small**

A 20-entry in-memory undo stack surfaced as a toast action after clear/import
("Box cleared. Undo"). Cheap insurance against fat fingers, matters more once
box data is richer.

---

## 3. Sync & infrastructure

### 3.1 Sync status surface
**Value: medium / Effort: small**

Sync is currently invisible, which is great until it fails silently. A small
"Synced just now / Offline, will retry" line in the Box tab footer plus a
manual "Sync now" tap. Also surfaces the enabled/disabled state so a
misconfigured deploy is diagnosable from the phone.

### 3.2 Merge instead of last-write-wins
**Value: medium / Effort: medium**

LWW loses data if two devices edit in the same window (phone offline in a
tunnel, laptop edits, phone comes back). Per-species `updatedAt` (or add/remove
tombstones) merged server-side turns that from "one device's session lost" into
"both sessions kept". Worth doing when/if a second device becomes routine.

### 3.3 Passkey login (WebAuthn)
**Value: medium / Effort: medium**

Replace per-account passwords with Face ID via passkeys. Kills the last login
friction on iPhone and gives accounts a recovery story (today a forgotten
password means deleting the `hatchery:user:<name>` record so the friend can
re-sign up; their box survives). The session-cookie mechanism stays; /login,
/api/login, /api/signup change, credentials store next to the account record.

### 3.4 CI on GitHub Actions
**Value: medium / Effort: small**

`tsc`, `eslint`, `verify-engine.mts`, and `npm run e2e` (checked in 2026-07:
signup → toggle → sync → sign out → second account, against the in-memory
store) on every push. The pieces all exist; this is just the workflow file.

**Shipped (2026-07-31):** `.github/workflows/ci.yml`, two parallel jobs on
push-to-main and PRs. `checks`: lint, `next build` (typechecks), then all
four verify harnesses (engine, crafting, trait-planner, planner fuzz last
as the long pole). `e2e`: Playwright chromium, both drives (`npm run e2e`,
`npm run e2e:traits`). No secrets: the e2e scripts self-spawn dev servers
with `BOX_STORE=memory` and test-only auth env, and `.env*` is gitignored,
so CI cannot reach production Redis. `tsx` pinned as a devDependency so
runs are reproducible.

---

## 4. Data pipeline & patch upkeep

### 4.1 Patch update workflow
**Value: high (inevitable) / Effort: small-medium**

Palworld will patch; breeding data will drift. Concretely:

- Pin + document the palcalc release the data came from (currently v1.18.3).
- `npm run data -- --diff`: regenerate and print added/removed/changed pals
  and combos before committing.
- Show the dataset version in the app (login screen footer), so a stale deploy
  is visible.
- Periodically validate against a second source (paldb.cc) — the beckerfelipee
  CSVs already caught classes of errors (phantom entries, missing pals).

### 4.2 Icon/data integrity check in CI
**Value: low / Effort: tiny**

`build-data.mjs` already throws on missing icons; run it in CI so a bad data
update can't deploy.

### 4.3 1.0 data audit (one-time)
**Value: medium / Effort: small / Research**

The dataset is post-1.0 (v26, 299 pals, rainbow passives present), but the
research pass surfaced points where sources conflict and our pinned data
should be spot-checked against paldb.cc's 1.0 dump:

- Whether tower bosses (Grizzbolt, Lyleen, Orserk, Shadowbeak, Bastigor)
  became same-species-only in 1.0 or kept their unique combos (wiki.gg still
  lists Mossanda + Rayhound = Grizzbolt; some 1.0 lists say breed-locked).
- Whether 1.0 added gender-dependent combos beyond Katress/Wixen.
- The new 1.0 legendaries (Astralym, Neptilius) and the Xeno line: present
  and correctly breed-locked in our matrix?
- Passive list drift: 1.0 added World Tree tradeoff passives (e.g.
  Twin-Edged Holy Blade) — are they in `src/data/passives.json`, and should
  they be (inheritable or not)?
- PalCalc pin: we're on v1.17.4; v1.17.6–v1.18.2 (all July 2026) carried
  1.0 compatibility fixes and re-scraped constants. Diff a data regen from
  the latest release (`npm run data -- --diff` from 4.1 makes this cheap).

**Shipped (2026-07-31):** audited against PalCalc v1.18.3's game-file scrape
(db v27) plus paldb.cc/wiki.gg cross-checks. Every question resolved, and
the shipped matrix needed no fixes:
- Tower bosses ARE breed-locked in 1.0 (self-pair only): the old EA combos
  are gone (Mossanda + Rayhound now makes Lullu) and our matrix agrees.
  Variant bosses keep unique combos (Menasting + Lyleen = Lyleen Noct,
  Faleris + Jormuntide = Faleris Aqua, Helzephyr + Frostallion = Frostallion
  Noct, Bellanoir Libero + Bellanoir = Bellanoir) — all present. 25 species
  are self-only in our data (26 counting the cosmetic Gumoss Special); base
  Gumoss breeds normally (52 combos), matching game data even though
  community "breed-locked" lists name it.
- No new gender-dependent combos: Katress/Wixen remain the only two rules.
- Astralym is correctly absent (Paldeck-only final boss, unobtainable, no
  breeding data in the game files); Neptilius and the Xeno line are present
  and correctly self-only.
- Passive drift: the 7 World Tree tradeoff passives (Twin-Edged Holy Blade
  etc., rank 5) and 5 mutation/rainbow passives are in
  `src/data/passives.json` and belong there — they are parent-inheritable
  and only excluded from random rolls (`RandomInheritanceAllowed: false`, a
  flag we don't ship yet; it only matters for 1.10-style bookkeeping).
- Pin bumped v1.17.4 → v1.18.3 (db v26 → v27): breeding combos, pal data,
  and gender ratios byte-equal apart from entry ordering. v27 adds the
  scraped `BreedingMechanics` weights, which confirm the trait planner's
  hardcoded constants from the game files (PassiveInheritanceWeights 4/3/2/1
  and PassiveRandomWeights 4/3/2/1 = the 40/30/20/10 rolls) and correct the
  IV constants for 1.9. The only regenerated output change was the embedded
  dataset version string.

---

## 5. Workflow features (UX with teeth)

### 5.1 Plan checklist with progress ★
**Value: high / Effort: medium**

A plan today is read-only; a breeding session is 30 minutes of tab-switching.
Make plan steps checkable, persist progress (it syncs now), and when a step
completes, offer "add child to box" in one tap. Multiple pinned plans. This
turns Hatchery from a calculator into the thing you actually run during play.

**Shipped (2026-08-03):** a "Pin plan" button freezes the shown plan into a
checklist card under the planner (one pin per target and mode; re-pinning
replaces the snapshot and keeps the checks whose steps survived). Steps
check off individually (progress keyed by the step's child, which is unique
within a plan), and a checked step offers one-tap "Add ♂/♀ to box" chips for
exactly the genders the step tells you to keep, minus what the box already
has. Cards re-validate against the live box through `reviveSteps`: ownership
flags stay fresh, and a box that no longer executes the frozen chain gets a
note instead of a broken card. Storage is `src/lib/pins-shared.ts` +
`src/lib/pins.ts` + `/api/pins` (`hatchery:pins:<user>`), a third synced
record cut from the settings pattern: LWW by updatedAt, per-account, covered
by the same dev-store guard. Unpinning is two-tap to protect progress.

### 5.2 Wishlist
**Value: medium / Effort: small-medium**

Pin target pals. Wishlist entries show live distance-from-box ("2 steps away")
and feed 1.6 later. Cheap once planner results are cached per box state.

### 5.3 Picker filters & sorting
**Value: medium / Effort: small-medium**

The pal picker is name-search only. Add element and work-suitability filters
(data already in db.json, currently unused in-app), owned/unowned filter, and
sort by paldex/name. Matters most inside Find ("fire pal I can actually make").

### 5.4 Egg & hatch-time annotations
**Value: low-medium / Effort: small / Research**

Show egg type (and hatch time) on plan steps and breed results if present in
db.json; verify against 1.0. Helps decide whether a 6-step chain is an evening
or a weekend.

**Shipped (2026-08-03, with 1.8):** db.json has no egg data, so the pipeline
derives it (element stem at build time, size from rarity at runtime; see the
1.8 note). Plan steps show "Large Damp Egg · ~1.4 h", Breed results show the
egg and its hatch time.

### 5.5 Full offline PWA
**Value: medium / Effort: small-medium**

Precache all pal icons (~300 small PNGs) and the shell on install instead of
runtime-caching, plus a "new version available" toast wired to sw.js version
changes. Playing docked with no Wi-Fi shouldn't show broken image circles.

### 5.6 Manifest shortcuts & share target
**Value: low / Effort: tiny-small**

Long-press app icon → jump straight to Box or Plan (manifest `shortcuts`).
Optionally register as a share target so a `hatchery-box.json` file shared
from anywhere imports directly.

---

## 6. New game systems (1.0 research, 2026-07-31)

The box is the moat; each of these applies it to a system no tool serves
from owned inventory. Ordered by (vacancy of niche × fit with what we have).

### 6.1 Condensation planner ★
**Value: high / Effort: small-medium**

1.0 cut condensation to 4/8/12/24 copies per star (48 total for 4-star,
was 116), and **no tool anywhere does the copies-needed math against an
owned box** — every calculator site stops at breeding pairs. We already
track per-copy inventory, so the core feature is nearly free: pick a
species (and a keeper copy), see "you own 12, need 36 more for 4-star",
with the ladder broken down per star. Natural extensions, each optional:

- Wire into Plan/Traits: "breed 36 fodder copies" is just the existing
  pair repeated — with 1.8 it gets a time estimate.
- Mutation credit: mutated pals hatch at condensation rank 2 (worth 12
  copies) — a checkbox on the keeper.
- Per-star payoff display: +5% stats per star, partner skill +1, and
  (4-star) +1 to every work suitability — data is in db.json.

Subspecies count separately (Jolthog vs Jolthog Cryst), which our
species-keyed box already gets right.

### 6.2 Box-aware base crew ("who works here?")
**Value: medium-high / Effort: medium**

1.0 rebalanced all work suitability onto a 10-level scale and made it
buildable (condensation +1/star, handbooks). Tools exist (AleForge Base
Builder, PalMods Workforce Optimizer) but all take hand-picked rosters —
none read an owned box. Ours can: per work type, rank *your* pals; or
inverse, "best 15-pal crew from the box for these structures", accounting
for work-speed passives (Artisan, Serious, Work Slave). The Pals tab
already ships suitability filters, so v1 is mostly a new view over
existing data joined with the box. Verify our suitability data is on the
10-level scale (4.3).

### 6.3 Type chart and box-aware boss counters
**Value: medium / Effort: small**

The 9-element effectiveness chart is tiny, static data we already ship
(db.json `Elements`), and every competitor has a lookup page. The box
twist nobody has: "Bellanoir is Dark — here are the Dragon pals *you own*,
best first". A single dossier-page section plus a small boss list. Verify
the super-effective multiplier (sources conflict: 1.5× vs 2×) before
displaying numbers rather than arrows.

### 6.4 Breeding-ops costing (cake math into plans)
**Value: medium / Effort: small / Depends on: Items tab (shipped)**

One egg costs one cake (5 flour, 8 berries, 7 milk, 8 eggs, 2 honey;
Vegetable Cake covers 2 eggs). A plan that says "~30 eggs" can also say
"= 15 Vegetable Cakes = 75 flour…" by feeding expected-egg counts through
the crafting calculator we already have. Cheap, and makes the two halves
of the app compose. Raid-prep checklists (Summoning Altar + slab + cakes
+ food for the fight) are the same trick pointed at raids, if the group
ever runs Bellanoir/Xenolord.

### 6.5 Explicitly not doing (unchanged instincts)

Catch-rate calculator (commodity feature, approximate formula, every site
has one), interactive maps (paldb/palworld.gg own this), tier lists,
Awakening/Statue-of-Power trackers (post-hatch enhancement with no
planning depth), active-skill inheritance planning (skill fruits make it
moot — revisit only if the group asks), and anything social/public.

---

## 7. Suggested sequencing

The 2026-07-31 user-ordered queue shipped through row 7 (see history below).
On 2026-08-04 the user pulled 1.3 forward (shipped same day) and moved
everything else to a single unordered backlog: nothing is queued next until
something gets pulled.

Backlog, unordered (pull forward when wanted): 6.4 breeding-ops costing,
6.3 boss counters, 1.4 "what can I hatch right now?", 6.1 condensation
planner, 6.2 box-aware base crew, 2.3 save-file import, 4.1 patch update
workflow, 4.2 icon/data integrity check in CI, 3.1 sync status, 2.2
multiple boxes, 5.3 picker filters, 2.4 box undo, 5.5 full offline icons,
5.6 manifest shortcuts, 3.2 sync merge, 3.3 passkey login, 1.5 Paldeck
completion, 1.10 mutation notes, 1.6 multi-target planning.

Shipped, kept for history: 2.1 box model v2 (2026-07-29); 1.1 passive
planning v1/v1.1/v2 (2026-07-26 → 2026-07-29); queue rows 1-4 (3.4 CI,
4.3 data audit, 1.7 cake odds, 1.2 egg pricing) 2026-07-31; rows 5-7
(1.9 IVs, 5.1 plan checklist, 1.8+5.4 expected time) 2026-08-03; 1.3
alternate plans + exclusions on the Plan tab 2026-08-04.

Items deliberately not listed: monetization, social features.
Personal tool; the locked decisions still stand except where noted (sync
softened "no backend" with approval, 2026-07-13; accounts/multi-user shipped
with approval, 2026-07-26, to launch to the friend group — invite-only
homegrown auth, per-user boxes, see README "Auth & accounts"; "no analytics"
lifted with approval, 2026-07-26 — PostHog, usage by friend, see README
"Analytics").

Shipped outside this roadmap (user-requested, 2026-07-30): the Items tab
(crafting calculator over scraped item/structure data, batch-exact totals)
and the Settings tab (user-ordered bottom nav, five of seven tabs shown,
account-synced) — see README "Tabs" and AGENTS.md "Items tab". The nav now
scales past the old fixed bar, which unblocks future tabs without crowding.
