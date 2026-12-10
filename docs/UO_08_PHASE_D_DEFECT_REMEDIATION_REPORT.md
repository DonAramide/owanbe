# UO-08 Phase D — Targeted Defect Remediation Report

**Verdict for UO-08: `UO_08_LIVE_VERIFICATION_BLOCKED` (unchanged).** Nothing here is live Supabase/staging identity verification. The protected Supabase project `iozdkiwcwblydsomxhxa` was not contacted and `invify3@gmail.com` was not authenticated.

- Workspace/branch: `rv_code` @ `9118e90`, nothing committed. UO-01..07 changes, Phase C changes and earlier UO-08 reports preserved.
- Authorization applied: **D1 fix, D2 fix, D3 investigation only, legacy vendors read-only.**
- Headline results:
  - **D1 FIXED** — organizer onboarding no longer mutates `users.display_name/first_name/last_name/phone_e164` (6/6 scratch HTTP checks, 5 jest tests).
  - **D2 FIXED** — reactivation keeps saved drafts; new workspaces still get `{}`; repeated/concurrent activation idempotent (8/8 scratch HTTP checks, 18 jest tests).
  - **D3 investigated, NOT changed** — the issue is more serious than first reported (it can flip a legacy client from `active` to `in_progress`). Recommendation and approval request in section 4.
  - **New finding D4 (not fixed, needs approval):** re-activating the vendor workspace overwrites a user-entered `vendor_profiles.business_name` with the e-mail local part.
- Full suite: **28 suites / 218 tests PASS**; `tsc --noEmit` exit 0.

---

## 1. D1 — Organizer onboarding overwrote the canonical display name

**Change** (`services/api/src/modules/identity/identity.service.ts`, `upsertOrganizerProfile`): removed the block

```text
if (dto.displayName) { UPDATE users SET display_name = $3 WHERE id = $1 AND tenant_id = $2 }
```

and replaced it with an explanatory comment. Nothing else changed. Both entry points (`PUT` and the onboarding-only branch of `PATCH /me/organizer-profile`) go through this method, so both are fixed. `organizer_profiles.display_name` / `organization_name` / `phone_e164` and the `organizers` row remain the only stores for organizer-specific values. The universal fields stay owned by `PATCH /me/profile` and `POST /auth/complete-onboarding`.

**Evidence (scratch DB, real HTTP):** user P completed the universal profile (`Ife Ade` / `Ife` / `Ade` / `+2348031112222`), then submitted organizer data (`Brand Events`, `Brand Events Ltd`, `+2348055550001`), repeated it via PATCH, display-name-only, activation and `complete-onboarding(workspace=organizer, displayName=…)`. Result: users row unchanged throughout, organizer values stored in `organizer_profiles`, exactly 1 `organizer_profiles` row and 1 `organizers` row. Before the fix (Phase C WS3b) the same call changed `users.display_name` from `Ife Ade` to `UO08 Events`.

**Regression tests:** `services/api/test/uo08-phase-d-regressions.spec.ts` (mock pool) — captures every query issued by `upsertOrganizerProfile` for four payload shapes and asserts no `UPDATE users` / `INSERT INTO users`, and that the workspace name is written to `organizer_profiles`. Plus the scratch-DB checks D1-1..D1-6 below.

## 2. D2 — Workspace reactivation wiped the saved draft

**Cause:** `activateWorkspace` passed `JSON.stringify(draft ?? {})` (i.e. `'{}'`, never NULL) to `onboarding_draft = COALESCE($n::jsonb, existing)`, so the COALESCE never fell back to the stored draft.

**Change** (`services/api/src/modules/users/workspace.service.ts`):

- New exported helper `draftParam(draft)` returns `null` for `undefined`, `null`, `{}`, arrays and non-objects, otherwise `JSON.stringify(draft)`.
- `upsertAttendeeProfile`, `upsertOrganizerProfileStart`, `upsertVendorProfileStart` now pass `draftParam(draft)`.
- The INSERT `VALUES` now use `COALESCE($n::jsonb, '{}'::jsonb)`, so genuinely new workspaces still get an initial `{}`.
- `ON CONFLICT … onboarding_draft = COALESCE($n::jsonb, <table>.onboarding_draft)` is unchanged, so an explicit non-empty draft still replaces the stored one (caller intent), and no draft or an empty draft preserves it.
- `saveOnboardingDraft` (`PATCH /me/roles/:workspace/onboarding`) is untouched: it is the explicit save path and still replaces the draft.

**Semantics decision to confirm:** an explicit empty draft `{}` is treated as "no draft supplied" (non-destructive). If you ever want a way to clear a draft deliberately, it should be an explicit endpoint, not an empty default.

**Regression tests:** same spec file — `draftParam` matrix (5 no-draft inputs → `null`, 1 non-empty), and for each of the three workspaces: reactivation sends a NULL draft and retains `COALESCE(…, table.onboarding_draft)`, explicit `{}` is non-destructive, new rows still seed `{}`, explicit non-empty draft stored as supplied. Plus the scratch-DB checks D2-N1..D2-R5 below. **Test count for this file: 23, all PASS.** (The jest assertions on `'{}'` params and `UPDATE users` would fail against the pre-fix code; the pre-fix behaviour was also reproduced end to end in Phase C as WS3b/WS7.)

---

## 3. Scratch-database regression evidence

Scratch DB `uo08_scratch` was dropped and recreated from schema + reference data (0 users), the API was rebuilt from the fixed tree (`nest build`) and launched with the local-dev auth provider exactly as in Phase C. Driver: `services/api/.uo08-local/phase-d/driver.cjs`; machine-readable: `phase-d/results.json`.

Notes on two driver issues found and fixed during this phase (test code only, not product code): (1) jsonb returns object keys in a different order than they were sent, so draft comparisons now use key-sorted JSON; (2) the API's per-user strict throttle returned HTTP 429 when many activations were issued in a minute, so the idempotency test waits for the throttle window to reset. Neither is a product defect.

Result: **13 PASS · 1 FAIL (D4, see section 5) · 8 observations (3 OK, 5 issues — D3)**.

Status key: `PASS`/`FAIL` for regression checks; `OBSERVED_OK`/`OBSERVED_ISSUE` for the D3 investigation (no pass/fail claim about a fix).

### D1 organizer/canonical independence

#### D1-1 � PUT /me/organizer-profile with displayName + organizationName + phone leaves users canonical fields unchanged

- **Status:** `PASS`
- **Expected:** users.display_name/first/last/phone unchanged; values stored in organizer_profiles
- **Actual:** PUT 200
- **DB evidence:** users before={"display_name":"Ife Ade","first_name":"Ife","last_name":"Ade","onboarding_complete":true,"phone_e164":"+2348031112222"} after={"display_name":"Ife Ade","first_name":"Ife","last_name":"Ade","onboarding_complete":true,"phone_e164":"+2348031112222"}; organizer_profiles.display_name=Brand Events; organization_name=Brand Events Ltd; phone=+2348055550001
- **API response:** `{"userId":"b3eaad65-9301-445d-ba68-b510a953c6e6","organizerId":"8253331e-65a4-40e2-82f3-68b119f5bad1","organizerName":"Brand Events","businessName":"Brand Events Ltd","businessType":null,"yearsOfExperience":null,"bio":null,"supportEmail":null,"supportPhone":null,"website":null,"socialLinks":{},"busi`

#### D1-2 � PATCH /me/organizer-profile (onboarding-only fields) leaves users canonical fields unchanged

- **Status:** `PASS`
- **Expected:** canonical unchanged
- **Actual:** PATCH 200
- **DB evidence:** users now={"display_name":"Ife Ade","first_name":"Ife","last_name":"Ade","onboarding_complete":true,"phone_e164":"+2348031112222"}; organizer_profiles.display_name=Brand Events 2
- **API response:** `{"userId":"b3eaad65-9301-445d-ba68-b510a953c6e6","organizerId":"8253331e-65a4-40e2-82f3-68b119f5bad1","organizerName":"Brand Events 2","businessName":"Brand Events 2 Ltd","businessType":null,"yearsOfExperience":null,"bio":null,"supportEmail":null,"supportPhone":null,"website":null,"socialLinks":{},"`

#### D1-3 � displayName-only submission does not change users.display_name

- **Status:** `PASS`
- **Expected:** canonical unchanged
- **Actual:** PUT 200
- **DB evidence:** users now={"display_name":"Ife Ade","first_name":"Ife","last_name":"Ade","onboarding_complete":true,"phone_e164":"+2348031112222"}; organizer_profiles.display_name=Only Display
- **API response:** `{"userId":"b3eaad65-9301-445d-ba68-b510a953c6e6","organizerId":"8253331e-65a4-40e2-82f3-68b119f5bad1","organizerName":"Only Display","businessName":"Brand Events 2 Ltd","businessType":null,"yearsOfExperience":null,"bio":null,"supportEmail":null,"supportPhone":null,"website":null,"socialLinks":{},"bu`

#### D1-4 � Activation + complete-onboarding(workspace=organizer, displayName=...) leaves users canonical fields unchanged

- **Status:** `PASS`
- **Expected:** canonical unchanged; organizer workspace active
- **Actual:** activate 201; complete 201; client:not_activated,organizer:active,vendor:not_activated
- **DB evidence:** users now={"display_name":"Ife Ade","first_name":"Ife","last_name":"Ade","onboarding_complete":true,"phone_e164":"+2348031112222"}
- **API response:** `{"userId":"b3eaad65-9301-445d-ba68-b510a953c6e6","onboardingComplete":true}`

#### D1-5 � Repeated organizer submissions stay non-destructive; single organizer_profiles + organizers row

- **Status:** `PASS`
- **Expected:** canonical unchanged; 1 organizer_profiles; 1 organizers row
- **Actual:** organizers=1; organizer_profiles=1
- **DB evidence:** users now={"display_name":"Ife Ade","first_name":"Ife","last_name":"Ade","onboarding_complete":true,"phone_e164":"+2348031112222"}

#### D1-6 � Organizer onboarding does not alter other workspaces’ rows

- **Status:** `PASS`
- **Expected:** attendee/vendor rows unaffected (none created)
- **Actual:** attendee=0; vendor=0
- **DB evidence:** roles=organizer

### D2 draft preservation - new workspaces

#### D2-N1 � Brand-new workspaces (no draft supplied) get an initial {} draft

- **Status:** `PASS`
- **Expected:** client/organizer/vendor drafts all {}
- **Actual:** activate=201,201,201; drafts=[{},{},{}]
- **DB evidence:** drafts client/organizer/vendor=[{},{},{}]

#### D2-N2 � Brand-new workspaces with an explicit draft store it as supplied

- **Status:** `PASS`
- **Expected:** drafts equal the supplied values
- **Actual:** drafts={"client":{"k":"c","n":1},"organizer":{"k":"o","n":2},"vendor":{"k":"v","n":3}}
- **DB evidence:** drafts={"client":{"k":"c","n":1},"organizer":{"k":"o","n":2},"vendor":{"k":"v","n":3}}

### D2 draft preservation - reactivation

#### D2-R1 � Re-activating each in-progress workspace with no draft keeps the saved draft

- **Status:** `PASS`
- **Expected:** drafts still equal the saved values; same row ids; same role count
- **Actual:** activate=201,201,201; drafts={"client":{"note":"saved-client","step":"prefs"},"organizer":{"note":"saved-organizer","step":"org"},"vendor":{"note":"saved-vendor","step":"business"}}
- **DB evidence:** drafts={"client":{"note":"saved-client","step":"prefs"},"organizer":{"note":"saved-organizer","step":"org"},"vendor":{"note":"saved-vendor","step":"business"}}; rows unchanged=true; roles=3

#### D2-R2 � Re-activating with an explicit empty draft {} does not wipe the saved draft

- **Status:** `PASS`
- **Expected:** drafts unchanged
- **Actual:** drafts={"client":{"note":"saved-client","step":"prefs"},"organizer":{"note":"saved-organizer","step":"org"},"vendor":{"note":"saved-vendor","step":"business"}}
- **DB evidence:** drafts={"client":{"note":"saved-client","step":"prefs"},"organizer":{"note":"saved-organizer","step":"org"},"vendor":{"note":"saved-vendor","step":"business"}}

#### D2-R3 � Re-activating with a NEW non-empty draft replaces it (explicit caller intent, unchanged semantics)

- **Status:** `PASS`
- **Expected:** vendor draft equals the newly supplied draft; others untouched
- **Actual:** drafts={"client":{"note":"saved-client","step":"prefs"},"organizer":{"note":"saved-organizer","step":"org"},"vendor":{"note":"replaced","step":"services"}}
- **DB evidence:** drafts={"client":{"note":"saved-client","step":"prefs"},"organizer":{"note":"saved-organizer","step":"org"},"vendor":{"note":"replaced","step":"services"}}

### D2 draft preservation - idempotency

#### D2-R4 � Repeated and concurrent activation is idempotent (drafts, rows, roles, vendor/organizer business rows)

- **Status:** `PASS`
- **Expected:** identical drafts/row ids/role count; 1 vendors + 1 organizers row
- **Actual:** concurrent=201,201,201,201; vendors=1; organizers=1; identical=true
- **DB evidence:** before={"d":[{"note":"saved-client","step":"prefs"},{"note":"saved-organizer","step":"org"},{"note":"replaced","step":"services"}],"roles":3,"rows":{"a":["02a25b3f-1606-4bfa-a5c0-1552c5e7ddf1"],"o":["4a35aedf-307d-4d06-bb0c-4bd599c83224"],"v":["e359cca2-43d3-406c-b81e-87166147969b"]}} after={"d":[{"note":"saved-client","step":"prefs"},{"note":"saved-organizer","step":"org"},{"note":"replaced","step":"services"}],"roles":3,"rows":{"a":["02a25b3f-1606-4bfa-a5c0-1552c5e7ddf1"],"o":["4a35aedf-307d-4d06-bb0c-4bd599c83224"],"v":["e359cca2-43d3-406c-b81e-87166147969b"]}}

#### D2-R5 � Re-activating a completed workspace keeps it completed and keeps activated_at

- **Status:** `PASS`
- **Expected:** client stays complete/active; activated_at unchanged
- **Actual:** step complete->complete; status=active
- **DB evidence:** activated_at "2026-12-03T09:42:32.117Z" -> "2026-12-03T09:42:32.117Z"

### D2 draft preservation - adjacent

#### D2-R6 � OBSERVATION: re-activating the vendor workspace does not overwrite a user-entered vendor business_name

- **Status:** `FAIL`
- **Expected:** business_name keeps the user-entered value
- **Actual:** business_name Q Real Business -> uo08d-q-dc1cae
- **DB evidence:** vendor_profiles.business_name before=Q Real Business after=uo08d-q-dc1cae

### D3 investigation (observations)

#### D3-1 � Baseline: a user with NO workspaces has no attendee row

- **Status:** `OBSERVED_OK`
- **Expected:** 0 attendee rows, client not_activated
- **Actual:** client:not_activated,organizer:not_activated,vendor:not_activated
- **DB evidence:** attendee_profiles rows=0

#### D3-2 � GET /me/attendee-profile for a user with no client role

- **Status:** `OBSERVED_ISSUE`
- **Expected:** ideal: no row created; client stays not_activated
- **Actual:** GET 200; rows=1; client:in_progress,organizer:not_activated,vendor:not_activated
- **DB evidence:** attendee_profiles rows=1; roles=[]; step=in_progress
- **API response:** `{"userId":"d92aa42d-1902-41de-b9ed-5d4c6606712f","preferredDisplayName":null,"preferredEventCategories":[],"interests":[],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,"notify`

#### D3-3 � Organizer-only user browsing Discover (GET /me/attendee-profile): effect on /me/workspaces

- **Status:** `OBSERVED_ISSUE`
- **Expected:** ideal: client workspace stays not_activated
- **Actual:** client status not_activated -> in_progress
- **DB evidence:** roles=[organizer]; attendee row step=in_progress

#### D3-4 � LEGACY client (client role, no attendee_profiles row): status before and after GET /me/attendee-profile

- **Status:** `OBSERVED_ISSUE`
- **Expected:** ideal: client stays active (legacy attendees are treated as complete)
- **Actual:** client status active -> in_progress; GET 200
- **DB evidence:** attendee row now: [{"activated_at":null,"step":"in_progress"}]

#### D3-5 � Normally activated + completed client: GET /me/attendee-profile is read-only and harmless

- **Status:** `OBSERVED_OK`
- **Expected:** row unchanged; client stays active
- **Actual:** GET 200; row unchanged=true; client:active,organizer:not_activated,vendor:not_activated
- **API response:** `{"userId":"91565a82-0123-44c7-9e69-c67f67150b17","preferredDisplayName":null,"preferredEventCategories":[],"interests":[],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,"notify`

#### D3-6 � GET returns a usable default view even without a row (consumer tolerance)

- **Status:** `OBSERVED_OK`
- **Expected:** ideal: 200 with defaults (consumers use valueOrNull); current: creates row and returns defaults
- **Actual:** GET 200; keys=16
- **API response:** `{"userId":"d92aa42d-1902-41de-b9ed-5d4c6606712f","preferredDisplayName":null,"preferredEventCategories":[],"interests":[],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,"notify`

#### D3-7 � SAME PATTERN: GET /me/organizer-profile and /me/vendor-profile for a client-only user

- **Status:** `OBSERVED_ISSUE`
- **Expected:** ideal: no organizer/vendor rows; those workspaces stay not_activated
- **Actual:** GET organizer 200, vendor 200; client:in_progress,organizer:in_progress,vendor:in_progress
- **DB evidence:** organizer_profiles rows=1; vendor_profiles rows=1; roles=[client]

#### D3-8 � PUT /me/attendee-profile (explicit write) for a user without the client role

- **Status:** `OBSERVED_ISSUE`
- **Expected:** informational: explicit writes create a row; role is not granted
- **Actual:** PUT 200; rows=1; client:in_progress,organizer:not_activated,vendor:not_activated
- **DB evidence:** roles=[]; attendee row step=in_progress


---

## 4. D3 — `GET /me/attendee-profile` creates a record (investigation only; NO code changed)

### 4.1 Callers

| Caller | Where | Authenticated users who reach it | Needs the row? |
|---|---|---|---|
| `AttendeeProfileRepositoryImpl.fetch()` → `attendeeProfileProvider` | `mobile/lib/portals/attendee/providers/attendee_profile_providers.dart` | all signed-in users | no (see consumers) |
| `attendeeProfileProvider` consumer: Discover personalised events | `mobile/lib/features/public/providers/public_providers.dart` (`discoverPersonalizedEventsProvider`) | **every signed-in user who opens Discover**, including organizer-only and vendor-only users | no — uses `.valueOrNull`, falls back to `const []` |
| `attendeeProfileProvider` consumer: event-detail recommendations | `mobile/lib/features/public/providers/event_detail_providers.dart` (`eventDetailRecommendedProvider`) | every signed-in user viewing an event | no — `.valueOrNull`, falls back to `const []` |
| `AttendeeProfileEditScreen` | `mobile/lib/portals/attendee/screens/attendee_profile_edit_screen.dart` (route in `attendee_commerce_routes.dart`) | attendee workspace users | needs the *values*, not creation; it saves with PUT |
| `/me/attendee-profile-card`, `/users/:id/attendee-profile-card` | `public-profile.controller.ts` | other endpoints, not the same code path | n/a |
| Internal | `AttendeeProfileService.upsertProfile` calls `getProfile`; `attendee-networking.service.ts` and `users.service.ts` use `LEFT JOIN attendee_profiles` (tolerate a missing row) | — | no |
| Server-side writers (the intended creators) | `WorkspaceService.activateWorkspace`/`upsertAttendeeProfile`, `saveOnboardingDraft`, `AuthSignupService` (signup with client role) | — | yes — these create the row legitimately |

No flow depends on the GET creating the row. Every Flutter consumer tolerates a failed/missing response, and the only place the data is *needed* (edit screen) saves through PUT. Nothing in onboarding, dashboard or workspace initialisation calls this GET.

### 4.2 Why it matters (scratch-DB observations)

| Obs. | Scenario | Result |
|---|---|---|
| D3-2 | user with **no client role** calls GET | an `attendee_profiles` row (`in_progress`) is created and `/me/workspaces` now reports `client: in_progress` for a user who never started the client workspace |
| D3-3 | organizer-only user (Discover/event detail) | same: `client not_activated → in_progress` |
| **D3-4** | **legacy client** (client role, no `attendee_profiles` row — the pre-workspace state that `loadUserContext` deliberately treats as complete) | **`client: active → in_progress`** after a single GET, i.e. a read can push an existing client back into onboarding |
| D3-5 | normally activated and completed client | GET is harmless (row unchanged, stays `active`) |
| D3-6 | GET semantics for a user without a row | returns a full default view (`200`, 16 fields), so the same body can be served without writing |
| D3-7 | **same pattern**: `GET /me/organizer-profile` and `GET /me/vendor-profile` by a client-only user | both create rows and flip `organizer` and `vendor` to `in_progress` |
| D3-8 | `PUT /me/attendee-profile` by a user with no client role | also creates a row (`client: in_progress`), role not granted — the write path has the same phantom-state effect |

Legacy clients matter: users who signed up before per-workspace profile rows existed have no `attendee_profiles` row by design (`workspace.service.ts`, `legacyClient`). The first Discover visit currently creates a `in_progress` row for them.

### 4.3 Intended behaviour (documented)

- A workspace status must be derived only from the user's role plus that workspace's own record created by activation/onboarding. A read must never create, advance or regress workspace state.
- A user without the role has no workspace record, and reading the workspace profile returns defaults.
- Legacy attendees (role, no row) remain `active`.
- Explicit writes (PUT/PATCH) by a user who has the role may create the row lazily.

### 4.4 Recommended backward-compatible solution (needs your approval — not implemented)

1. `AttendeeProfileService.getProfile`: remove `ensureRow` and return the same view with column defaults when no row exists. The response shape is identical (D3-6 shows consumers already get these defaults), so no client change is required. Add `onboardingStep: 'not_started'` for the rowless case only if needed to keep the DTO shape stable.
2. Apply the same change to `OrganizerProfileService.getProfile` and `VendorProfileService.getProfile` (D3-7). Vendor `getProfile` also creates vendor business rows via `ensureRow`; keep that for write paths only.
3. `upsertProfile` (PUT/PATCH) on all three: only create the row when the user holds the matching role (otherwise `403 WORKSPACE_NOT_ACTIVE`, consistent with `setActiveWorkspace`), or keep lazy creation but never create the row for users without the role. Decide which, because D3-8 is a behaviour change for clients that PUT before activating (the Flutter attendee onboarding calls activate first via `/auth/complete-onboarding`; this needs a check of the exact order before enforcing).
4. Add regression tests that mirror D3-2/3/4/7 (GET creates nothing, legacy client stays active) plus a read-only-session test.
5. Do not delete existing phantom rows without separate approval (a data-repair decision for live data).

Risk: items 1–2 are safe for current callers (all tolerant). Item 3 is the only one that could affect a flow, so it can ship separately.

---

## 5. Legacy vendor records (read-only; nothing modified) and new finding D4

### 5.1 Provenance of the three activated vendors with identical canonical/vendor name and phone

Read-only queries against `owanbe` (session forced read-only; ids shown as prefixes).

| user | account | user created | vendor profile created/activated | roles granted | identical name / phone |
|---|---|---|---|---|---|
| `22222222…` | owanbe.dev seed | 2026-07-04 | 2026-08-06 | organizer 07-04, vendor 07-05, client 07-05 | yes / yes |
| `63863863…` | gmail | 2026-08-20 | 2026-08-20 → 2026-08-21 | organizer, client, vendor all at 2026-08-20 10:25:35 | yes / yes |
| `a1b2c3d4…` | gmail | 2026-08-04 | 2026-08-11 | vendor 08-11, client 08-13 | yes / yes |

Additional context: a fourth activated vendor (`eb061885…`) has an equal name but a different or empty phone; three non-activated vendor profiles are not identical. For all three, `users.display_name` is **not** the e-mail local part, so these were not default-seeded values.

What can and cannot be concluded:

- **Two plausible mechanisms, neither proven.** (a) At the audited commit, `AuthSignupService.completeOnboarding` wrote any submitted `displayName`/`phoneE164` to `users` for every workspace (`9118e90:auth-signup.service.ts:349-356`), so a vendor submitting business details through those fields would copy them into the canonical profile. (b) At the same commit the vendor onboarding screen pre-filled the business name from the signed-in user's display name (`_businessName.text = session.displayName`), which also yields identical names with no overwrite at all. Mechanism (a) is the UO-AUDIT concern; (b) is benign. The data cannot distinguish them.
- **Not provable.** `audit_log` contains no profile-edit actions for these users (only `automation.run.completed`, and for `a1b2c3d4` three `vendor_offerings.*` actions on 2026-11-25), and there is no history table for `users`. The values could also have been entered identically on purpose. **They are not treated as proof of corruption.**
- No records were repaired or modified. Any repair needs separate approval; a safe repair design would be to leave `users` untouched and only add a review list for the owners to confirm.

### 5.2 D4 (new, not fixed) — vendor reactivation overwrites `vendor_profiles.business_name`

Test D2-R6: after `PUT /me/vendor-profile {businessName: "Q Real Business"}`, calling `POST /me/roles/activate {workspace: vendor}` changes `vendor_profiles.business_name` from `Q Real Business` to `uo08d-q-dc1cae` (the e-mail local part).

- Cause: `upsertVendorProfileStart` has `business_name = COALESCE(NULLIF(EXCLUDED.business_name, ''), vendor_profiles.business_name)` and always supplies the e-mail local part as `EXCLUDED.business_name`.
- Impact: same class as D2 (reactivation destroys user-entered workspace data). It touches the workspace store only, not `users`, but it silently replaces the vendor's public business name.
- This was **outside the approved D2 scope** (it is not draft data), so it was left unfixed. Proposed fix: on conflict keep the stored `business_name` (`business_name = COALESCE(NULLIF(vendor_profiles.business_name, ''), EXCLUDED.business_name)`). Needs approval.

---

## 6. Full test suite

| Check | Result |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | exit 0 |
| `npx jest` (complete API suite) | **28 suites / 218 tests PASS** (was 27 / 195; +1 suite, +23 tests = the new regression spec) |
| New `test/uo08-phase-d-regressions.spec.ts` | 23 / 23 PASS (D1: 5, D2: 18) |
| `nest build` | success (dist rebuilt for the scratch run; `dist` is git-ignored) |

## 7. Database integrity

| Check | Result |
|---|---|
| Existing `owanbe` DB mutated | No. Read-only session; users/attendee/organizer/vendor/user_roles fingerprints + user count **identical** to the pre-Phase-C snapshot |
| Existing Docker volumes/other DBs | untouched; only the disposable `uo08_scratch` was dropped/recreated |
| Scratch: duplicate users (by email) / attendee / organizer / vendor profiles / user_roles / `vendors` / `organizers` rows | 0 / 0 / 0 / 0 / 0 / 0 / 0 |
| Scratch: role without its profile row | 0 |
| Scratch: profile row without its role | 5, all produced on purpose by the D3 probes (GET/PUT by users without the role: N, R, U×2, V) — this is the D3 defect, demonstrated, not a regression |
| Scratch: organizer user P canonical fields after all organizer calls | `Ife Ade / Ife / Ade / +2348031112222` (unchanged) |
| Protected Supabase contacted | No (guard counter of blocked attempts = 0); no JWT-like strings in results or logs |

## 8. Remaining failures / open items

| Item | Status |
|---|---|
| D1 | fixed and verified |
| D2 | fixed and verified (draft preservation); decision requested on "empty `{}` = no draft" |
| D3 | investigated; **implementation awaiting approval** (section 4.4) |
| D4 vendor `business_name` overwrite on reactivation | **new, unfixed**, awaiting approval (section 5.2) |
| Legacy vendors (3) and existing phantom/role-only rows | untouched; any repair requires separate approval |
| Still untested from Phase C | OW3 (cross-user vendor service mutation), FH3 (transaction rollback under fault), FH4 (Flutter outage), LG5 (non-atomic role + profile in `completeOnboarding(workspace)`) |
| Live staging blockers | unchanged (see Phase C report section 5) |
| `jsonwebtoken` transitive dependency of the local-dev provider | unchanged |

## 9. Preservation and safety

Branch `rv_code` @ `9118e90`; no commit, stash, reset, checkout, switch or worktree. Source files modified in this phase: `services/api/src/modules/identity/identity.service.ts`, `services/api/src/modules/users/workspace.service.ts`; new: `services/api/test/uo08-phase-d-regressions.spec.ts`. Investigation artifacts are untracked under `services/api/.uo08-local/phase-d/`. No frozen Phase 14–18 code touched. The API process was stopped (no listener on 8099/8080). `package.json` unchanged.

## Verdict

**`UO_08_LIVE_VERIFICATION_BLOCKED`** — unchanged until independent staging identity and multi-workspace verification succeeds.
