# UO-08 Phase E — D3 / D4 Remediation, Draft Rule and Outstanding-Test Investigation

**Verdict for UO-08: `UO_08_LIVE_VERIFICATION_BLOCKED` (unchanged).** Nothing here is live Supabase/staging identity verification. The protected Supabase project `iozdkiwcwblydsomxhxa` was not contacted and `invify3@gmail.com` was not authenticated.

- Branch/commit: `rv_code` @ `9118e90`; nothing committed, reset, stashed or switched. UO-01..07, Phase C and Phase D changes and all earlier UO-08 reports are preserved.
- Writes: `uo08_scratch` only (dropped and recreated before the final run). The existing `owanbe` DB was only read through a read-only session; its fingerprint is **identical** to the pre-Phase-C snapshot.

## Summary

| Area | Result |
|---|---|
| D3 — profile GETs strictly read-only (attendee, organizer, vendor) | **IMPLEMENTED and VERIFIED** (exact trigger-log evidence: 9 GETs → 0 DML) |
| D3 — default representation when no profile exists | **IMPLEMENTED and VERIFIED** |
| D3 — attendee PUT/PATCH only with the client role; rejected without side effects | **IMPLEMENTED and VERIFIED** |
| D3 — legacy active workspace preserved; phantom workspace prevented | **VERIFIED** |
| D4 — vendor reactivation preserves business name and contact details | **IMPLEMENTED and VERIFIED** |
| Draft rule (omitted / NULL / `{}` = no replacement; non-empty may replace) | **VERIFIED** (all three variants × three workspaces) |
| Regression tests | 19 new API tests + 3 new Flutter tests, all PASS |
| Full API suite / TypeScript | **29 suites / 237 tests PASS** · `tsc --noEmit` exit 0 |
| Full Flutter suite | 266 PASS, **5 FAIL — pre-existing and unrelated** (section 6); new tests pass |
| OW3 | cross-user mutation **PASS**; one **new defect D5** found (phantom vendor profile via PATCH) |
| FH3 | **PASS** (activation transaction rolls back under injected DB faults) |
| FH4 | **PASS for the attendee onboarding screen only** — other client screens not verified |
| LG5 | **CONFIRMED DEFECT** — `completeOnboarding(workspace)` is not atomic (role/business row persist when the profile write fails) |

None of OW3/FH3/FH4/LG5 was marked passed without evidence: each has the test, expected, actual and DB evidence below. Remaining defects and outstanding tests are in section 7.

---

## 1. Implementation changes

### 1.1 D3 — strictly read-only profile GETs

| File | Change |
|---|---|
| `services/api/src/modules/identity/attendee-profile.service.ts` | `getProfile` no longer calls `ensureRow`. With no row it returns a `defaultView(userId)` (column defaults; `onboardingStep: 'not_started'`, the default the vendor profile and the Flutter `AttendeeProfile` model already use). |
| `services/api/src/modules/identity/organizer-profile.service.ts` | `getProfile` no longer calls `ensureRow`; the existing `toView(userId, null)` default (`onboardingStep: 'profile'`) is returned unchanged. |
| `services/api/src/modules/identity/vendor-profile.service.ts` | `getProfile` no longer calls `ensureRow` **and no longer backfills `vendor_services`** (that backfill was a hidden write on GET). The backfill moved, unchanged, to the write path (`backfillServicesFromLabels`, called at the end of `upsertProfile`). The existing `toView(…, null)` default is returned unchanged. |

Default representations are the "established" ones: organizer and vendor already had a null-row view; attendee now returns the same shape that a freshly created row used to return, except `onboardingStep` is `not_started` rather than the `in_progress` that the old side-effecting GET wrote.

Impact check on the live data (read-only): **0 of 7** vendor profiles have offered labels but no `vendor_services` rows, so no existing vendor depends on the removed GET backfill.

### 1.2 D3 — attendee PUT/PATCH gated by the client role

`AttendeeProfileService.upsertProfile` (used by `PUT` and `PATCH /me/attendee-profile`) now checks `user_roles` for `client` **before any write**. Without it: `403 ATTENDEE_WORKSPACE_REQUIRED` and no side effect. With it, the lazily created row (legacy attendee: role but no row) is inserted as `complete` with `activated_at`, because `WorkspaceService.loadUserContext` already treats a role-without-row as complete; creating it `in_progress` (the old behaviour) would have demoted a legacy active client.

### 1.3 D4 — vendor reactivation preserves business data

`workspace.service.ts`, `upsertVendorProfileStart`: `business_name = COALESCE(NULLIF(vendor_profiles.business_name, ''), EXCLUDED.business_name)` (the e-mail local part is now only a first-time default). The conflict clause never assigns `contact_phone`, `contact_email`, `category`, `city`, `business_address` or `services_offered`.

### 1.4 Draft rule

Already implemented in Phase D through `draftParam()`: omitted, `null` and `{}` map to a NULL parameter so `COALESCE($n::jsonb, existing)` keeps the stored draft; brand-new rows still get `'{}'`; a non-empty draft replaces. Phase E adds explicit tests for all three variants (jest and HTTP). `PATCH /me/roles/:ws/onboarding` (the explicit save path) was not changed and still stores whatever draft the caller sends.

### 1.5 Behaviour changes to be aware of

- A client that calls `PUT /me/attendee-profile` before the client role exists now gets `403`. The standard Flutter path activates first (`/activate/attendee` → `activateWorkspace` → onboarding screen → PUT), so it is unaffected. A direct deep-link to `/attendee/onboarding` without the role would now show the server message instead of silently creating a phantom row (covered by a Flutter test).
- `PUT/PATCH /me/organizer-profile` and `/me/vendor-profile` by a user without the matching role still create a row. That was not in the approved scope (section 7).

---

## 2. Regression tests

### 2.1 Jest (`services/api/test/uo08-phase-e-regressions.spec.ts`, mocked pool, **19 tests, all PASS**)

| Group | Tests |
|---|---|
| Attendee GET read-only | default representation with zero writes; phantom workspace prevention (organizer-only user keeps client `not_activated`); legacy active workspace (role, no row) stays `active`; never grants a role |
| Attendee PUT/PATCH role gate | 403 + zero side effects for organizer-only user; 403 with stable code `ATTENDEE_WORKSPACE_REQUIRED` for user with no roles; permitted for the client role; legacy active workspace stays active after PUT (lazy row `complete`); existing in-progress row untouched (`ON CONFLICT DO NOTHING`) |
| Organizer/vendor GET read-only | no row → default view, zero writes, no phantom workspace (organizer and vendor); vendor GET never backfills `vendor_services` while the write path still does |
| D4 | stored business_name wins on conflict; contact/category/city never assigned on reactivation |
| Draft rule | omitted/NULL/`{}` → NULL param (3 cases); non-empty serialised; reactivation of all three workspaces with undefined/null/`{}` sends a NULL param |

Phase D's `uo08-phase-d-regressions.spec.ts` (23 tests) still passes.

### 2.2 Flutter (`mobile/test/portals/attendee/attendee_onboarding_failure_test.dart`, **3 tests, all PASS**) — see FH4.

### 2.3 Scratch-database HTTP verification

Real HTTP against the rebuilt API, bound to `uo08_scratch` with the local-dev auth provider (same launcher as Phase C/D). Driver `services/api/.uo08-local/phase-e/driver.cjs`, evidence `phase-e/results.json`. Final run: **18 PASS · 0 FAIL · 3 CONFIRMED_DEFECT · 1 OBSERVED**. Rate-limit 429 responses (12) were retried and are not product results. DML evidence uses scratch-only row triggers that log every INSERT/UPDATE/DELETE on `users`, `user_roles`, `attendee_profiles`, `organizer_profiles`, `vendor_profiles`, `vendors`, `organizers`, `vendor_services`; they and the fault triggers were removed afterwards (0 left).

`CONFIRMED_DEFECT` means the test demonstrated a defect in unchanged code (not a regression from this phase). `OBSERVED` is informational.

### D3 read-only GETs

#### E-D3-1 � GET attendee/organizer/vendor profile for a user with NO workspaces: 200 defaults, zero rows, no roles, all workspaces not_activated

- **Status:** `PASS`
- **Expected:** defaults returned; footprint unchanged
- **Actual:** GET statuses 200/200/200; attendee step=not_started; client:not_activated,organizer:not_activated,vendor:not_activated
- **DB evidence:** footprint before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-a-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-a-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"userId":"396ad6ab-7d3e-4368-a8b6-1f472b0d5187","preferredDisplayName":null,"preferredEventCategories":[],"interests":[],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,"notify`

#### E-D3-2 � No DML at all is issued by the three GETs (exact trigger log on the identity tables shows 0 INSERT/UPDATE/DELETE)

- **Status:** `PASS`
- **Expected:** 0 DML log entries
- **Actual:** DML log entries across 9 GETs: none
- **DB evidence:** trigger log on tables: users,user_roles,attendee_profiles,organizer_profiles,vendor_profiles,vendors,organizers,vendor_services

#### E-D3-3 � Phantom workspace prevention: organizer-only user browsing (all 3 GETs) keeps client/vendor not_activated; organizer unaffected

- **Status:** `PASS`
- **Expected:** client/vendor not_activated
- **Actual:** client:not_activated,organizer:in_progress,vendor:not_activated -> client:not_activated,organizer:in_progress,vendor:not_activated
- **DB evidence:** footprint unchanged=true; roles=organizer

#### E-D3-4 � LEGACY ACTIVE workspace: client role with no attendee row stays active after GET (no row created)

- **Status:** `PASS`
- **Expected:** client active before and after; 0 attendee rows
- **Actual:** client active -> active; GET 200
- **DB evidence:** attendee rows=0
- **API response:** `{"userId":"bec672e7-44be-472e-a982-6a0fcf0deb8e","preferredDisplayName":null,"preferredEventCategories":[],"interests":[],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,"notify`

#### E-D3-9 � Vendor GET never backfills vendor_services; the write path still backfills

- **Status:** `PASS`
- **Expected:** GET: 0 vendor_services; after PUT: >0 (observed)
- **Actual:** vendor_services before GET=0; after GETs=0; after PUT=1
- **DB evidence:** labels=["Jollof Rice"]

### D3 attendee PUT role gate

#### E-D3-5 � LEGACY client (role, no row) can PUT preferences; lazily created row is complete and the workspace stays active

- **Status:** `PASS`
- **Expected:** PUT 200; row step=complete; client active
- **Actual:** PUT 200; client=active
- **DB evidence:** row={"act":true,"interests":["music"],"notify_sms":true,"onboarding_step":"complete"}
- **API response:** `{"userId":"bec672e7-44be-472e-a982-6a0fcf0deb8e","preferredDisplayName":null,"preferredEventCategories":[],"interests":["music"],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,`

#### E-D3-6 � UNAUTHORIZED PUT (no client role) -> 403 ATTENDEE_WORKSPACE_REQUIRED with ZERO side effects

- **Status:** `PASS`
- **Expected:** 403; footprint identical; no role granted; users.updated_at unchanged
- **Actual:** PUT 403 ATTENDEE_WORKSPACE_REQUIRED; DML log entries during the rejected PUT: none
- **DB evidence:** footprint before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-a-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-a-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"ATTENDEE_WORKSPACE_REQUIRED","message":"Activate the Attendee workspace before saving an attendee profile","request_id":"31b06f84-efd5-4fc9-94f3-6bac73b8584b"}`

#### E-D3-7 � UNAUTHORIZED PATCH (organizer-only user) -> 403 with ZERO side effects

- **Status:** `PASS`
- **Expected:** 403; footprint identical
- **Actual:** PATCH 403 ATTENDEE_WORKSPACE_REQUIRED
- **DB evidence:** attendee rows=0; roles=organizer
- **API response:** `{"code":"ATTENDEE_WORKSPACE_REQUIRED","message":"Activate the Attendee workspace before saving an attendee profile","request_id":"25d0d19c-6cfc-43d8-a3da-7dcc1cc0fcb5"}`

#### E-D3-8 � Normal client flow still works end to end: activate -> PUT preferences -> complete-onboarding(client) -> active; PUT again OK

- **Status:** `PASS`
- **Expected:** client active; row complete
- **Actual:** activate 201; PUT 200; complete 201; PUT 200; client:active,organizer:not_activated,vendor:not_activated
- **API response:** `{"userId":"17e493df-2530-4cb0-b940-a8af2e304a4f","preferredDisplayName":null,"preferredEventCategories":["Weddings"],"interests":["jazz"],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEma`

### D4 vendor reactivation

#### E-D4-1 � First activation defaults business_name to the e-mail local part; reactivation after the user entered details preserves business_name, contact phone/email, category, city

- **Status:** `PASS`
- **Expected:** all user-entered values preserved
- **Actual:** first default=uo08e-g-18d8ac; activate x3=201,201,201; business_name=G Real Business
- **DB evidence:** before={"business_name":"G Real Business","category":"catering","city":"Abuja","contact_email":"biz@example.test","contact_phone":"+2348077770009","vendor_id":"5c34ac09-7018-4dbb-95fb-6ad035a0c6c3"} after={"business_name":"G Real Business","category":"catering","city":"Abuja","contact_email":"biz@example.test","contact_phone":"+2348077770009","vendor_id":"5c34ac09-7018-4dbb-95fb-6ad035a0c6c3"}; vendors.business_name uo08e-g-18d8ac -> uo08e-g-18d8ac

#### E-D4-2 � complete-onboarding(vendor) without a name keeps an existing business_name (no regression)

- **Status:** `PASS`
- **Expected:** business_name preserved
- **Actual:** business_name=G Real Business; step=complete
- **DB evidence:** {"business_name":"G Real Business","onboarding_step":"complete"}

### Draft rule

#### E-DR-1 � omitted, explicit NULL and explicit {} drafts preserve the saved draft in all three workspaces; non-empty replaces

- **Status:** `PASS`
- **Expected:** preserved x3 variants; replaced by non-empty
- **Actual:** omitted/client:201:kept; omitted/organizer:201:kept; omitted/vendor:201:kept; null/client:201:kept; null/organizer:201:kept; null/vendor:201:kept; empty/client:201:kept; empty/organizer:201:kept; empty/vendor:201:kept; non-empty replaced=true
- **DB evidence:** organizer draft now={"k":"new"}

### OW3 cross-user vendor service mutation

#### E-OW3-0 � Fixtures: two vendors each own distinct vendor_services rows

- **Status:** `PASS`
- **Expected:** X and Y both have >=1 service; ids disjoint
- **Actual:** X services=2; Y services=2
- **DB evidence:** X=db3efe60,9d71b2aa; Y=ab28c174,aa150118

#### E-OW3-1 � X cannot PATCH Y's service (deactivate / capabilities): rejected and Y's row unchanged

- **Status:** `PASS`
- **Expected:** 404/403; Y row identical
- **Actual:** X->Y status PATCH 404 VENDOR_SERVICE_NOT_FOUND; capabilities PATCH 404 VENDOR_SERVICE_NOT_FOUND
- **DB evidence:** Y service row after: {"capabilities":[],"status":"active"}
- **API response:** `{"code":"VENDOR_SERVICE_NOT_FOUND","message":"Vendor service not found","request_id":"3bdc3c86-3fc3-441b-893f-2699ca13ee3a"}`

#### E-OW3-2 � Control: X can PATCH their own service

- **Status:** `PASS`
- **Expected:** 200; status changed
- **Actual:** PATCH 200; status=inactive
- **API response:** `{"id":"db3efe60-8224-4275-9917-1a3ffb0e8e7b","tenantId":"11111111-1111-4111-8111-111111111111","vendorId":"91b72680-a392-4b21-9b8b-4f99c0d6ec19","serviceKey":"jollof_rice","serviceName":"Jollof Rice","serviceCode":"VS-000002","description":null,"status":"inactive","basePayoutMinor":null,"currency":"`

#### E-OW3-3 � A random/unknown service id returns 404 and mutates nothing

- **Status:** `PASS`
- **Expected:** 404
- **Actual:** PATCH 404 VENDOR_SERVICE_NOT_FOUND
- **API response:** `{"code":"VENDOR_SERVICE_NOT_FOUND","message":"Vendor service not found","request_id":"46ba4612-9aea-429e-9182-1f3ca90cc098"}`

#### E-OW3-4 � A user with NO vendor workspace cannot PATCH a service, and the call creates no vendor_profiles row (side-effect check)

- **Status:** `CONFIRMED_DEFECT`
- **Expected:** 404/403 and 0 vendor_profiles rows for Z
- **Actual:** PATCH 404 VENDOR_NOT_FOUND; vendor_profiles rows for Z 0 -> 1
- **DB evidence:** footprint before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-z-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-z-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":0}
- **API response:** `{"code":"VENDOR_NOT_FOUND","message":"Vendor not found","request_id":"bd19f4ce-41e6-4dd0-923d-2b007af16c10"}`

### FH3 activateWorkspace rollback under DB fault

#### E-FH3-1 � Injected fault on vendor_profiles INSERT during activateWorkspace(vendor): whole transaction rolled back (no role, no vendors row, no profile, last_active unchanged); retry after fault removal succeeds

- **Status:** `PASS`
- **Expected:** HTTP 5xx; footprint identical to before; recovery OK
- **Actual:** fault: HTTP 500; roles [] -> []; vendors 0->0; profiles 0->0; recovery HTTP 201
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-h3-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-fault={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-h3-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after-recovery={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08e-h3-18d8ac","first_name":null,"last_active_workspace":"vendor","last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"41c49bcd-e948-4ea1-9303-44d4fbfadc94"}`

#### E-FH3-2 � Injected fault on attendee_profiles INSERT during activateWorkspace(client): rolled back, no role granted

- **Status:** `PASS`
- **Expected:** HTTP 5xx; footprint identical
- **Actual:** fault: HTTP 500; roles ["vendor"] -> ["vendor"]; attendee rows 0->0
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08e-h3-18d8ac","first_name":null,"last_active_workspace":"vendor","last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1} after={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08e-h3-18d8ac","first_name":null,"last_active_workspace":"vendor","last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"a12fd9e4-5cb4-40a6-8a9e-1d7304d3cc52"}`

### LG5 completeOnboarding(workspace) atomicity

#### E-LG5-1 � Injected fault on vendor_profiles write during POST /auth/complete-onboarding {workspace: vendor}: expected all-or-nothing (no role without profile)

- **Status:** `CONFIRMED_DEFECT`
- **Expected:** HTTP 5xx AND no vendor role without a vendor_profiles row
- **Actual:** fault: HTTP 500; roles [] -> ["vendor"]; vendors rows 0->1; profiles 0->0; partial state (role without profile)=true
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-l5-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08e-l5-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":1}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"4e89a188-5db7-4214-a1d0-86afde2c033c"}`

#### E-LG5-2 � Consequence check + recovery: workspace status after the partial failure, and whether a retry heals it

- **Status:** `OBSERVED`
- **Expected:** status in_progress (role, no profile) -> retry completes -> active
- **Actual:** status after failure: vendor=in_progress; retry HTTP 201; after retry vendor=active
- **DB evidence:** final footprint={"attendee":0,"organizer":0,"organizers":0,"roles":["vendor"],"user":{"display_name":"uo08e-l5-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":1,"vendors":1}

#### E-LG5-3 � Same check for the organizer workspace (fault on organizer_profiles)

- **Status:** `CONFIRMED_DEFECT`
- **Expected:** no organizer role without profile
- **Actual:** fault: HTTP 500; roles [] -> ["organizer"]; organizers rows 0->1; profiles 0->0; partial=true
- **DB evidence:** before={"attendee":0,"organizer":0,"organizers":0,"roles":[],"user":{"display_name":"uo08e-l5c-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0} after={"attendee":0,"organizer":0,"organizers":1,"roles":["organizer"],"user":{"display_name":"uo08e-l5c-18d8ac","first_name":null,"last_active_workspace":null,"last_name":null,"onboarding_complete":false,"phone_e164":null},"vendor":0,"vendors":0}
- **API response:** `{"code":"INTERNAL","message":"Internal server error","request_id":"a09fc406-a2e7-4216-87fb-d19c18cacb34"}`


---

## 3. OW3 — cross-user vendor service mutation

**Result: the isolation requirement PASSES. A new side-effect defect (D5) was found.**

- E-OW3-0..3: two vendors with distinct `vendor_services` rows. X cannot change Y's service (status or capabilities): rejected, Y's row byte-identical, and a control call on X's own service succeeds. An unknown id returns `404`.
- **D5 (new, CONFIRMED_DEFECT, E-OW3-4):** `PATCH /me/vendor-services/:id` by a user with **no vendor workspace** is rejected (`404 VENDOR_NOT_FOUND`) but still **creates a `vendor_profiles` row** for that user (0 → 1). Cause: `VendorProfileService.patchOwnService` calls `ensureRow` before the ownership check. Effect: a phantom `vendor: in_progress` workspace, the same class as D3. Not fixed (out of the approved scope). Proposed fix: perform the vendor/ownership lookup first (read-only) and call `ensureRow` only for users who hold the vendor role, or drop it from this path since the vendor row must already exist; add a regression test mirroring E-OW3-4. Needs approval.

## 4. FH3 — `activateWorkspace` rollback under a database fault

**Result: PASS** (E-FH3-1, E-FH3-2). A scratch-only trigger raised an exception on the final write of the transaction:

- `vendor`: the fault on `vendor_profiles` INSERT came after the role insert and the `vendors` row insert. API returned HTTP 500; afterwards the user still had **no role, no `vendors` row, no profile, `last_active_workspace` unchanged**. After removing the fault, a retry returned 201 and created exactly 1 role, 1 vendors row and 1 profile (clean recovery).
- `client`: fault on `attendee_profiles` INSERT → HTTP 500, role not granted, 0 rows.

Scope limits: organizer activation was not separately faulted; the post-commit steps (`syncUserAppMetadata` to Supabase, which runs outside the transaction) were not exercised because Supabase is off limits. A failure there after the commit would not roll back the database.

## 5. LG5 — atomicity of role grant + profile in `completeOnboarding(workspace)`

**Result: CONFIRMED_DEFECT** (E-LG5-1, E-LG5-3) for both vendor and organizer.

`AuthSignupService.markWorkspaceOnboardingComplete` (`auth-signup.service.ts`, ~lines 388-446) runs its statements on the pool, not in a transaction: role insert, then `ensureVendorBusiness`/`ensureOrganizerBusiness` (own transaction), then the profile upsert. With a fault injected on the profile write:

| Workspace | HTTP | Role before → after | Business row | Profile row |
|---|---|---|---|---|
| vendor | 500 | none → **vendor** | 0 → **1** `vendors` | 0 → 0 |
| organizer | 500 | none → **organizer** | 0 → **1** `organizers` | 0 → 0 |

Consequence (E-LG5-2): the user is left with a role and no profile; `/me/workspaces` reports that workspace `in_progress` (not `active`, not silently broken), and a retry of the same call heals it (retry 201 → `active`, 1 role, 1 profile, 1 vendors row). So the effect is a recoverable partial state, not corruption, but it is exactly the "role without profile" condition seen in 5 legacy pairs and cannot be excluded as their cause.

Proposed fix (needs approval, not implemented): run role insert, business-row ensure and profile upsert on one `PoolClient` inside a single `BEGIN/COMMIT` (pass the client into the business-row helpers), then add a regression test (fault → no role, no business row, no profile). The client workspace variant is a single role+profile pair and is not separately proven.

## 6. FH4 — client behaviour when the API is unreachable or rejects the save

**Result: PASS for the Attendee onboarding screen only** (`mobile/test/portals/attendee/attendee_onboarding_failure_test.dart`, 3/3 PASS; `flutter analyze` on the file: no issues):

1. API unreachable (`SocketException`): an actionable message ("Cannot reach Owambe API … Your Attendee setup was not saved"), `completeOnboarding` **never** called, the user stays on the screen, the button is enabled again, and a retry after the API returns saves and completes (`workspace: client`).
2. Server rejection with the new `ATTENDEE_WORKSPACE_REQUIRED` 403: the server message is shown, nothing is completed, the screen stays retryable.
3. A second tap while a request is in flight cannot double-submit (spinner/disabled button).

Not verified (outstanding): organizer, vendor and universal-profile onboarding screens, the hub, token-refresh failure, offline cache behaviour, and a real device/emulator. The test needs `dotenv.testLoad(...)` because `OwambeApiAuth.resolveApiBase()` throws `NotInitializedError` when dotenv is not loaded; the app loads dotenv at start-up, so this is a test-setup requirement, not an app defect.

**Full Flutter suite:** 266 pass, **5 fail** (`attendee_flow_scaffold_test`, `event_desktop_registry_test`, two in `vendor_services_availability_null_test`, `workspace_platform_test` "launcherDestination routes by workspace status"). None was touched by this phase. For four of them the screens/models under test are unchanged in the working tree. The fifth expects `launcherDestination(organizer active)` to be `/home` while the code, identical to `HEAD`, returns the workspace home `/organizer`, and I did not modify that assertion. They look pre-existing, but I could not prove it against a pristine baseline because a worktree/stash is not allowed. They need their own triage; I did not change or skip them. `flutter analyze` reports 446 existing infos/warnings across the project (none from the new test).

---

## 7. Remaining defects and outstanding tests

| ID | Item | Status |
|---|---|---|
| D5 | `PATCH /me/vendor-services/:id` creates a vendor profile for users without the vendor role | **open**, needs approval (section 3) |
| LG5 | non-atomic `completeOnboarding(workspace)` for vendor/organizer | **open defect**, needs approval (section 5) |
| O1 | `GET /me/workspaces` calls `ensureUser`, which can touch `users.updated_at` for users whose `display_name` equals their e-mail local part. It is not a profile GET and not in scope, and the display name value is unchanged | observation; decide whether the endpoint should be pure |
| O2 | organizer/vendor `PUT/PATCH` by a user without the matching role still create a profile row (only attendee was gated) | open, outside the approved scope; recommend the same role gate as attendee |
| O3 | `PATCH /me/roles/:ws/onboarding` (explicit save) stores an explicit `{}` as-is | by design; revisit only if "clear draft" semantics are needed |
| Flutter | 5 failing Flutter tests listed in section 6 | pre-existing/unrelated, untriaged |
| FH3 | organizer activation fault and post-commit Supabase sync failure not exercised | outstanding |
| FH4 | only the attendee onboarding screen verified | outstanding for all other client screens |
| Legacy | three legacy vendors with identical name/phone and 5 legacy role-without-profile pairs untouched; their provenance is in the Phase D report | no repair performed or proposed without approval |
| Live staging | unchanged (see Phase C report, section 5) | **BLOCKED** |

## 8. Verification summary

| Check | Result |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | exit 0 |
| `npx jest` (complete API suite) | **29 suites / 237 tests PASS** (previous: 28 / 218; +1 suite, +19 tests) |
| `nest build` | success (git-ignored `dist` rebuilt for the scratch run) |
| New Flutter test | 3 / 3 PASS; full Flutter suite 266 pass / 5 pre-existing failures |
| Scratch HTTP run | 18 PASS · 0 FAIL · 3 CONFIRMED_DEFECT · 1 OBSERVED |
| Scratch integrity | duplicates in users/profiles/roles/vendors/organizers: 0; leftover fault/log triggers: 0; role-without-profile: 1 (the LG5 organizer fixture, caused by the injected fault); profile-without-role: 1 (the D5 fixture) |
| Existing `owanbe` DB | read-only; user/attendee/organizer/vendor/user_roles fingerprints and user count identical to the pre-Phase-C snapshot |
| Protected Supabase | not contacted (guard counter = 0); no JWT-like strings in results or logs |
| API process | stopped (no listener on 8099/8080) |

## 9. Preservation and safety

Branch `rv_code` @ `9118e90`; no commit, reset, stash, checkout, branch switch or worktree. Source files modified in this phase: `attendee-profile.service.ts`, `organizer-profile.service.ts`, `vendor-profile.service.ts`, `workspace.service.ts`. New tests: `test/uo08-phase-e-regressions.spec.ts`, `mobile/test/portals/attendee/attendee_onboarding_failure_test.dart`. Investigation artifacts (untracked) under `services/api/.uo08-local/phase-e/`. No frozen Phase 14–18 code touched; `package.json` unchanged.

## Verdict

**`UO_08_LIVE_VERIFICATION_BLOCKED`** — unchanged until independent staging identity and multi-workspace verification succeeds.
