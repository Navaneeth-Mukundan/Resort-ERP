# Resort OS: design system v2 — "Graphite & Citrus"

**This file replaces section 4 of `docs/BUILD_SPEC.md`.** Where the two disagree, this file wins.

**The feeling:** a modern fintech-grade dashboard. Soft graphite (dark) or soft mist grey (light), big rounded cards, pill-shaped controls, one bright citrus-yellow accent used sparingly, and calm lavender / coral / mint as supporting colors. Clean geometric sans everywhere. Lots of air. Nothing busy.

---

## 1. The rules that make it look premium

1. **One loud color only.** Citrus yellow is the hero accent: the active chart bar, the main action in dark mode, the selected pill, key highlights. It never covers large areas.
2. **Everything is rounded.** Cards 24 px, inner panels 18 px, inputs 14 px, buttons and chips fully pill-shaped.
3. **Cards float on the canvas** with spacing between them (16–20 px). No hard borders between sections; separation comes from the gap and the surface color.
4. **Floating chrome.** The sidebar is a rounded icon rail floating inside the canvas; the top bar is a rounded floating bar. Neither touches the window edge.
5. **Big numbers, small labels.** KPIs are large (28–32 px semibold), labels small and muted. That contrast is what makes a dashboard feel expensive.
6. **Calm charts.** Bars are hatched/striped in a neutral tone; only the selected or current bar is solid yellow with a pill tooltip above it. Donuts are thick with rounded segment gaps.
7. **Every value comes from a token.** No hex, no arbitrary Tailwind values, no default Tailwind palette, anywhere in `app/` or `components/` (the lint rule from step 2 stays).

---

## 2. Color tokens

All text/background pairs below pass WCAG AA (4.5:1) for normal text on `--bg` and `--surface`. Up/down and status are never color-only (always an icon, sign or label).

| Token | Dark ("Graphite") | Light ("Mist") | Use |
|---|---|---|---|
| `--bg` | `#161719` | `#EDEEF1` | canvas behind everything |
| `--surface` | `#222326` | `#FFFFFF` | cards, sidebar rail, top bar |
| `--surface-2` | `#2C2D31` | `#F4F5F7` | inner panels, inputs, table header, hover |
| `--surface-3` | `#37383D` | `#E7E8EC` | pressed/selected rows, chart hatch base, track of progress bars |
| `--border` | `#303136` | `#E3E4E8` | hairlines (use rarely) |
| `--border-strong` | `#44464C` | `#CFD1D6` | inputs, outline buttons |
| `--text` | `#F5F5F7` | `#141517` | primary text and numbers |
| `--text-muted` | `#A6A8AE` | `#5B5E66` | labels, secondary text |
| `--text-faint` | `#92949B` | `#686B73` | captions, timestamps, placeholders |
| `--accent` | `#F5E76A` | `#F2E25C` | citrus yellow: active bar, highlights, selected pill, dark-mode primary button |
| `--accent-fg` | `#161719` | `#141517` | text/icons on accent |
| `--accent-text` | `#F5E76A` | `#6E6000` | when the accent is used as text (links, deltas) |
| `--primary` | `#F5E76A` | `#141517` | primary button fill (yellow in dark, ink in light) |
| `--primary-fg` | `#161719` | `#FFFFFF` | text on primary button |
| `--lavender` | `#A79FF0` | `#5B50C8` | secondary accent: tentative, info chips, chart series 2 |
| `--lavender-soft` | `#2E2B45` | `#ECEAFB` | lavender chip background |
| `--coral` | `#F28B78` | `#C0563F` | tertiary accent: chart series 3, highlights |
| `--success` / `--success-soft` | `#4ADE80` / `#1B3326` | `#157A3C` / `#E3F4E9` | paid, available, checked in, positive delta |
| `--warning` / `--warning-soft` | `#F5B84A` / `#3A2E17` | `#9A5800` / `#FBF0DC` | due today, expiring, no-show |
| `--danger` / `--danger-soft` | `#FF7466` / `#3D2120` | `#C0362C` / `#FBE6E4` | overdue, cancelled, errors, negative delta |
| `--danger-on-accent` | `#C0362C` | `#C0362C` | danger marks on a yellow fill, e.g. balance due on a highlighted calendar bar |
| `--info` / `--info-soft` | `#7CB4FF` / `#1E2B3F` | `#2F64B5` / `#E5EEFA` | informational |
| `--focus-ring` | `#F5E76A` @ 55% | `#141517` @ 35% | keyboard focus |

**Chart palette** (`--chart-1…6`): 1 accent yellow, 2 lavender, 3 coral, 4 mint (`#7DD9B5` dark / `#2E8F6E` light), 5 sky (`#67D3F0` dark / `#0D6E8A` light), 6 neutral (`#E9E9EC` dark / `#3A3C42` light). Hatched neutral bars use `--surface-3` with a 45° stripe of `--border-strong`.

**Booking status** (badge = soft background + strong text + icon):
`confirmed` accent (yellow soft bg in dark, `accent-text` in light) · `tentative` lavender · `checked-in` success · `checked-out` neutral (surface-3) · `no-show` warning · `cancelled` danger with strike-through · `blocked / out of order` hatched surface-3.

**Booking source dots:** Direct yellow, Walk-in coral, Website lavender, Phone sky, Booking.com info blue, MakeMyTrip mint, Other neutral.

---

## 3. Typography

One family for UI, one for numbers-heavy display, both geometric and clean. **No serif fonts.**

- **Display & numbers:** Manrope (600–700). Page titles, KPI numbers, card amounts.
- **UI & body:** Inter (400–600). Everything else.
- **Arabic:** IBM Plex Sans Arabic.
- All numbers: `tabular-nums`. Load via `next/font`.

| Token | Font | Size / line | Weight | Use |
|---|---|---|---|---|
| `hero` | Manrope | 64 / 72 | 700 | login brand panel ("Resort OS") |
| `display-xl` | Manrope | 40 / 48 | 700 | owner total, page hero numbers |
| `display` | Manrope | 28 / 36 | 600 | page title ("Dashboard") |
| `kpi` | Manrope | 32 / 38 | 700 | big stat numbers |
| `kpi-sm` | Manrope | 22 / 28 | 600 | secondary numbers |
| `h1` | Inter | 20 / 28 | 600 | card titles |
| `h2` | Inter | 16 / 24 | 600 | sub-titles, list item titles |
| `body` | Inter | 14 / 22 | 400 | default |
| `body-strong` | Inter | 14 / 22 | 500 | emphasis, table primary cell |
| `small` | Inter | 13 / 20 | 400 | secondary lines |
| `caption` | Inter | 12 / 16 | 500 | labels, axis ticks, timestamps |

No uppercase overlines with wide tracking; labels are sentence case.

---

## 4. Shape, spacing, depth, motion

- **Radius:** `chip` full · `button` full · `input` 14 · `panel` 18 · `card` 24 · `shell` 28 (outer app frame on large screens) · `avatar` full.
- **Spacing (4 px base):** 4, 8, 12, 16, 20, 24, 32, 40, 48. Card padding 20–24. Gap between cards 16 (compact) / 20 (comfortable). Page gutter 20–24.
- **Heights:** buttons 40 (default) / 32 (small) / 48 (large); inputs 44; table rows 56 comfortable / 44 compact; icon buttons 40 round.
- **Depth:** dark mode uses **no shadows**, only surface steps (bg → surface → surface-2). Light mode uses one soft shadow on cards: `0 1px 2px rgba(20,21,23,.04), 0 8px 24px rgba(20,21,23,.06)`. Overlays (dialogs, popovers) get `0 24px 64px rgba(0,0,0,.28)` dark / `rgba(20,21,23,.16)` light.
- **Motion:** 150 ms hover/press, 220 ms panels, 300 ms sheets; easing `cubic-bezier(.2,.8,.2,1)`. Chart bars grow once on first load (300 ms, staggered 20 ms). Respect reduced motion.

---

## 5. Layout shell

```
┌──────────────────────────────────────────────────────────────┐  ← --bg canvas, 16–20 px padding all around
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ (logo) Resort OS · Property ▾      🔍  🔔(2)  [New booking] (avatar) │ │  ← floating top bar, surface, radius 24, h 64
│ └──────────────────────────────────────────────────────────┘ │
│ ┌────┐ ┌──────────────────────────────────────────────────┐ │
│ │ ▣  │ │ Dashboard                     [+ Add] [📅 Range] │ │  ← page header on the canvas (no card)
│ │ ▤  │ │ ┌──────────┐ ┌──────────────────────┐ ┌────────┐ │ │
│ │ ▥  │ │ │  KPI     │ │  Chart card          │ │ Side   │ │ │  ← cards, radius 24
│ │ ▦  │ │ └──────────┘ └──────────────────────┘ │ column │ │ │
│ │ ⚙  │ │ ┌──────────────────┐ ┌──────────────┐ │        │ │ │
│ │    │ │ │  List card       │ │  Donut card  │ └────────┘ │ │
│ │ ⎋  │ │ └──────────────────┘ └──────────────┘            │ │
│ └────┘ └──────────────────────────────────────────────────┘ │  ← icon rail: surface, radius 24, w 72, floating
└──────────────────────────────────────────────────────────────┘
```

- **Icon rail (72 px):** icons only, 40 px round hit areas, active item = `--surface-2` round background + a 3 px accent bar on the inline-start edge + label in a tooltip. Expands to 240 px with labels on hover-pin or a toggle. Log out pinned at the bottom.
- **Top bar:** logo + product name, **property switcher pill** (property photo, name, chevron), then on the end side: search (opens command palette), notifications with a coral count dot, "New booking" primary pill button, avatar.
- **Page header:** title in `display`, one-line muted description, actions as pill buttons on the end side (date range picker is a white/yellow pill when active).
- **Grid:** 12 columns, cards span 3/4/6/8/12. Dashboard = KPI row, then chart + side column, then lists.
- **Responsive:** below 1024 px the rail becomes a bottom bar (5 icons) and the side column stacks; tables become card lists below 640 px.

---

## 6. Component look (update `components/ui` and `components/kit` to match)

- **Button:** pill. Primary = `--primary` fill. Secondary = `--surface-2` fill, no border. Outline = transparent with `--border-strong`. Ghost = text only. Danger = `--danger-soft` bg with `--danger` text. Icon button = 40 px round `--surface-2`.
- **Segmented control / tabs:** pill track in `--surface-2`; selected item is a pill in `--text` color with `--bg` text (light: ink pill, white text; dark: white pill, graphite text). Exactly like "Income | Outcome" in the reference.
- **Input / select:** `--surface-2` fill, no visible border until focus (then 2 px focus ring), radius 14, h 44. Select opens a rounded popover.
- **Chip / badge:** pill, soft background + strong text + 14 px icon.
- **StatCard:** label (muted, small) → big `kpi` number → small delta chip (success/danger soft with ↗/↘) → optional thin progress bar (track `--surface-3`, fill `--accent`) with value on the right. Optional two-column sub-stats separated by a hairline.
- **ChartCard:** title on the start side, period dropdown pill on the end side. Bar chart: hatched neutral bars, selected/current bar solid accent with a floating pill tooltip (accent bg, dark text). Y-axis ticks in caption faint; no grid lines except a faint baseline.
- **Donut:** 22 px thick ring, rounded ends, 3 px gaps, legend below with colored dots.
- **List rows (e.g. recent payments, arrivals):** 40 px round icon/avatar on `--surface-2`, title + small muted sub-line, amount right-aligned (success color for incoming, text color for outgoing with minus sign), hairline between rows.
- **Progress ring (e.g. occupancy per unit type):** 44 px ring, accent/lavender/coral by item, percentage inside.
- **DataTable:** inside a card; header row `--surface-2` with caption labels; rows 56 px, hover `--surface-2`, selected `--surface-3`; status as badges; amounts tabular and end-aligned; toolbar above with search pill, filter pills, and Columns/Export as secondary pill buttons.
- **Dialog / drawer:** `--surface`, radius 24, overlay `rgba(0,0,0,.5)`.
- **Toast:** `--surface` pill-ish card with icon, bottom-end.
- **Empty / error states:** 48 px round icon on `--surface-2`, one line, one pill button. No illustrations.

---

## 7. Dev kit page

`/dev/kit` must show **real-looking compositions**, not only isolated tokens: a full sample dashboard (KPI card with balance-style numbers, hatched bar chart with highlighted month, donut with legend, recent-payments list, occupancy rings, arrivals table) in light and dark, plus the component sections. Screenshot both themes into `docs/screenshots/`.
