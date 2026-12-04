# UNIFIED_MARKETPLACE_V2V_RENTAL_LIFECYCLE_IMPLEMENTATION_COMPLETE

**Date:** 2026-11-25  
**Branch:** `rv_code`  
**Checkpoint base:** `9118e90` + local `074` work  
**Scope:** Vendor-to-vendor rental booking lifecycle (not Pack 5 QA; not escrow; no commit/push/prod migrate)

---

## Changed files

| File | Change |
|------|--------|
| `infra/db/074_rental_bookings_buyer_context.sql` | Buyer provenance columns (already present) |
| `services/api/src/modules/rentals/rentals.service.ts` | Auth-derived buyer stamp; strip client buyer fields; SSE lifecycle signals; identity-preserving transitions |
| `services/api/src/modules/rentals/rentals.controller.ts` | Vendor-buyer create → buyer + seller in-app notifications |
| `services/api/src/modules/rentals/attendee-event-services.service.ts` | Notification data includes seller/buyer/listing/booking/status; seller incoming notify |
| `services/api/src/modules/rentals/rentals-buyer.util.ts` | `rentalBuyerContext` helper |
| `services/api/src/integrations/realtime/crm-realtime.types.ts` | `rental_booking` resource + meta identities |
| `mobile/lib/portals/customer/models/rentals_models.dart` | `buyerKind` / `buyerVendorId` |
| `mobile/lib/portals/customer/providers/crm_realtime_providers.dart` | Refresh rentals on `rental_booking` SSE |
| `mobile/lib/portals/customer/providers/rentals_providers.dart` | `refreshRentals(dynamic)` |
| `services/api/test/rentals-buyer.util.spec.ts` | Provenance unit cases |
| `services/api/test/rentals-v2v-lifecycle.spec.ts` | **New** V2V lifecycle/auth suite |

---

## Migration status

| Environment | Status |
|-------------|--------|
| Local Docker `owanbe` (`localhost:5436`) | **Applied** — `schema_migrations.id = 074` |
| Production / staging | **Not applied** (explicitly excluded) |

Columns: `rental_bookings.buyer_kind`, `rental_bookings.buyer_vendor_id`.

---

## API behaviour

### Create (Workstream A)
- `POST /v1/events/:eventId/rentals/vendor-buyer-bookings`
  - Requires vendor association with event
  - `buyer_vendor_id` = `resolveVendorId(auth)` only
  - Client `buyerVendorId` / `buyer_kind` **ignored**
  - Seller `vendor_id` = catalog listing owner
  - Self-rental → `SELF_RENTAL_FORBIDDEN`
- `POST /v1/events/:eventId/rentals/bookings` (organizer/public)
  - Remains `buyer_kind=organizer`, `buyer_vendor_id=null`

### Retrieval (Workstream B)
- Buyer: `GET /v1/me/rental-bookings` — `requester_user_id` **or** `buyer_vendor_id`
- Seller: `GET /v1/vendors/:vendorId/rentals/bookings` — `assertVendorOwns` then `vendor_id` filter
- Vendor C cannot list or approve as Vendor B (`VENDOR_FORBIDDEN`)

### Lifecycle (Workstream C)
Existing statuses unchanged: `pending → countered|approved|declined → delivered → returned`.  
Updates set status/qty/timestamps only — **do not rewrite** buyer/seller identity columns.

### CRM / notifications (Workstream D)
- In-app `notifications` (existing store) now carry: `bookingId`, `eventId`, `status`, `sellerVendorId`, `buyerVendorId`, `buyerKind`, `catalogItemId`
- Existing CRM SSE transport emits `resource.type = rental_booking` with the same meta (signal only; REST authoritative)
- Flutter refreshes rental providers on `rental_booking` SSE; CRM requests still refresh CRM

### Organizer regression (Workstream E)
- Organizer path still stamps `organizer` / null buyer vendor
- Seller workflow unchanged (`assertVendorOwns` + existing transitions)

---

## Tests run

| Suite | Result |
|-------|--------|
| `rentals-buyer.util.spec.ts` | PASS |
| `rentals-v2v-lifecycle.spec.ts` | PASS (create provenance, A retrieves, B retrieves, C blocked, A cannot manage B, approve preserves identity, CRM meta shape) |
| `crm-realtime-phase3a.spec.ts` | PASS |
| Nest watch compile | 0 errors |
| Flutter `test/portals/customer/marketplace_offering_context_test.dart` + `marketplace_rental_package_test.dart` | PASS |

**Not claimed:** live multi-vendor E2E against Supabase + Flutter UI.

Covered automated cases vs requested matrix:

1. Vendor A books Vendor B — unit  
2. Buyer provenance persisted — unit  
3. Vendor A retrieves — unit  
4. Vendor B retrieves incoming — unit  
5. Vendor C cannot access — unit  
6. Vendor A cannot manage B listing — unit  
7. Organizer booking unchanged — unit (forged buyer fields ignored)  
8. Lifecycle preserves identity — unit (approve)  
9. CRM/notification context — unit (SSE meta + notification data shape)

---

## Authorization evidence

- Buyer stamp: server `resolveVendorId` only  
- Seller mutations: `assertVendorOwns(actor, vendorId)` + SQL `vendor_id = :seller`  
- Self-book: `isSelfRental`  
- Cross-vendor list/manage: Forbidden for non-owner  

---

## Remaining gaps

| Gap | Notes |
|-----|-------|
| Empty lab rental catalogue | Blocks live V2V rental demos until a Rental Provider stocks items |
| Capability assignments = 0 | Operator/data; Pack 5 paused |
| Vendor-buyer escrow / fund APIs | Explicitly deferred |
| Production `074` apply | Not done |
| Live E2E | Not executed this session |

---

## Exact next implementation dependency

1. Ensure at least one vendor has `RENTAL_PROVIDER` + active `rental_catalog_items` in the lab (operator data, not Pack 5 redesign).  
2. Optional: scripted API E2E with two vendor JWTs against local Nest + Postgres (still non-production).  
3. Vendor-buyer escrow remains a **separate approved finance track** — do not start without approval.
