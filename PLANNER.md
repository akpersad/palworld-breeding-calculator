# Breeding planner: map and invariants

Read this before changing `src/lib/planner.ts`. It exists so you don't have to
reverse-engineer the design from the code.

## File map

- `src/lib/planner.ts` — all planning logic, pure (no storage, no React).
  - Beam relaxation: per species, up to 4 candidate bitsets of "what you'd
    have to breed to obtain this" (smallest sets win; runner-ups kept because
    set *overlap*, not size, decides how cheaply subplans combine).
  - `waveSeed` — the v1 generation-minimal wave-BFS, kept as an extra seed.
  - `planFromMembers` — greedy simulate + local pruning of a member set.
  - `enrich` — rarity mode's budgeted weave-in of rare not-owned species.
  - `reviveSteps` — validates stored plans against the current box.
  - `planEggs` / `planEggTotal` — expected-egg pricing of a finished plan
    (which genders downstream steps consume × the child's gender odds).
    Eggs are a TIE-BREAK only: orientation choice inside one unordered pair
    (safe: it never changes the needed-step set), plan selection at equal
    step count (equal depth first in generations mode), and the plan
    cache's remembered-vs-fresh comparison. Step/depth minimization stays
    the primary objective — do not let egg costs reorder it, or invariants
    2-4 break.
- `src/lib/plan-cache.ts` — localStorage memory of the best plan shown, per
  `mode:targetInternalName`. This is what guarantees monotonicity (see below).
- `src/components/PlanScreen.tsx` — only consumer: route picker (steps /
  generations / rarity), `planFor` + `reconcilePlan`. Also renders pinned
  plans (`src/lib/pins.ts`, ROADMAP 5.1): frozen step snapshots re-validated
  each render through `reviveSteps` and priced with `planEggs`, so those two
  are load-bearing for the checklist too. Set-aside pals (ROADMAP 1.3,
  `hatchery.planavoid.v1`) are dropped from the owned map before `planFor`,
  and while any are set aside `reconcilePlan` is BYPASSED both ways: a
  cached plan could route through a set-aside pal, and a deliberately
  handicapped plan must not overwrite the cache's best-ever memory (the
  monotonicity guarantee, invariant 5, covers the full-box plan only).
  "Other routes" re-plans up to three times, each round setting the shown
  chain's first-step starters aside; no planner or cache code involved.
- `src/lib/data.ts` / `src/data/pals.json` — `childOf`, `parentsOf`, rarity
  (1-10, 20 = legendary). Rebuilt by `npm run data` from the PalCalc dump in
  `data/db.json`. Katress×Wixen are the only gendered-exception pairs.
- `scripts/verify-planner.mts` — seeded fuzz harness. `scripts/verify-engine.mts`
  — known-combo sanity suite.
- `src/lib/trait-planner.ts` — separate planner for the Traits tab (funnel
  desired passives from the box's per-copy data into a goal species, deriving
  carriers and cheapest partner copies itself). Depends on this module only
  through `makePlanner` (prep chains for missing partners) and the M/F masks;
  its own invariants live in `scripts/verify-trait-planner.mts`.

## Invariants (all enforced by the fuzz harness)

1. Every plan executes step by step from the box. Owned pals supply only the
   genders owned; a bred species counts as both genders (re-hatch until the
   gender drops).
2. Steps mode is never longer than the v1 wave-BFS. Guaranteed by feeding
   `waveSeed` in as a candidate — do not remove it.
3. Generations mode is never worse than v1 on (depth, steps). Requires the
   depth-biased simulate to stay wave-synchronous (parents only from previous
   rounds). This was a real bug once: in-round propagation let a species lock
   onto a deep same-round chain it never re-paired out of.
4. Rarity mode: steps ≤ max(min+1, ceil(1.5·min)) over the fewest-steps plan,
   and gain (summed rarity of bred species the box lacks, target excluded) ≥
   the fewest-steps plan's gain. The budget anchors to the fewest-steps
   baseline, so steps and rarity modes MUST share the same beam comparator;
   if they diverge, the budget floats and the fuzz `rarity-budget` check fails.
5. Monotonicity (adding pals never worsens the shown plan) is delivered by the
   plan cache, NOT the algorithm. Exact step minimization is minimum
   hypergraph derivation (NP-hard); the heuristic drifts on ~0.1-1% of box
   growths, and the cache absorbs every case. Don't chase algorithmic
   monotonicity — improve heuristic quality if you want, but the guarantee
   lives in `plan-cache.ts`.

## Workflow for planner changes

```
npx tsx scripts/verify-planner.mts   # fuzz, deterministic seeds, ~2-4 min
npx tsx scripts/verify-engine.mts    # known combos + sample plans
npx tsc --noEmit && npm run lint
```

If the fuzz fails, the seeded RNG means the failing box reproduces exactly;
paste the box from the failure message into a spot check.

## History that explains the design

- v1 minimized generations only and could emit absurd plans (32 steps for
  Anubis from a 4-pal box) and non-monotone step counts as the box grew
  (the original "Whalaska 6 → 7" bug report).
- Scalar tree-cost relaxation was tried and rejected: it prices the two
  parent subtrees independently, never sees sharing, and barely improved
  deep targets. Sets-with-beams was the fix; wider beams alone hit
  diminishing returns (NP-hardness), which is why the cache exists.
