# Resort OS: build spec (working name)

A premium, multi-property **PMS + ERP** for resorts and villas in Abu Dhabi, built as a SaaS from day one.
First customer: one resort owner with 3 properties (starts with 1, adds the rest himself).

> **For Claude Code:** read this whole file before any task. Build **one step at a time** from section 17.
> After every step: `pnpm lint`, `pnpm typecheck`, `pnpm test` must pass, then **commit**. Never ask whether to commit.
> "Resort OS" is a placeholder name. Keep the product name in ONE config value so renaming is a one-line change.

---

## 0. Product principles (never break these)

1. **Feels like a $50,000 product.** Warm, calm, premium. Never a plain white admin template.
2. **Everything visual is global.** Colors, fonts, sizes, spacing, radius, shadows, motion live only in the design tokens (section 4). Changing one token changes the whole app.
3. **Reuse before you write.** If UI or logic appears twice, it becomes a shared component, hook or helper.
4. **Multi-property and multi-tenant from line one.** Every record belongs to an organization, and most to a property.
5. **Flexible units.** A property can have any number of rooms, suites and villas, in any mix. Nothing assumes "hotel rooms only".
6. **Arabic-ready from day one.** No hard-coded user-facing strings; layouts use logical CSS (start/end), so RTL just works.
7. **Money is exact.** Store money as integer fils (1 AED = 100 fils). Never floats.
8. **Nothing is ever really deleted.** Financial and guest records are soft-deleted and audit-logged.
9. **Fast and keyboard-friendly.** Every list is searchable, filterable, sortable and paginated on the server.

---

## 1. Tech stack

| Layer | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo |
| Language | TypeScript everywhere (strict mode) |
| Frontend | Next.js (App Router), React |
| Styling | Tailwind CSS with CSS-variable design tokens |
| Components | shadcn/ui (Radix primitives), fully re-themed to our tokens |
| Data fetching | TanStack Query |
| Tables | TanStack Table (server-side sort/filter/pagination, column pinning, saved views) |
| Forms | react-hook-form + zod (schemas shared with the backend) |
| Charts | Recharts, styled only through chart tokens |
| Motion | `motion` (Framer Motion), respecting reduced motion |
| Icons | lucide-react (one icon set only) |
| Dates | date-fns + date-fns-tz, all business logic in **Asia/Dubai** |
| i18n | next-intl (English now, Arabic in Phase 2), RTL via `dir` attribute |
| Backend | Node.js + Fastify + TypeScript |
| Database | MongoDB (Atlas) with Mongoose |
| Validation | zod (shared package) |
| Auth | Own auth: argon2 password hashing, short-lived access JWT + rotating refresh token in httpOnly secure cookies |
| Jobs / queues | BullMQ + Redis (reminders, night audit, emails, imports, exports) |
| Real-time | Socket.IO (room status board, new bookings, live dashboard tiles) |
| Files | S3-compatible storage (AWS S3 in UAE region or Cloudflare R2); signed URLs only |
| Email | Resend or AWS SES |
| PDF | Invoices and reports rendered server-side (React-PDF or Playwright print) |
| Excel | exceljs for import and export |
| Testing | Vitest (unit), Supertest + mongodb-memory-server (API), Playwright (end-to-end) |
| Lint/format | ESLint + Prettier, enforced in CI |

---

## 2. Repository structure

```
resort-os/
  apps/
    web/                      # Next.js app
      app/
        (auth)/               # login, forgot password, accept invite
        (app)/
          properties/         # property picker + owner overview
          p/[propertyId]/     # everything inside one property
            dashboard/  calendar/  bookings/  front-desk/  guests/
            units/  rates/  billing/  expenses/  employees/  reports/  settings/
          org/                # organization settings, users, add property
      components/
        ui/                   # themed shadcn primitives (Button, Input, Dialog…)
        kit/                  # our composed components (DataTable, StatCard, PageHeader…)
        layout/               # AppShell, Sidebar, Topbar, PropertySwitcher, CommandPalette
      lib/
        api/                  # ONE api client (section 3.3)
        theme/                # tokens.css, tokens.ts, fonts.ts
        i18n/                 # messages/en.json, messages/ar.json
        format/               # money, dates, numbers, phone
      hooks/
    api/                      # Fastify server
      src/
        modules/              # one folder per module: routes, service, model, schemas, tests
        core/                 # auth, rbac, tenancy, errors, audit, pagination, files, mail, queue
        jobs/                 # BullMQ workers
        realtime/             # Socket.IO
  packages/
    shared/                   # zod schemas, types, enums, permission keys, money helpers
    config/                   # eslint, tsconfig, prettier presets
  docs/
    BUILD_SPEC.md             # this file
    API.md                    # generated/maintained endpoint list
```

---

## 3. Code rules

### 3.1 Global design tokens (non-negotiable)
- All colors, font families, font sizes, line heights, spacing, radius, shadows, z-index, durations and easings are defined **once** in `apps/web/lib/theme/tokens.css` (CSS variables) and mapped into the Tailwind theme.
- Components use semantic tokens only (`bg-surface`, `text-muted`, `border-default`, `text-primary`), **never** raw values like `#0F6B65`, `text-[13px]`, `p-[18px]` or `bg-teal-700`.
- Add an ESLint rule / test that fails on hex colors, arbitrary Tailwind values (`[...]`) and default Tailwind palette colors inside `apps/web/app` and `apps/web/components`.
- Light and dark themes swap token values only; components never check the theme.

### 3.2 Reuse
- Before creating a component, check `components/kit` and `components/ui`.
- Every list page uses the same `DataTable`. Every form uses the same `Form` building blocks. Every page uses `PageHeader`.
- Shared business logic (money, tax calculation, nights, availability) lives in `packages/shared` and is used by both apps.

### 3.3 One API client
- `apps/web/lib/api/client.ts` is the only place that calls `fetch`.
- Generic `get/post/put/patch/delete<T>(path, { query, body, signal })` returning typed data or throwing one `ApiError`.
- Handles: base URL, cookies, JSON, timeouts, automatic refresh on 401 (once, then redirect to login), 403 (no permission → toast + stay), 404, 409 conflict, 422 validation (field errors mapped into forms), 429 (retry-after), 5xx (retry GET twice with backoff), offline, aborted requests.
- Every module has a typed hooks file (`useBookings`, `useCreateBooking`, …) built on TanStack Query. Pages never call the client directly.

### 3.4 Backend conventions
- Each module: `model.ts`, `schemas.ts` (zod), `service.ts` (business logic), `routes.ts` (thin), `*.test.ts`.
- Every query is automatically scoped by `orgId` (and `propertyId` where relevant) through a tenancy plugin. A request can never read another organization's data.
- Every route declares its permission key; the RBAC middleware enforces it.
- Response envelope: `{ data, meta }` for success; `{ error: { code, message, fields? } }` for errors.
- List endpoints: `?page=&pageSize=&sort=field:asc&q=&filter[status]=…` → `{ data: [...], meta: { page, pageSize, total } }`.
- All writes to financial, booking, guest and staff records create an audit log entry.

### 3.5 Quality
- TypeScript strict, no `any`.
- Each module ships with API tests for its main flows and permission checks.
- Each step ends with lint + typecheck + tests green, then a commit with a clear message.

---

## 4. Design system: "Desert Luxe"

**The feeling:** a five-star resort's back office. Warm sand canvas, deep lagoon-ink navigation, touches of desert gold, generous whitespace, soft depth. Calm, confident, expensive. Think Linear's polish crossed with an Aman resort brochure.

**Signature look:**
- A **deep ink sidebar** (in both themes) with the property switcher at the top, showing the property's photo and name.
- A **warm sand canvas** (light) or **deep night canvas** (dark). Never pure white or pure black backgrounds.
- **Cards float** on the canvas with soft layered shadows and 16 px radius.
- **Gold is a jewel, not a paint.** Used for small accents: the active nav indicator, premium badges, key KPI highlights, focus details. Never for large areas or body text.
- **Serif display headings** (Fraunces) for page titles and hero numbers, paired with a clean sans (Inter) for everything else. That pairing is what makes it feel premium.

### 4.1 Color tokens

All pairs below pass WCAG AA (4.5:1) for normal text on their intended background.

| Token | Light ("Sand") | Dark ("Night") | Use |
|---|---|---|---|
| `--bg` | `#F5F2EC` | `#0A1214` | app canvas |
| `--surface` | `#FFFFFF` | `#111B1E` | cards, tables, dialogs |
| `--surface-2` | `#EFEAE1` | `#172427` | table header, inputs, hover rows |
| `--surface-3` | `#E7E0D4` | `#1E2E32` | selected rows, pressed states |
| `--border` | `#E3DCD0` | `#22343A` | hairlines |
| `--border-strong` | `#CFC6B7` | `#2E444B` | inputs, dividers that must be seen |
| `--text` | `#16201F` | `#EDF2F1` | primary text |
| `--text-muted` | `#5B6766` | `#9AABAD` | secondary text, labels |
| `--text-faint` | `#616C6B` | `#7E8F91` | captions, timestamps, placeholders |
| `--primary` | `#0F6B65` | `#2FB5A9` | primary buttons, links, active states (lagoon teal) |
| `--primary-fg` | `#FFFFFF` | `#06201E` | text on primary |
| `--primary-soft` | `#E2F0EE` | `#123532` | soft primary backgrounds, selected chips |
| `--accent` | `#85621F` | `#D8AE5E` | desert gold accents |
| `--accent-soft` | `#F3EAD6` | `#2E2615` | gold badge backgrounds |
| `--success` / `--success-soft` | `#1E7A52` / `#E1F2E9` | `#3FCB8B` / `#123124` | paid, available, checked out |
| `--warning` / `--warning-soft` | `#A15C00` / `#FBEEDB` | `#F0B24A` / `#33260F` | pending, due today, expiring |
| `--danger` / `--danger-soft` | `#B93A34` / `#F9E3E1` | `#F2706A` / `#3A1A19` | overdue, cancelled, errors |
| `--info` / `--info-soft` | `#2D6AA8` / `#E3EDF8` | `#6EA9EE` / `#152A40` | informational |
| `--sidebar-bg` | `#0C1A1C` | `#081113` | sidebar (dark in both themes) |
| `--sidebar-text` | `#E6EEED` | `#E6EEED` | sidebar items |
| `--sidebar-muted` | `#8FA3A5` | `#8FA3A5` | sidebar section labels |
| `--sidebar-active` | `#D8AE5E` | `#D8AE5E` | active item indicator (gold) |
| `--focus-ring` | `#0F6B65` @ 40% | `#2FB5A9` @ 50% | keyboard focus |

**Booking status colors** (calendar bars, badges; always paired with a label or icon, never color alone):
`confirmed` = primary · `tentative` = info · `checked-in` = success · `checked-out` = neutral (surface-3) · `no-show` = warning · `cancelled` = danger (struck-through) · `maintenance/blocked` = hatched surface-3.

**Booking source markers** (small dot + label): Direct, Walk-in, Website, Phone, Booking.com, MakeMyTrip, Other.

**Chart palette** (tokens `--chart-1…6`): teal `#0F6B65`, gold `#B08A3E`, slate blue `#4A6FA5`, clay `#B5654A`, sage `#6E8B6B`, plum `#7A5C8E` (dark theme uses lighter variants with equal spacing in lightness).

### 4.2 Typography
- **Display:** Fraunces (variable serif; optical size on). Page titles, hero KPI numbers, login screen.
- **UI / body:** Inter. Everything else. Numbers use `font-variant-numeric: tabular-nums`.
- **Arabic:** IBM Plex Sans Arabic for UI and body; display stays in the same family in Arabic (no serif).
- Load with `next/font` (self-hosted, no layout shift).

| Token | Font | Size / line | Weight | Use |
|---|---|---|---|---|
| `display-xl` | Fraunces | 40 / 48 | 500 | login hero, owner overview total |
| `display` | Fraunces | 32 / 40 | 500 | page titles |
| `display-num` | Fraunces | 28 / 34 | 500 | KPI numbers on stat cards |
| `h1` | Inter | 22 / 30 | 600 | section titles |
| `h2` | Inter | 18 / 26 | 600 | card titles |
| `h3` | Inter | 15 / 22 | 600 | sub-section titles |
| `body` | Inter | 14 / 22 | 400 | default text |
| `body-strong` | Inter | 14 / 22 | 500 | table emphasis |
| `small` | Inter | 13 / 20 | 400 | secondary text, table cells in compact mode |
| `caption` | Inter | 12 / 16 | 500 | labels, timestamps |
| `overline` | Inter | 11 / 16 | 600, +6% tracking, uppercase | sidebar section labels, card eyebrows |

### 4.3 Spacing, radius, elevation, motion
- **Spacing scale (4 px base):** 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64. Page padding 32 (desktop) / 16 (mobile). Card padding 20–24. Gap between cards 20.
- **Radius:** `xs` 6 (chips) · `sm` 8 (inputs, buttons) · `md` 12 (popovers, menus) · `lg` 16 (cards) · `xl` 20 (dialogs, sheets) · `full` (avatars, pills).
- **Shadows (layered, warm-tinted, very soft):**
  - `shadow-card`: 0 1px 2px rgba(22,32,31,.04), 0 4px 12px rgba(22,32,31,.05)
  - `shadow-raised`: 0 2px 4px rgba(22,32,31,.05), 0 12px 32px rgba(22,32,31,.08)
  - `shadow-overlay`: 0 24px 64px rgba(10,18,20,.18)
  - Dark theme replaces shadows with a 1 px `--border` plus a subtle top highlight.
- **Motion:** `fast` 120 ms, `base` 200 ms, `slow` 320 ms; easing `cubic-bezier(.2,.8,.2,1)`. Page content fades up 4 px on load; dialogs scale from 98%; no bouncing; respect `prefers-reduced-motion`.
- **Z-index tokens:** dropdown 50, sticky 60, overlay 70, modal 80, toast 90, command palette 100.
- **Density:** comfortable (default) / compact toggle per user; changes row height (52 → 40) and table padding only, via tokens.

### 4.4 Layout shell
- **Sidebar (272 px, collapsible to 72 px icons-only):** property switcher (photo, name, chevron) at top → navigation groups with overline labels (Operations, Guests, Finance, People, Insights, Settings) → user card at bottom (avatar, name, role, theme toggle, language toggle, log out). Active item: gold 3 px indicator on the inline-start edge + surface highlight.
- **Topbar (64 px):** breadcrumbs, global search / command palette trigger (`⌘K` / `Ctrl K`), "New booking" primary button, notifications bell with count, date (Asia/Dubai).
- **Content:** max width 1440, centered; pages start with `PageHeader` (display title, one-line description, actions on the end side).
- **Responsive:** fully usable on tablet (front desk iPads) and phone (owner checking numbers). Sidebar becomes a drawer below 1024 px; tables become card lists below 640 px.

### 4.5 Component kit (`components/kit`)
`AppShell`, `Sidebar`, `PropertySwitcher`, `Topbar`, `CommandPalette`, `PageHeader`, `StatCard` (label, display number, delta vs previous period, sparkline), `ChartCard`, `DataTable` (search, filters, column visibility, pinning, saved views, bulk actions, export, skeleton rows, empty state), `FilterBar`, `DateRangePicker` (presets: today, this week, this month, last month, custom), `StatusBadge`, `SourceBadge`, `MoneyText` (AED formatting, tabular), `Avatar`, `EmptyState` (icon + one line + action), `ErrorState`, `ConfirmDialog` (danger variant requires typing the name), `Drawer` (side panel for quick view/edit), `Stepper` (wizards), `FileDropzone`, `IdScanUpload`, `Timeline` (activity / audit), `KeyValueList`, `Toast`, `Tabs`, `SegmentedControl`, `Tooltip`, `InfoHint`.

### 4.6 Premium touches (required)
- Command palette: jump to any guest, booking, unit or page; quick actions ("New booking", "Check in…", "Add expense").
- Keyboard shortcuts with a `?` cheat sheet (N = new booking, / = search, G then C = calendar…).
- Skeleton loaders shaped like the real content; no spinners on whole pages.
- Optimistic updates for small actions (status changes, toggles) with undo toast.
- Friendly empty states with a clear next action.
- Login screen: split layout. On one side a calm full-height panel in sidebar ink with the product name in Fraunces and a subtle gold line pattern; on the other, the form.
- Numbers animate only when they change (cross-fade), never count up on load.
- Every money figure shows AED with consistent formatting (`AED 12,450.00`), and negative values in danger color with a minus sign.
- Print-ready invoice and report templates that look as good as the app.

### 4.7 Accessibility
- WCAG AA contrast (all tokens above are checked), visible focus rings, full keyboard navigation, real `<button>`/`<a>`/`<label>` elements, `aria-live` for toasts, never color-only meaning.

---

## 5. Tenancy, properties, units and permissions

### 5.1 Hierarchy
```
Organization (the owner's company)
  └── Property (a resort)                ← owner can add more, any time, without us
        └── Unit types (Deluxe Room, Pool Villa 2BR, Suite…)
              └── Units (Room 101, Villa 7…)
```
- **Unit** fields: name/number, type, category (`room` | `suite` | `villa` | `apartment` | `other`), bedrooms, bathrooms, max adults, max children, beds, floor/zone, size (m²), features (pool, sea view, kitchen…), photos, status, active flag, notes.
- Units can be created one by one, duplicated, or bulk-imported from Excel.
- **Platform level (SaaS, built later but modelled now):** a super-admin area can create organizations and see usage. Keep `orgId` on everything so this is trivial.

### 5.2 Roles (per property; a user can have different roles in different properties)
| Role | Sees |
|---|---|
| Owner | everything in all properties, organization settings, billing |
| General Manager | everything in assigned properties except organization settings |
| Front Office | calendar, bookings, front desk, guests, guest billing (no refunds above a limit) |
| Accountant | billing, payments, expenses, payroll, reports |
| HR | employees, attendance, leave, payroll |
| Housekeeping | room status board, tasks |
| Restaurant (Phase 2) | POS only |
| Viewer | read-only dashboards and reports |

- Permissions are fine-grained keys (`bookings.create`, `payments.refund`, `expenses.approve`, `payroll.run`, `reports.financial.view`…) defined in `packages/shared`. Roles are bundles of keys. The owner can create **custom roles** in Phase 2.
- The UI hides what a user can't do; the API enforces it regardless.

---

## 6. Data model (MongoDB collections)

Every document has: `_id`, `orgId`, `propertyId` (when property-scoped), `createdAt`, `updatedAt`, `createdBy`, `updatedBy`, `deletedAt` (soft delete).

| Collection | Key fields |
|---|---|
| `organizations` | name, legal name, TRN (tax registration number), address, logo, default currency `AED`, timezone `Asia/Dubai`, plan |
| `users` | name, email, phone, passwordHash, avatar, locale, theme, density, 2FA settings, lastLoginAt, status |
| `memberships` | userId, orgId, propertyId, roleId |
| `roles` | name, permission keys, isSystem |
| `properties` | name, code, type (resort / villa compound / hotel), address, location, photos, phone, email, check-in/out times, tax profile, invoice settings, currency, status |
| `unitTypes` | name, category, default occupancy, base rate, description, photos |
| `units` | see 5.1 |
| `ratePlans` | name, unitTypeId, base nightly rate, weekend rate, seasonal overrides (date ranges), min/max stay, extra adult/child charge, meal plan (room only / breakfast / half board / full board), cancellation policy, active |
| `guests` | title, first/last name, nationality, ID type (Emirates ID / passport / other), ID number, ID expiry, ID images, date of birth, phone, email, address, company, VIP flag, tags, preferences, notes, blacklist flag + reason, marketing consent |
| `bookings` | confirmation no., source (direct / walk-in / phone / website / booking_com / makemytrip / other), external ref, status, arrival, departure, nights, guests (primary + additional), adults/children, booked units (one or many), rate plan, nightly prices, special requests, deposit due/paid, notes, cancellation info, group id |
| `stays` | bookingId, unitId, actual check-in/out time, staff who did it, key/card no., room moves history |
| `folios` | bookingId (or walk-in/restaurant), lines (room night, extra, fee, tax, discount, payment, refund), balance, status (open / closed) |
| `invoices` | number (sequential per property), type (tax invoice / proforma / credit note), folioId, customer (+ customer TRN for B2B), lines, subtotal, taxes breakdown, total, issuedAt, PDF file |
| `payments` | folioId, method (cash / card / bank transfer / online / city ledger), amount (fils), reference, receivedBy, at, refundOf |
| `taxConfigs` | name, type (percentage / fixed per night / fixed per stay), rate, applies to (room / F&B / services / all), inclusive or exclusive, order, active. Examples: VAT 5%, Municipality fee, Tourism fee, Service charge (**exact rates to be confirmed by the client's accountant**) |
| `expenseCategories` | name, parent, budget per month |
| `vendors` | name, TRN, contact, phone, email, bank details, category |
| `expenses` | date, category, vendor, amount, VAT amount, payment method, paid status, receipt files, notes, approval status, approvedBy |
| `employees` | employee no., name, photo, phone, email, nationality, DOB, department, designation, joining date, employment type, property, salary structure (basic, housing, transport, other allowances), bank / IBAN, WPS details (employee personal ID / labour card no.), documents (passport, visa, Emirates ID, labour card, contract) **with expiry dates**, status |
| `attendance` | employeeId, date, check-in, check-out, status (present / absent / leave / off / half-day), overtime hours |
| `leaves` | employeeId, type (annual / sick / unpaid / other), from, to, days, status, approvedBy |
| `payrollRuns` (Phase 2) | month, property, lines per employee (basic, allowances, overtime, deductions, advances, net), status (draft / approved / paid), WPS file |
| `housekeepingTasks` (Phase 3) | unitId, type, assignedTo, status, due, notes |
| `maintenanceTickets` (Phase 3) | unitId, issue, priority, assignedTo, status, cost |
| `outlets`, `menuItems`, `posOrders`, `posShifts` (Phase 2) | restaurant POS |
| `inventoryItems`, `stockMovements` (Phase 3) | stock |
| `nightAudits` | property, business date, totals snapshot, closedBy |
| `auditLogs` | actor, action, entity type, entity id, before/after diff, ip, at |
| `notifications` | userId, type, title, body, link, readAt |
| `importJobs` | type, file, status, row results, errors |
| `apiKeys` | property, name, hashed key, scopes (for website integration), lastUsedAt |
| `counters` | per-property sequences (invoice no., confirmation no.) |

Indexes: every list filter field, `{ orgId, propertyId }` compound on all scoped collections, unique `{ propertyId, number }` on invoices, availability index on stays/bookings by unit and date range.

---

## 7. Phase 1: core PMS (the client's must-haves)

### 7.1 Authentication & users
- Login (email + password), forgot / reset password by email, remember device.
- Invite users by email → accept invite → set password.
- Sessions: access token 15 min, refresh 30 days rotating; log out (this device / all devices).
- Profile: name, photo, password, language, theme, density.
- Lock account after repeated failed logins; optional 2FA (TOTP) for owner.

### 7.2 Property picker & owner overview (`/properties`)
- After login: if the user has one property, go straight in; otherwise show **My Properties**.
- Each property card: cover photo, name, location, today's occupancy %, arrivals / departures today, revenue this month, outstanding balance.
- **All properties overview** at the top (owner / GM): combined revenue, expenses, profit, occupancy, ADR, RevPAR for the selected period, with per-property comparison chart and table.
- **Add property** wizard (owner only): details → photos → check-in/out times → taxes & invoice settings → unit types → units (manual or Excel import) → invite staff. The owner does this alone, no developer needed.
- The property switcher in the sidebar changes property anywhere in the app and keeps you on the same page type.

### 7.3 Property dashboard
- Stat cards: occupancy today, arrivals, departures, in-house guests, revenue today / month-to-date (vs last month), ADR, RevPAR, outstanding balances, expenses this month.
- Today's arrivals and departures lists with one-click check-in / check-out.
- Unit status strip (vacant clean / vacant dirty / occupied / out of order) with counts.
- Revenue vs expenses chart (last 6 months), occupancy trend (last 30 days), booking sources donut.
- Alerts: unpaid balances on departure, overbooked dates, expiring staff documents, pending expense approvals.

### 7.4 Units & rates
- Unit types and units CRUD with photos and features; bulk import; duplicate.
- Unit status: vacant clean, vacant dirty, occupied, out of order (with reason and date range: blocks the calendar).
- Rate plans: base and weekend rates, seasonal overrides by date range, min stay, extra adult/child charges, meal plans, cancellation policy.
- Rate calendar view: price per unit type per day, editable in bulk (select range → set price).

### 7.5 Reservations calendar (tape chart) — the hero screen
- Units as rows (grouped by unit type, collapsible), days as columns; 7 / 14 / 30-day views; jump to date; today highlighted.
- Booking bars show guest name, nights, status color and source dot; hover shows a summary card.
- **Drag to create** a booking on empty cells; **drag to move** to another unit/date; **drag edges** to extend or shorten. All moves validate availability and show the price difference before saving.
- Out-of-order blocks shown hatched.
- Availability summary row per unit type (free units per day).
- Virtualized for large properties; fast with 200+ units.

### 7.6 Bookings
- Create booking (dialog or full page): dates → available unit types/units with prices → guest (search existing or create, with ID upload) → rate plan, extras, discount → deposit → confirm. Price breakdown with all taxes shown live.
- Multi-unit and group bookings (one group, many units, one or many folios).
- Booking list: search by name, phone, confirmation no.; filters by status, source, dates, unit type; saved views (Arrivals today, In-house, Departures today, Unpaid, Cancelled).
- Booking detail page: summary, guests, units, nightly price table, folio and payments, documents, notes, activity timeline.
- Actions: modify dates/units (with re-pricing), cancel (apply policy, refund or credit), no-show, duplicate, send confirmation email (PDF), print registration card.
- Confirmation numbers sequential per property, e.g. `ABC-2026-00042`.

### 7.7 Front desk
- **Check-in:** verify guest details, scan/upload Emirates ID or passport (both sides), add accompanying guests, assign unit (suggest clean vacant ones), collect deposit, print/sign registration card, note key/card number.
- **Check-out:** show folio, add last charges, take payment, settle balance, issue tax invoice, mark unit vacant dirty.
- Early check-in / late check-out charges, extend stay, room move (keeps history), walk-in booking shortcut.
- Guest registration data exported in the format required for authority reporting (exact format to be confirmed with the client; build the export as a configurable template).

### 7.8 Guests (CRM)
- Guest list with search and filters (nationality, VIP, repeat, tags, blacklist).
- Guest profile: details, ID documents with expiry, stay history, total spend, preferences, notes, tags, linked bookings and invoices.
- Duplicate detection (same ID number / phone / email) with merge.
- Blacklist with reason (warning shown when booking this guest).

### 7.9 Billing & payments
- Every booking has a **folio**. Lines: room nights (auto-posted nightly by the night audit), extras, fees, taxes, discounts, payments, refunds.
- Taxes calculated from `taxConfigs` per line type, supporting percentage, fixed per night and fixed per stay, inclusive or exclusive, applied in a defined order.
- Payments: cash, card (record reference), bank transfer, online (Phase 2 payment link), split payments, deposits, refunds (permission + reason).
- **UAE tax invoice:** titled "Tax Invoice", supplier legal name, address and TRN, sequential invoice number, issue date, customer name (and TRN for business customers), line descriptions, quantities, unit prices, VAT rate and VAT amount per line, totals in AED. Credit notes for corrections; invoices are never edited after issue.
- Invoice PDF branded with the property logo; email to guest.
- Outstanding balances list; city ledger for corporate accounts (Phase 2).
- Daily cash report per user (cash in / out, by method).

### 7.10 Expenses
- Add expense: date, category, vendor, amount, VAT, payment method, paid/unpaid, receipt photo/PDF, notes.
- Categories (with sub-categories) and monthly budgets; vendors directory.
- Approval flow: staff submit → manager/owner approves (configurable threshold).
- Petty cash book per property.
- Expense list with filters and totals by category; budget vs actual.

### 7.11 Employees (HR basics)
- Employee directory with photo cards and table view; filters by department, property, status.
- Employee profile: personal info, job, salary structure, bank/IBAN, WPS identifiers, documents with expiry dates, attendance, leave balance, notes.
- **Document expiry tracker:** passport, visa, Emirates ID, labour card; alerts at 60 / 30 / 7 days to HR and owner.
- Attendance: daily sheet (bulk mark present/absent/off), monthly calendar view, overtime hours.
- Leave requests and approvals, leave balances (annual leave per UAE rules, configurable).

### 7.12 Reports (Phase 1 set)
All with date range, property filter (or all properties for owner), export to Excel and PDF:
- Occupancy report (daily, monthly), ADR, RevPAR.
- Revenue report (by source, unit type, revenue type).
- Arrivals / departures / in-house lists.
- Payments report (by method, by user), outstanding balances.
- Tax report (VAT and fees collected, ready for the accountant).
- Expense report (by category, vendor), budget vs actual.
- Profit & loss per property and combined.
- Guest nationality and source mix.
- Staff list and document expiry report.

### 7.13 Night audit
- Daily close (manual button + scheduled reminder): posts room charges for in-house stays, flags no-shows, checks unbalanced folios, snapshots the day's totals, rolls the business date.

### 7.14 Settings
- Property: details, photos, check-in/out times, policies, invoice prefix/footer, logo, taxes & fees, payment methods, meal plans, booking sources, expense categories, departments.
- Users & roles per property.
- Notifications: which emails go to whom.
- Data: Excel import (guests, units, employees, past bookings, expenses) with a mapping step, row-by-row validation, error report and dry run; full export.
- Integrations: API keys for the website (Phase 1 creates the keys and the inbound booking API, section 10).

### 7.15 Notifications
- In-app bell + email: new website booking, booking cancelled, arrival with unpaid deposit, expense awaiting approval, document expiring, night audit not done.

---

## 8. Phase 2: growth

1. **Arabic** — full translation, RTL layout, Arabic invoices (bilingual EN/AR tax invoice).
2. **Channel manager integration** — connect through a channel manager API (e.g. Channex, SiteMinder, STAAH — client chooses) to sync bookings from Booking.com, MakeMyTrip and others in, and push availability, rates and restrictions out. Mapping screen for unit types ↔ OTA room types. Sync log with retry.
3. **Restaurant POS** — outlets, menu categories, items, modifiers, prices with taxes; table map; order taking (touch-friendly, tablet first); kitchen order tickets (screen + print); split / merge bills; discounts with permission; **post to room** (adds to the guest folio) or pay directly; shift open/close with cash count; F&B sales reports.
4. **Payroll (UAE)** — monthly payroll run per property: basic, allowances, overtime, deductions, advances/loans, unpaid leave; payslips (PDF, email); **WPS salary file (SIF)** export in the format required by the client's bank; **end-of-service gratuity** calculator following UAE labour law (to be verified by the client's HR/accountant before go-live); payroll reports.
5. **Online payments** — payment links for deposits (UAE gateway such as Network International, Telr, Stripe — client chooses).
6. **Custom roles** — owner builds roles from permission keys.
7. **City ledger** — corporate accounts billed monthly.
8. **WhatsApp / SMS** notifications to guests (confirmation, pre-arrival, thank-you).

## 9. Phase 3: operations & scale

1. **Housekeeping** — task board, assign by staff, mobile-friendly checklists, unit status updates in real time (Socket.IO).
2. **Maintenance** — tickets with priority, photos, cost, link to out-of-order blocks.
3. **Inventory** — items (linen, amenities, kitchen stock), stores, stock in/out, purchase orders, low-stock alerts, consumption reports.
4. **Owner mobile app** — read-only KPIs and approvals.
5. **Guest portal** — online pre-check-in with ID upload, digital registration card.
6. **SaaS platform** — super-admin, organization sign-up, subscription plans and billing, usage limits.

---

## 10. API & integrations

- REST under `/api/v1`, documented in `docs/API.md` (and OpenAPI via Fastify swagger).
- **Website booking API (Phase 1):** the client's website developer gets an API key from Settings → Integrations.
  - `GET /api/v1/public/availability?from=&to=&adults=&children=` → available unit types with prices.
  - `POST /api/v1/public/bookings` → creates a booking with source `website` (idempotency key header required).
  - `POST /api/v1/public/bookings/{ref}/cancel`.
  - Optional outbound **webhooks** (booking.created, booking.cancelled) signed with HMAC.
  - Rate limited per key; all calls logged.
- Real-time events (Socket.IO, authenticated, scoped by property room): `booking.created`, `booking.updated`, `unit.status.changed`, `dashboard.refresh`.

---

## 11. UAE / Abu Dhabi specifics

- Currency **AED**, stored as integer fils; format `AED 1,234.50`.
- Timezone **Asia/Dubai** for business dates, night audit and reports.
- Weekend default: Saturday–Sunday (configurable).
- Taxes and fees fully configurable (VAT 5% plus any municipality, tourism and service charges). **Do not hard-code rates**; seed them as editable defaults and confirm with the client's accountant.
- Tax invoice rules as in 7.9; TRN on organization and B2B customers.
- Guest IDs: Emirates ID and passport, with expiry; stored encrypted at rest; access logged.
- Phone numbers in E.164 with UAE default (+971).
- Staff: WPS identifiers, document expiry tracking, gratuity (Phase 2).
- Data protection: follow UAE PDPL principles — minimum necessary data, access control, audit, deletion on request where legally allowed. Prefer hosting in a UAE cloud region if the chosen plan supports it.

---

## 12. Security

- argon2 hashing, account lockout, optional 2FA, secure httpOnly SameSite cookies, CSRF protection for cookie auth, CORS allow-list.
- Rate limiting on auth and public endpoints.
- Tenancy enforced in the data layer, not only in routes; tests prove one org can't read another's data.
- Files only via short-lived signed URLs; ID images and documents encrypted at rest.
- Secrets only in environment variables; `.env.example` committed, `.env` never.
- Daily database backups (Atlas) and a documented restore test.
- Audit log viewer for owner (who changed what, when).

---

## 13. KPIs & definitions (use these exactly)

- **Occupancy %** = occupied unit-nights ÷ available unit-nights (exclude out-of-order units).
- **ADR** = room revenue ÷ occupied unit-nights.
- **RevPAR** = room revenue ÷ available unit-nights.
- **Room revenue** excludes taxes and fees.
- **Profit** (P&L) = total revenue (excl. taxes) − expenses (excl. recoverable VAT) − payroll.

---

## 14. Performance & quality bar

- Page interactive in < 2 s on a normal connection; lists of 10,000+ rows stay smooth (server pagination, virtualization).
- Calendar renders 200 units × 30 days without lag.
- All forms validate on the client (zod) and the server (same schema).
- Every screen has loading (skeleton), empty, error and no-permission states.
- Works in the latest Chrome, Edge, Safari; tablet and phone layouts tested.
- Lighthouse accessibility ≥ 95.

---

## 15. Environments

- `local` (developer machine, Atlas free cluster or local MongoDB, local Redis), `staging`, `production`.
- `.env.example` lists every variable: `MONGODB_URI`, `REDIS_URL`, `JWT_SECRET`, `COOKIE_SECRET`, `S3_*`, `MAIL_*`, `APP_URL`, `API_URL`.
- Seed script creates a demo organization with one property, 12 rooms + 4 villas, rate plans, guests, bookings over 60 days, expenses and employees, so every screen looks alive in development.

---

## 16. Out of scope (until agreed in writing)

Channel manager, POS, payroll, Arabic, online payments, housekeeping, maintenance, inventory, mobile apps and SaaS billing are **not** in Phase 1.

---

## 17. Build order (one step per Claude Code session)

| Step | What | Done when |
|---|---|---|
| 1 | Monorepo, tooling, CI scripts, shared package, env handling | `pnpm dev` runs web + api; lint/typecheck/test pass |
| 2 | Design system: tokens (light + dark), fonts, Tailwind mapping, themed shadcn primitives, `components/kit`, the no-raw-values lint rule, and a `/dev/kit` gallery page | Every component visible in both themes and in compact density |
| 3 | App shell: sidebar, topbar, property switcher, command palette, breadcrumbs, responsive drawer, i18n setup (English, RTL-ready) | Shell looks premium on desktop, tablet, phone |
| 4 | Backend core: Fastify, Mongo, error envelope, tenancy plugin, RBAC, audit log, pagination, file upload, mail; web API client + query hooks pattern | API tests prove tenancy isolation and permissions |
| 5 | Auth: login, refresh, logout, forgot/reset, invites, profile | Full auth flow works end to end |
| 6 | Organizations, properties, add-property wizard, property picker + owner overview (with seed data) | Owner can add a property alone |
| 7 | Units, unit types, rate plans, rate calendar, Excel import for units | Rooms and villas of any count can be set up |
| 8 | Guests (CRM) with ID uploads, duplicates, blacklist | Guest profiles complete |
| 9 | Bookings: create/modify/cancel, pricing engine with taxes, list + detail | Correct prices with all taxes |
| 10 | Reservations calendar (tape chart) with drag create/move/resize | Smooth with 200 units |
| 11 | Front desk: check-in / check-out / room move / walk-in, registration card | Full guest journey works |
| 12 | Folios, payments, tax invoices (PDF), credit notes, cash report | Invoice meets UAE tax invoice rules |
| 13 | Night audit + property dashboard | Dashboard numbers match reports |
| 14 | Expenses, vendors, categories, approvals, petty cash | Expense flow complete |
| 15 | Employees, documents + expiry alerts, attendance, leave | HR basics complete |
| 16 | Reports + Excel/PDF exports | All Phase 1 reports export |
| 17 | Settings, notifications, Excel imports for all data, website booking API + API keys + webhooks | Client's website can create bookings |
| 18 | Hardening: security review, performance, accessibility, end-to-end tests, backups, deployment to staging | Ready for client demo |

Phase 2 and 3 steps are planned after the Phase 1 demo and client sign-off.

---

## 18. Open questions for the client

1. Exact taxes and fees on room nights, F&B and services, and whether prices are shown tax-inclusive.
2. Authority guest-reporting format required for their property.
3. Invoice numbering format and whether one invoice series per property is fine.
4. Approval thresholds for expenses and refunds.
5. Annual leave and weekend rules for staff.
6. Which bank they use for WPS (Phase 2).
7. Which channel manager they'll pick when they go live on OTAs (Phase 2).
8. Who will provide Arabic translations, or should we (Phase 2).
