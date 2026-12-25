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
