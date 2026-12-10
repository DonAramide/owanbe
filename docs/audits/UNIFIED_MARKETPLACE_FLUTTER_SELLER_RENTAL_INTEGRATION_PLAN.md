# UNIFIED_MARKETPLACE_FLUTTER_SELLER_RENTAL_INTEGRATION_PLAN

**Date:** 2026-11-26  
**Branch:** `rv_code`  
**Mode:** Implementation gap analysis and design only (no code changes)  
**Baseline:** V2V backend + live SSE accepted; Flutter live refresh blocked pending seller UI + sessions  

## Final verdict

**`READY_FOR_IMPLEMENTATION`**

Canonical backend APIs and Riverpod rental providers already exist. The gap is UI wiring: `/vendor/rentals` (`VendorRentalsScreen`) is a demo Inventory & Asset Hub and does **not** consume `vendorRentalsBookingsProvider` / `vendorRentalsInventoryProvider`. Package authoring already lives on `/vendor/offerings` (`VendorMyOfferingsScreen`). Implementation should rehome seller operational rentals onto the existing providers and APIs—no second booking store.

---

## Phase 0 — Source audit

### Navigation
| Route | Screen | Role today |
|-------|--------|------------|
| `/vendor/rentals` | `VendorRentalsScreen` | Mock warehouse / QR / maintenance (demo lists when `VendorOsDemoMode` on; **empty otherwise**) |
| `/vendor/offerings` | `VendorMyOfferingsScreen` | Real services + **rental packages** via `VendorOfferingsApi` |
| `/vendor/crm` | `VendorCrmScreen` | CRM + **buyer** rental history via `myRentalBookingsProvider` |
| Workspace shell | `workspace_experience_shell.dart` | Mounts `crmRealtimeLifecycleProvider` (SSE) |

### Provider contracts (do not interchange)

| Provider | Responsibility | Backend |
|----------|----------------|---------|
| `vendorRentalsInventoryProvider(vendorId)` | Seller SKU/package rows for **own** inventory | `GET /vendors/:id/rentals/inventory` |
| `vendorRentalsBookingsProvider(vendorId)` | Incoming bookings **sold by** this vendor | `GET /vendors/:id/rentals/bookings` |
| `myRentalBookingsProvider` | Bookings where actor is **buyer/requester** | `GET /me/rental-bookings` |
| `rentalsCatalogProvider` | Public marketplace catalogue | `GET /rentals/catalog` |
| `eventRentalsProvider(eventId)` | Event-scoped booking list | `GET /events/:id/rentals` |
| `rentalsRefreshProvider` + `refreshRentals` | Invalidation bump | Used by all above |
| Offerings `listPackages` (imperative API) | Package create/edit in offerings UI | `GET/POST /vendors/:id/rental-packages` |

**Ownership:** Backend enforces seller identity via commerce actor (`VENDOR_FORBIDDEN` if path `vendorId` ≠ authenticated vendor). Client must pass `canonicalVendorIdProvider` only as the path id for **own** vendor—never trust a user-typed vendor id for authorization.

### Models
`RentalCatalogItem` / `RentalBooking` / `RentalBlackout` in `rentals_models.dart` already include quantities, fees, `buyerKind`, `buyerVendorId`, lifecycle helpers (`isPending`, `isApproved`, `isDelivered`, `isReturned`).

### Lifecycle API already on client
`RentalsApi.vendorAction(vendorId, bookingId, action, body?)` →  
`POST /vendors/:id/rentals/bookings/:bookingId/{approve|counter|decline|deliver|return}`.

### SSE
`crm_realtime_providers.dart`: `resourceType == 'rental_booking'` → `refreshRentals(ref)`.  
Seller bookings/inventory providers already watch `rentalsRefreshProvider`, so **once a screen watches them**, SSE will refresh without a second event bus.

### Tests today
- `crm_sse_client_test.dart`: dedupe + `vendor_request` envelope only.  
- No test that `rental_booking` calls `refreshRentals`.  
- No widget test for seller rentals screen against real providers.  
- Marketplace rental package/context tests cover buyer-side catalogue models, not seller inbox.

### Gap summary
1. `VendorRentalsScreen` not connected to live inventory/bookings providers.  
2. `vendorRentalsBookingsProvider` **unused by any widget**.  
3. Seller lifecycle actions not exposed in UI (API helper exists).  
4. Package CRUD is on Offerings; operational bookings/inventory belong on Rentals (or a clear cross-link).  
5. Automated SSE/UI refresh coverage missing.

---

## Phase 1 — Seller screen architecture

### Recommended composition for `VendorRentalsScreen`

Replace mock-first hub with a **two-tab (or three-tab) operational surface** driven solely by existing providers:

1. **Inventory** — `vendorRentalsInventoryProvider(canonicalVendorId)`  
   - List `RentalCatalogItem` (+ blackouts).  
   - Show `availableQuantity` / `reservedQuantity` / `totalQuantity`, active flag, package badge.  
   - Deep-link / CTA to `/vendor/offerings` for create/edit packages (do **not** duplicate package editor here unless already trivial).  

2. **Bookings** — `vendorRentalsBookingsProvider(canonicalVendorId)`  
   - List incoming `RentalBooking` sorted as API returns.  
   - Status chips: pending / countered / approved / declined / delivered / returned.  
   - Show event title, item, requester, buyerKind (organizer vs vendor), quantities, fees.  
   - Actions via `RentalsApi.vendorAction` using **resolved** `canonicalVendorId` + booking id from list row (ids from server response only).  

3. **Optional: Maintenance** — keep demo-only or hide when demo off (out of marketplace critical path). Prefer not blocking V2V acceptance on maintenance.

### Data flow
```
SSE rental_booking
  → refreshRentals
  → rentalsRefreshProvider++
  → vendorRentalsBookingsProvider / vendorRentalsInventoryProvider refetch
  → VendorRentalsScreen rebuild
```

REST remains authoritative (same as CRM Phase 3A design).

### What not to build
- No parallel `SellerRentalStore` / local SQLite booking cache.  
- No client-side filtering that pretends to be authz.  
- No second catalogue synced from Super Admin outside existing offerings APIs.  
- Do not overload `myRentalBookingsProvider` for seller inbox (wrong semantics: buyer-side).

### Demo mode
If `VendorOsDemoMode.isEnabled`, either: show a clear “demo data” banner **and** still prefer live providers when vendor id resolves; or keep mocks only when providers empty **and** demo on. Prefer live-first for Unified Marketplace QA.

---

## Phase 2 — UI behavior specification

| State | Inventory tab | Bookings tab |
|-------|---------------|--------------|
| Loading | Progress / shimmer | Progress / shimmer |
| Empty inventory | Empty state + link to Offerings / enable RENTAL_PROVIDER | — |
| Populated inventory | Rows with avail/reserved/total; inactive badge | — |
| Empty bookings | “No incoming rental bookings” | |
| Pending | — | Approve / Counter / Decline |
| Approved | Quantities reflect reservation after refresh | Deliver |
| Delivered | — | Return (+ optional damage notes) |
| Returned / declined | Read-only history | Read-only |
| API error | Inline error + retry (`invalidate` / bump refresh) | Same |
| SSE refresh | List updates without manual pull (pull-to-refresh still allowed) | Same |
| `VENDOR_FORBIDDEN` | Treat as session/vendor mismatch; do not swap vendor id from client input | Same |

**Ownership rule:** All mutating calls use `canonicalVendorIdProvider` future/value. Path vendor id must equal authenticated seller. Booking ids come from provider data, not free text.

**Notifications:** Rely on existing SSE + optional existing service-notification surfaces; do not invent a rental-only notification inbox in this slice.

---

## Phase 3 — Automated test plan

| Test | Location (proposed) | Assert |
|------|---------------------|--------|
| Envelope `resource.type=rental_booking` parses `resourceType` | Extend `crm_sse_client_test.dart` | `resourceType == 'rental_booking'` |
| Handler calls `refreshRentals` | New unit/provider test with fake `Ref` / Riverpod container | `rentalsRefreshProvider` increments; CRM path not used for rentals |
| Dedupe drops second identical event | Existing dedupe tests + rental dedupeKey sample | No double bump |
| Seller bookings provider invalidation | Provider test: bump refresh → `fetchVendorBookings` called again | Mock `RentalsApi` |
| Buyer `myRentalBookingsProvider` invalidation | Same pattern | Mock fetchMyBookings |
| Inventory provider invalidation | Same | Mock fetchVendorInventory |
| Widget: empty / populated bookings | `vendor_rentals_screen_test.dart` | Pump with overrides |
| Widget: pending shows Approve | Same | Action invokes `vendorAction(..., 'approve')` with canonical id |
| Error state | Widget / provider | Surfaces message; retry |
| Reconnect | Optional: document that `onReconnectRefresh` today calls `refreshVendorCrm` only—**gap**: consider also `refreshRentals` on reconnect (design note; implement if approved) |

**Reconnect gap (design):** `crm_realtime_providers.dart` `recoverViaRest` currently refreshes CRM only, not rentals. Seller rentals after SSE drop may stale until next event or manual pull. Implementation should add `refreshRentals(ref)` alongside CRM recovery (small, in-scope fix).

---

## Phase 4 — Implementation proposal

### Files to modify
| File | Change |
|------|--------|
| `mobile/lib/features/vendor/screens/vendor_rentals_screen.dart` | Replace mock tabs with Inventory + Bookings driven by providers; lifecycle actions |
| `mobile/lib/portals/customer/providers/crm_realtime_providers.dart` | On SSE reconnect recovery, also `refreshRentals(ref)` |
| `mobile/lib/features/vendor/screens/vendor_crm_screen.dart` | Optional cross-link “Manage rentals” → `/vendor/rentals` (seller inbox); keep buyer list as-is |
| `mobile/lib/features/vendor/screens/vendor_my_offerings_screen.dart` | Optional CTA “View bookings / stock” → `/vendor/rentals` |
| `mobile/lib/features/vendor/screens/vendor_dashboard_screen.dart` | Ensure nav entry to `/vendor/rentals` remains meaningful (label: Rentals / Bookings) |

### Files to add
| File | Purpose |
|------|---------|
| `mobile/test/portals/customer/crm_realtime_rental_refresh_test.dart` | rental_booking → refreshRentals + reconnect |
| `mobile/test/features/vendor/vendor_rentals_screen_test.dart` | Widget states + approve action |
| Optional small widgets under `features/vendor/widgets/` | `vendor_rental_booking_tile.dart`, `vendor_rental_inventory_tile.dart` if screen grows |

### Provider wiring
- Resolve `vendorId` via `canonicalVendorIdProvider`.  
- `ref.watch(vendorRentalsInventoryProvider(vendorId))`.  
- `ref.watch(vendorRentalsBookingsProvider(vendorId))`.  
- Pull-to-refresh → `refreshRentals(ref)`.  
- After successful `vendorAction` → `refreshRentals(ref)` (optimistic UX; SSE also refreshes).

### Navigation
- Keep path `/vendor/rentals`.  
- No new top-level route required.  
- Do not remove `/vendor/offerings` package management.

### API dependencies (existing only)
- `GET …/rentals/inventory`  
- `GET …/rentals/bookings`  
- `POST …/bookings/:id/{approve,counter,decline,deliver,return}`  
- SSE `GET /me/crm/stream`  
- `canonicalVendorIdProvider` / auth headers  

### Risks
| Risk | Mitigation |
|------|------------|
| Confusing Offerings vs Rentals | Clear copy: Offerings = catalogue; Rentals = stock + bookings |
| Demo mode masks empty live data | Live-first; demo banner when mocks shown |
| Architecture freeze Phases 14–18 | Reuse frozen APIs; no new booking lifecycle or escrow |
| Seller UI incomplete without lifecycle | Ship approve/deliver/return minimum for V2V acceptance |
| Reconnect stale rentals | Add `refreshRentals` to recovery |
| Live Flutter QA still needs sessions + event emit | Separate authorization after implementation |

### Acceptance criteria
1. With `RENTAL_PROVIDER` + package, Inventory tab shows real API rows (avail/reserved).  
2. Incoming V2V/organizer bookings appear on Bookings tab via `vendorRentalsBookingsProvider`.  
3. Approve → deliver → return from UI updates list and inventory after refresh/SSE.  
4. Wrong vendor id cannot be injected by the UI for mutations.  
5. SSE `rental_booking` causes Bookings/Inventory to refetch while screen mounted.  
6. Unit/widget tests cover rental refresh handler and core seller booking UI states.  
7. No new marketplace or booking backend modules.

---

## Preconditions (non-blocking for coding)

Implementation can start without lab mutations. **Live Flutter acceptance** after merge still needs:
- Authenticated seller (and buyer) Flutter sessions.  
- Authorized generation of a new rental SSE event while screens are open.

Those are QA preconditions, not blockers to writing the UI.

---

## Restrictions honored

No code edits, SQL, migrations, bookings, lifecycle, inventory changes, staging/prod, commits, or pushes in this checkpoint.

---

## Completion marker

`UNIFIED_MARKETPLACE_FLUTTER_SELLER_RENTAL_INTEGRATION_PLAN`

**Verdict: `READY_FOR_IMPLEMENTATION`**
