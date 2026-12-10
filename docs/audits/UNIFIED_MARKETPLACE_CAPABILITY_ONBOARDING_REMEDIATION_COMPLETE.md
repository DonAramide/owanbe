# UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_REMEDIATION_COMPLETE

**Date:** 2026-11-26  
**Branch / HEAD:** `rv_code` @ `9118e90`  
**Basis:** `docs/audits/UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_AND_DASHBOARD_AUDIT.md`

## Status

**Remediation implemented (automated).**  
**Live onboarding acceptance: NOT CLAIMED** — requires a fresh user completing the actual Flutter onboarding flow under separate authorization.

No Super Admin catalogue edits, accounts, bookings, inventory, financial flows, staging/prod, commit, push, or deploy.

Unrelated working-tree changes (rentals V2V, CRM SSE, Nest modules, etc.) were left intact.

---

## What changed

| Requirement | Implementation |
|-------------|----------------|
| 1–3 Onboarding no longer swallows capability failures; clear error; verify persistence | `assignAndVerifyVendorCapabilities` PUT + `getConfig` verify; onboarding `_finish` throws into `_friendlyError` / UI `_error` and **does not** complete onboarding on failure |
| 4 Empty offerings → Edit Profile offerings editor | `VendorOfferingsCapabilityEmptyState` CTA → `showVendorProfileEditor` then reload |
| 5–6 Independent SERVICE/RENTAL; preserve both on change | `toggleVendorCapability` + full-set `capabilityKeysPayload` / PUT of entire draft set |
| 7 Buyer marketplace independent | Unchanged routes (`/vendors?vendorBuyer=1`); `canAccessVendorBuyerMarketplace` documents independence |
| 8 Automated tests | `vendor_capability_assignment_test.dart` |
| 9 Canonical architecture preserved | Still `vendor_business_capability_assignments` via existing PUT/GET APIs |

---

## Changed files (this remediation)

| File | Role |
|------|------|
| `mobile/lib/features/vendor/utils/vendor_capability_assignment.dart` | **New** — assign/verify, toggle, payload, buyer-independence helper |
| `mobile/lib/features/vendor/widgets/vendor_offerings_capability_empty_state.dart` | **New** — empty-state CTA widget |
| `mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart` | Remove silent `catch (_)`; call assign/verify; friendly capability errors |
| `mobile/lib/features/vendor/screens/vendor_my_offerings_screen.dart` | Empty state → Edit Profile; shared capability helpers |
| `mobile/lib/features/vendor/widgets/vendor_business_offerings_editor.dart` | Independent toggle + assign/verify on save |
| `mobile/test/features/vendor/vendor_capability_assignment_test.dart` | **New** — success / fail / persistence / independent / empty CTA / buyer path |
| `docs/audits/UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_REMEDIATION_COMPLETE.md` | This report |

---

## Test commands and results

```text
cd mobile
flutter test test/features/vendor/vendor_capability_assignment_test.dart --reporter compact
```

**Result:** **11 passed**, 0 failed.

Coverage in that suite:

- Successful assignment + verify both capabilities  
- Failed `putCapabilities` surfaces error (not swallowed)  
- Persistence mismatch after put throws clear error  
- Empty vendor id fails before network  
- `requireAtLeastOne` blocks empty onboarding payload  
- Adding rental to existing service PUTs full independent set  
- Independent toggle keeps the other capability  
- Buyer marketplace path allowed with empty seller caps  
- Empty-state CTA invokes enable action  

```text
cd mobile
flutter analyze lib/features/vendor/utils/vendor_capability_assignment.dart `
  lib/features/vendor/screens/vendor_my_offerings_screen.dart `
  lib/features/vendor/widgets/vendor_business_offerings_editor.dart `
  lib/features/vendor/widgets/vendor_offerings_capability_empty_state.dart `
  test/features/vendor/vendor_capability_assignment_test.dart
```

**Result:** **No issues found.**

Note: `vendor_onboarding_screen.dart` still has **pre-existing** `deprecated_member_use` infos (`DropdownButtonFormField.value`, `SwitchListTile.activeColor`) unrelated to this remediation; not fixed here.

---

## Remaining gaps

| Gap | Notes |
|-----|-------|
| Live Flutter onboarding acceptance | **Pending** — fresh user must complete real onboarding with capability selection while API is up |
| Existing empty-cap accounts (e.g. `akwajadaniel875`) | Not auto-assigned (by design). They use **Enable Service / Rental Provider** → Edit Profile save |
| Full widget test of entire onboarding wizard | Not added (heavy auth/profile deps); assign/verify helper is the testable contract |
| End-to-end API persistence against live Nest | Covered by unit fake + existing PUT/GET; live verify deferred with onboarding acceptance |

---

## Explicit non-claims

- No live onboarding PASS.  
- No capability mutation performed on lab accounts during this work.  
- Buyer marketplace behaviour unchanged aside from documenting independence.

---

## Marker

`UNIFIED_MARKETPLACE_CAPABILITY_ONBOARDING_REMEDIATION_COMPLETE`
