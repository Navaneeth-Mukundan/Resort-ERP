# API

Base path `/api/v1`. Success: `{ "data": …, "meta": … }`. Error: `{ "error": { "code", "message", "fields?" } }` (codes in `packages/shared/src/api.ts`). Every route declares a permission key or `public`; the app refuses to boot otherwise.

Lists accept `?page=&pageSize=&sort=field:asc,other:desc&q=&filter[field]=a,b&filter[n][gte]=3` and return `meta: { page, pageSize, total }` (pageSize max 100). Unknown sort or filter fields answer 422 naming the field.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /health` | public | API status plus a MongoDB ping; 503 when the database is unreachable |
| `POST /auth/login` | public | `{ email, password, remember }`. Returns the session and sets the `resort_rt` refresh cookie. 5 failures lock the account for 15 minutes (423). Rate limited |
| `POST /auth/refresh` | public (cookie) | Rotates the refresh cookie and returns a new access token. Origin must match `APP_URL`. Reusing an old token revokes the whole chain |
| `POST /auth/logout` | public (cookie) | Ends this device's session and clears the cookie |
| `POST /auth/logout-all` | session | Ends every session of the caller |
| `POST /auth/forgot-password` | public | `{ email }`. Always answers the same, whether or not the account exists |
| `POST /auth/reset-password` | public | `{ token, password }`. Signs every device out |
| `GET /auth/invites/:token` | public | Preview of an invitation (organization, role, whether the person already has an account) |
| `POST /auth/accept-invite` | public | `{ token, name?, password? }`. A new user gets a session straight away |
| `GET /me` | session | Profile, organization, role, permissions and the properties the user can open |
| `PATCH /me` | session | Name, phone, theme, density, locale |
| `POST /me/password` | session | `{ currentPassword, newPassword }`. Signs out other devices and returns a fresh session. Rate limited |
| `POST /me/avatar` | session | `multipart/form-data` with `file` (JPG, PNG, WebP) |
| `POST /invites` | `users.manage` | `{ email, role, propertyId?, employeeId? }`. With an employee, their record is linked to the account when the invitation is accepted. Callers can only grant roles no stronger than their own |
| `GET /invites` | `users.view` | Filters: status, role, email |
| `DELETE /invites/:id` | `users.manage` | Revokes a pending invitation |
| `GET /audit-logs` | `audit.view` | Append-only log. Filters: action, entity, entityId, actorId, propertyId, createdAt |
| `POST /files` | `files.upload` | `multipart/form-data`: optional `propertyId` field, then `file` (PDF, JPG, PNG, WebP; content type is checked against the bytes) |
| `GET /files` | `files.view` | Filters: mimeType, propertyId, createdAt |
| `GET /files/:id/url` | `files.view` | Signed link, valid `FILE_URL_TTL_SECONDS`. Other organizations' ids answer 404 |
| `GET /files/:id/download?expires&signature` | public | The signature is the credential |
| `GET /properties` | `properties.view` | Properties the caller can see, with unit and unit-type counts. Drafts only for people with `properties.manage` |
| `POST /properties` | `properties.manage` | Organization-wide owners and managers only. Body `{ name, type }` creates a draft with a generated slug and code |
| `GET /properties/stats` | `properties.view` | Numbers of the open business day per property, counted per unit. `outstanding` is the total of the outstanding report. Zeros with `hasBookings: false` until bookings exist; money is `null` without `reports.financial.view` |
| `GET /properties/overview?from&to` | `reports.financial.view` | Combined and per-property revenue, expenses, profit, occupancy, ADR and RevPAR, at most two years. Without dates: the month so far, up to each property's business day. `hasData: false` until there is data |
| `GET /properties/:propertyId` | `properties.view` | One property |
| `PATCH /properties/:propertyId` | `properties.manage` | Partial update (details, hours, taxes, invoices, `setupStep`, `policies` by topic, `options` with `paymentMethods`, `mealPlans` and `bookingSources`, at least one of each). A draft cannot be set `active` here |
| `POST /properties/:propertyId/activate` | `properties.manage` | Checks location, times, at least one unit type and one unit (422 lists what is missing), then opens the property |
| `DELETE /properties/:propertyId` | `properties.manage` | Drafts only (soft delete) |
| `POST /properties/:propertyId/photos` | `properties.manage` | `multipart/form-data` with `file` (JPG, PNG, WebP). The first photo is the cover |
| `PUT /properties/:propertyId/photos` | `properties.manage` | `{ photoIds }` reorders; must list exactly the current photos |
| `DELETE /properties/:propertyId/photos/:fileId` | `properties.manage` | Removes a photo |
| `GET/POST /properties/:propertyId/unit-types` | `units.view` / `units.manage` | Unit types (name, category, default occupancy, starting rate in fils) |
| `PATCH/DELETE /properties/:propertyId/unit-types/:typeId` | `units.manage` | Delete refused (409) while units of that type exist |
| `GET /properties/:propertyId/units` | `units.view` | List contract plus `filter[unitTypeId]`, `filter[category]`, `filter[active]`, `filter[status]` (clean, dirty, occupied, out_of_order; out of order includes blocks covering today). Sort: name, bedrooms, category |
| `POST /properties/:propertyId/units` | `units.manage` | `{ unitTypeId, names[] }` adds many; they inherit category and occupancy from the type. Duplicate names (any case) answer 422 |
| `GET/PATCH/DELETE /properties/:propertyId/units/:unitId` | `units.view` / `units.manage` | Details (bedrooms, bathrooms, occupancy, beds, floor, size, features, notes, active, cleaning status), rename, change type, soft delete. The record carries `effectiveStatus`, `currentBlock`, `photos` and `coverUrl` |
| `POST /properties/:propertyId/units/:unitId/duplicate` | `units.manage` | `{ name }`. Copies type, size and features, not photos or blocks |
| `POST /properties/:propertyId/units/bulk-update` | `units.manage` | `{ ids[], status?, active? }`. Occupied units keep their status. Returns `{ updated, requested }` |
| `POST /properties/:propertyId/units/:unitId/photos` | `units.manage` | `multipart/form-data` with `file` (JPG, PNG, WebP), at most 12 per unit |
| `DELETE /properties/:propertyId/units/:unitId/photos/:fileId` | `units.manage` | Removes a photo |
| `GET/POST /properties/:propertyId/units/:unitId/blocks` | `units.view` / `units.manage` | Out-of-order blocks `{ from, to, reason }` (calendar days, inclusive) |
| `DELETE /properties/:propertyId/units/:unitId/blocks/:blockId` | `units.manage` | Removes a block |
| `GET /properties/:propertyId/units/import/template` | `units.manage` | The Excel template as `{ filename, contentType, base64 }` |
| `POST /properties/:propertyId/units/import/parse` | `units.manage` | `multipart/form-data` with an `.xlsx` file. Returns `{ headers, rows, suggested }`, where `suggested` maps fields to column positions. Other file types answer 415 |
| `POST /properties/:propertyId/units/import` | `units.manage` | `{ mapping, rows, dryRun, createMissingTypes, skipInvalid }`. Checks every row (names, types, numbers, features, duplicates in the file and in the property). `dryRun` only reports; otherwise valid rows are created. Up to 2000 rows. Returns per-row results |
| `GET/POST /properties/:propertyId/rate-plans` | `rates.view` / `rates.manage` | Base and weekend rate (fils), weekend days, seasonal overrides by date range, min and max stay, extra adult and child charge, meal plan, cancellation policy |
| `PATCH/DELETE /properties/:propertyId/rate-plans/:planId` | `rates.manage` | Partial update, soft delete |
| `GET /properties/:propertyId/rate-calendar?from&days` | `rates.view` | Price per unit type and night (up to 120 days) with the source of each price: manual, season, weekend, base or type |
| `PUT /properties/:propertyId/rate-calendar` | `rates.manage` | `{ unitTypeId, from, to, rate }` sets a manual price for up to 366 days; `rate: null` removes manual prices again |
| `GET /guests` | `guests.view` | List contract. Search matches every word against name, email, company, tags, phone digits and (with `guests.idDocuments.view`) ID number. Filters: `filter[nationality]`, `filter[vip]`, `filter[blacklisted]`, `filter[tags]`, `filter[idType]`, `filter[company]`, `filter[repeat]` (two or more stays). Sort: lastName, firstName, createdAt, stayCount, totalSpend, nationality. ID numbers are masked (`•••• 1234`) without `guests.idDocuments.view` |
| `GET /guests/tags` | `guests.view` | Distinct tags in use |
| `GET /guests/duplicate-check?idNumber&phone&email&excludeId` | `guests.view` | Existing guests that share an ID number, phone or email (used while typing a new guest) |
| `GET /guests/duplicates` | `guests.view` | Groups of possible duplicates by ID number, phone or email |
| `GET /guests/:id/duplicates` | `guests.view` | Possible duplicates of one guest |
| `GET/POST /guests`, `GET/PATCH/DELETE /guests/:id` | `guests.view` / `guests.manage` | Guest profile. Phones are stored as E.164 (local numbers get +971). Delete is a soft delete |
| `POST /guests/:id/blacklist`, `DELETE /guests/:id/blacklist` | `guests.manage` | `{ reason }` (3 to 500 characters) blacklists; DELETE lifts it. Both are audited |
| `POST /guests/:id/documents` | `guests.manage` | `multipart/form-data`, the `side` field (front or back) first, then `file` (JPG, PNG, WebP, PDF, content checked). The file is encrypted with AES-256-GCM before it is stored; a new upload replaces the same side |
| `DELETE /guests/:id/documents/:docId` | `guests.manage` | Removes an ID image |
| `GET /guests/:id/documents/:docId/url` | `guests.idDocuments.view` | Returns `{ url, mimeType }`, a link valid for 60 seconds. Every call writes a `guest.id_view` audit entry |
| `GET /guest-documents/:docId/download?expires&signature` | signed link | Decrypts and streams the image (`cache-control: private, no-store`) |
| `POST /guests/merge` | `guests.manage` | `{ primaryId, duplicateIds[], choices }`. Per-field choices, tags are united, VIP and consent are ORed, a blacklist carries over, notes and preferences are joined, stays and spend are summed, ID images move over (one per side). Merged-away guests are soft deleted. Audited as `guest.merge` and `guest.merged_away` |
| `GET /organization` | `properties.view` | Legal name, TRN, address, currency, timezone |
| `PATCH /organization` | `org.manage` | Owner only |

Guest audit actions: `guest.create`, `guest.update`, `guest.delete`, `guest.blacklist`, `guest.unblacklist`, `guest.id_upload`, `guest.id_delete`, `guest.id_view`, `guest.merge`, `guest.merged_away`. `ID_ENCRYPTION_KEY` (32 bytes, as base64 or 64 hex characters) encrypts ID images. It is required when `NODE_ENV=production`; in development and test a key derived from `JWT_SECRET` is used and a warning is logged at startup.


## Bookings

All routes live under `/api/v1/properties/:propertyId`. Money is integer fils, days are `YYYY-MM-DD`.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /tax-configs`, `POST /tax-configs`, `PATCH/DELETE /tax-configs/:id` | `rates.view` / `settings.manage` | Editable taxes. Kinds: `percentage` (basis points), `fixed_per_night`, `fixed_per_stay`. Each has `inclusive`, `compound`, `order`, `appliesTo` (accommodation, extras) and `enabled`. Seeded: VAT 5% enabled, plus disabled placeholders (service charge, municipality fee, tourism fee) at 0 until the accountant confirms them |
| `GET /availability?arrival&departure&adults&children` | `bookings.view` | Free units per unit type with the live price per plan; `excludeBookingId` ignores one booking (used when modifying) |
| `POST /bookings/quote` | `bookings.view` | Full price breakdown: nightly prices (base, weekend, season, manual), extra adults and children, extras, discount, taxes in order |
| `POST /bookings` | `bookings.create` | One or more units (group booking), guest, plan, extras, discount, deposit. A blacklisted guest returns 409 unless `acknowledgeBlacklist` is true |
| `GET /bookings` | `bookings.view` | Filters: `q`, `view` (arrivals_today, in_house, departures_today, unpaid, cancelled), `arrivalFrom/To`, `departureFrom/To`, `unitTypeId`, `filter[status]`, `filter[source]`; sorted and paged like other lists |
| `GET /bookings/views` | `bookings.view` | Count per saved view |
| `GET /bookings/:id`, `GET /bookings/:id/activity` | `bookings.view` | Detail with nightly price table; activity timeline from the audit log |
| `POST /bookings/:id/preview-change`, `PATCH /bookings/:id` | `bookings.update` | Dates, units, guests, notes. The preview re-prices and returns the price difference and any conflicts; PATCH applies it |
| `GET /bookings/:id/cancellation-preview`, `POST /bookings/:id/cancel`, `POST /bookings/:id/no-show` | `bookings.cancel` | Policy-based charge (flexible, moderate, strict, non-refundable); the charge can be waived |
| `POST /bookings/:id/duplicate` | `bookings.create` | Copies a booking to new dates, re-priced and re-checked |
| `POST /bookings/:id/write-off` | `payments.refund` | `{ reason }` gives up the unpaid fee of a cancelled or no-show booking; logged |
| `GET /properties/:id/calendar?from=YYYY-MM-DD&days=1..62` | `bookings.view` | Tape chart data: units grouped by unit type (natural order), one bar per unit stay with its own dates, status and source, out-of-order blocks and the property's `weekendDays`. A guest who moved room has one bar per room; `past: true` marks the nights in a room they have left. Moves and resizes use `preview-change` and `PATCH /bookings/:id`; a guest who is in house changes unit with `move` below |
| `GET /front-desk` | `bookings.view` | `{ today, arrivals, inHouse, departures }`, one row per unit. Arrivals not checked in on an earlier day and guests who should have left are included with `overdue: true` |
| `POST /bookings/:id/units/:lineId/check-in` | `bookings.update` | `{ unitId?, keyNumber?, guestIds?, acknowledgeBlacklist? }`. `unitId` gives the guest another free unit of the booked type. `guestIds` are the guests staying with the main guest. The unit becomes `occupied` |
| `POST /bookings/:id/units/:lineId/move` | `bookings.update` | `{ unitId, reason? }`. Moves the nights from today on to any free unit that fits the party. The agreed price stays. The old unit becomes `vacant_dirty` |
| `POST /bookings/:id/units/:lineId/check-out` | `bookings.update` | `{ keepPrice?, balanceReason? }`, see below. The unit becomes `vacant_dirty` |
| `POST /bookings/:id/units/:lineId/undo-check-in`, `.../undo-check-out` | `bookings.undoStay` | `{ reason }`. Only while the business day it happened on is still open. 409 while a tax invoice is in force: cancel it with a credit note first |

**Double booking.** Every booked night of a unit is one `UnitNight` row with a unique index on (property, unit, date). A booking inserts all its rows tagged with a lock id; if any insert hits the index, only the rows of that attempt are removed and the request returns 409. Unit blocks are checked before and after locking, and creating a block over booked nights is refused, so order of arrival does not matter.

**Confirmation numbers** are `<property code>-<year>-<5 digits>`, for example `SBV-2026-00042`, taken from an atomic counter per property and year.

**Snapshots.** A booking keeps the nightly prices, tax rules, rate plan terms (per unit) and cancellation policy it was made with. Edits that do not touch dates, units, guests, extras or discount (notes, special requests, group name, source) never re-price. When the stay changes, only nights the booking does not already have are priced from the plans; the preview (`preview-change`) returns `before`/`after`, `changedNights` and `termsBefore`/`termsCurrent`/`termsAfter`. The original policy is kept unless `applyCurrentPolicy: true`. When the total or the policy changes, `PATCH` needs `confirmTotal` equal to the new grand total, else 409.

**Cancellation fees.** The fee for N penalty nights is the first N nights of each unit as priced on the booking, plus the taxes on them (not an average). A cancelled booking stays in the `unpaid` view while it has a balance; it closes when paid or written off.

**Groups.** Each unit line may carry its own `arrival` and `departure`; the booking runs from the first arrival to the last departure. `PATCH` with `units` adds, moves or removes units (availability is checked per unit and nights). Booking schemas reject unknown fields with 422.

**Stays.** Check-in, room moves and check-out work on one unit of a booking (`lineId`). The record is kept on the unit line itself (`units[].stay`: times, staff, key, guests, moves), not in its own collection, so the booking status and the stay always change in one write. The booking is `checked_in` from its first check-in and `checked_out` when every unit has left. `stayState` is `expected`, `in_house` or `checked_out`. Guests who were in house before stays were recorded can still move and check out.

**Room for the guest.** A unit is refused (409) when it is out of order or its last guest has not checked out. A unit that is only dirty is allowed. New nights are locked before the old ones are released, with the same unique index as a booking.

**Leaving early.** When the departure day has not come, check-out needs `keepPrice: true` (the guest pays the agreed price), or shorten the stay first with `PATCH`. The nights left are free to sell either way.

**Leaving with a balance.** When the last unit in house leaves and money is owed, check-out needs the permission `bookings.checkOutUnpaid` (owner and general manager by default, else 403) and a `balanceReason` (else 422). It is logged, kept on the booking as `openBalance`, and the booking stays in the `unpaid` view.

**Early check-in and late check-out fees** are presets of the property, set with `PATCH /properties/:id` (`properties.manage`): `earlyCheckInFee` and `lateCheckOutFee`, each `{ mode: "fixed", value: <fils> }` or `{ mode: "percent_of_night", value: <basis points, up to 10000> }`. Zero means no fee. Nothing is charged by itself: the front desk adds the fee, with any amount, as an extra on the booking. `weekendDays` (0 = Sunday, default `[5, 6]`) is set the same way.

**Two people, one booking.** A change, check-in, move or check-out is refused with 409 when somebody else saved the booking in between. Load it again and retry.

**Protected units.** Deleting or deactivating a unit (`PATCH`, `DELETE`, `bulk-update`) returns 409 with `error.details.bookings` while confirmed or in-house bookings use it from today on. Existing bookings on an inactive unit, or on a disabled rate plan, can still be edited; the plan or unit cannot be picked for new bookings.

## Billing

All routes live under `/api/v1/properties/:propertyId`. A booking is its own folio: its folio id is the booking id. Restaurant and walk-in bills are folios of their own.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /folios?view&q&page&pageSize` | `payments.view` | `view`: `current`, `refund_due`, `upcoming`, `closed`, `all`. `total` is what is owed after credit notes |
| `POST /folios` | `payments.record` | Opens a `restaurant` or `walk_in` folio with its items |
| `GET /folios/:id` | `payments.view` | Every charge, tax, discount, payment, refund and credit note with a running balance, the room nights posted by the night audit (`posted`), the customer, the invoices, and what is missing before an invoice can be issued |
| `PATCH /folios/:id` | `payments.record` | Who the invoice is made out to (name, TRN, address); items of a folio without a booking |
| `POST /folios/:id/payments` | `payments.record` | `{ kind, parts: [{ amount, method, reference }] }`. Several parts are one split payment, saved together. Methods: `cash`, `card`, `bank_transfer`, `online`, `city_ledger`; card and city ledger need a reference. This replaces `POST /bookings/:id/payments` |
| `POST /folios/:id/refunds` | `payments.refund` | `{ amount, method, reference, reason, allowOwing }`. Never more than was paid. Going past the guest's credit needs `allowOwing: true` |
| `POST /folios/:id/invoice` | `invoices.issue` | Issues the tax invoice |
| `GET /invoices`, `GET /invoices/:id` | `invoices.view` | Invoices and credit notes; `filter[type]`, `q`, `sort` |
| `POST /invoices/:id/credit-notes` | `invoices.manage` | See below |
| `GET /invoices/:id/pdf-url` | `invoices.view` | Short-lived signed link to `GET /api/v1/invoices/:id/pdf` |
| `POST /invoices/:id/email` | `invoices.issue` | `{ to }` sends the PDF through the mail adapter |
| `GET /payments?from&to&method&kind&q` | `payments.view` | Payments, deposits and refunds of all folios |
| `GET /reports/outstanding` | `payments.view` | Who owes money. Confirmed stays that have not started are left out |
| `GET /reports/cash?date` | `payments.view` | In and out per person and method for one day. `ownOnly: true` means the caller sees only their own |
| `POST /properties/:id/logo`, `DELETE /properties/:id/logo` | `properties.manage` | PNG or JPEG for invoices (this path is `/api/v1/properties/:id/logo`) |

**Balance.** Charges (or the cancellation fee), less credit notes, write-offs and what was paid. Money and balance change in one guarded write, so two people paying at once cannot take too much.

**Tax invoices.** Issued at the last check-out (`invoiceSettings.autoIssue`) or on request. They need the legal name, TRN and address of the property, or of the organization where the property has none; without them check-out still works but no invoice is issued. Numbers run without gaps per property and year: `SBV-INV-2026-00001`, credit notes `SBV-CN-2026-00001`. Everything on an invoice, the layout included, is copied when it is issued and never changes. While an invoice is in force, the dates, extras, discount, cancellation and undo of its booking return 409.

**Credit notes.** `scope: "whole"` cancels an invoice that is wrong: the charges stay and a new invoice can be issued. `scope: "amounts"` takes money (VAT included) off chosen lines: the balance goes down and can be refunded.

**Invoice layout** is set with `PATCH /properties/:id`, field `invoiceSettings`: `legalName`, `prefix`, `footerNote`, `paymentTermsDays`, `autoIssue`, `logoPosition`, `showStay`, `showPayments`, `bankDetails`.

Audit actions: `booking.` or `folio.` followed by `payment`, `refund`, `invoice`, `credit_note`, `folio_update`, `invoice_email`; also `booking.undo_check_in` and `booking.undo_check_out`.

## Night audit and dashboard

All routes live under `/api/v1/properties/:propertyId`.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /business-day` | `properties.view` | `{ date, started, calendarDay, overdue }` |
| `GET /night-audit` | `reports.operational.view` | What closing the open day would do: arrivals not checked in with their no-show fee, overstays, unbalanced folios, the room charges to post, and the totals. `canClose: false` while the business day is ahead of the calendar |
| `POST /night-audit/close` | `nightAudit.run` | `{ date, noShows: [bookingId] }`. `date` must be the open business day, else 409. Marking no-shows also needs `bookings.cancel`. Cannot be undone |
| `GET /night-audits?page&pageSize` | `reports.operational.view` | Closed days with their totals, newest first |
| `GET /dashboard` | `properties.view` | Everything on the property dashboard. `money` is `null` without `reports.financial.view`, `outstanding` without `payments.view`, `expenses` without `expenses.view`; `alerts.pendingApprovals` is 0 without `expenses.approve`; `alerts.documents` (`expired`, `soon` = within 60 days) is 0 without `employees.documents.view` |

**Business date.** The day after the last closed day. Until the first close it follows the calendar. Check-in, check-out, undo, room moves, cancellation fees, new folios, the calendar, the outstanding report and the dashboard use it. Invoices keep the calendar date as their issue date, and the cash report keeps the calendar day.

**Closing a day.** One record per property and date (unique index), so a day is never closed twice, even by two people at the same moment. The close marks the chosen no-shows, posts one room charge per unit and night in house (earlier nights that were never posted are added), stores the totals and moves the date. Unbalanced folios and missing arrivals are shown but do not stop it. A day can be closed on the day itself or later, not before it begins. Audit-logged.

**Posted room charges** record which nights have been charged. They do not change the balance: a booking owes its full price from the start.

**Reminder.** When a day is still open at 02:00 the next night, the front desk and the general managers get one email (the owners when the property has neither). Only for properties that have closed a day before.

**Key figures.** Occupancy = occupied ÷ available unit-nights, without units out of order. ADR = room revenue ÷ occupied unit-nights. RevPAR = room revenue ÷ available unit-nights. Room revenue is after discount and without taxes and fees. "Other revenue" is extras (on the arrival day), folios without a booking, and cancellation and no-show fees without their taxes (on the business day they were charged; a fee that is written off comes off again on that day). Revenue = room revenue + other revenue − credit notes, before tax, on the day the note is issued. Fees and credit notes never touch room revenue, ADR or RevPAR. Only notes with `scope: "amounts"` count: a `"whole"` note cancels a wrong invoice while the charges stay and are invoiced again. Profit in `/properties/overview` = revenue − approved expenses without recoverable VAT.

## Expenses

All routes live under `/api/v1/properties/:propertyId`. People with `expenses.view` see every expense. People with only `expenses.create` (front office, housekeeping) see and change their own; another person's answers 404.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /expenses?from&to&categoryId&vendorId&status&paid&q&sort&page&pageSize` | view or create | A main category includes its sub-categories. `q` searches number, notes and vendor. `sort`: `date`, `amount`, `number` |
| `GET /expenses/summary` | view or create | Same filters: totals, recoverable VAT, unpaid, and cost by category. Rejected ones only when `status=rejected` |
| `POST /expenses` | `expenses.create` | `{ date, categoryId, vendorId?, amount, vat?, vatRecoverable?, paid?, method?, paidOn?, notes? }`. `amount` includes `vat`. Paid needs `method` and `paidOn` |
| `GET /expenses/:id` | view or create | With signed receipt links |
| `PATCH /expenses/:id` | `expenses.create` | Any field plus the `updatedAt` you read (409 when it changed since). Approved ones need `expenses.approve` |
| `DELETE /expenses/:id` | `expenses.create` | Same rule. Soft delete |
| `POST /expenses/:id/decision` | `expenses.approve` | `{ decision: "approve" \| "reject", updatedAt, reason }`; `reason` for a rejection. 409 when it was changed or already decided |
| `POST /expenses/:id/receipts`, `DELETE .../receipts/:fileId` | `expenses.create` | Multipart, up to 5 JPG, PNG, WebP or PDF. Receipts do not appear in `/files` |
| `GET /expense-settings`, `PUT /expense-settings` | view or create, `settings.manage` | `{ approvalThreshold }` in fils |
| `GET /expense-categories` | view or create | With their budgets. A property without any gets the standard list |
| `POST`, `PATCH /:id`, `DELETE /:id` on `/expense-categories` | `expenses.approve` | Two levels. One that was used cannot be deleted, only switched off (`active: false`) |
| `PUT /expense-categories/:id/budget` | `expenses.approve` | `{ from: "YYYY-MM", amount }`. Counts from that month until the next change; `null` ends it |
| `GET /reports/budget?month` | `expenses.view` | Budget, approved cost and cost still waiting, by category |
| `GET /vendors` | view or create | Bank details only with `expenses.view` |
| `POST /vendors`, `PUT /vendors/:id` | `expenses.approve` | TRN has 15 digits, IBAN check digits are verified |
| `GET /petty-cash?month` | `expenses.view` | The month's book with a running balance, and why it cannot be reconciled yet (`blocked`) |
| `POST /petty-cash/opening`, `POST /petty-cash/top-ups`, `DELETE /petty-cash/entries/:id` | `expenses.approve` | One opening balance per property |
| `POST /petty-cash/reconciliations` | `expenses.approve` | `{ month, counted, expected, notes }`. `expected` is the closing balance you were shown, 409 when the book moved |
| `POST /petty-cash/reopen` | `expenses.override` (owner) | `{ month, reason }`. Takes back the latest reconciliation; 409 when a later month is reconciled. Audit-logged with the old count |

**Approval.** Adding an expense submits it. Below the property's limit (AED 1,000 unless set) it is approved automatically; from the limit on it waits. A waiting or rejected expense that is changed is submitted again. Nobody approves an expense they handed in themselves (403), nor raises their own above the limit without a new approval; the owner (`expenses.override`) is the only exception. `approvable` says whether the caller may approve. Every step is audit-logged.

**Cost.** Amount without VAT that can be claimed back. The dashboard, budgets and profit count approved expenses only, on the date of the bill, paid or not.

**Petty cash.** Expenses paid with `petty_cash` appear in the book by themselves on `paidOn`, waiting ones included, rejected ones not. Reconciling a finished month books the difference on its last day, opens the next month with the counted cash and locks the month: the amount and payment of its expenses can no longer change.

## Employees

Employees are listed over all the properties the caller has the permission at, so most routes have no property in the path. An employee at a property you cannot see answers 404.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /employees?propertyId&departmentId&status&q&sort&page&pageSize` | `employees.view` | `status`: `current` (everybody who has not left), `active`, `suspended`, `left`. `q` searches name, number, phone and email. `sort`: `firstName`, `number`, `joiningDate`. `onLeave` is approved leave today |
| `POST /employees`, `PUT /employees/:id` | `employees.manage` | Without a `number` the property's next one is taken. Another `propertyId` is a transfer and needs the permission at both properties. `userId` links the account they sign in with (one employee per account, `null` unlinks, left out keeps it); only the owner can unlink themselves |
| `GET /employee-accounts` | `employees.manage` | Who can sign in at the caller's properties, and whether they are linked already |
| `GET /employees/:id` | `employees.view` | `notes` is `null` without `employees.manage`, `pay` is `null` without `payroll.view` |
| `PUT /employees/:id/pay` | `employees.manage` and `payroll.view` | `{ basic, housing, transport, other }` in fils, `bankName`, `iban` (check digits verified), `routingCode` (9 digits), `wpsPersonId` (14 digits). The audit log keeps the last four characters of account and person numbers |
| `POST`, `DELETE /employees/:id/photo` | `employees.manage` | Multipart `file`. Does not appear in `/files` |
| `GET /employees/:id/documents` | `employees.documents.view` | One current document per type: `passport`, `visa`, `emirates_id`, `labour_card`, `contract` |
| `POST /employees/:id/documents` | `employees.manage` and `employees.documents.view` | `{ type, number, issueDate, expiryDate }`. Takes the place of the one of the same type, which is kept in the database |
| `PUT`, `DELETE /employees/:id/documents/:docId` | same | Corrects or removes one. A new expiry date starts its alerts again |
| `POST .../:docId/files`, `DELETE .../:docId/files/:fileId` | same | Multipart, up to 4 JPG, PNG, WebP or PDF, stored encrypted (AES-256-GCM, like guest IDs) |
| `GET .../:docId/files/:fileId/url` | `employees.documents.view` | A link that works for 60 seconds. Every request is audit-logged |
| `GET /employee-documents/expiring?propertyId` | `employees.documents.view` | Expired, or expiring within 60 days, for staff who have not left. `daysLeft` is negative once expired |
| `GET /properties/:propertyId/attendance?date` | `employees.view` | Everybody employed there on that day. Without a date: today at the property |
| `PUT /properties/:propertyId/attendance` | `employees.manage` | `{ date, entries: [{ employeeId, status, overtimeHours }] }`. `status`: `present`, `absent`, `half_day`, `off`, `leave`, or `null` to take the mark away. Rows that are not sent stay. 409 for someone on approved leave, 422 for a day still to come |
| `GET /employees/:id/attendance?month` | `employees.view` | Every day of the month, with totals |
| `GET /employees/:id/leave-balance` | `employees.view` | Worked out from the joining date (or the opening balance) each time |
| `GET /leaves?propertyId&employeeId&type&status&sort&page&pageSize` | `employees.view` | `approvable` says whether the caller may approve it |
| `POST /leaves` | `employees.manage` | `{ employeeId, type, from, to, reason }`. 409 when a waiting or approved request covers one of the days. Asking for more than the balance is allowed |
| `POST /leaves/:id/decision` | `employees.manage` | `{ decision: "approve" }`, or `"reject"` / `"cancel"` with a `reason`. An approved leave can still be cancelled |
| `GET /departments`, `GET /leave-rules` | `employees.view` | An organization without any gets the standard departments and the UAE rules |
| `POST`, `PUT /:id`, `DELETE /:id` on `/departments`, `PUT /leave-rules` | `employees.manage` for all properties | A department or designation in use can only be switched off |

**Leave.** Types are annual, sick, unpaid and other; days are calendar days. Nobody approves their own leave (the employee whose `userId` is the account that is signed in), except the owner. Approved leave decides the attendance of its days, whatever was marked.

**Leave rules.** The starting values follow the UAE labour law: 30 days a year, 2 days a month between 6 and 12 months of service, 90 days of sick leave after 6 months (15 on full pay, 30 on half pay). `verified` is `null` until someone confirms them with HR, and again when the numbers change without a confirmation.

**Expiry alerts.** From 08:00 property time, HR and the owner get one email per property with the documents that reached 60, 30 or 7 days before expiry. Each alert goes out once; when no email could be sent it is tried again.

## Reports

Every report takes `from` and `to` (required, at most 731 days) and `propertyId` (left out = all the properties the caller has the permission at, combined). A property you do not have the permission at answers 403.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /reports/occupancy?by=day\|month` | `reports.operational.view` | Nights sold, occupancy, ADR and RevPAR. Without `reports.financial.view` there are no amounts |
| `GET /reports/front-desk` | `reports.operational.view` | Arrivals, departures and in-house lists |
| `GET /reports/guests` | `reports.operational.view` | Nationality and source mix |
| `GET /reports/guest-registration` | `guests.idDocuments.view` | One line per guest who checked in, with the columns of the template |
| `GET /reports/profit-loss` | `reports.financial.view` | A column per property, and combined. The payroll line is `#not_tracked` until Phase 2 |
| `GET /reports/revenue` | `reports.financial.view` | By type, source, unit type and property |
| `GET /reports/tax` | `reports.financial.view` | VAT by rate, each fee, recoverable VAT, every document, and finished bills without an invoice |
| `GET /reports/payments` | `reports.financial.view` | By method and by user |
| `GET /reports/outstanding` | `reports.financial.view` | What is owed now, for bills that arrive in the period |
| `GET /reports/expenses` | `reports.financial.view` | By category and vendor, and budget next to actual |
| `GET /reports/staff` | `employees.view` | Staff list. Documents that expire by `to` only with `employees.documents.view` |
| `GET /reports/<id>/export?...&format=xlsx\|pdf` | as the report | The same report as a file. Audit-logged as `report.export` |
| `GET /reports/guest-registration/template` | `guests.idDocuments.view` | `{ columns }`, in order |
| `PUT /reports/guest-registration/template` | `settings.manage` | One template for the organization. Audit-logged as `report.template` |

**Shape.** `{ id, from, to, properties, figures, chart, tables, notes }`, the same for every report, so the page and both files show the same numbers. Money is in fils, a percentage is 0 to 1, and a value that starts with `#` is a word from `REPORT_TEXT` in the shared package.

**Profit and loss.** Revenue is the revenue of the dashboard: without taxes and fees, credit notes taken off on the day they were issued. Expenses are the approved ones without recoverable VAT, on the date of the bill. Days still to come count bookings as they stand.

**Tax.** Counted from the tax invoices and credit notes issued in the period, not from the nights stayed. Invoice lines that are a fee carry its name in `tax`. Bills that ended without an invoice are listed, and their VAT is not in the figures.

**Budget.** For part of a month the budget is taken by days. A category without a budget counts as a budget of zero in `Left`.

## Users and roles

A role is the key of a system role or the id of a custom one, in memberships, invitations and `/me`. Custom ones also carry `roleName`.

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /properties/:propertyId/members` | `users.view` | `{ members, invites }`: who works at this property or at all of them, and open invitations. `editable` says whether the caller may change the member |
| `PATCH /properties/:propertyId/members/:membershipId` | `users.manage` | `{ role }`. 403 for yourself, for someone with more access than you, and for a role with more access than yours. 409 when it would leave the organization without an owner |
| `DELETE /properties/:propertyId/members/:membershipId` | `users.manage` | Same rules. Takes this one membership away, not the account |
| `GET /roles` | `users.view` | System roles, then custom ones, with their permissions and how many people and open invitations use them |
| `POST /roles`, `PUT /roles/:id` | `org.manage` for all properties | `{ name, permissions }`. `properties.view` is always added; `org.manage` and `expenses.override` are refused. A change counts at once |
| `DELETE /roles/:id` | same | 409 while someone has it |

## Notifications

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /me/notifications` | session | `{ items, unread }`, the latest first. `data` holds raw values (days, fils, names) |
| `POST /me/notifications/read` | session | `{ ids }`, or `{}` for all |
| `GET`, `PUT /me/notification-preferences` | session | `{ email: { <kind>: true } }`, with only the kinds the person can get. Left-out kinds stay as they are |

| Kind | Who is told | When |
| --- | --- | --- |
| `website_booking` | `bookings.update` | At once |
| `booking_cancelled` | `bookings.update` | At once |
| `deposit_unpaid` | `payments.record` | From 08:00 on the day before arrival, once per booking |
| `expense_approval` | `expenses.approve` | When an expense is handed in for a decision |
| `document_expiring` | `employees.documents.view` | 60, 30 and 7 days before expiry |
| `night_audit` | `nightAudit.run` | When the business day was not closed in time |

## Import and export

`:kind` is `guests`, `employees`, `bookings` or `expenses`. Units keep their own routes. The caller needs every permission listed: guests `guests.manage`; employees `employees.manage`; bookings `settings.manage`, `bookings.create` and `payments.record`; expenses `expenses.approve`.

| Route | Notes |
| --- | --- |
| `GET /properties/:propertyId/imports/:kind/template` | `{ filename, contentType, base64 }` |
| `POST /properties/:propertyId/imports/:kind/parse` | Multipart `.xlsx`. Returns `{ headers, rows, suggested }` |
| `POST /properties/:propertyId/imports/:kind` | `{ mapping, rows, dryRun, createMissing, skipInvalid }`. Returns what every row would do or did. `createMissing` adds departments and designations, or expense categories and vendors |
| `GET /export` | `org.manage` for all properties. An `.xlsx` of the whole organization. Audit-logged |

**Rows.** A guest with the email, ID number, or phone and name of an existing one is an error; so is an employee with the same number, or the same name and joining date, and an expense with the same date, category, amount and note. Salary columns need `payroll.view`. A row that fails while it is saved is reported, and the others go on.

**Past bookings.** The departure is on or before the open business day. The total includes taxes, and VAT is taken out of it. No message, webhook or invoice goes out. A reference that starts with the property's own code is refused, so that it never collides with a new booking.

**Expenses.** Above the approval limit they wait for approval, unless the importer holds `expenses.override`.

## Integrations

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /properties/:propertyId/api-keys` | `settings.view` | Name, first characters, scopes, last use. Only a hash of the key is stored |
| `POST /properties/:propertyId/api-keys` | `settings.manage` | `{ name, scopes }`. The answer has the `key`, this one time. At most 20 active |
| `POST /properties/:propertyId/api-keys/:id/revoke` | `settings.manage` | Works at once and cannot be undone |
| `GET /properties/:propertyId/api-calls` | `settings.view` | What was called with the keys |
| `GET`, `POST /properties/:propertyId/webhooks`, `PUT`, `DELETE .../:id` | `settings.view` / `settings.manage` | `{ url, events, active }`. The answer to POST has the `secret`, this one time. Only public `https` addresses, unless `WEBHOOK_ALLOW_PRIVATE` is on for development. At most 5 |
| `GET /properties/:propertyId/webhook-deliveries` | `settings.view` | Every message with its tries and the last answer |
| `POST /properties/:propertyId/webhook-deliveries/:id/resend` | `settings.manage` | Sends it now and starts the tries over |

The public routes (`/public/availability`, `/public/bookings`, `/public/bookings/:ref/cancel`) take an API key instead of a session. They are described in [WEBSITE_API.md](WEBSITE_API.md).
