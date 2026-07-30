# Hatchery — design system

A personal Palworld breeding planner. Read `DESIGN-UI-UX-SKILLS.md` before any design/UI work;
this file applies it to this product.

## Identity & register

**Product register: game-companion utility.** Used one-handed on a phone (iPhone 13 Pro Max,
primary) *while playing* — the user tabs over mid-session, looks something up, tabs back.
Frequency is high, so the UI is calm, dense-ish, and fast: minimal animation, zero onboarding
theater, everything reachable from a bottom tab bar in the thumb zone.

**Mood: Palworld's meadows, not its marketing.** The game's iconic look is lush grassland under
open sky. The palette is built off a single **meadow-green** accent on green-tinted neutrals.
Deliberately NOT: cyan-on-dark gamer neon, purple gradients, HUD cosplay.

## Color (OKLCH, three-layer tokens in `globals.css`)

Strategy: **Restrained** — tinted neutrals + one accent ≤10% of surface.

| Token | Light | Dark |
|---|---|---|
| `--bg` | `oklch(0.975 0.005 150)` | `oklch(0.19 0.01 150)` |
| `--surface` (cards) | `oklch(0.995 0.003 150)` | `oklch(0.23 0.012 150)` |
| `--surface-2` (sheets, raised) | `oklch(1 0 0)` | `oklch(0.26 0.014 150)` |
| `--ink` | `oklch(0.24 0.015 155)` | `oklch(0.93 0.008 150)` |
| `--ink-muted` | `oklch(0.48 0.02 155)` | `oklch(0.70 0.015 150)` |
| `--border` | `oklch(0 0 0 / 0.08)` | `oklch(1 0 0 / 0.10)` |
| `--accent` (meadow) | `oklch(0.50 0.13 152)` | `oklch(0.74 0.12 152)` |
| `--accent-soft` (tint bg) | `oklch(0.94 0.03 152)` | `oklch(0.30 0.04 152)` |

**Gender is functional color, so the accent stays out of its lanes:** the accent is green
precisely so `--male` blue `oklch(0.52 0.13 245)` / `oklch(0.74 0.10 245)` and `--female` rose
`oklch(0.55 0.15 10)` / `oklch(0.76 0.11 10)` stay unambiguous. Gender is never color-only:
always the ♂ / ♀ glyph plus color.

Semantic: `--warning` amber `oklch(0.62 0.13 75)` for "you own both but genders don't match";
`--danger` `oklch(0.53 0.18 25)` reserved for destructive actions (clear box, delete). Success
states reuse the accent family ("ready to breed" = meadow green) — no separate success hue.

Dark mode: elevation by lightness (bg → surface → surface-2), desaturated accents, no big shadows.
Never pure black.

## Typography

House pairing, same contrast axis as pawscriptions/you-hungry:
- **Geist Sans** — all functional UI. Body 16px/1.5, weights 400/600/700 only.
  `tabular-nums` on every number (dex numbers, step counts, pair counts).
- **Fraunces** — brand moments ONLY: the wordmark, empty-state titles, the login greeting.
  Never in pickers, lists, chips, or data UI.

Scale (px): 12 (chip/meta) · 14 (secondary) · 16 (body) · 20 (section) · 24 (screen title) ·
34 (login wordmark). Sentence case everywhere. No em dashes in any user-facing string
(global rule) — use commas, colons, or two sentences.

## Space, radius, elevation

- Spacing scale: 4, 8, 12, 16, 24, 32, 48. Tight within a group (8–12), generous between
  sections (24–32). List rows are the workhorse — not card grids.
- Radius: rows/inputs **12px**, cards **16px**, bottom sheets **24px** (top corners), chips/pills
  full. Nested = outer − padding.
- Light mode: one soft layered shadow tier for floating surfaces (sheets, pickers) tinted toward
  the green hue; flat borders elsewhere. Dark mode: no shadows, lighter surfaces + borders.
  Never border + big shadow on the same element.

## Motion

Companion-utility rule: **motion is feedback, not decoration.**
- Press: `scale(0.97)`, 100ms. Sheet enter: 240ms `cubic-bezier(0.22, 1, 0.36, 1)` (ease-out-quint),
  exit 180ms ease-in. Result reveal: 150ms fade/rise 4px. Nothing over 300ms, no bounce,
  transform/opacity only, full `prefers-reduced-motion` collapse.
- Tab switches: instant. They happen constantly.

## Layout & shell

- **Bottom tab bar, 6 slots:** five user-chosen tabs (of Breed · Find · Plan · Traits · Box ·
  Pals · Items, ordered in Settings; default Breed · Plan · Traits · Box · Items) plus Settings,
  always last. 44–48px targets, safe-area inset padding, `viewport-fit=cover`, `100dvh` never
  `100vh`, `overscroll-behavior-y: contain`.
- Every screen: header (screen name, small), content, primary action in thumb reach.
- Desktop (rare, secondary): single centered column `max-width: 28rem` — this is a phone app that
  happens to run on desktop; do not stretch it into panes.
- Pal identity everywhere = icon (40px in rows, 56–72px featured) + name + dex number. Icons are
  real game portraits, so the UI chrome around them stays quiet.

## States (the work, not polish)

- **Empty box:** "Your box is empty. Add the pals you own and Hatchery plans around them." + Add
  pals action.
- **Plan with empty/insufficient box:** explain exactly what's missing, never a bare "no results".
- **Unreachable target** (legendary/raid-only you don't own): say why: "Jetragon only breeds with
  another Jetragon. Catch one first."
- **Gender mismatch:** its own warning state, the app's reason to exist: "You own both, but two
  males can't breed. You need a female Ragnahawk."
- Loading: data ships in the bundle, so no skeletons on core flows; spinner only on login submit.
- Errors: inline, specific, next to the field (login: "Wrong password, try again.").

## Bans

All §13 anti-slop bans apply (no side-stripes, no gradient text, no eyebrow kickers, no
numbered-section scaffolding, no identical card grids, no nested cards, no emoji-as-icons).
House additions: no purple, no cyan-on-dark, no glow shadows, no XP-bar/HUD skeuomorphism,
no egg puns in functional copy (one is allowed on the login screen), accent never used for
gender, red never used for "overdue breeding" (only destructive).
