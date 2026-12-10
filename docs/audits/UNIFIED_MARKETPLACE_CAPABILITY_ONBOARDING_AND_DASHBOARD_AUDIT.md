# UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_AND_DASHBOARD_AUDIT

**Date:** 2026-11-26  
**Branch / HEAD:** `rv_code` @ `9118e90`  
**Mode:** Read-only investigation  
**Screenshot message:**  
`My Services & Rentals — Select Service Provider and/or Rental Provider during onboarding (or ask support to assign capabilities).`

**Account inspected (screenshot / active Flutter session):**  
`akwajadaniel875@gmail.com`  
- User ID: `eb061885-7854-41db-b390-3a2b62eaeef5`  
- Vendor ID: `79f4d451-98be-4f81-83c1-6c1732862ace`  
- Vendor created: `2026-07-28`  
- `users.onboarding_complete`: `true`

**Not done:** No capability assignment, account mutation, dashboard code change, migration, booking, inventory write, staging/prod change, commit/push/deploy.

---

## Executive root cause

The empty **My Services & Rentals** screen is **not** a broken dashboard router and **not** buyer-marketplace suppression.

It is a **seller-offerings UI gate** on canonical capability rows:

1. `VendorMyOfferingsScreen` loads `GET /v1/vendors/:id/offerings-config`.
2. It shows service/rental authoring **only if** `capabilityKeys` contains `SERVICE_PROVIDER` and/or `RENTAL_PROVIDER`.
3. For `akwajadaniel875`, canonical assignments are **empty** → both gates false → the exact onboarding/support copy is shown.
4. Vendor shell navigation and buyer marketplace entry points **do not** depend on those keys, so buyer access remains available.

**Primary cause:** missing rows in `vendor_business_capability_assignments` for this vendor (and most lab vendors), combined with a dead-end empty state that does not route the user into the existing post-onboarding Business Type editor.

**Contributing cause:** onboarding `putCapabilities` is best-effort and **swallows errors**, so a completed vendor profile can exist with zero capability assignments.

---

## Investigation answers (1–7)

### 1. Onboarding flow — where Service / Rental Provider is selected

| Step | Location | Behaviour |
|------|----------|-----------|
| Business type chips | `mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart` | Step 2 requires ≥1 of `SERVICE_PROVIDER` / `RENTAL_PROVIDER`; category chips required per selected capability |
| Persist profile | same `_finish()` | Saves workspace vendor profile (legacy fields / services offered) via `vendorProfileRepositoryProvider` |
| Persist capabilities | `_finish()` after profile save | `VendorOfferingsApi.putCapabilities` + `putCategories` |

Relevant finish path (errors swallowed):

```455:470:mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart
      try {
        final session = ref.read(authSessionProvider);
        if (session != null) {
          final vendorId = await ref.read(identityApiProvider).resolveVendorId(session);
          if (vendorId != null && vendorId.isNotEmpty) {
            final offerings = VendorOfferingsApi(createOwambeHttpClient());
            await offerings.putCapabilities(vendorId, _capabilityKeys.toList());
            await offerings.putCategories(vendorId, [
              ..._serviceCategoryIds,
              ..._rentalCategoryIds,
            ]);
          }
        }
      } catch (_) {
        // Capability assignment is additive; profile save already succeeded.
      }
```

**Implication:** profile/onboarding can complete while capability persistence silently fails or never runs (e.g. vendors created before this path existed — this vendor dates to **2026-07-28**).

---

### 2. Persistence to canonical vendor capability records

| Layer | Store / API |
|-------|-------------|
| Canonical assignments | `vendor_business_capability_assignments` (`tenant_id`, `vendor_id`, `capability_key`) |
| Category selections | `vendor_offering_category_selections` |
| Super Admin definitions | `tenant_vendor_business_capabilities` (`SERVICE_PROVIDER`, `RENTAL_PROVIDER`) |
| Write API | `PUT /v1/vendors/:vendorId/business-capabilities` → `VendorOfferingsService.putCapabilities` |
| Read API | `GET /v1/vendors/:vendorId/offerings-config` → `{ capabilityKeys, categories }` |

`putCapabilities` replaces all assignment rows for the vendor (DELETE then INSERT). It does **not** remove buyer identity, marketplace participation, or vendor row.

---

### 3. How Flutter retrieves and interprets capabilities

| Consumer | Source | Interpretation |
|----------|--------|----------------|
| `VendorMyOfferingsScreen` | `getConfig` → `capabilityKeys` | `_service` / `_rental` booleans gate entire seller authoring UI |
| `VendorBusinessOfferingsEditor` | same `getConfig` | Draft/persist Business Type + categories (post-onboarding) |
| Marketplace buyer screens | catalog / bookings APIs | **Do not** require the viewer’s seller capability keys |

Empty-state gate (exact screenshot copy):

```167:171:mobile/lib/features/vendor/screens/vendor_my_offerings_screen.dart
                    if (!_service && !_rental)
                      const Text(
                        'Select Service Provider and/or Rental Provider during onboarding (or ask support to assign capabilities).',
                        style: TextStyle(color: Colors.white70),
                      ),
```

There is **no** CTA on this screen to open Edit Profile / Business Type editor.

---

### 4. Dashboard and navigation decisioning

| Surface | Capability-gated? | Evidence |
|---------|-------------------|----------|
| Vendor shell tabs (`EosRoleDestinations.vendor`) | **No** | Static: Dashboard, Events, Catalog, Orders, Wallet, Payouts, Analytics |
| Vendor home entry to vendor shell | Onboarding **step** only (`onboardingStep != complete` → redirect) | `vendor_home_screen.dart` — not capability keys |
| Top-bar “My Services & Rentals” | Always shown | `context.push('/vendor/offerings')` |
| Top-bar “Marketplace” | Always shown | `context.push('/vendors?vendorBuyer=1')` |
| Dashboard tiles | Always shown | Offerings + Marketplace tiles in `vendor_dashboard_screen.dart` |

**Conclusion:** missing capabilities do **not** re-route the vendor away from the dashboard or hide buyer marketplace navigation. They only empty the offerings authoring content.

---

### 5. Missing capability → empty seller screen?

**Yes — for My Services & Rentals only.**

- Empty `capabilityKeys` → no “My Services” / “My Rental Packages” sections → onboarding/support message.
- This is intentional gating in current code, not a crash or auth failure.
- It is **incorrect UX** relative to intended architecture for existing users: the message implies onboarding/support is the only path, while a post-create editor already exists elsewhere.

---

### 6. Buyer marketplace independent of seller capabilities?

**Yes.**

| Evidence | Result |
|----------|--------|
| Top-bar / dashboard Marketplace → `/vendors?vendorBuyer=1` | Not capability-gated |
| Read-only as `akwajadaniel875`: `GET /v1/rentals/catalog` | **HTTP 200**, `CATALOG_ITEMS=1` |
| Architecture | One vendor identity; seller capabilities additive; buyer mode uses `vendorBuyer=1` |

Enabling (or lacking) `SERVICE_PROVIDER` / `RENTAL_PROVIDER` does not remove buyer marketplace functionality in current code.

---

### 7. Can existing users enable capabilities after account creation?

**Yes, via intended app flow — but poorly discoverable from the empty offerings screen.**

| Path | File | Behaviour |
|------|------|-----------|
| Edit Vendor Profile → Business Type & Offerings | `vendor_profile_edit_sheet.dart` embeds `VendorBusinessOfferingsEditor` | User selects capabilities + categories; `saveChanges()` calls `putCapabilities` + `putCategories` |
| Onboarding re-run | Only if `onboardingStep != complete` | This account is already complete → not redirected to onboarding |
| Support / admin assign | Message text mentions support; Super Admin can patch capability **definitions**; vendor assignment is via vendor-owned PUT (or operator using that API) | Not auto-run from empty offerings screen |

So the intended correction for this user is: **Edit Profile → save Business Type**, not re-onboarding. The empty offerings copy currently steers them incorrectly.

---

## Current account capability state (read-only)

### Screenshot account — `akwajadaniel875@gmail.com`

| Field | Value |
|-------|-------|
| Vendor | `79f4d451-98be-4f81-83c1-6c1732862ace` / `akwajadaniel875` |
| DB `vendor_business_capability_assignments` | **[]** |
| DB category selections | **[]** |
| API `GET .../offerings-config` | `{"capabilityKeys":[],"categories":[]}` HTTP 200 |
| Buyer catalog access | HTTP 200 (1 lab package visible) |

### Lab contrast

| Account | Vendor | capabilityKeys |
|---------|--------|----------------|
| `prospersimon159@gmail.com` | `ddaf7c26-…` | `["RENTAL_PROVIDER"]` + `sound-systems` (Option 1 lab prep) |
| `invify638@gmail.com` | `f277e734-…` | `[]` (buyer lab; no seller caps — expected for buyer-only selling posture) |
| Entire local DB | 5 vendors | **Only 1** vendor has any capability row; **0** `SERVICE_PROVIDER` assignments |

---

## Expected behaviour (architecture)

1. One unified user/vendor identity.
2. `SERVICE_PROVIDER` and `RENTAL_PROVIDER` independent and combinable.
3. Missing seller capabilities → cannot author seller offerings for that capability; **must not** strip buyer marketplace.
4. Existing users must be able to enable capabilities after creation through in-app Business Type save.
5. Empty offerings UI should point to that enablement path (or embed it), not only “onboarding / ask support”.

Current code matches (1)–(3) for routing/buyer access. It fails (4)–(5) on **discoverability** and fails data completeness for pre-capability / silent-fail vendors such as `akwajadaniel875`.

---

## Relevant files

| File | Role |
|------|------|
| `mobile/lib/features/vendor/screens/vendor_my_offerings_screen.dart` | Empty-state copy; capability gate |
| `mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart` | Selection + silent `putCapabilities` |
| `mobile/lib/features/vendor/widgets/vendor_business_offerings_editor.dart` | Post-onboarding enable/save |
| `mobile/lib/features/vendor/screens/vendor_profile_edit_sheet.dart` | Hosts offerings editor |
| `mobile/lib/features/vendor/vendor_home_screen.dart` | Shell nav; marketplace + offerings icons |
| `mobile/lib/features/vendor/screens/vendor_dashboard_screen.dart` | Dashboard tiles |
| `mobile/lib/core/api/vendor_offerings_api.dart` | Client API |
| `services/api/src/modules/vendor-operations/vendor-offerings.service.ts` | Canonical read/write |
| `services/api/src/modules/vendor-operations/vendor-operations.controller.ts` | `offerings-config`, `business-capabilities` |
| `services/api/src/modules/event-config/vendor-taxonomy.util.ts` | Allowed keys |
| Prior related analysis | `docs/VENDOR_LEGACY_SERVICE_SELECTION_COMPATIBILITY_REVIEW.md` |

---

## Recommended correction (do not implement in this audit)

1. **UX (highest leverage):** On `VendorMyOfferingsScreen` empty state, replace “onboarding / ask support” with a primary CTA → Edit Profile Business Type (`showVendorProfileEditor` / offerings editor), and optionally embed `VendorBusinessOfferingsEditor` when `capabilityKeys` is empty.
2. **Onboarding reliability:** Do not swallow `putCapabilities` / `putCategories` failures after profile save; surface error and block “complete” or offer retry so assignments cannot silently stay empty.
3. **Existing-user recovery (product, not silent SQL):** Prefer guided in-app enablement over auto-assigning capabilities from legacy labels (consistent with prior compatibility review). Support-assisted `PUT business-capabilities` remains valid for lab/ops after explicit authorization.
4. **Do not** gate buyer marketplace or vendor shell tabs on seller capability keys (current independence is correct — preserve it).
5. **Do not** treat this empty offerings screen as evidence that buyer marketplace is broken for `akwajadaniel875`.

---

## Exact commands / evidence (read-only)

```powershell
# DB: screenshot account caps empty; lab-wide only prospersimon has RENTAL_PROVIDER
# API:
GET /v1/vendors/79f4d451-98be-4f81-83c1-6c1732862ace/offerings-config
→ {"capabilityKeys":[],"categories":[]}

GET /v1/rentals/catalog  (as akwajadaniel875)
→ HTTP 200, items=1

GET /v1/vendors/ddaf7c26-…/offerings-config  (prospersimon)
→ {"capabilityKeys":["RENTAL_PROVIDER"],"categories":[sound-systems]}
```

---

## Stop

Audit complete. No code, capability, or account changes performed.

**Marker:** `UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_AND_DASHBOARD_AUDIT`
