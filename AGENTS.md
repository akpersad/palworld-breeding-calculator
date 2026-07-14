<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Breeding planner

Before touching `src/lib/planner.ts` or `src/lib/plan-cache.ts`, read
`PLANNER.md`: it maps the design, lists the invariants the fuzz harness
enforces, and gives the verification workflow. Any planner change must pass
`npx tsx scripts/verify-planner.mts` and `npx tsx scripts/verify-engine.mts`.
