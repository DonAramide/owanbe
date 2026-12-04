# UNIFIED_MARKETPLACE_FRESH_USER_ONBOARDING_TEST_GUIDE

**Date:** 2026-11-26  
**Branch / HEAD:** `rv_code` @ `9118e90`  
**Mode:** Read-only readiness guide (no users created, no capability/DB writes, no code changes)  
**Basis:** Capability remediation in `UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_REMEDIATION_COMPLETE.md`

**Live onboarding acceptance:** **NOT STARTED / NOT CLAIMED.** This document prepares the test only.

---

## Purpose

Guide a controlled **fresh-user** Flutter vendor onboarding test that proves:

1. Service Provider / Rental Provider selection during onboarding  
2. Canonical persistence + client verify  
3. Post-registration Edit Profile capability changes  
4. Dashboard / offerings behaviour per combination  
5. Buyer marketplace independence  

---

## 1. Exact registration entry point (Flutter)

| Item | Value |
|------|--------|
| App | Customer Flutter (`mobile/`) — **not** Admin `/auth/admin` |
| Signed-out auth | `UniversalAuthScreen` at **`/auth`** (`ExperienceRoutes.auth`) |
| UI action | Toggle to **Create account** → submit email/password (`signUpUniversalWithEmail`) |
| Post sign-in landing | **Living Home / Hub** at **`/hub`** |
| Choose Vendor workspace | Hub → **Join Owanbe As** (`JoinOwanbeAsScreen`) → **Vendor** |
| If not activated | **`/activate/vendor`** (`ExperienceRoutes.activateFor(vendor)`) → activates vendor role/workspace |
| First-time vendor shell | Incomplete onboarding redirects to **`/vendor/onboarding`** (`VendorOnboardingScreen`) |

**Legacy redirects (same destination):** `/auth/vendor` → `/auth`.

**Evidence to capture:** screenshot of `/auth` Create account; Hub Vendor card; `/activate/vendor` if shown; first frame of `/vendor/onboarding`.

---

## 2. Exact onboarding screen — Service / Rental selection

| Item | Value |
|------|--------|
| Screen widget | `VendorOnboardingScreen` |
| Route | **`/vendor/onboarding`** |
| Step index | **2** (1-based “Step 3 of …” in chrome uses `_step + 1`) |
| Step title | **Business type** |
| Body builder | `_categoryStep()` |
| Chips | Loaded from `GET …/event-config/vendor-business-capabilities` (Super Admin defs: `SERVICE_PROVIDER`, `RENTAL_PROVIDER`) |
| Finish CTA (last step) | **Create Vendor Business** on Review (step 10) |

**Category follow-on on same step:**

- If Service Provider selected → must pick ≥1 **service** category  
- If Rental Provider selected → must pick ≥1 **rental** category  

**Evidence:** screenshot of Business type with selected chips + category chips; Review row “Business types”.

---

## 3. Supported combinations

| Combination | During **onboarding** (step Business type) | After registration via **Edit Profile** |
|-------------|--------------------------------------------|----------------------------------------|
| **Neither** | **Not allowed** — Continue blocked: *“Select at least one business type…”*; finish also `requireAtLeastOne: true` | Allowed (`requireAtLeastOne: false` on editor save) — yields empty offerings CTA |
| **Service only** | **Supported** | **Supported** |
| **Rental only** | **Supported** | **Supported** |
| **Both** | **Supported** | **Supported** (toggle one must preserve the other on full-set PUT) |

**Fresh-user live matrix (recommended):** run **three** fresh accounts (or three sequential fresh emails): service-only, rental-only, both. Optionally a fourth pass that completes with one capability then clears/adds via Edit Profile (do **not** attempt neither on first onboarding Continue).

---

## 4. Exact API requests and persistence verification

Triggered on **Create Vendor Business** after profile save (`assignAndVerifyVendorCapabilities`):

| Order | Method | Path | Body / notes |
|-------|--------|------|----------------|
| A | Profile save | Existing vendor profile PATCH path via `vendorProfileRepositoryProvider` | Business fields (unchanged architecture) |
| B | `PUT` | `/v1/vendors/{vendorId}/business-capabilities` | `{ "capabilityKeys": ["RENTAL_PROVIDER","SERVICE_PROVIDER"] }` (sorted subset) |
| C | `PUT` | `/v1/vendors/{vendorId}/offering-categories` | `{ "categoryIds": ["…"] }` |
| D | `GET` | `/v1/vendors/{vendorId}/offerings-config` | Client **verifies** every requested key appears in `capabilityKeys` |
| E | (later) | `completeOnboarding(workspace: vendor)` | Only if B–D succeed |

**Canonical DB (read-only check after authorized live test):**

- `vendor_business_capability_assignments` — one row per key  
- `vendor_offering_category_selections` — selected categories  

**Failure behaviour (remediation):** API/verify errors surface on onboarding as `_error` / friendly message; onboarding **must not** navigate to dashboard as complete.

**Evidence to capture:**

- Nest/API logs or proxy capture of PUT capabilities + PUT categories + GET offerings-config  
- Response body of GET: `capabilityKeys` matching selection  
- Optional read-only SQL after test (authorized separately): assignments for new `vendor_id`  
- Screenshot of error banner if a forced failure scenario is authorized  

---

## 5. Edit Profile — change capabilities after registration

| Step | Navigation |
|------|------------|
| 1 | Land on **Vendor Workspace** `/vendor` (`VendorHomeScreen` / `VendorDashboardScreen`) |
| 2a | Top bar **Edit Vendor Profile** (manage_accounts icon) → `showVendorProfileEditor` | 
| 2b | Or open **`/vendor/offerings`** (`VendorMyOfferingsScreen`) → if no caps, tap **Enable Service / Rental Provider** → same editor |
| 3 | In sheet: section **Business Type & Offerings** → `VendorBusinessOfferingsEditor` |
| 4 | Editor steps: **Business Type** → (optional) **Choose Services** / **Choose Rentals** → **Review & Save** |
| 5 | Save calls same assign/verify APIs (`requireAtLeastOne: false`) |
| 6 | Snackbar: *Business type & offerings saved*; offerings screen reloads after empty-state CTA |

**Evidence:** before/after GET offerings-config; UI showing both keys still present when only one was toggled on/off appropriately.

---

## 6. Expected dashboard / seller UI per combination

Vendor **shell tabs** and **Marketplace** entry are **not** capability-gated (always available once onboarded).

| Caps | `/vendor` dashboard | `/vendor/offerings` | `/vendor/rentals` |
|------|---------------------|---------------------|-------------------|
| **Service only** | Dashboard + tiles unchanged; Marketplace icon present | **My Services** section; no rental package section | Inventory/bookings may be empty / no packages |
| **Rental only** | Same shell | **My Rental Packages** + link to live stock; no services section | Operational stock/bookings for packages |
| **Both** | Same shell | Services **and** rental packages sections | As rental-only plus service authoring elsewhere |
| **Neither** (post-edit only) | Same shell + Marketplace | Empty state: **Enable Service / Rental Provider** | No catalogue packages from this vendor |

**Dashboard tiles of interest:**

- **MY SERVICES & RENTAL PACKAGES** → `/vendor/offerings`  
- **MARKETPLACE** → `/vendors?vendorBuyer=1`  

**Evidence:** screenshot of offerings for each combo; confirm Marketplace tile still visible with empty seller caps.

---

## 7. Verify buyer marketplace independently

| Check | How |
|-------|-----|
| Entry | Vendor top bar **Marketplace** or dashboard **MARKETPLACE** → **`/vendors?vendorBuyer=1`** |
| Optional rentals browse | `/vendors/rentals?vendorBuyer=1&eventId={eventId}` when an event context exists |
| Independence rule | Access must work with **any** seller capability set including empty |
| API smoke (authorized read) | `GET /v1/rentals/catalog` as the new user → HTTP 200 (lab may show existing packages e.g. Option 1 seller) |

**Do not** require the fresh user to have `RENTAL_PROVIDER` to open buyer marketplace.

**Evidence:** screenshot of marketplace with `vendorBuyer=1`; note seller caps from offerings-config in same session.

---

## 8. Test account prerequisites

### Environment (lab)

| Prerequisite | Expected |
|--------------|----------|
| Branch | `rv_code` with capability remediation present |
| Nest API | `http://127.0.0.1:8080` healthy (`GET /health` → ok) |
| Postgres | Local `owanbe` (e.g. `owanbe-postgres` :5436) |
| Mobile config | `OWANBE_API_BASE=http://127.0.0.1:8080/v1`; Supabase Auth project reachable |
| Super Admin defs | `SERVICE_PROVIDER` and `RENTAL_PROVIDER` **active** in `tenant_vendor_business_capabilities` (do **not** modify in this test) |
| Active categories | ≥1 active **service** and ≥1 active **rental** category for chip selection |
| Flutter | Customer app; devices e.g. Windows / Chrome |

### Account policy for this test

| Rule | Detail |
|------|--------|
| Use a **new** email | Fresh Supabase Auth sign-up — do not reuse `akwajadaniel875`, `invify638`, `prospersimon159` for the “fresh onboarding” claim |
| Do not pre-seed capabilities | Persistence must come from Flutter onboarding/editor |
| Do not create bookings / change inventory | Out of scope for onboarding acceptance |
| Password | Lab-documented DEV password practices only if your test process requires; prefer unique password for new Auth user |

### Optional lab context (buyer marketplace richer UI)

| Item | Note |
|------|------|
| Published event | e.g. prior lab **TEST DATE** `eecb69c1-…` — useful if testing event-scoped vendor-buyer rentals; **not** required to prove capability persistence |
| Existing seller catalogue | May appear in buyer catalog; do not mutate |

---

## Suggested live test procedure (when authorized)

1. Confirm API health + Super Admin capability defs active (read-only).  
2. `flutter run` on a free device (do not kill unrelated processes unless authorized).  
3. `/auth` → Create account with **new** email.  
4. Hub → Join as Vendor → activate if needed → `/vendor/onboarding`.  
5. Complete wizard; on **Business type** choose the matrix case (service / rental / both).  
6. On Review → **Create Vendor Business**.  
7. Capture: success → `/vendor`; GET offerings-config keys; offerings UI sections.  
8. Open Marketplace (`vendorBuyer=1`) → confirm reachable.  
9. Edit Profile → Business Type → add/remove one capability → Save → confirm other key preserved when both were intended.  
10. Stop; file evidence under a new audit when authorized. **Do not** claim acceptance in this readiness doc.

---

## Evidence checklist (for the future acceptance run)

- [ ] New Auth email (redacted in report if needed)  
- [ ] `/vendor/onboarding` Business type screenshot  
- [ ] PUT business-capabilities + PUT offering-categories + GET offerings-config  
- [ ] `/vendor/offerings` matching combination  
- [ ] `/vendors?vendorBuyer=1` reachable  
- [ ] Edit Profile change + second GET offerings-config  
- [ ] Failure case (optional): API down / bad caps → error on onboarding, no false “complete”  

---

## Explicit non-claims

- This guide does **not** create users or mutate capabilities.  
- Live fresh-user onboarding acceptance remains **pending** until explicitly authorized and executed.  

**Marker:** `UNIFIED_MARKETPLACE_FRESH_USER_ONBOARDING_TEST_GUIDE`
