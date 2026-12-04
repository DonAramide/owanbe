# UNIFIED_MARKETPLACE_V2V_RENTAL_E2E_RESULT

**Date:** 2026-11-26  
**Branch:** `rv_code`  
**Environment:** Local lab only (`http://127.0.0.1:8080/v1`, `owanbe-postgres` :5436)  
**Authorization:** Explicit user approval 2026-11-26 (publish TEST DATE + continue V2V E2E)

## Final verdict

**`V2V_RENTAL_E2E_PARTIAL`**

API integration, provenance, isolation, seller lifecycle, notifications, CRM emit logs, live seller SSE delivery, and organizer regression **PASS**.  
Live Flutter UI refresh was **not** exercised (no authenticated Flutter session). Buyer-side live SSE wire capture for the V2V booking itself was not retained (first curl listeners failed auth headers); V2V emits to both parties are proven in API logs, and live SSE delivery is proven on a subsequent seller stream.

---

## 1. Event publication

| Item | Value |
|------|-------|
| Workflow | Canonical `POST /v1/events/{eventId}/publish` |
| Actor | `attendee@owanbe.dev` (`22222222-…`) — organizer owner of `bbcbfcf8-…` |
| Precondition | `organizers/me` → id `bbcbfcf8-…`; event `TEST DATE` was `draft` |
| Before | `draft` (DB read) |
| After (API) | `published` — `GET /v1/events/eecb69c1-…` as organizer |
| After (DB read) | `published` |
| SQL mutation | **Not used** |

Unrelated catalogue/package unchanged: still **exactly 1** rental package (`66b92016-…`).

---

## 2. Fixed identities (executed)

| Role | Email | ID |
|------|-------|----|
| Seller | prospersimon159@gmail.com | `ddaf7c26-9aa3-4fc7-8115-bf9879d34fdf` |
| Buyer | invify638@gmail.com | `f277e734-a036-4d96-9eb5-de3df8c259e5` |
| Event | TEST DATE | `eecb69c1-7f6a-4e48-ae8a-f9e1f0e92145` |
| Package | Lab Sound System Package | `66b92016-bc7e-4e49-92e3-13d376df8f5f` |
| Third vendor | vendor@owanbe.dev | `55555555-5555-4555-8555-555555555555` |
| Organizer | attendee@owanbe.dev | event owner |

Note: authorization text listed buyer vendor id with a truncated UUID; lab/DB canonical id `…de3df8c259e5` was used and matched API/DB provenance.

---

## 3. Booking creation — **API integration PASS**

| Step | Result |
|------|--------|
| Buyer auth + ensure-user | PASS |
| `GET /me/rental-buyer-events` includes TEST DATE | PASS |
| `GET /rentals/catalog` exposes package | PASS (1 item, seller-owned, avail 1) |
| `POST …/vendor-buyer-bookings` | **PASS** HTTP 201 |

**Booking ID:** `6af5f788-1a8d-4663-ae5f-12af01961542`  
Client forged `buyerVendorId=seller` and `buyer_kind=organizer` — **ignored**.

---

## 4. Provenance — **API integration PASS**

| Field | Expected | API create | DB read |
|-------|----------|------------|---------|
| `buyer_kind` | `vendor` | `vendor` | `vendor` |
| `buyer_vendor_id` | `f277e734-…de3df8c259e5` | match | match |
| `vendor_id` | `ddaf7c26-…` | match | match |
| `catalog_item_id` | `66b92016-…` | match | match |
| `event_id` | `eecb69c1-…` | match | match |
| initial `status` | `pending` | `pending` | `pending` |

---

## 5. Retrieval — **API integration PASS**

| Call | Result |
|------|--------|
| Buyer `GET /me/rental-bookings` | Contains booking; `buyerKind=vendor` |
| Seller `GET /vendors/{seller}/rentals/bookings` | Contains booking; same provenance |

---

## 6. Authorization / isolation — **API integration PASS**

| Test | Result |
|------|--------|
| Third vendor `GET /vendors/{seller}/rentals/bookings` | **403** `VENDOR_FORBIDDEN` |
| Buyer `GET /vendors/{seller}/rentals/bookings` | **403** `VENDOR_FORBIDDEN` |
| Third vendor own bookings list | OK; **leak=0** for V2V booking |
| Third `GET /me/rental-bookings` | OK; **leak=0** |
| Seller `GET /me/rental-bookings` | Does **not** list V2V booking as buyer (hit=0) |
| Forged buyer identity on create | Ignored (provenance still buyer vendor) |

---

## 7. Lifecycle — **API integration PASS**

| Transition | Endpoint | Status | Identity preserved |
|------------|----------|--------|--------------------|
| Approve | `POST …/approve` | `approved` | buyer+seller+item unchanged |
| Deliver | `POST …/deliver` | `delivered` | unchanged |
| Return | `POST …/return` | `returned` | unchanged |

Final DB: V2V booking `returned` with original `buyer_kind=vendor`, `buyer_vendor_id`, `vendor_id`, `catalog_item_id`.  
After return: package `available_quantity=1`, `reserved_quantity=0` (before organizer approve).

---

## 8. CRM / SSE / notifications

### Notifications — **API integration PASS**

`GET /me/service-notifications` + DB `notifications` (read-only):

| Recipient | Titles |
|-----------|--------|
| Buyer `63863863-…` | Rental request submitted; Booking confirmed; Rental ready; Booking completed |
| Seller `a1b2c3d4-…` | Incoming rental booking |

### CRM emit (API logs) — **PASS** for V2V booking `6af5f788-…`

Emitted to **both** seller and buyer owners:

- `rental_booking_incoming` (pending)
- `rental_booking_update` (approved, delivered, returned)

Resource type in emit path: `rental_booking`.

### Live SSE wire capture

| Check | Result |
|-------|--------|
| Seller `GET /me/crm/stream` connected | **PASS** (recapture) |
| Buyer `GET /me/crm/stream` connected | **PASS** (recapture) |
| Live `rental_booking_update` payload on seller stream | **PASS** (during organizer-booking approve; payload includes `resource.type=rental_booking`, sellerVendorId, catalogItemId, bookingStatus=approved, eventId) |
| Live buyer SSE payload for V2V booking | **Not captured on wire** (initial listeners returned `TENANT_REQUIRED` due to broken curl header spawn). Emit logs still show buyer recipients for all V2V transitions. |

Evidence files: `docs/audits/_e2e_v2v_tmp/sse_seller_live.txt`, `sse_buyer_live.txt`, `create_booking.json`, `organizer_booking.json`, `publish_response.json`.

---

## 9. Flutter live UI — **Not tested / blocked by environment**

No authenticated live Flutter session was available in this run.  
Static wiring (`resourceType == 'rental_booking'` → `refreshRentals`) exists but is **not** claimed as Live UI PASS.

---

## 10. Organizer regression — **API integration PASS**

After V2V return (stock restored):

`POST /v1/events/{eventId}/rentals/bookings` as organizer (`attendee@owanbe.dev`) with forged `buyerVendorId` / `buyer_kind=vendor`:

| Field | Result |
|-------|--------|
| Booking ID | `202fa4ea-62c3-493f-9b2f-6bbd087f62e2` |
| `buyer_kind` | **`organizer`** |
| `buyer_vendor_id` | **`null`** |
| `vendor_id` | seller `ddaf7c26-…` |
| HTTP | 201 |

Later seller approve of this organizer booking (SSE recapture) preserved `buyerKind=organizer`. No second lifecycle invented.

Post-approve stock (expected): `available_quantity=0`, `reserved_quantity=1`. Package row count still **1**.

---

## 11. Exact tests executed

1. Repo branch `rv_code`; API health `ok`; event draft → publish via API  
2. Buyer eligibility + catalogue discovery  
3. V2V create with forged buyer fields  
4. DB/API provenance read  
5. Buyer + seller retrieval  
6. Third-party / cross-role isolation matrix  
7. Approve → deliver → return identity checks  
8. Notification list + DB notification recipients  
9. API `crm_realtime_emit` log review for V2V  
10. Live SSE reconnect + seller payload capture on organizer approve  
11. Organizer booking provenance regression  

Automated Jest V2V suite from Part 5 remains historically PASS (not re-run as the primary evidence for this live lab).

---

## 12. Evidence classification

| Segment | Classification |
|---------|----------------|
| Event publish | API integration PASS |
| V2V create / provenance / retrieval / isolation / lifecycle | API integration PASS |
| Notifications | API integration PASS |
| CRM emit logs (V2V) | API integration PASS |
| Live SSE connect (buyer+seller) | API integration PASS |
| Live SSE rental payload (seller stream) | API integration PASS |
| Live SSE rental payload (buyer, V2V booking) | Not tested (capture failure); emit logged |
| Flutter live UI refresh | Not tested |
| Organizer booking contract | API integration PASS |
| Prior automated lifecycle unit tests | Automated test PASS (prior) |

---

## 13. Blockers / remaining risks

1. **Flutter live UI** still unverified without a running authenticated customer/vendor session.  
2. Buyer live SSE wire capture for the original V2V booking was lost to a lab tooling issue; re-prove buyer wire delivery in a follow-up if required for full PASS.  
3. Organizer booking left **approved** (stock reserved) as SSE evidence side-effect — expected for lab; not a product defect.  
4. Production/staging untouched; no commit/push/deploy.

---

## Completion marker

`UNIFIED_MARKETPLACE_V2V_RENTAL_E2E_RESULT`

**Verdict: `V2V_RENTAL_E2E_PARTIAL`**
