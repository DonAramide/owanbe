# UNIFIED_MARKETPLACE_TWO_VENDOR_RENTAL_INTEGRATION_READY

**Date:** 2026-11-25  
**Branch:** `rv_code`  
**Environment:** Local lab only (`owanbe-postgres` :5436, API `http://127.0.0.1:8080`)  
**Mode:** Read-only discovery + readiness plan. **No capability mutation, listing creation, account creation, or production changes performed.**

---

## Phase 1 — Lab data discovery (verified)

### Vendors (5 active)

| Email | Vendor ID | Caps | Services | Rentals (active) | Event participations |
|-------|-----------|------|----------|------------------|----------------------|
| `vendor@owanbe.dev` | `55555555-…5555` | **none** | 1 | **0** | 5 |
| `invify638@gmail.com` | `f277e734-…` | **none** | 3 | **0** | 1 |
| `prospersimon159@gmail.com` | `ddaf7c26-…` | **none** | 3 | **0** | 4 |
| `attendee@owanbe.dev` | `401c71d5-…` | **none** | 1 | **0** | 2 |
| `akwajadaniel875@gmail.com` | `79f4d451-…` | **none** | 0 | **0** | 0 |

### Capability definitions (tenant)
- `SERVICE_PROVIDER` — active  
- `RENTAL_PROVIDER` — active  

### Rental catalogue
- `rental_catalog_items` rows: **0**
- `rental_bookings` as seller/buyer: **0** for all vendors  

### Schema readiness
- Migration `074` applied locally  
- Columns `buyer_kind`, `buyer_vendor_id` present  

### Multi-vendor events (buyer association prerequisite)
| Event | Vendors on event |
|-------|------------------|
| `anger manage` (`1aacb543-…`) | attendee@ + prospersimon159 |
| `SAMPLE DATE` (`eecb69c1-…`) | invify638 + prospersimon159 |
| `TOYOTA` (`9190c2ec-…`) | attendee@ + prospersimon159 |

`vendor@owanbe.dev` is **not** co-participant with prospersimon/invify on those three; seed vendor sits on other events (e.g. Lagos Sunset).

---

## Phase 2 — Rental catalogue readiness (application workflow)

**Do not use direct SQL inserts.** Canonical app/API path:

### A. Enable Rental Provider (seller Vendor B)
1. Sign in as Vendor B owner.  
2. UI: Vendor → Edit Business Profile → **Business Type & Offerings** → enable **Rental Provider** (+ rental category selections).  
3. API equivalent:  
   - `PUT /v1/vendors/:vendorId/business-capabilities`  
   - Body: `{ "capabilityKeys": ["RENTAL_PROVIDER"] }` (or include `SERVICE_PROVIDER` if keeping both)  
   - Auth: Bearer of Vendor B owner; ownership enforced.

### B. Publish a rental listing
Either:
- **Package (preferred marketplace path):**  
  `POST /v1/vendors/:vendorId/rental-packages`  
  (creates `rental_catalog_items` with `is_package=true`, qty 1, components from resource catalogue)  
- **SKU inventory:**  
  `POST /v1/vendors/:vendorId/rentals/inventory`  
  Body: `name`, `categorySlug`, `totalQuantity`, `rentalFeeMinor`, `depositMinor`, …

Marketplace discovery: `GET /v1/rentals/catalog` (active items only).

### C. Buyer association
Vendor A must pass `assertVendorAssociatedWithEvent` (participation and/or accepted CRM path). Use a **shared** event from the table above, or authorize associating the seller/buyer to a chosen event via existing product flows (not DB hacks).

### Missing prerequisites (blockers)
| Prerequisite | Status |
|--------------|--------|
| Any `RENTAL_PROVIDER` assignment | **Missing (0)** |
| Any rental listing | **Missing (0)** |
| Two vendors on same event with one as seller of a listing | **Not satisfiable until listing + caps exist** |

**STOP — authorization required before:**
1. Calling `PUT …/business-capabilities` for any vendor.  
2. Creating any `rental-packages` / inventory item.  
3. Creating new accounts or resetting vendor rows.

---

## Phase 3 — Two-vendor test plan (ready to execute after auth)

### Proposed identities (existing accounts only)

| Role | Recommended account | Rationale |
|------|---------------------|-----------|
| **Vendor B (seller)** | `prospersimon159@gmail.com` **or** `invify638@gmail.com` | Already on shared events; real QA Gmails |
| **Vendor A (buyer)** | The other of the pair on **SAMPLE DATE** (`eecb69c1-…`) | Both already approved participants |
| Alt seller | `vendor@owanbe.dev` | Documented seed login; would need event association with chosen buyer (extra step — ask before mutating participations) |

### Controlled steps (after authorized lab prep)

1. **Prep (authorized):** Vendor B → enable `RENTAL_PROVIDER` → publish one active package (≥1 available).  
2. **Discovery:** Buyer opens `/vendors?vendorBuyer=1&eventId=<SAMPLE DATE>` → Rentals tab → see Vendor B listing.  
3. **Create:** `POST /v1/events/{eventId}/rentals/vendor-buyer-bookings` as Vendor A.  
4. **Provenance:** Response/DB: `buyer_kind=vendor`, `buyer_vendor_id=A`, `vendor_id=B`.  
5. **Buyer retrieve:** `GET /v1/me/rental-bookings` as A → includes booking.  
6. **Seller retrieve:** `GET /v1/vendors/{B}/rentals/bookings` as B → includes booking.  
7. **Isolation:** Same GETs as Vendor C / wrong vendor id → empty or `VENDOR_FORBIDDEN`.  
8. **Lifecycle:** B approve → deliver → return; confirm buyer/seller ids unchanged.  
9. **Signals:** Seller/buyer notifications + SSE `rental_booking` (if SSE enabled); Flutter rental providers refresh.  
10. **Self-book:** A attempt own listing → `SELF_RENTAL_FORBIDDEN`.

### Organizer regression (Phase 4)
- As organizer on an event: `POST /v1/events/:id/rentals/bookings`  
- Expect `buyer_kind=organizer`, `buyer_vendor_id=null`  
- Seller still manages via existing approve/decline APIs  

---

## Phase 5 — Evidence separation

### Automated-tested (already done — Part 5)
- Auth-derived buyer provenance; client buyer fields ignored  
- Buyer/seller retrieval filters + ownership guards  
- Approve preserves identity columns  
- Notification/SSE meta shape  
- Suites: `rentals-v2v-lifecycle.spec.ts`, util, CRM phase3a, Flutter marketplace package/context tests  

### Lab API-tested (this session)
- Read-only SQL inventory of vendors, caps, rentals, participations, `074`  
- API health `ok`  
- **Not executed:** capability PUT, listing POST, booking POST (blocked pending authorization)  

### Live UI-tested
- **Not executed** this session  

### Unverified (pending authorized lab prep + run)
- End-to-end Vendor A → Vendor B rental book on SAMPLE DATE  
- SSE delivery to live Flutter sessions  
- Organizer booking against a real rental SKU  
- Cross-account isolation with real JWTs  

### Remaining blockers
1. **Authorization** to mutate Vendor B capabilities + publish one rental listing (and optionally align event association if seed vendor is chosen as seller).  
2. Empty rental catalogue (consequence of #1).  
3. Production/staging out of scope.  

---

## Recommended authorization request

Please approve **one** of the following lab-only prep packages (no Pack 5, no escrow, no prod):

**Option 1 (preferred — uses existing shared event):**  
- Enable `RENTAL_PROVIDER` on **`invify638@gmail.com`** (or prospersimon159).  
- Create **one** active rental package for that vendor.  
- Run two-vendor booking on event **SAMPLE DATE** with the other as buyer.

**Option 2:**  
- Enable `RENTAL_PROVIDER` on **`vendor@owanbe.dev`**, create one package, and authorize associating that vendor (or the buyer) onto a shared event via product APIs only.

Awaiting explicit approval before any of those writes.
