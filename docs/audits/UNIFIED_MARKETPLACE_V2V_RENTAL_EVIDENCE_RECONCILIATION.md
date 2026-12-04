# UNIFIED_MARKETPLACE_V2V_RENTAL_EVIDENCE_RECONCILIATION

**Date:** 2026-11-26  
**Mode:** Read-only audit (no implementation, no SQL writes, no API mutations, no new bookings/lifecycle actions)  
**Reviewed:** `docs/audits/UNIFIED_MARKETPLACE_V2V_RENTAL_E2E_RESULT.md`  
**Evidence dir:** `docs/audits/_e2e_v2v_tmp/`  
**Overall verdict (unchanged):** **`V2V_RENTAL_E2E_PARTIAL`**

---

## Timeline (from durable evidence)

| Time (UTC) | Fact | Source |
|------------|------|--------|
| `2026-11-25T23:07:38.563Z` | Event published | `publish_response.json` (`publishedAt`); metadata/DB `published_at` |
| `2026-11-25T23:08:38.971Z` | V2V booking created (`pending`) | `create_booking.json` (`createdAt`); DB `created_at` |
| `2026-11-25T23:08:39.053Z`–`23:08:40.576Z` | Notification rows for V2V lifecycle | DB `notifications` (read-only) |
| `2026-11-25T23:08:48.643Z` | Organizer booking created (`pending`) | `organizer_booking.json` (`createdAt`); DB |
| `2026-11-25T23:10:18Z`–`23:10:20Z` | Live SSE seller + buyer connect; seller receives `rental_booking_update` for **organizer** booking approve | `sse_seller_live.txt`, `sse_buyer_live.txt` |

**Publication preceded both booking creates** (`publishedAt` ≈ 60s before V2V; ≈ 70s before organizer booking).

---

## 1. Event publication

### Durable evidence
- `publish_response.json`: `id=eecb69c1-…`, `title=TEST DATE`, `status=published`, `organizerId=bbcbfcf8-…`, `publishedAt=2026-11-25T23:07:38.563Z`
- Session: actor `attendee@owanbe.dev` / user `22222222-…`; `GET /organizers/me` → `bbcbfcf8-…`

### Read-only re-check (this audit)
- `GET /organizers/me` as `attendee@owanbe.dev` → `id=bbcbfcf8-…`, `ownerUserId=22222222-…`
- `GET /v1/events/eecb69c1-…` as organizer → `status=published`, `publishedAt=2026-11-25T23:07:38.563Z`
- DB read: `status=published`, `published_at` matches

### `EVENT_NOT_FOUND` vs publish/success — **RESOLVED (not a contradiction with organizer booking)**
| Occurrence | When | Meaning |
|------------|------|---------|
| Pre-authorization E2E attempt | Event still **`draft`** | `POST …/vendor-buyer-bookings` → `404 EVENT_NOT_FOUND` (blocked run) |
| Pre-publish `GET /events/{id}` as organizer | Still **`draft`** | Public-only resolve → `EVENT_NOT_FOUND` in publish script |
| Post-publish bookings | Event **`published`** | Creates succeeded; response files exist |

`EVENT_NOT_FOUND` does **not** apply to the successful organizer booking create after publish.

---

## 2. V2V booking `6af5f788-1a8d-4663-ae5f-12af01961542`

### Captured response (`create_booking.json`)
| Field | Value |
|-------|-------|
| `buyerKind` | `vendor` |
| `buyerVendorId` | `f277e734-a036-4d96-9eb5-de3df8c259e5` |
| `vendorId` | `ddaf7c26-9aa3-4fc7-8115-bf9879d34fdf` |
| `catalogItemId` | `66b92016-bc7e-4e49-92e3-13d376df8f5f` |
| `eventId` | `eecb69c1-7f6a-4e48-ae8a-f9e1f0e92145` |
| `status` (at capture) | `pending` |
| `createdAt` | `2026-11-25T23:08:38.971Z` |

### Gaps
- **No saved raw HTTP request body** (forged buyer fields claimed in session script only).
- HTTP status **201** claimed in session stdout; not stored as a separate status-line file (response body file exists).

### Read-only re-check
- Buyer `GET /me/rental-bookings` and seller `GET /vendors/{seller}/rentals/bookings`: booking present, `status=returned`, provenance unchanged.
- DB: `returned` / `buyer_kind=vendor` / `buyer_vendor_id=f277e734-…de3df8c259e5` / seller+item+event match / `quantity_approved=1`.

---

## 3. Organizer booking `202fa4ea-62c3-493f-9b2f-6bbd087f62e2`

### Captured response (`organizer_booking.json`)
| Field | Value |
|-------|-------|
| `buyerKind` | `organizer` |
| `buyerVendorId` | `null` |
| `vendorId` | `ddaf7c26-…` |
| `catalogItemId` | `66b92016-…` |
| `eventId` | `eecb69c1-…` / title TEST DATE |
| `status` (at capture) | `pending` |
| `requesterName` | `Ada Organizer Lab` |
| `createdAt` | `2026-11-25T23:08:48.643Z` (**after** `publishedAt`) |

### Authenticated actor (session context, not a saved request HAR)
- Same E2E script authenticated `attendee@owanbe.dev` as `$orgAuth` / `$orgH` and called `POST /v1/events/{eventId}/rentals/bookings`.
- No separate request dump file records Authorization subject; identity is inferred from script + matching requester name / organizer provenance.

### HTTP 201 vs `EVENT_NOT_FOUND` — **RESOLVED**
- Durable create response exists with `buyerKind=organizer`.
- Session stdout: `ORG_CREATE ok=True http=201`.
- `EVENT_NOT_FOUND` belongs to the **pre-publish** attempt, not this create.
- **Do not treat** the blocked-run `EVENT_NOT_FOUND` as evidence against this booking.

### Current state (read-only)
- Seller list + DB: `status=approved`, `buyer_kind=organizer`, `buyer_vendor_id` null, `quantity_approved=1`.
- Approve was a later SSE-recapture side effect (already recorded in E2E report); this audit did **not** re-transition.

### Gaps
- Exact request JSON (including forged buyer fields) **not** saved to disk.
- Exact HTTP status line **not** saved beyond session stdout + response body file.

---

## 4. Notifications

### Important: `create_booking.json` is **not** notification evidence
It is only the V2V booking create response. It contains no notification payloads.

### What exists
| Layer | Evidence | Result |
|-------|----------|--------|
| Persistence (DB read) | 5 rows after V2V create/lifecycle | Buyer: request submitted, confirmed, ready, completed; Seller: incoming |
| API retrieval (original session) | Console: `BUYER_NOTIF ok=True count=4`, `SELLER_NOTIF ok=True count=1` | Claimed executed |
| API retrieval (this audit, GET only) | Buyer count=4; seller count=1; titles match DB | Confirms list endpoint returns records |
| Push/email/device delivery | None | **Not tested** |
| Saved JSON of `/me/service-notifications` | **Absent** from `_e2e_v2v_tmp/` | File gap |

API list items show empty `type` in the client projection while titles populate; DB `kind` values are populated. That is a presentation/detail gap, not absence of records.

---

## 5. SSE

### Failed first attempt (during V2V lifecycle)
| File | Content |
|------|---------|
| `sse_seller.txt` | JSON error `TENANT_REQUIRED` (unauthenticated) |
| `sse_buyer.txt` | JSON error `TENANT_REQUIRED` |
| `sse_probe.txt` | Earlier buyer `connected` only (pre-booking probe) |

**No** live V2V booking payload on wire in these files.

### Successful recapture
| File | Booking ID in payload | Content |
|------|----------------------|---------|
| `sse_seller_live.txt` | **`202fa4ea-…` (organizer booking)** | `connected` + `rental_booking_update` / `resource.type=rental_booking` / `bookingStatus=approved` |
| `sse_buyer_live.txt` | **none** | `connected` only (expected: organizer booking has no buyer vendor owner) |

### Distinction
| Kind | V2V `6af5f788-…` | Organizer `202fa4ea-…` |
|------|------------------|------------------------|
| API emit logs (`crm_realtime_emit`) | Yes — incoming + updates to buyer **and** seller | Yes — update to seller (approve) |
| Live SSE wire capture | **No matching payload file** | Seller wire **PASS**; buyer wire has no rental event |

**Must not claim** buyer V2V live SSE wire delivery.

---

## 6. Inventory (read-only, unchanged by this audit)

| Package `66b92016-…` | Value |
|----------------------|-------|
| `available_quantity` | **0** |
| `reserved_quantity` | **1** |
| `total_quantity` | 1 |
| `active` | true |
| Catalogue API | 1 item; avail 0 |

Interpretation (consistent with booking states, no mutation performed here):
- V2V `6af5f788-…` = **`returned`** (stock released by that booking).
- Organizer `202fa4ea-…` = **`approved`** with `quantity_approved=1` → holds the single reserved unit.

---

## Evidence matrix

| Claim | Evidence file / API record | Booking ID | Actual result | Classification | Verdict |
|-------|----------------------------|------------|---------------|----------------|---------|
| TEST DATE published via canonical API | `publish_response.json`; `GET /events/{id}` now | — | `status=published`, `publishedAt` set | API integration + file | **PASS** |
| Organizer publisher = attendee / `bbcbfcf8` | Session + `GET /organizers/me` + publish response `organizerId` | — | Match | API integration | **PASS** |
| Publish before both bookings | Timestamp compare publish vs create JSON/DB | both | Publish earlier | File + DB read | **PASS** |
| V2V create response provenance | `create_booking.json` | `6af5f788-…` | vendor buyer + seller package | File | **PASS** |
| V2V current provenance/status | `GET` lists + DB SELECT | `6af5f788-…` | `returned`, provenance intact | API read + DB read | **PASS** |
| V2V HTTP request (forged fields) saved | — | `6af5f788-…` | Only session script claim | Session only | **PARTIAL** |
| Organizer create response provenance | `organizer_booking.json` | `202fa4ea-…` | `buyerKind=organizer`, `buyerVendorId=null` | File | **PASS** |
| Organizer create HTTP 201 | Session stdout; response file exists | `202fa4ea-…` | Success body; status in stdout | File + session | **PASS** (body durable; status line session) |
| Organizer create contradicted by `EVENT_NOT_FOUND` | Pre-publish blocked report vs post-publish files | `202fa4ea-…` | Different time/state; **not contradictory** | Reconciliation | **PASS** (resolved) |
| Exact organizer request dump | — | `202fa4ea-…` | Absent | — | **PARTIAL** |
| Isolation 403 matrix | Session stdout only | `6af5f788-…` | Claimed 403 / leak=0 | Session only | **PARTIAL** |
| Lifecycle approve/deliver/return | Session stdout; final DB/API `returned` | `6af5f788-…` | Ended returned; no per-step response files | Session + final state | **PARTIAL** (outcome PASS; step files missing) |
| Notification DB persistence | DB SELECT | V2V-related | 5 rows, correct users/titles | DB read | **PASS** |
| `GET /me/service-notifications` both parties | Session + this audit GET | — | Buyer 4 / seller 1 | API read | **PASS** |
| Notification delivery (push/device) | — | — | Not exercised | — | **NOT TESTED** |
| `create_booking.json` proves notifications | `create_booking.json` | `6af5f788-…` | File is booking only | — | **CONTRADICTED** if claimed; **resolved** by not claiming it |
| CRM emit logs for V2V | API process logs | `6af5f788-…` | incoming + updates both users | Log | **PASS** |
| Live SSE seller payload for V2V booking | `sse_seller_live.txt` | would need `6af5f788-…` | Payload is **`202fa4ea-…`** | File | **NOT TESTED** (V2V wire) / seller wire for org booking **PASS** |
| Live SSE buyer V2V payload | `sse_buyer_live.txt` / failed `sse_buyer.txt` | `6af5f788-…` | No rental payload | File | **NOT TESTED** |
| Live SSE connect buyer+seller (recapture) | `sse_*_live.txt` | — | Both `connected` | File | **PASS** |
| Flutter live refresh | — | — | No session | — | **NOT TESTED** |
| Inventory matches booking states | Catalogue GET + DB | package + both bookings | avail 0 / reserved 1; V2V returned; org approved | API + DB read | **PASS** |

---

## Confirmed PASS segments
- Event publish (canonical response + current API state + organizer identity).
- Publish-before-bookings ordering.
- V2V create response provenance and current returned state.
- Organizer create response provenance (`organizer` / null buyer vendor) after publish.
- Notification persistence + list API retrieval for both parties.
- CRM emit logging for V2V lifecycle.
- Live SSE connect (buyer + seller) and live seller SSE payload for **organizer** booking approve.
- Inventory consistency with current booking states.

## Remaining unverified / partial segments
- Saved raw HTTP requests for V2V and organizer creates (forged-field proof on disk).
- Isolation matrix durable response files (session-only).
- Per-step lifecycle response files (final state only).
- Live SSE wire for V2V booking `6af5f788-…` (buyer and seller).
- Buyer live SSE rental payload in general for V2V.
- Flutter live UI refresh.
- End-user notification channel delivery (push/email).

## Contradictions

| Issue | Status |
|-------|--------|
| Organizer booking HTTP 201 vs earlier `EVENT_NOT_FOUND` | **Resolved** — draft vs published eras |
| Report implying seller live SSE proves V2V wire delivery | **Resolved / narrowed** — live payload booking id is `202fa4ea-…`, not `6af5f788-…` |
| Using `create_booking.json` as notification evidence | **Resolved** — it is not; notifications evidenced by DB + `/me/service-notifications` |
| Overall PASS vs Flutter/SSE gaps | **Resolved** — overall remains **PARTIAL** |

## Overall verdict

**Remains `V2V_RENTAL_E2E_PARTIAL`.**

No upgrade: buyer V2V live SSE wire and Flutter live UI remain unverified; several high-value claims lack durable request/step artifacts even where session outcomes are consistent with current read-only state.

---

## Audit constraints honored
- No code edits, SQL writes, booking/lifecycle mutations, catalogue/event/vendor changes, commits, or deployments.
- Read-only API GETs and DB SELECTs only for verification.
