# UNIFIED_MARKETPLACE_V2V_LIVE_TEST_READINESS

**Date:** 2026-11-26  
**Branch:** `rv_code`  
**Mode:** Read-only assessment (no execution of the live test)  
**API:** `http://127.0.0.1:8080/v1`  
**Environment:** Local lab (`owanbe-postgres` :5436)

## Final verdict

**`READY_WITH_PRECONDITIONS`**

The architecture, identities, published event, seller capability, and SSE connect path are ready. A fresh live acceptance run is **blocked on stock** until the approved organizer booking is completed through the **canonical seller lifecycle**, and Flutter live refresh needs **dedicated buyer/seller sessions** (current `flutter run` is not those identities).

---

## 1. Current lab state (read-only)

| Asset | State |
|-------|--------|
| Event `eecb69c1-…` TEST DATE | **`published`** |
| Package `66b92016-…` Lab Sound System Package | Active package; `total_quantity=1`; **`available_quantity=0`**; **`reserved_quantity=1`** |
| Active rental packages in lab | **1** (only this package) |
| V2V booking `6af5f788-…` | **`returned`**; `buyer_kind=vendor`; `buyer_vendor_id=f277e734-…de3df8c259e5`; seller `ddaf7c26-…` |
| Organizer booking `202fa4ea-…` | **`approved`**; `buyer_kind=organizer`; `buyer_vendor_id=null`; `quantity_approved=1` (holds the reservation) |
| Seller `prospersimon159` / `ddaf7c26-…` | `RENTAL_PROVIDER`; approved participant on TEST DATE |
| Buyer `invify638` / `f277e734-…de3df8c259e5` | No capability row required for buy; approved participant on TEST DATE |
| API health | `ok` |

**Implication:** `POST …/vendor-buyer-bookings` will fail with **`INSUFFICIENT_STOCK`** until available quantity ≥ 1. Completing the existing returned V2V booking cannot emit new SSE (lifecycle finished). A **new** booking is required for live SSE proof.

---

## 2. Safe test-stock strategy

### Option A — Prefer: finish organizer booking, reuse same package (safest)

**Action (requires separate mutation authorization):** Seller completes organizer booking `202fa4ea-…` via canonical APIs only:

1. `POST /v1/vendors/{seller}/rentals/bookings/202fa4ea-…/deliver`  
2. `POST /v1/vendors/{seller}/rentals/bookings/202fa4ea-…/return`

**Effect:** `markReturned` releases reserved qty → expect `available_quantity=1`, `reserved_quantity=0`.

**Then:** Run a **new** V2V booking on the same package/event for live SSE + lifecycle + Flutter.

| Pros | Cons |
|------|------|
| No second catalogue definition / package | Requires explicit auth to mutate organizer booking |
| Preserves Super Admin + single-package lab intent | Organizer booking leaves `returned` (lab residue) |
| Uses real product lifecycle, not SQL | SSE for *this* prep step is organizer-scoped (seller-only), not the V2V acceptance proof |

**No independent “test fixture” package exists** in the current architecture without calling vendor rental-package APIs (which creates a second listing). That conflicts with prior “exactly one package” lab constraints and is **not** recommended unless explicitly re-authorized.

### Option B — New package / inventory bump

**Not recommended for this acceptance** without new authorization: creates additional catalogue inventory; duplicates Option 1 prep; higher blast radius.

### Option C — Decline/cancel organizer booking

Organizer booking is already **`approved`** (stock reserved). Decline applies to `pending`/`countered` only — **not** a safe path. Deliver→return is the canonical release.

### Recommended choice

**Option A**, as a **precondition** before the V2V live acceptance script. Do **not** invent fixtures or SQL stock fixes.

---

## 3. SSE capture readiness

| Topic | Assessment |
|-------|------------|
| Connect method | Authenticate via Supabase password grant → `POST /auth/ensure-user` → `GET /v1/me/crm/stream` with `Authorization: Bearer <token>` **and** `X-Tenant-Id: 11111111-…` |
| Simultaneous streams | **Yes** — independent buyer + seller connections (already proven) |
| Capture files | Separate outputs, e.g. `sse_live_buyer_<bookingId>.txt`, `sse_live_seller_<bookingId>.txt` |
| Correlation | Match `resource.id` / booking UUID; `resource.type=rental_booking`; `type` ∈ `rental_booking_incoming` \| `rental_booking_update`; `meta.sellerVendorId`, `meta.buyerVendorId`, `meta.catalogItemId`, `meta.eventId`, `meta.bookingStatus`; channel user id = recipient |
| Forward-only | **Listeners must connect and show `connected` before create/approve/deliver/return** — no replay API |
| Tooling pitfall | Avoid broken `Start-Process` header mangling; use cmd/`curl -H` scripts that preserve both headers (proven pattern) |

Expected emissions for a **new** V2V booking (both recipients: buyer owner + seller owner):

| Action | SSE `type` | Typical `bookingStatus` |
|--------|------------|-------------------------|
| Create | `rental_booking_incoming` | `pending` |
| Approve | `rental_booking_update` | `approved` |
| Deliver | `rental_booking_update` | `delivered` |
| Return | `rental_booking_update` | `returned` |

---

## 4. Flutter readiness

| Check | Result |
|-------|--------|
| Current `flutter run` identity | **`attendee@owanbe.dev`** / also saw `akwajadaniel875@gmail.com` — **not** buyer or seller |
| Auth health | Repeated `Invalid or expired token` / post-login sync failures |
| Buyer session available | **No** |
| Seller session available | **No** |
| Can both run independently? | **Yes in principle** — two clients (e.g. two browsers/devices or two `flutter run` flavors) signed in as `invify638` and `prospersimon159` with `CRM_REALTIME_SSE=true` |
| Observe rental refresh | Requires live SSE while bookings change; watch rentals lists / my bookings after each transition |
| Automated test for `rental_booking` → `refreshRentals` | **Absent** — only `crm_sse_client_test` (dedupe/envelope). Static path exists in `crm_realtime_providers.dart` |

**Flutter live acceptance precondition:** Start (or switch) authenticated sessions for **buyer and seller** before create. Current session is **not** usable for this proof.

---

## 5. Ordered live test plan (for authorization review — do not execute yet)

### Preconditions
1. API healthy; event `eecb69c1-…` remains `published`.  
2. Seller retains `RENTAL_PROVIDER`; both vendors approved on event.  
3. Package still the sole active listing `66b92016-…`.  
4. **Stock restored:** organizer booking `202fa4ea-…` delivered + returned (authorized precondition).  
5. Confirm catalogue shows `availableQuantity ≥ 1`.  
6. Buyer + seller SSE listeners connected (`connected` ack).  
7. Optional but required for UI claim: Flutter buyer + seller sessions open on rentals surfaces.

### Required authorization (ask before run)
- **A.** Complete organizer booking `202fa4ea-…` (deliver → return) to free stock.  
- **B.** Create **exactly one new** V2V booking (new ID) for live SSE/lifecycle (do not mutate returned `6af5f788-…`).  
- **C.** Seller lifecycle on that new booking: approve → deliver → return.  
- **D.** After return, organizer regression create on same package (forged buyer fields → expect `organizer` / null).  
- **E.** Optional: leave organizer regression booking pending or complete it; document residue.  
- **F.** Flutter sign-in as buyer/seller (manual UI), not code changes.

### Expected API calls (new V2V booking)
1. Buyer: `GET /me/rental-buyer-events`, `GET /rentals/catalog`  
2. Buyer: `POST /events/{eventId}/rentals/vendor-buyer-bookings` (no trusted client buyer identity)  
3. Buyer: `GET /me/rental-bookings`  
4. Seller: `GET /vendors/{seller}/rentals/bookings`  
5. Isolation: third vendor / buyer-as-seller → `VENDOR_FORBIDDEN` / no leak  
6. Seller: approve → deliver → return  
7. Organizer: `POST /events/{eventId}/rentals/bookings` after stock restore from V2V return  

### Expected SSE (buyer and seller, new booking id)
- Both: `rental_booking_incoming` then three `rental_booking_update`s  
- `resource.type=rental_booking`, `resource.id=<newBookingId>`  
- Recipients match channel users  

### Expected Flutter refresh
- On each `rental_booking*` envelope: `refreshRentals` → rentals providers rebuild  
- Observable: booking status / list update without manual pull-to-refresh (if sessions healthy)

### Lifecycle + inventory expectations
| Step | Booking status | Package (qty 1) |
|------|----------------|-----------------|
| After organizer return (precondition) | org `returned` | avail 1 / reserved 0 |
| New V2V create | `pending` | avail 1 / reserved 0 (reserve on approve) |
| Approve | `approved` | avail 0 / reserved 1 |
| Deliver | `delivered` | unchanged |
| Return | `returned` | avail 1 / reserved 0 |
| Organizer regression create | `pending` organizer | still avail 1 until approve |

### Rollback / cleanup limitations
- No true rollback API for published event or returned bookings.  
- Lab will accumulate returned bookings (acceptable).  
- Do not SQL-delete bookings/packages.  
- Do not unpublish event unless separately authorized.  
- Do not create a second package for cleanup.

### Evidence files to capture
| File | Content |
|------|---------|
| `docs/audits/_e2e_v2v_tmp/live_precondition_org_return.json` | Organizer deliver/return responses |
| `docs/audits/_e2e_v2v_tmp/live_v2v_create.json` | New booking create response |
| `docs/audits/_e2e_v2v_tmp/live_sse_buyer.txt` | Full buyer stream from pre-create through return |
| `docs/audits/_e2e_v2v_tmp/live_sse_seller.txt` | Full seller stream |
| `docs/audits/_e2e_v2v_tmp/live_lifecycle_*.json` | Approve/deliver/return bodies |
| `docs/audits/_e2e_v2v_tmp/live_organizer_regression.json` | Organizer create provenance |
| `docs/audits/_e2e_v2v_tmp/live_isolation.txt` | Status codes / leak checks |
| `docs/audits/UNIFIED_MARKETPLACE_V2V_LIVE_ACCEPTANCE_RESULT.md` | Final classified report |
| Flutter | Screenshots or session notes **only** if buyer/seller UIs actually observed |

---

## Preconditions checklist (gate to `READY_FOR_LIVE_TEST`)

| # | Precondition | Status now |
|---|--------------|------------|
| 1 | Event published | **Met** |
| 2 | Seller RENTAL_PROVIDER + package active | **Met** |
| 3 | Buyer/seller on event | **Met** |
| 4 | Package available ≥ 1 | **Not met** (held by org booking) |
| 5 | Auth to complete org booking deliver→return | **Needs authorization** |
| 6 | Auth to create new V2V booking + lifecycle | **Needs authorization** |
| 7 | SSE dual-listen before create | Ready (procedure known) |
| 8 | Flutter buyer + seller sessions | **Not met** |
| 9 | No second package / no SQL | Policy intact |

Upgrade to **`READY_FOR_LIVE_TEST`** only after #4–#6 are authorized and stock is confirmed free; Flutter (#8) remains required for any **Live UI PASS** claim (API+SSE can proceed without it as PARTIAL).

---

## What this assessment did not do

No SQL writes, API mutations, bookings, lifecycle transitions, inventory changes, code edits, migrations, commits, pushes, deployments, or staging/production operations. Live test **not executed**.

---

## Completion marker

`UNIFIED_MARKETPLACE_V2V_LIVE_TEST_READINESS`

**Verdict: `READY_WITH_PRECONDITIONS`**
