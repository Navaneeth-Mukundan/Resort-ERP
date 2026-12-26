# Website booking API

For the developer of the property's website. With this API the website shows free units with prices, makes bookings and cancels them. A webhook tells the website about bookings made or cancelled anywhere else.

## Start

The property gives you three things from **Settings → Integrations**:

- the **API address**, for example `https://api.example.com/api/v1/public`
- an **API key** that starts with `rsk_`. It is shown once and works for one property
- a **signing secret** that starts with `whsec_`, if you use webhooks

Send the key with every call:

```
Authorization: Bearer rsk_...
```

**Call the API from your server, never from the browser.** The key can make and cancel bookings, so it must not reach visitors. Calls from a browser page are blocked.

- Bodies and answers are JSON. A good answer is `{ "data": ... }`.
- Amounts are whole numbers in **fils**: `955500` is AED 9,555.00.
- Days are `YYYY-MM-DD` in Dubai time. The departure day is not a night.
- Fields that are not listed here are refused with 422.

## 1. Show availability

`GET /availability?from=2027-02-10&to=2027-02-13&adults=2&children=0`

`children` may be left out. A stay has 1 to 90 nights. Scope: `availability.read`.

```json
{
  "data": {
    "property": {
      "name": "Saadiyat Beach Villas",
      "currency": "AED",
      "checkInTime": "14:00",
      "checkOutTime": "12:00",
      "policies": { "pets": "Small dogs in garden villas." }
    },
    "from": "2027-02-10",
    "to": "2027-02-13",
    "nights": 3,
    "unitTypes": [
      {
        "id": "6b2faf566d79e65112442985",
        "name": "Beach Villa 2BR",
        "description": "",
        "category": "villa",
        "available": 4,
        "plans": [
          {
            "ratePlanId": "6b2faf566d79e6511244298a",
            "name": "Standard rate",
            "mealPlan": "breakfast",
            "minStay": 2,
            "cancellation": { "policy": "moderate", "freeUntilDays": 3, "penaltyNights": 1 },
            "net": 910000,
            "taxes": 45500,
            "total": 955500
          }
        ]
      }
    ]
  }
}
```

- `total` is what the guest pays for **the whole stay in one unit**, with taxes and fees. Show this price.
- `available` can be `0`: the type exists but is sold out for these nights.
- `plans` holds only the plans that can be booked for these nights. `ratePlanId` can be `null` (the base rate). Send it back as it is.
- `mealPlan` is `room_only`, `breakfast`, `half_board` or `full_board`.
- `cancellation`: free until `freeUntilDays` days before arrival, after that `penaltyNights` nights are charged.
- `policies` has only the texts the property filled in: `checkIn`, `cancellation`, `children`, `pets`, `smoking`, `other`.

You may keep an answer for a minute or so. Ask again before the guest confirms.

## 2. Make a booking

`POST /bookings`, scope `bookings.create`.

```
Idempotency-Key: 5f0c1f0e-6c1b-4a53-9a55-1d2f0b6f7a10
Content-Type: application/json
```

```json
{
  "arrival": "2027-02-10",
  "departure": "2027-02-13",
  "units": [
    { "unitTypeId": "6b2faf566d79e65112442985", "ratePlanId": "6b2faf566d79e6511244298a", "adults": 2, "children": 0 }
  ],
  "guest": {
    "firstName": "Mariam",
    "lastName": "Al Suwaidi",
    "email": "mariam@example.com",
    "phone": "+971501234567",
    "nationality": "AE"
  },
  "specialRequests": "Late arrival",
  "expectedTotal": 955500
}
```

| Field | Notes |
| --- | --- |
| `units` | 1 to 5, one line for each unit |
| `guest.phone` | With the country code, starting with `+` or `00` |
| `guest.nationality` | Optional, two-letter ISO code |
| `specialRequests` | Optional, up to 2,000 characters |
| `expectedTotal` | Optional, but send it: the total the guest saw, for all units together. If the price has changed since, nothing is booked and you get a 409 with the new total |

Answer, status 201:

```json
{
  "data": {
    "reference": "SBV-2026-00074",
    "status": "confirmed",
    "arrival": "2027-02-10",
    "departure": "2027-02-13",
    "nights": 3,
    "units": [{ "unitType": "Beach Villa 2BR", "ratePlan": "Standard rate", "adults": 2, "children": 0 }],
    "currency": "AED",
    "total": 955500,
    "cancellation": null
  }
}
```

Keep the `reference`: you need it to cancel, and the guest needs it to contact the property. The booking is confirmed but **not paid**; the property collects the payment.

### The Idempotency-Key

This header is required. It makes sure that a booking is made once, even when an answer is lost on the way.

1. Make a new key (8 to 100 characters without spaces, a UUID is fine) when the guest presses "Book", and store it with the order.
2. No answer, a timeout or a 5xx? Send the same request again with the **same key**.
3. If the booking was already made, you get it back with status 200 and the header `Idempotent-Replayed: true`.

After an error answer such as 409 or 422 nothing was booked, and you may use the key again for the corrected request. A key that already made a booking is refused with 409 for a different one.

## 3. Cancel a booking

`POST /bookings/SBV-2026-00074/cancel` with `{ "reason": "Changed plans" }`, scope `bookings.cancel`. The reason is optional.

The answer is the booking with `"status": "cancelled"` and, in fils:

```json
"cancellation": { "fee": 0, "refundDue": 0 }
```

`fee` follows the cancellation terms of the rate plan. `refundDue` is what the property owes the guest; the property pays it back.

- Cancelling twice is safe: you get the same answer.
- Only bookings made through this API can be cancelled here. Any other reference answers 404.
- A guest who has already arrived cannot be cancelled (409).
- Check on your side that the visitor owns the booking, for example by asking for the reference and the email address. The API does not know who is asking.

## Errors

```json
{ "error": { "code": "validation_failed", "message": "Some fields are not valid", "fields": { "guest.phone": "Send the number with its country code, like +971501234567" } } }
```

| Status | `code` | What to do |
| --- | --- | --- |
| 401 | `unauthenticated` | The key is wrong or was revoked. Ask the property |
| 403 | `forbidden` | The key does not have this scope, or the property is closed |
| 404 | `not_found` | No website booking has this reference |
| 409 | `conflict` | Sold out, the price has changed (`fields.expectedTotal` holds the new total), the guest has to contact the property, or the key is in use. Load the availability again and show the guest what changed |
| 422 | `validation_failed` | `fields` says what is wrong |
| 429 | `rate_limited` | Wait for the seconds in the `Retry-After` header |
| 5xx | | Try again with the same `Idempotency-Key` |

Use `code` and `fields` in your program. The texts are in English and may change.

**Limit:** 120 calls a minute for each key.

## Webhooks

The property adds your address, a public `https` URL, under **Settings → Integrations → Webhooks**. We send a `POST` when a booking is made (`booking.created`) or cancelled (`booking.cancelled`) anywhere, also at the front desk. Use it to refresh the availability you show.

```json
{
  "id": "6b2fb01f4a38fa2ac773f1a1",
  "event": "booking.created",
  "createdAt": "2026-12-26T12:16:31.243Z",
  "data": {
    "reference": "SBV-2026-00074",
    "status": "confirmed",
    "source": "website",
    "arrival": "2027-02-10",
    "departure": "2027-02-13",
    "units": [
      { "unitTypeId": "6b2faf566d79e65112442985", "unitType": "Beach Villa 2BR", "arrival": "2027-02-10", "departure": "2027-02-13" }
    ],
    "currency": "AED",
    "total": 955500
  }
}
```

There are no guest details in it.

| Header | |
| --- | --- |
| `X-Resort-Event` | `booking.created` or `booking.cancelled` |
| `X-Resort-Delivery` | The `id` of the message |
| `X-Resort-Signature` | `t=<unix seconds>,v1=<signature>` |

### Check the signature

The signature is the HMAC-SHA256, in hex, of the time, a dot and the **raw body**, made with your signing secret. Compute it before you parse the JSON.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function isFromResort(rawBody, header, secret) {
  const [, time, signature] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '') ?? [];
  if (!time || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${time}.${rawBody}`).digest('hex');
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
```

### Answer fast, expect repeats

- Answer with a 2xx status within 10 seconds. Do slow work afterwards.
- Anything else counts as not delivered. We try again after 1, 5 and 30 minutes, then after 2, 6 and 12 hours. After that the property can send it again by hand.
- A message can arrive twice or out of order. Remember the `id` and skip the ones you have seen.

## Before you go live

- [ ] The key and the secret are on the server only, not in the page or in the code repository.
- [ ] `expectedTotal` is sent, and a 409 shows the guest the new price or availability.
- [ ] A lost answer is retried with the same `Idempotency-Key`.
- [ ] The webhook refuses a wrong signature.
- [ ] One test booking was made and cancelled together with the property.
