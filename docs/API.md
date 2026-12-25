# API

Base path `/api/v1`. Success: `{ "data": …, "meta": … }`. Error: `{ "error": { "code", "message", "fields?" } }` (codes in `packages/shared/src/api.ts`). Every route declares a permission key or `public`; the app refuses to boot otherwise.

Lists accept `?page=&pageSize=&sort=field:asc,other:desc&q=&filter[field]=a,b&filter[n][gte]=3` and return `meta: { page, pageSize, total }` (pageSize max 100). Unknown sort or filter fields answer 422 naming the field.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /health` | public | API status plus a MongoDB ping; 503 when the database is unreachable |
| `GET /audit-logs` | `audit.view` | Append-only log. Filters: action, entity, entityId, actorId, propertyId, createdAt |
| `POST /files` | `files.upload` | `multipart/form-data`: optional `propertyId` field, then `file` (PDF, JPG, PNG, WebP; content type is checked against the bytes) |
| `GET /files` | `files.view` | Filters: mimeType, propertyId, createdAt |
| `GET /files/:id/url` | `files.view` | Signed link, valid `FILE_URL_TTL_SECONDS`. Other organizations' ids answer 404 |
| `GET /files/:id/download?expires&signature` | public | The signature is the credential |
| `GET /properties` | `properties.view` | Properties the caller can see, with unit and unit-type counts. Drafts only for people with `properties.manage` |
| `POST /properties` | `properties.manage` | Organization-wide owners and managers only. Body `{ name, type }` creates a draft with a generated slug and code |
| `GET /properties/stats` | `properties.view` | Today's numbers per property. Zeros with `hasBookings: false` until bookings exist; money is `null` without `reports.financial.view` |
| `GET /properties/overview?from&to` | `reports.financial.view` | Combined and per-property revenue, expenses, profit, occupancy, ADR and RevPAR. `hasData: false` until there is data |
| `GET /properties/:propertyId` | `properties.view` | One property |
| `PATCH /properties/:propertyId` | `properties.manage` | Partial update (details, hours, taxes, invoices, `setupStep`). A draft cannot be set `active` here |
| `POST /properties/:propertyId/activate` | `properties.manage` | Checks location, times, at least one unit type and one unit (422 lists what is missing), then opens the property |
| `DELETE /properties/:propertyId` | `properties.manage` | Drafts only (soft delete) |
| `POST /properties/:propertyId/photos` | `properties.manage` | `multipart/form-data` with `file` (JPG, PNG, WebP). The first photo is the cover |
| `PUT /properties/:propertyId/photos` | `properties.manage` | `{ photoIds }` reorders; must list exactly the current photos |
| `DELETE /properties/:propertyId/photos/:fileId` | `properties.manage` | Removes a photo |
| `GET/POST /properties/:propertyId/unit-types` | `units.view` / `units.manage` | Unit types (name, category, default occupancy, starting rate in fils) |
| `PATCH/DELETE /properties/:propertyId/unit-types/:typeId` | `units.manage` | Delete refused (409) while units of that type exist |
| `GET/POST /properties/:propertyId/units` | `units.view` / `units.manage` | `POST { unitTypeId, names[] }` adds many; duplicate names answer 422 |
| `PATCH/DELETE /properties/:propertyId/units/:unitId` | `units.manage` | Rename, change type, soft delete |
| `GET /organization` | `properties.view` | Legal name, TRN, address, currency, timezone |
| `PATCH /organization` | `org.manage` | Owner only |
