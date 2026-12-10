# OPTION_1_RENTAL_LAB_PREPARATION_COMPLETE

**Date:** 2026-11-25  
**Branch:** `rv_code`  
**Environment:** Local lab only (`owanbe-postgres` :5436, API `http://127.0.0.1:8080/v1`)  
**Scope:** Authorized Option 1 prep only — enable seller `RENTAL_PROVIDER`, select one Super Admin rental category, create **exactly one** active rental package.  
**Not in scope / not claimed:** Two-vendor booking E2E, Pack 5 QA, escrow/funds, prod/staging, commit/push/deploy.

---

## Roles (unchanged)

| Role | Account | Vendor ID |
|------|---------|-----------|
| **Seller** | `prospersimon159@gmail.com` | `ddaf7c26-9aa3-4fc7-8115-bf9879d34fdf` |
| **Buyer** | `invify638@gmail.com` | `f277e734-a036-4d96-9eb5-de3df8c259e5` |
| **Shared event** | ID `eecb69c1-7f6a-4e48-ae8a-f9e1f0e92145` | Lab title: **TEST DATE** (same ID previously referred to as SAMPLE DATE) |

Both seller and buyer remain participants on that event. Buyer capabilities and rentals were **not** mutated (0 caps, 0 rental items).

---

## Super Admin catalogue definitions inspected

Read-only inspection of tenant `11111111-1111-4111-8111-111111111111`. **No global definitions created or modified.**

### Business capabilities
| Key | Label | Global `is_active` |
|-----|-------|--------------------|
| `SERVICE_PROVIDER` | Service Provider | **true** |
| `RENTAL_PROVIDER` | Rental Provider | **true** |

### Rental categories (globally active)
20 active `offering_kind = rental` rows including: `rentals-equipment`, `chairs`, `tables`, `canopies`, `tents`, `stage-platforms`, `led-screens`, **`sound-systems`**, `lighting-systems`, `generators`, `mobile-toilets`, `cooling-fans`, `air-conditioners`, `dance-floors`, `cutlery-crockery`, `thrones-vip-seating`, `backdrops`, `photo-booths`, `event-equipment`, `harmony`.

### Master resource catalogue (globally active)
| Slug | Label | Active |
|------|-------|--------|
| `microphone` | Microphone | true |
| `speaker` | Speaker | true |
| `mixer` | Mixer | true |
| `dj-controller` | DJ Controller | true |
| `keyboard` | Keyboard | true |
| `drum-set` | Drum Set | true |
| `lighting` | Lighting | true |
| `cable-kit` | Cable Kit | true |

### Selected for this lab package
| Layer | Choice | Global status |
|-------|--------|---------------|
| Capability def | `RENTAL_PROVIDER` | **active** |
| Rental category | `sound-systems` (`e74d525e-32d3-43e7-aea3-5776e9668933`) | **active** |
| Master resources | `speaker` (`eb971f38-…`), `microphone` (`67a693aa-…`) | **active** |

Effective visibility rule used: **GLOBAL ADMIN ENABLED ∩ VENDOR SELECTED ON**.

---

## Application workflow executed (APIs only)

Authenticated as seller via Supabase password grant → `POST /v1/auth/ensure-user` → vendor-owned endpoints. **No SQL writes.**

1. `PUT /v1/vendors/{seller}/business-capabilities`  
   Body: `{ "capabilityKeys": ["RENTAL_PROVIDER"] }`  
   Result: seller capabilityKeys = `[RENTAL_PROVIDER]`

2. `PUT /v1/vendors/{seller}/offering-categories`  
   Body: `{ "categoryIds": ["e74d525e-32d3-43e7-aea3-5776e9668933"] }`  
   Result: vendor selection = `rental:sound-systems`

3. `POST /v1/vendors/{seller}/rental-packages`  
   Body used existing `categorySlug: sound-systems` + components from master resource IDs.  
   Result: one package created (below).

---

## Seller capability assignment

| Field | Value |
|-------|-------|
| Vendor | `prospersimon159@gmail.com` / `ddaf7c26-…` |
| Assignments | **`RENTAL_PROVIDER` only** |
| Other vendors’ caps | Unchanged (still none) |

## Vendor selection state

| Field | Value |
|-------|-------|
| Selected categories | **`sound-systems`** (rental) |
| Service category selections | None (seller had none before; not invented) |

## Rental package created

| Field | Value |
|-------|-------|
| Package ID | `66b92016-bc7e-4e49-92e3-13d376df8f5f` |
| Name | Lab Sound System Package |
| Catalogue category | `sound-systems` |
| `is_package` | true |
| `active` | true |
| Available qty | 1 |
| Components | `speaker` ×2, `microphone` ×2 |
| Seller package count | **1** |
| Global `rental_catalog_items` count | **1** |

Confirmation: **exactly one** package was created; no second package or inventory SKU added.

---

## Marketplace discovery evidence

| Endpoint | Result |
|----------|--------|
| `GET /v1/rentals/catalog` (`X-Tenant-Id`) | **1** item — `66b92016-…` / Lab Sound System Package / vendor `ddaf7c26-…` / active / availableQuantity 1 |
| `GET /v1/vendors` | Still returns **5** active vendors (seller remains listed) |
| Seller `GET …/rental-packages` | **1** item matching discovery ID |

Canonical rental discovery for bookings remains `GET /v1/rentals/catalog` (unified marketplace Rentals tab source).

---

## Existing vendor data preserved

| Check | Result |
|-------|--------|
| Seller services CATERING / DJ / PHOTOGRAPHY | **Intact** (same 3 active rows) |
| Buyer caps / rentals | **Untouched** (0 / 0) |
| Other vendors’ capabilities / packages | **Untouched** |
| Global capability / category / resource defs | **Unmodified** |
| Event participants on `eecb69c1-…` | Still seller + buyer only |
| No account creation | Confirmed |
| No SQL bypass inserts for catalogue/package | Confirmed — Nest APIs only |

---

## Explicitly not claimed

- Two-vendor rental booking E2E  
- Seller lifecycle transitions on a live booking  
- CRM/SSE live delivery  
- Flutter UI refresh verification  
- Organizer regression against this new SKU  

Those remain the **next separate verification step**.

---

## Completion marker

`OPTION_1_RENTAL_LAB_PREPARATION_COMPLETE`
