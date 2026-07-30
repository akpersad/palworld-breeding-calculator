# Hatchery — potential updates & improvements

Candidate work beyond v1, roughly ordered by leverage within each section.
Each item notes **value / effort** and hard dependencies. "Research" flags
mean the game mechanics need verification against 1.0 data before building.

North star unchanged: beat palworld.gg by knowing *your* box (genders, and
eventually passives) and planning real routes, not just showing pair tables.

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

### 1.2 Cost-aware planning (fix the known quirk)
**Value: high / Effort: medium**

`planFor` minimizes *generations*, not effort. Two improvements:

- Minimize **total breeding steps** (count of pairs bred), not depth.
- Pluggable step costs: expected eggs to get a needed gender from
  `BreedingGenderProbability` (a 90% male species costs ~10 eggs for a female,
  and we already ship that data), plus a "you must catch this first" penalty
  for unowned parents. Surface the expected egg count on each plan step.

### 1.3 Alternate plans and exclusions
**Value: medium-high / Effort: medium**

One plan is an answer; three plans are a decision. Show top-k distinct chains,
and let the user exclude a pal ("my only Anubis is my ride, don't breed her")
and re-plan. Exclusion is cheap: drop the pal from the availability seed.

**Shipped for the Traits tab (2026-07-29):** "Other routes" generates ranked
alternatives by re-planning with avoid-lists over box species/copies, and a
picked route persists in the session (undoable). Still open for the Plan tab.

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
`palworld-save-tools`. Would need the parser compiled to WASM or a port of the
relevant subset. Useless on iPhone, transformative for box upkeep. Park until
2.1 exists and the manual-entry pain is proven.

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

---

## 4. Data pipeline & patch upkeep

### 4.1 Patch update workflow
**Value: high (inevitable) / Effort: small-medium**

Palworld will patch; breeding data will drift. Concretely:

- Pin + document the palcalc release the data came from (currently v1.17.4).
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

---

## 5. Workflow features (UX with teeth)

### 5.1 Plan checklist with progress ★
**Value: high / Effort: medium**

A plan today is read-only; a breeding session is 30 minutes of tab-switching.
Make plan steps checkable, persist progress (it syncs now), and when a step
completes, offer "add child to box" in one tap. Multiple pinned plans. This
turns Hatchery from a calculator into the thing you actually run during play.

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

## 6. Suggested sequencing

| Order | Item | Why first |
|---|---|---|
| 1 | 3.4 CI + checked-in e2e | Everything after gets cheaper and safer |
| 2 | 1.2 cost-aware planning | Fixes the known quirk; pure engine work, no model changes |
| 3 | 5.1 plan checklist | Biggest daily-use win with current data model |
| 4 | 2.1 box model v2 — shipped 2026-07-29 | The foundation the headline feature needs |
| 5 | 1.1 passive planning — shipped 2026-07-29 | The moat; nothing else out there does this against *your* box |
| 6 | 3.1 sync status, 2.2 multi-box, 5.3 filters | Fast follows, mostly independent |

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
