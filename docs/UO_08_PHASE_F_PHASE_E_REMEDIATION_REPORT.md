# UO-08 Phase F — Phase E Remediation Driver Report

**D5 + LG5 + workspace authorization + full Flutter verification**

| | |
|---|---|
| Branch / HEAD | `rv_code` @ `9118e90` (unchanged; nothing committed, stashed, reset, cherry-picked, switched or worktree-created) |
| Database used for mutations | `uo08_scratch` only (local Docker `owanbe-postgres`, port 5436) |
| Existing `owanbe` DB | Not mutated (fingerprints before == after, §8) |
| Protected Supabase | Never contacted (guard counter 0; no Supabase env in the launcher) |
| UO-08 live status | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged). Nothing here is a live PASS. |
| Prior reports | `docs/UO_08_PHASE_C/D/E_*` and the Phase B addendum untouched. |

## 0. Summary

| Item | Result |
|---|---|
| D5 `PATCH /me/vendor-services/:id` authorizes before any write | Implemented; 10 scratch-DB checks + jest, all PASS |
| LG5 `completeOnboarding(workspace)` is one transaction | Implemented; 12 fault-injection runs (each with retry), 3 idempotency and 4 concurrency checks, all PASS |
| Organizer / vendor profile PUT/PATCH gated by workspace role | Implemented; 9 authorization checks, all PASS |
| Backend jest | 30 suites / 273 tests pass; `tsc --noEmit` exit 0 |
| Phase F scratch-DB driver | 38 PASS / 0 FAIL / 0 inconclusive |
| Phase E driver re-run, unmodified | 21 PASS / 1 OBSERVED / 0 confirmed defects (E-OW3-4, E-LG5-1, E-LG5-3 flipped from CONFIRMED_DEFECT to PASS) |
| Flutter full suite | **281 pass / 5 fail** |
| Flutter analyzer | 439 issues: 0 errors, 112 warnings, 327 infos. One finding exists only in the working tree, in a UO-modified file (§6). |
| The 5 Flutter failures | All five fail identically on an exported copy of HEAD. None are caused by Phase F. Four look like stale expectations or test setup; one (2 tests) has an unproven cause (§5, §7). I did not edit them. |

## Authorization and constraints honored

- No staging/production migrations, deploys, emails or payments. No passwords, JWTs or tokens printed (secret scan in §8).
- No tests deleted, skipped, weakened or rewritten to obtain a pass. Two existing jest fixtures were extended, with assertions unchanged (disclosed in §4).
- No analyzer rule was suppressed.
- Architecture-freeze rule (Phases 14–18): no frozen-phase code was touched. `vendor-services.service.ts#patchOwnedService` was read only.

---

## 1. D5 — `PATCH /me/vendor-services/:id`

### Defect (from Phase E)
`VendorProfileService.patchOwnService` called `ensureRow(...)` first. A user with no vendor role therefore got a `vendor_profiles` row (and tenant-scoped side effects) created before ownership was checked.

### Change
`services/api/src/modules/identity/vendor-profile.service.ts`

1. `patchOwnService` first calls `assertWorkspaceRole(pool, userId, 'vendor', 'managing vendor services')`. This is a read-only `user_roles` ⨝ `roles` lookup. A user without `vendor` or `vendor_pending` gets **403 `VENDOR_WORKSPACE_REQUIRED`**.
2. The `vendors.id` is resolved read-only, from `loadRow(...).vendor_id` and otherwise `SELECT id FROM vendors WHERE tenant_id=$1 AND owner_user_id=$2 LIMIT 1`. **`ensureRow` is no longer called.** If there is no vendor or no `vendorServices` section → **404 `VENDOR_NOT_FOUND`** with no writes.
3. The existing `vendor-services.service.ts#patchOwnedService` already scopes by tenant and vendor through `getById`. It is reused unchanged, so a service owned by another vendor, or in another tenant, is rejected there.

New file `services/api/src/modules/identity/workspace-role-gate.ts` holds the shared gate (`userHasWorkspaceRole`, `assertWorkspaceRole`) with consistent codes `ATTENDEE_WORKSPACE_REQUIRED`, `ORGANIZER_WORKSPACE_REQUIRED`, `VENDOR_WORKSPACE_REQUIRED`.

### Behavior changes to be aware of
- A non-vendor now gets 403 (previously: a profile row was created, then 404).
- A legacy vendor with a role but no `vendor_profiles` row can still patch its own service. The patch no longer creates or links a profile row as a side effect.

### Evidence
- Jest: `services/api/test/uo08-phase-f-regressions.spec.ts` (D5 cases: non-vendor 403 and no `ensureRow`/INSERT; cross-user; authorized update; vendor without `vendorServices`).
- Scratch DB (driver group "D5 vendor-service PATCH authorization"). Every rejected case compares a full footprint (roles, profiles, vendors, user row) before and after, and the cases also check a DML log. Results are in the per-test table (§4.3). Required tests map as follows:

| Required test | Driver id |
|---|---|
| Non-vendor cannot create a profile | F-D5-1 (no roles), F-D5-1b (attendee-only / organizer-only) |
| Cross-user modification rejected | F-D5-2 |
| Cross-tenant modification rejected | F-D5-3 (vendor v. vendor), F-D5-3b (role-less user) |
| Authorized vendor can update own service | F-D5-4 (and legacy vendor without profile row F-D5-4b) |
| Every rejected request leaves the DB unchanged | footprint equality in each case, plus F-D5-6 (12 rejected requests, exact trigger log, zero DML) |

**Limit:** the cross-tenant case is a tenant-2 vendor versus a tenant-1 vendor. Other tenant topologies were not tested.

---

## 2. LG5 — `completeOnboarding(workspace)` as one transaction

### Defect (from Phase E)
Role assignment, business/workspace creation, profile creation and the final completion update ran on separate pool connections or autocommit. A failure partway left a role without a completed profile (partial state), and concurrent requests could interleave.

### Change
`services/api/src/modules/users/auth-signup.service.ts`

- `completeOnboarding` takes one `PoolClient` and runs `BEGIN` → `lockUserWorkspaceWrites` → the workspace write path → `COMMIT`. On any error it runs `ROLLBACK` (a failed ROLLBACK is swallowed so the original error is surfaced), rethrows, and always releases the client.
- `markWorkspaceOnboardingComplete(client, …)` now performs the role insert, the organizer/vendor business ensure, the attendee/organizer/vendor profile upserts and the completion update **all on the transaction client**. The legacy path (no workspace) runs its two `UPDATE users` statements on the same client.
- `workspace.service.ts`: `lockUserWorkspaceWrites(client, userId)` takes `pg_advisory_xact_lock(hashtext('owanbe:workspace:<userId>'))`. `activateWorkspace` takes the same lock after `BEGIN`, so activate and complete for one user serialize. `ensureOrganizerBusinessRow` and `ensureVendorBusinessRow` changed from private to public so they can run on the caller's client.
- External effects (`rolesService.invalidate`, role reload, Supabase `syncUserAppMetadata`) run **after COMMIT**, so a rollback cannot leave external state ahead of the DB.

### Evidence
- Jest (`uo08-phase-f-regressions.spec.ts`): fault injection at the role, business, profile and final-update stages for each workspace, with ROLLBACK asserted and no COMMIT. Retry after failure succeeds. Statement order is BEGIN, LOCK, writes, COMMIT. Post-commit sync is asserted to run after COMMIT. A failed ROLLBACK still surfaces the original error.
- Scratch DB: real Postgres `RAISE EXCEPTION` triggers installed per stage (R1–R3 role, B1–B2 business, P1–P3 profile, F1–F3 final update, F4 legacy users update). Each case checks the HTTP failure, a footprint identical to before, no role/profile mismatch, and a successful retry. Then idempotency (I1–I3: repeated completion is a no-op) and concurrency (C1–C3: 8 concurrent completions per workspace; C4: 4 activations plus 4 completions) with duplicate counts of zero. Triggers were removed after each case (0 leftover).

**Limits:** the DML-log triggers roll back with the transaction, so they cannot show attempted writes inside rolled-back transactions. Footprint comparison is the evidence for those cases. I did not run the concurrency cases with the advisory lock removed, so I have **not** demonstrated that the lock is necessary, only that the final behavior has no duplicates.

---

## 3. Organizer and vendor profile authorization

| Endpoint | Change |
|---|---|
| `PUT`/`PATCH /me/organizer-profile` | `OrganizerProfileService.assertOrganizerWorkspace` runs at the start of both controller handlers, and again in `upsertProfile` before `ensureRow`; `IdentityService.upsertOrganizerProfile` calls `assertWorkspaceRole` before `pool.connect()`. Missing role → 403 `ORGANIZER_WORKSPACE_REQUIRED`. |
| `PUT`/`PATCH /me/vendor-profile` | `VendorProfileService.assertVendorWorkspace` before `ensureRow`. Missing role → 403 `VENDOR_WORKSPACE_REQUIRED`. `vendor_pending` counts as vendor. |
| `PUT`/`PATCH /me/attendee-profile` | Unchanged. It already enforced the `client` role with `ATTENDEE_WORKSPACE_REQUIRED`. It was not refactored onto the shared helper. |

Properties:
- **No role is granted as a side effect.** Roles are granted only by `POST /me/roles/activate`, signup and `POST /auth/complete-onboarding`.
- **Legitimate onboarding preserved.** F-AZ-4..7 show that activated organizers/vendors, `vendor_pending` holders and fresh users going through `complete-onboarding` can still write profiles. The Flutter tests (§5) cover organizer onboarding and activation against a faked API; I did not widget-test the vendor onboarding screen.
- **Zero writes on rejection.** Checked by footprint and DML log in the scratch DB, and by absence of INSERT/UPDATE in the jest query log.
- **Behavior change:** a deep-linked or legacy user who has no role now receives a readable 403 instead of silently getting a profile row. I did not enumerate production users that might be affected (no live access).

---

## 4. Backend test results

### 4.1 Jest and TypeScript

- `npx jest` (full NestJS suite): **30 suites, 273 tests, all pass.**
- `npx tsc --noEmit`: exit 0.
- New: `uo08-phase-f-regressions.spec.ts` with 36 tests.
- Existing specs adjusted, assertions unchanged:
  - `universal-profile-identity.spec.ts` — the fixture gained a `connect()` client that records into `queries`, and stubs for the three workspace methods, because `completeOnboarding` now uses a connection.
  - `uo08-phase-d-regressions.spec.ts` — the D1 fixture returns `[{code:'organizer'}]` for the new `FROM user_roles` gate query.
  Seven tests failed before these fixture updates, because the fixtures modelled the old call path. I treated this as a legitimate consequence of the approved design, not a weakening, but a reviewer should look at those two diffs.

### 4.2 Phase E driver re-run (unmodified script)

21 PASS, 1 OBSERVED, 0 defects, 12 throttle retries. The three defects it confirmed in Phase E now pass:

| Phase E id | Phase E | Now |
|---|---|---|
| E-OW3-4 | CONFIRMED_DEFECT (non-vendor PATCH creates a profile) | PASS |
| E-LG5-1 | CONFIRMED_DEFECT (partial state after failure) | PASS |
| E-LG5-3 | CONFIRMED_DEFECT (retry after failure) | PASS (vendor `not_activated` after failure; retry HTTP 201; then `active`) |

Its global integrity query reports `role_without_profile=1` and `profile_without_role=1`. Both come from deliberate Phase F fixtures that remain in the scratch DB, not from any API write: `uo08f-v3-…` (legacy vendor role with no profile row, created to test the legacy path) and `uo08f-ap-…` (a `vendor_pending` user with a profile row, which the `r.code='vendor'` query does not count as a vendor role).

### 4.3 Phase F scratch-DB driver — 38 PASS, 0 FAIL, 0 inconclusive

Integrity at end: duplicate attendee/organizer/vendor profiles 0, duplicate roles 0, duplicate vendors/organizers 0, LG5 role-without-profile 0, profile-without-role 0, leftover fault triggers 0. Throttle: 0 retries, 0 exhausted (the driver is paced to stay under the shared per-tenant rate limit). Supabase guard counter: 0.

Per-test evidence follows.

#### D5 vendor-service PATCH authorization

##### F-D5-0 - Fixtures: V1 (2 services) and V2 (2 services) in tenant 1, T2V (1 service) in tenant 2, V3 legacy vendor without profile row

- **Status:** `PASS`
- **Expected:** every vendor owns >=1 service; ids disjoint; tenant of T2V differs
- **Actual:** services V1=2 V2=2 V3=1 T2V=1; T2V service tenant=22222222-2222-4222-8222-222222222222
- **DB evidence:** V3 vendor_profiles rows=0

##### F-D5-1 - TEST 1: a user with NO roles cannot create a vendor profile (or anything else) through PATCH /me/vendor-services/:id

- **Status:** `PASS`
- **Expected:** 403 VENDOR_WORKSPACE_REQUIRED; footprint identical; DML log delta none
- **Actual:** PATCH 403 VENDOR_WORKSPACE_REQUIRED; vendor_profiles rows 0->0; roles []->[]; DML delta=none
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-nv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-nv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"VENDOR_WORKSPACE_REQUIRED","message":"Activate the Vendor workspace before managing vendor services","request_id":"431e4fb5-5ae9-421d-9f19-5d39c5d3f788"}`

##### F-D5-1b - TEST 1 (variants): attendee-only and organizer-only users are rejected with zero side effects, no role granted

- **Status:** `PASS`
- **Expected:** 403 for both; footprints identical; DML delta none
- **Actual:** attendee-only 403 VENDOR_WORKSPACE_REQUIRED; organizer-only 403 VENDOR_WORKSPACE_REQUIRED; DML none/none
- **DB evidence:** attendee-only after={"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-clv-4ef96e","last_active_workspace":"client","onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} organizer-only after={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-orv-4ef96e","last_active_workspace":"organizer","onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}

##### F-D5-2 - TEST 2: a vendor (V2) cannot modify another user's (V1) service; V1's rows unchanged; V2 footprint unchanged

- **Status:** `PASS`
- **Expected:** 404 (existence not disclosed); V1 services identical; DML delta none
- **Actual:** status PATCH 404 VENDOR_SERVICE_NOT_FOUND; capabilities PATCH 404 VENDOR_SERVICE_NOT_FOUND; V1 rows unchanged=true; DML none/none
- **DB evidence:** V2 footprint unchanged=true
- **API response:** `{"code":"VENDOR_SERVICE_NOT_FOUND","message":"Vendor service not found","request_id":"70e0c46f-42a2-4024-8d6d-6634b1155ffb"}`

##### F-D5-3 - TEST 3: tenant boundary - tenant-1 vendor cannot modify a tenant-2 service and vice versa; both rows unchanged

- **Status:** `PASS`
- **Expected:** 404/403 both directions; rows identical; DML delta none
- **Actual:** V1->T2 service 404 VENDOR_SERVICE_NOT_FOUND; T2V->V1 service 404 VENDOR_SERVICE_NOT_FOUND; rows unchanged=true; DML none/none
- **DB evidence:** service tenants: 22222222-2222-4222-8222-222222222222 vs 11111111-1111-4111-8111-111111111111

##### F-D5-3b - Cross-tenant NON-vendor: a tenant-2 user without any role cannot touch a tenant-1 service or create a profile

- **Status:** `PASS`
- **Expected:** 403; zero side effects
- **Actual:** unknown id as vendor 404 VENDOR_SERVICE_NOT_FOUND; DML none
- **API response:** `{"code":"VENDOR_SERVICE_NOT_FOUND","message":"Vendor service not found","request_id":"1bba2ad0-556f-45a9-808b-80ded073d8d1"}`

##### F-D5-4 - TEST 4: an authorized vendor can update their OWN service (status + capabilities); the only DML is on vendor_services (no profile/role/business writes)

- **Status:** `PASS`
- **Expected:** 200; row updated; DML = vendor_services UPDATE only
- **Actual:** PATCH 200; status=inactive; reactivate 200; DML delta=vendor_services:UPDATEx1
- **DB evidence:** V1 footprint unchanged=true
- **API response:** `{"id":"8a7a3e13-0727-486d-920e-44234b127b34","tenantId":"11111111-1111-4111-8111-111111111111","vendorId":"6c2198b6-499a-4b6a-afc6-70381ad25e0e","serviceKey":"jollof_rice","serviceName":"Jollof Rice","serviceCode":"VS-000001","description":null,"status":"inactive","basePayoutMinor":null,"currency":"`

##### F-D5-4b - Legacy vendor (role + business + services, NO vendor_profiles row) can still update their own service and no vendor_profiles row is created as a side effect

- **Status:** `PASS`
- **Expected:** 200; vendor_profiles rows stay 0
- **Actual:** PATCH 200; vendor_profiles rows=0; DML=vendor_services:UPDATEx1
- **API response:** `{"id":"527b33df-7cdd-41b6-a601-15f7ec8b320a","tenantId":"11111111-1111-4111-8111-111111111111","vendorId":"a4a1024e-b94d-41a6-b0b9-640ff915ba97","serviceKey":"cake_baking","serviceName":"Cake Baking","serviceCode":"VS-000005","description":null,"status":"inactive","basePayoutMinor":null,"currency":"`

##### F-D5-5 - Random/unknown service id by an authorized vendor: 404, zero DML

- **Status:** `PASS`
- **Expected:** 404; DML none
- **Actual:** PATCH 404 VENDOR_SERVICE_NOT_FOUND; DML none
- **API response:** `{"code":"VENDOR_SERVICE_NOT_FOUND","message":"Vendor service not found","request_id":"ad7e757f-7458-43de-82fd-610cdca9aa91"}`

##### F-D5-6 - TEST 5: every rejected request left the database unchanged (aggregate: 12 rejected requests across all D5 cases, exact trigger log)

- **Status:** `PASS`
- **Expected:** DML delta none across the batch
- **Actual:** statuses 403,403,403,403,404,404,404,404; unauthenticated 401,401; DML delta=none
- **DB evidence:** trigger log on users,user_roles,*_profiles,vendors,organizers,vendor_services

#### Organizer / vendor PUT-PATCH authorization

##### F-AZ-1 - User with NO roles: every organizer-profile PUT/PATCH variant -> 403 ORGANIZER_WORKSPACE_REQUIRED; no organizers / organizer_profiles row, no role granted, zero DML

- **Status:** `PASS`
- **Expected:** 403 x6 with the same code; footprint identical; DML none
- **Actual:** PUT:403; PUT workspace fields:403; PUT empty body:403; PATCH onboarding fields:403; PATCH workspace fields:403; PATCH empty body:403
- **DB evidence:** A0 footprint after all = {"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-a0-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}

##### F-AZ-2 - User with NO roles: every vendor-profile PUT/PATCH variant -> 403 VENDOR_WORKSPACE_REQUIRED; no vendor_profiles / vendors / vendor_services row, no role granted, zero DML

- **Status:** `PASS`
- **Expected:** 403 x5 with the same code; footprint identical; DML none
- **Actual:** PUT:403; PUT services:403; PUT empty body:403; PATCH:403; PATCH empty body:403
- **DB evidence:** A0 footprint after all = {"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-a0-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}

##### F-AZ-3 - Wrong-workspace users are rejected too: attendee-only -> organizer & vendor profile writes; vendor-only -> organizer; organizer-only -> vendor. Nothing written, no role granted

- **Status:** `PASS`
- **Expected:** 403 for every pairing; footprints identical; DML none
- **Actual:** A1 PUT organizer-profile:403 ORGANIZER_WORKSPACE_REQUIRED; A1 PATCH vendor-profile:403 VENDOR_WORKSPACE_REQUIRED; AVO PUT organizer-profile:403 ORGANIZER_WORKSPACE_REQUIRED; AVO PATCH organizer-profile:403 ORGANIZER_WORKSPACE_REQUIRED; AOV PUT vendor-profile:403 VENDOR_WORKSPACE_REQUIRED; AOV PATCH vendor-profile:403 VENDOR_WORKSPACE_REQUIRED
- **DB evidence:** roles A1=client AVO=vendor AOV=organizer

##### F-AZ-4 - AUTHORIZED organizer (activated) can PUT and PATCH their organizer profile (workspace + onboarding fields); values persist

- **Status:** `PASS`
- **Expected:** 200/200; persisted
- **Actual:** PUT 200; PATCH 200; GET 200; row={"city":"Abuja","display_name":"AO Events"}
- **API response:** `{"userId":"bfcdd542-2625-41f7-bbb8-0538f59600bc","organizerId":"f1e5c7c9-a21d-44b7-8329-d2102497b3ae","organizerName":"AO Events","businessName":"AO Events Ltd","businessType":null,"yearsOfExperience":null,"bio":null,"supportEmail":null,"supportPhone":null,"website":null,"socialLinks":{},"businessAd`

##### F-AZ-5 - AUTHORIZED vendor (activated) can PUT and PATCH their vendor profile; values persist

- **Status:** `PASS`
- **Expected:** 200/200; persisted
- **Actual:** PUT 200; PATCH 200; row={"business_name":"AV Biz","city":"Abuja"}
- **API response:** `{"userId":"ce06b2bd-af6a-487c-8bc3-ab621e64656d","vendorId":"da94e158-bdde-4a13-bafd-8a79a4ba7abd","businessName":"AV Biz","category":"catering","subcategory":null,"yearsOfExperience":null,"bio":null,"businessDescription":null,"servicesOffered":[],"services":[],"serviceAreas":[],"portfolioImages":[]`

##### F-AZ-6 - vendor_pending role holder is treated as a vendor-workspace member: PUT vendor-profile allowed

- **Status:** `PASS`
- **Expected:** 200; row written
- **Actual:** PUT 200; vendor_profiles rows=1
- **DB evidence:** roles=vendor_pending
- **API response:** `{"userId":"4604f702-08b9-4630-9000-426e2e868969","vendorId":null,"businessName":"AP Biz","category":"","subcategory":null,"yearsOfExperience":null,"bio":null,"businessDescription":null,"servicesOffered":[],"services":[],"serviceAreas":[],"portfolioImages":[],"portfolioVideos":[],"portfolioWebsite":n`

##### F-AZ-7 - Legitimate onboarding path preserved: roles are granted ONLY through the authorized path. Fresh user: complete-onboarding(workspace=vendor) grants the role, creates business + profile; afterwards PUT/PATCH vendor-profile work

- **Status:** `PASS`
- **Expected:** 2xx; role + business + profile exist; PUT/PATCH 200
- **Actual:** complete 201; PUT 200; PATCH 200
- **DB evidence:** footprint={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-af-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}

##### F-AZ-8 - GETs stay open and read-only for role-less users: default views returned (200), zero DML

- **Status:** `PASS`
- **Expected:** 200 defaults; DML none
- **Actual:** GET 200/200/200; DML=none
- **API response:** `{"userId":"c7aa4f40-a98b-4c3a-9cdd-e29f09c0304e","vendorId":null,"businessName":"","category":"","subcategory":null,"yearsOfExperience":null,"bio":null,"businessDescription":null,"servicesOffered":[],"services":[],"serviceAreas":[],"portfolioImages":[],"portfolioVideos":[],"portfolioWebsite":null,"s`

##### F-AZ-9 - Unauthenticated organizer/vendor writes -> 401, zero DML

- **Status:** `PASS`
- **Expected:** 401 x4; DML none
- **Actual:** statuses 401,401,401,401; DML=none

#### LG5 completeOnboarding transaction

##### F-LG5-R1 - Fault at role stage, workspace=vendor (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows 0->0; vendor status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lrv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lrv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-lrv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"c8fea1e7-1dd0-4ef3-bcf4-83c3e094e760"}`

##### F-LG5-R2 - Fault at role stage, workspace=organizer (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows 0->0; organizer status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lro-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lro-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-lro-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"0d111cf7-997b-4c8b-827e-77be1f502968"}`

##### F-LG5-R3 - Fault at role stage, workspace=client (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows null->null; client status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lrc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lrc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-lrc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"5ce70565-45bd-4b21-9460-8222a0d29824"}`

##### F-LG5-B1 - Fault at business stage, workspace=vendor (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows 0->0; vendor status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lbv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lbv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-lbv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"3a59b50f-5c48-4a57-8ad4-82230feb95d4"}`

##### F-LG5-B2 - Fault at business stage, workspace=organizer (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows 0->0; organizer status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lbo-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lbo-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-lbo-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"fa4baa06-63b3-4e86-82a8-e2e7a7d1e193"}`

##### F-LG5-P1 - Fault at profile stage, workspace=vendor (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows 0->0; vendor status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lpv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lpv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-lpv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"d54d89e1-be4c-44bb-8c18-0b24583cd365"}`

##### F-LG5-P2 - Fault at profile stage, workspace=organizer (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows 0->0; organizer status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lpo-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lpo-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-lpo-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"72e9d616-89ab-4511-b7eb-da3afdc41b33"}`

##### F-LG5-P3 - Fault at profile stage, workspace=client (fresh user): HTTP 5xx, NO partial state (no role / business / profile), retry succeeds cleanly with exactly 1 of each

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to before; retry 2xx; counts 1/1/1; workspace active
- **Actual:** fault: HTTP 500; roles []->[]; profile rows 0->0; business rows null->null; client status not_activated->not_activated; retry HTTP 201 -> active
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lpc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08f-lpc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-retry={"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-lpc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"bfc9650b-b3a4-4e3c-8ef3-8d3a2a2f6036"}`

##### F-LG5-F1 - Fault at the FINAL completion UPDATE (profile -> complete), workspace=vendor, user activated first: rolled back to the exact activated state; retry completes

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to post-activation; step still in_progress; retry -> active
- **Actual:** fault: HTTP 500; step personal->personal; vendor status in_progress->in_progress; retry HTTP 201 -> step complete, active
- **DB evidence:** post-activation={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-lfv-4ef96e","last_active_workspace":"vendor","onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1} step={"activated_at":null,"s":"personal"} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-lfv-4ef96e","last_active_workspace":"vendor","onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1} step={"activated_at":null,"s":"personal"} after-retry={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-lfv-4ef96e","last_active_workspace":"vendor","onboarding_complete":f
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"4692a7c1-0a70-48f9-9837-f1db252e186b"}`

##### F-LG5-F2 - Fault at the FINAL completion UPDATE (profile -> complete), workspace=organizer, user activated first: rolled back to the exact activated state; retry completes

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to post-activation; step still in_progress; retry -> active
- **Actual:** fault: HTTP 500; step profile->profile; organizer status in_progress->in_progress; retry HTTP 201 -> step complete, active
- **DB evidence:** post-activation={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-lfo-4ef96e","last_active_workspace":"organizer","onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} step={"activated_at":null,"s":"profile"} after-fault={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-lfo-4ef96e","last_active_workspace":"organizer","onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} step={"activated_at":null,"s":"profile"} after-retry={"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-lfo-4ef96e","last_active_workspace":"organizer","onboar
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"cb60d98b-6271-48dc-af93-a2d1d78d08e3"}`

##### F-LG5-F3 - Fault at the FINAL completion UPDATE (profile -> complete), workspace=client, user activated first: rolled back to the exact activated state; retry completes

- **Status:** `PASS`
- **Expected:** 5xx; footprint identical to post-activation; step still in_progress; retry -> active
- **Actual:** fault: HTTP 500; step in_progress->in_progress; client status in_progress->in_progress; retry HTTP 201 -> step complete, active
- **DB evidence:** post-activation={"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-lfc-4ef96e","last_active_workspace":"client","onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} step={"activated_at":null,"s":"in_progress"} after-fault={"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-lfc-4ef96e","last_active_workspace":"client","onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} step={"activated_at":null,"s":"in_progress"} after-retry={"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-lfc-4ef96e","last_active_workspace":"client","onboarding_compl
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"f58a2624-e2f8-46a0-b3ae-fadee9b5fa49"}`

##### F-LG5-F4 - Fault at the final users.onboarding_complete UPDATE of the legacy (no-workspace) completion: the display_name / phone_e164 UPDATE in the same call is rolled back too; retry succeeds

- **Status:** `PASS`
- **Expected:** 5xx; users row unchanged; retry sets name, phone, onboarding_complete
- **Actual:** fault: HTTP 500; users row unchanged=true; retry HTTP 201
- **DB evidence:** before={"display_name":"uo08f-lfl-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null} after-fault={"display_name":"uo08f-lfl-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null} after-retry={"display_name":"Legacy Final Name","last_active_workspace":null,"onboarding_complete":true,"phone_e164":"+2348031112277"}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"4ff905d9-d49b-46e2-9f16-68ba1cc52595"}`

#### LG5 idempotency

##### F-LG5-I1 - complete-onboarding(workspace=vendor) x3 sequential retries: exactly 1 role, 1 business, 1 profile; activated_at and ids stable

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1; stable ids and activated_at
- **Actual:** statuses 201,201,201; roles=vendor; profile=1; business=1; snapshots identical across retries=true
- **DB evidence:** {"biz":"a28b6e3b-c54e-46e1-aec1-de2e2641c37b","f":{"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-civ-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1},"p":{"activated_at":"2026-12-03T11:25:53.147Z","onboarding_step":"complete"}}

##### F-LG5-I2 - complete-onboarding(workspace=organizer) x3 sequential retries: exactly 1 role, 1 business, 1 profile; activated_at and ids stable

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1; stable ids and activated_at
- **Actual:** statuses 201,201,201; roles=organizer; profile=1; business=1; snapshots identical across retries=true
- **DB evidence:** {"biz":"c3b5c7dc-8843-43f3-a4bb-22fe89690aab","f":{"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-cio-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0},"p":{"activated_at":"2026-12-03T11:25:53.496Z","onboarding_step":"complete"}}

##### F-LG5-I3 - complete-onboarding(workspace=client) x3 sequential retries: exactly 1 role, 1 business, 1 profile; activated_at and ids stable

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1; stable ids and activated_at
- **Actual:** statuses 201,201,201; roles=client; profile=1; business=null; snapshots identical across retries=true
- **DB evidence:** {"biz":null,"f":{"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-cic-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0},"p":{"activated_at":"2026-12-03T11:25:53.909Z","onboarding_step":"complete"}}

#### LG5 concurrency

##### F-LG5-C1 - 8 CONCURRENT complete-onboarding(workspace=vendor) requests for a fresh user: no 5xx / unique violations, exactly 1 role, 1 business, 1 profile

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1
- **Actual:** statuses 201,201,201,201,201,201,201,201; roles=vendor; profile=1; business=1; duplicate role rows=0
- **DB evidence:** {"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-ccv-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}

##### F-LG5-C2 - 8 CONCURRENT complete-onboarding(workspace=organizer) requests for a fresh user: no 5xx / unique violations, exactly 1 role, 1 business, 1 profile

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1
- **Actual:** statuses 201,201,201,201,201,201,201,201; roles=organizer; profile=1; business=1; duplicate role rows=0
- **DB evidence:** {"attendee":0,"organizer":1,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08f-cco-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}

##### F-LG5-C3 - 8 CONCURRENT complete-onboarding(workspace=client) requests for a fresh user: no 5xx / unique violations, exactly 1 role, 1 business, 1 profile

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1
- **Actual:** statuses 201,201,201,201,201,201,201,201; roles=client; profile=1; business=null; duplicate role rows=0
- **DB evidence:** {"attendee":1,"organizer":0,"organizers":0,"roles":["client"],"user":{"display_name":"uo08f-ccc-4ef96e","last_active_workspace":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}

##### F-LG5-C4 - MIXED concurrency for a fresh vendor user: 4 x POST /me/roles/activate + 4 x POST /auth/complete-onboarding at the same time: no 5xx, exactly 1 role, 1 vendor business, 1 profile

- **Status:** `PASS`
- **Expected:** all 2xx; counts 1/1/1
- **Actual:** statuses 201,201,201,201,201,201,201,201; roles=vendor; vendor_profiles=1; vendors=1
- **DB evidence:** {"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08f-cmv-4ef96e","last_active_workspace":"vendor","onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}

## 5. Flutter full-suite results

Command: `flutter test` in `mobile/` (output saved in `services/api/.uo08-local/phase-f/flutter_test_full_final.txt`). **Result: 281 passed, 5 failed.** Phase F made no changes under `mobile/lib`.

### 5.1 Tests added in Phase F (15, all pass)

`mobile/test/features/workspace_flows_phase_f_test.dart` (12) and `mobile/test/portals/attendee/attendee_profile_default_view_test.dart` (3). They use a faked `IdentityApi`, not the real HTTP client.

| Area requested | Coverage |
|---|---|
| Workspace activation | Organizer and vendor success (navigation after activation); error cases 401 / 403 / 500 / 502 each show a message, do not navigate and allow retry; double tap sends one request |
| Organizer onboarding | Happy path with navigation; 403 `ORGANIZER_WORKSPACE_REQUIRED` message; 500; 401; double tap sends one request |
| Attendee profile / default views | 3 tests on the default attendee profile view |
| Profile refresh, navigation after onboarding | Covered by the activation and onboarding navigation assertions above and by existing `join_owanbe_as_navigation_test.dart`, `universal_profile_onboarding_test.dart` and `universal_profile_routing_test.dart` (all pass) |
| Vendor onboarding | **No widget test** (see §9). I reviewed the screen's code path only. |
| HTTP 401/403/5xx handling | Tested through exceptions thrown by the faked API, **not** through the real `IdentityApi` HTTP mapping (it needs a Supabase token via `OwambeApiAuth.accessToken()`; see §9) |

Two existing test files received a lint-only change `(_, __)` → `(_, _)` (no behavior change).

### 5.2 The five failing tests

Each was run against an exported copy of HEAD (`git archive -o <file>.tar 9118e90` into a temporary directory, then `flutter test` on the five files), with no stash, checkout or worktree. The exported copy contained none of the UO-01..UO-08 uncommitted changes. All five failures reproduced with the same messages. The temporary directory was deleted afterwards. Output: `flutter_head_baseline_5.txt`.

| # | Test | Failure | Reproduces on HEAD export | My assessment |
|---|---|---|---|---|
| 1 | `attendee_flow_scaffold_test` | `NotInitializedError` from `dotenv` | Yes | Test setup does not call `dotenv.testLoad`, while the shell reads `dotenv.env`. Stale test setup. I did not verify whether production bootstrap always loads dotenv before this point. |
| 2 | `event_desktop_registry_test` | Expectation that the registry has no "Administration" section; the registry returns it | Yes | Stale expectation versus current registry code. A product owner should confirm which side is right. |
| 3 | `vendor_services_availability_null_test` (test 1) | Pending 5 s timer at test end | Yes | **Cause not fully proven.** Either a screen or provider leaves a timer pending, or the harness does not dispose it. |
| 4 | `vendor_services_availability_null_test` (test 2) | Same | Yes | Same as above. |
| 5 | `workspace_platform_test` "launcherDestination routes by workspace status" | Expects `/home`, receives `/organizer` | Yes | Stale expectation: the routing code and the test both come from the committed history (the test's introducing commit is `c239e85`) and disagree at HEAD. |

For `workspace_platform_test`: two other tests in that file were modified in the working tree earlier (UO phases) to match the new universal-profile routing. The failing test was not edited by me. It still fails identically at HEAD.

Why none are Phase F regressions: Phase F touched only API code and new Flutter tests. All five fail on HEAD with the same errors. The Flutter tests mock the API, so the API contract changes cannot reach them. I could not prove the root cause of the two `vendor_services_availability_null_test` failures, so I do not label them "stale" with the same confidence as the others.

---

## 6. Flutter analyzer results

`flutter analyze --no-pub` in `mobile/` (output: `analyze_working_tree_final.txt`; the HEAD export run is `analyze_head_export.txt`).

| Tree | Total | Errors | Warnings | Infos |
|---|---|---|---|---|
| Working tree (final) | **439** | **0** | 112 | 327 |
| HEAD export | 446 | 0 | 117 | 329 |

Warning breakdown (working tree): `unused_import` 89, `unused_field` 6, `unused_element` 5, `unused_local_variable` 5, `unnecessary_non_null_assertion` 3, `unused_element_parameter` 2, `unused_shown_name` 1, `duplicate_import` 1. Largest info rules: `deprecated_member_use` 149, `use_null_aware_elements` 76, `unnecessary_underscores` 53, `unnecessary_import` 17, `use_build_context_synchronously` 12.

Comparing findings by (severity, rule, file, message): 1 finding exists only in the working tree and 8 exist only in the HEAD export (net 446 → 439 after matching, 7 fewer).

- Only in the working tree: `use_null_aware_elements` in `lib/core/api/identity_api.dart`. This file carries uncommitted UO changes from earlier phases. Phase F did not edit it.
- Only in the HEAD export (8): 3 `deprecated_member_use` and 4 `unused_import` in `lib/features/vendor/screens/vendor_rentals_screen.dart`, and 1 `unused_import` in `lib/portals/attendee/screens/attendee_onboarding_screen.dart`. Both files carry earlier uncommitted UO edits that removed them. Phase F did not touch either file.

**Did the API contract changes introduce new findings?** No. The Phase F API changes are backend-only (status codes and codes returned by existing endpoints), and Phase F touched no `lib/` file. The new and changed Flutter test files analyze clean (the Phase F lint fix replaced 7 `unnecessary_underscores` in two untracked test files). No analyzer rule was suppressed or disabled. I have not tried to fix the 439 existing findings; that is out of scope.

---

## 7. Existing versus newly introduced failures

| Failure | Status | Evidence |
|---|---|---|
| 5 Flutter tests (§5.2) | **Existing**. They fail identically on exported HEAD. | `flutter_head_baseline_5.txt` |
| Jest: 7 failures during the LG5 refactor | **Newly introduced by Phase F, then resolved**. They were fixture mismatches (the fixtures lacked `connect()` and the role-query response). The fix extended the fixtures; assertions untouched. | §4.1 |
| Flutter analyzer findings | No new findings from Phase F. | §6 |
| Backend runtime defects D5, LG5, OW3-4 | **Existing** (confirmed in Phase E); now fixed. | §4.2 |
| Other observations (§9: O1, O3) | **Existing**, not changed. | Phase E report |

**Baseline caveat:** "existing" here means "reproduces on the exported committed HEAD `9118e90`". I did not establish how long these failures have existed in history, or whether they fail in CI. I make no claim about earlier baselines.

---

## 8. DB integrity and rollback evidence

- **`owanbe` unchanged:** the fingerprint script was run before and after Phase F; the outputs are identical (`owanbe_fingerprint_phase_f_before.txt` vs `…_after.txt`). The Phase B fingerprint formulas could only be reproduced for `user_roles`; the other hashes could not be reproduced. The Phase F comparison therefore uses its own baseline, so it proves "unchanged during Phase F", not "unchanged since Phase B".
- **`uo08_scratch` holds only intended changes:** 47 users (46 in tenant 1, 1 in tenant 2), 2 tenants, 10 roles. No fault triggers and no DML-log tables remain. The only role/profile mismatches are the two deliberate fixtures explained in §4.2.
- **Rollback evidence:** 12 fault-injection runs (§2). Each produced HTTP 5xx, no partial state (role, business and profile counts equal to those before the call), then a successful retry with exactly one role, business and profile.
- **Idempotency / concurrency:** 3 × sequential repeats and 8-way concurrent completions per workspace and a mixed activate+complete case, with no duplicates and no 5xx.
- **Protected Supabase:** guard counter 0; launcher has the Supabase service key set to `empty`; no connection attempts.
- **Secret scan:** no JWT-like strings, no passwords and no protected project reference in the Phase F artifacts. The only "service-role" hit is the launcher banner `"supabase_service_role_key":"empty"`.
- **Git:** `rv_code` @ `9118e90`; 0 stashes; 0 staged files; the pre-existing untracked and modified files were preserved. A second worktree (`.kilo/worktrees/silken-kilogram`) existed before this work and is not mine.

---

## 9. Remaining untested or unproven items

1. **Pre-fix concurrency race.** I did not reproduce a duplicate-creation race before LG5, and I did not run the concurrency cases without the advisory lock. The lock's necessity is not demonstrated.
2. **Vendor onboarding screen.** No widget test. Only code review.
3. **Real `IdentityApi` HTTP mapping** of 401/403/5xx bodies is not unit-tested; the Flutter error-handling tests use thrown exceptions from a fake.
4. **Post-COMMIT `syncUserAppMetadata` failure.** Not tested (no Supabase locally, by design).
5. **Cross-tenant D5.** Only one topology (tenant-2 vendor against tenant-1 vendor, and a tenant-2 role-less user).
6. **Deep-link and legacy users without a role** now get 403 on organizer/vendor profile writes. I did not measure how many real users this affects.
7. **Legacy records not modified or cleaned up:** vendors with a role but no profile row, and roles without a profile.
8. **Observations O1** (`GET /me/workspaces` touches `users.updated_at`) and **O3** (explicit `{}` on the explicit-save endpoint) from Phase E remain open.
9. **Five failing Flutter tests** remain failing. They need a decision from their owners (update expectations or fix the app). In particular the two `vendor_services_availability_null_test` failures need root-cause analysis.
10. **Flutter analyzer backlog** of 439 findings (112 warnings) is untouched.
11. **`jsonwebtoken` transitive dependency** limitation for the local-dev auth remains.
12. **Phase B fingerprint formulas** other than `user_roles` could not be reproduced.
13. **UO-08 live verification** remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**. Nothing in this report is a live (Supabase) result.

## Artifacts

- Code: `services/api/src/modules/identity/workspace-role-gate.ts` (new), `vendor-profile.service.ts`, `organizer-profile.service.ts`, `identity.service.ts`, `identity.controller.ts`, `services/api/src/modules/users/auth-signup.service.ts`, `workspace.service.ts`.
- Tests: `services/api/test/uo08-phase-f-regressions.spec.ts` (new), `universal-profile-identity.spec.ts` and `uo08-phase-d-regressions.spec.ts` (fixtures extended), `mobile/test/features/workspace_flows_phase_f_test.dart` and `mobile/test/portals/attendee/attendee_profile_default_view_test.dart` (new).
- Scratch evidence: `services/api/.uo08-local/phase-f/` (driver, `results.json`, `driver.out.txt`, `api.log`, fingerprints, Flutter and analyzer outputs) and `phase-f-e-rerun/`.
