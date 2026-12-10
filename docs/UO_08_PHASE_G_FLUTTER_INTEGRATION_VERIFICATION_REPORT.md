# UO-08 Phase G — Flutter Integration Verification & Remediation Report

**Five Flutter failure root-cause fixes + Phase F fixture audit + 10-flow Flutter integration audit & verification**

| | |
|---|---|
| **UO-08 Live Status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged; zero live/staging Supabase verification performed) |
| **Branch / Commit State** | `rv_code` @ `3c40da3` (`feat(identity): universal profile multiworkspace onboarding and rentals integration`, pushed mid-session per explicit user instruction `"push to the repo"` after updating `.gitignore` for local-only `.uo08-local` and secret files). After resuming Phase G, **no** commits, resets, stashes, cherry-picks, branch switches, or worktrees were performed; final Phase G polish changes remain uncommitted in `mobile/lib/core/api/identity_api.dart`, `mobile/test/features/workspace_integration_phase_g_test.dart`, and this report. |
| **Database Used for Mutations** | `uo08_scratch` only (local Docker `owanbe-postgres` on `localhost:5436`) |
| **Existing `owanbe` DB** | Untouched — read-only fingerprint identical before and after Phase G (§9) |
| **Protected Supabase** | Never contacted (`blocked-count.txt = 0`; local widget tests inject `MockClient` + test auth/taxonomy providers) |
| **Prior Reports** | `docs/UO_08_PHASE_B`..`docs/UO_08_PHASE_F_PHASE_E_REMEDIATION_REPORT.md` untouched |

---

## 0. Executive Summary

| Verification Gate | Result | Notes |
|---|---|---|
| Five previously failing Flutter tests | **5 / 5 fixed & passing** | 2 real app/provider timer leaks + 1 real visibility regression (`EventModuleId.tickets` on private events) + 1 test dotenv init gap + 2 obsolete test assertions (§1) |
| Phase F Jest fixture audit | **Audited & strengthened** | `universal-profile-identity.spec.ts` client capture verified; `uo08-phase-d-regressions.spec.ts` D1 hardened (`INSERT INTO organizer_profiles` asserted; `.catch(() => undefined)` removed) and D2b added for `saveOnboardingDraft` (§2) |
| 10-flow Flutter integration audit & test suite | **14 new integration tests pass** | Wire-level `IdentityApi` `MockClient` tests + widget tests across all 10 required flows (`workspace_integration_phase_g_test.dart`) (§3–§4) |
| Full Flutter suite (`flutter test --no-pub`) | **300 passed, 0 failed** | Up from Phase F baseline `281 passed, 5 failed` (0 skipped, 0 deleted, 0 weakened) (§4) |
| Flutter static analyzer (`flutter analyze --no-pub`) | **0 errors, 112 warnings, 327 infos (439 total)** | Exact match with Phase F baseline `439` — **zero** new issues introduced by Phase G (§5) |
| NestJS TypeScript (`npx tsc --noEmit`) | **Exit 0** | Clean build (`npx tsc -p tsconfig.build.json` also exit 0) (§6) |
| NestJS Jest (`npx jest --runInBand`) | **31 suites / 310 tests passed, 0 failed** | Includes `D2b` `saveOnboardingDraft` tests and hardened `D1` assertions (§6) |
| Real PostgreSQL (`uo08_scratch`) checks | **PG-1..PG-4 + PG-G1..PG-G3 PASS** | `verify-lg5-scratch.cjs` (atomic rollback, slug collision, burst concurrency, missing-role 422 rollback) + `saveOnboardingDraft` omitted-draft preservation, role-gate 403s, and business-name isolation (§6) |
| Architecture freeze (Phases 14–18) | **Honored** | No Phase 14–18 workflow, finance, check-in, invitation, or analytics code altered |

---

## 1. Investigation of the Five Failing Flutter Tests

Phase F recorded 5 failures across 4 test files (`281 passed, 5 failed`). Each failure was investigated independently via git history (`git show 80a0633`, `git show 72f2eab`, `git show c239e85`) and production/test tracing before applying any fix. None were Phase F regressions, and none were fixed by deleting or weakening assertions.

| # | Test File & Case | Failure Observed | Introducing Commit | Root Cause Classification | Production Impact | Resolution |
|---|---|---|---|---|---|---|
| 1 | `mobile/test/attendee_flow_scaffold_test.dart` — `AttendeeFlowScaffold provides Material context for Chip widgets` | `NotInitializedError` at `crmRealtimeSseEnabled()` (`crm_realtime_providers.dart:13`) when `WorkspaceExperienceShell` / `AttendeeFlowScaffold` watched `crmRealtimeLifecycleProvider` | `72f2eab` | **Test environment / missing defensive guard** (plus **real SSE timer/socket leak** discovered during inspection of `CrmSseClient`) | Production boot loads `dotenv` before mounting `OwambeApp`, so `NotInitializedError` hit isolated widget tests; **however**, `CrmSseClient._connectLoop()` used an uncancellable `Future.delayed(...)` backoff and `stop()` never closed an internally created `http.Client`, leaking timers and sockets on logout/disposal | Guarded `crmRealtimeSseEnabled()` with `if (!dotenv.isInitialized) return false;` in `mobile/lib/portals/customer/providers/crm_realtime_providers.dart`. Refactored `CrmSseClient` (`mobile/lib/core/api/crm_sse_client.dart`) with a cancellable `Timer` (`_waitBackoff`) and `_ownsHttpClient` disposal in `stop()`. Test file untouched. |
| 2 | `mobile/test/event_desktop_registry_test.dart` — `desktopSections exposes planning and commerce modules for private events` | Two failures on private invitation events: `titles` contained `'Administration'` and `Commerce` included `EventModuleId.tickets` | `80a0633` | **Split cause:** (a) **Real app regression** for `EventModuleId.tickets`; (b) **Obsolete test expectation** for `'Administration'` | **Real UI bug:** `80a0633` changed `EventModuleId.tickets.visible` from `(e) => e.isPublicTicketed` to `(_) => true`, exposing ticket management on private invitation-only events. Separately, `80a0633` intentionally added `EventModuleId.reports` under `EventModuleCategory.administration` (`visible: (_) => true`, while keeping `Settings` excluded) | Restored `visible: (e) => e.isPublicTicketed` on `EventModuleId.tickets` in `mobile/lib/portals/customer/workspace/event_module_registry.dart:257`. Updated only the obsolete `Administration` expectation in `mobile/test/event_desktop_registry_test.dart` to verify `Administration` contains `[EventModuleId.reports]` and excludes `EventModuleId.settings`, while still asserting `isNot(contains(EventModuleId.tickets))` for private events. |
| 3 & 4 | `mobile/test/features/vendor/vendor_services_availability_null_test.dart` (2 widget tests) | `A Timer is still pending even after the widget tree was disposed` (5 s timer) | `72f2eab` | **Real runtime timer leak in application code** | `vendorCrmLiveTickProvider` (5 s) and `adminPollTickProvider` (15 s) used `StreamProvider.autoDispose<int>((ref) async* { ... await Future.delayed(...); })`. In Dart, cancelling an `async*` stream suspended inside `Future.delayed` does **not** cancel the underlying `Timer`, leaking periodic poll timers on screen teardown in production and widget tests | Replaced `async*` + `Future.delayed` in both `mobile/lib/portals/customer/providers/vendor_crm_providers.dart` (`vendorCrmLiveTickProvider`) and `mobile/lib/features/admin/finance/admin_finance_providers.dart` (`adminPollTickProvider`) with `StreamController<int>` + `Timer.periodic` cancelled inside `ref.onDispose(() { timer.cancel(); controller.close(); })`. Test file untouched. |
| 5 | `mobile/test/workspace_platform_test.dart` — `launcherDestination routes by workspace status` | Expected `'/home'` for active organizer, got `'/organizer'` | `80a0633` | **Obsolete test expectation** | None — Phase 11 (`80a0633`) intentionally moved Organizer canonical home from `/home` to `/organizer` (`OrganizerHomeScreen` in `app_router.dart`, `experience_routes.dart`, `portal_routes.dart`), while the test introduced earlier in `c239e85` still expected `'/home'` | Updated expected active organizer route to `'/organizer'` and expanded assertions in `mobile/test/workspace_platform_test.dart` to also cover active attendee (`'/attendee'`), active vendor (`'/vendor'`), `inProgress` (`'/vendor/onboarding'`), `notActivated` (`'/activate/organizer'`), and `suspended` (`ExperienceRoutes.hub`). |

---

## 2. Phase F Fixture Audit & Backend Remediation

1. **`services/api/test/universal-profile-identity.spec.ts` (lines 398–417):**
   - Verified `pool.connect()` returns a mocked transaction `client` whose `query` pushes every SQL statement (`BEGIN`, `INSERT INTO user_roles`, `INSERT INTO vendor_profiles`, `COMMIT`) into the same `queries` array used by `pool.query`.
   - Confirmed no UO-06/identity assertions were weakened: `userWrites()` still verifies zero `UPDATE users` statements on workspace completion, and `vendor_profiles` parameter checks remain intact.

2. **`services/api/test/uo08-phase-d-regressions.spec.ts`:**
   - **D1 fixture hardening:** Confirmed returning `[{ code: 'organizer' }]` for `FROM user_roles` accurately models an authorized organizer passing the Phase F role gate. However, D1 previously masked potential early exits with `.catch(() => undefined)`. Removed `.catch(() => undefined)` and added `expect(captured.some((c) => /INSERT INTO organizer_profiles/i.test(c.sql))).toBe(true)` so D1 must execute the `organizer_profiles` write and cannot pass vacuously.
   - **Real backend contract bug caught during Phase G audit (`PATCH /me/roles/:workspace/onboarding`):**
     - `WorkspaceController.saveOnboarding` (`services/api/src/modules/users/workspace.controller.ts`) previously coerced an omitted `dto.draft` via `dto.draft ?? {}`, and `WorkspaceService.saveOnboardingDraft` (`services/api/src/modules/users/workspace.service.ts`) wrote `onboarding_draft = EXCLUDED.onboarding_draft`. As a result, a step/completion-percentage save that omitted `draft` wiped any previously stored `onboarding_draft` with `{}`!
     - **Fix:** Passed `dto.draft` directly (preserving `undefined`), serialized `draft !== undefined ? JSON.stringify(draft) : null`, used `VALUES (..., COALESCE($3::jsonb, '{}'::jsonb), ...)` for initial inserts and `ON CONFLICT ... DO UPDATE SET onboarding_draft = COALESCE($3::jsonb, <table>.onboarding_draft)` across `attendee_profiles`, `organizer_profiles`, and `vendor_profiles`. Explicit `{}` still clears/replaces when supplied; omitting `draft` preserves the stored draft.
     - **Tests added:** Added `D2b - saveOnboardingDraft preserves stored draft when draft is omitted` (6 test cases covering `client`, `organizer`, `vendor` omitted vs explicit `{}`/non-empty drafts) in `services/api/test/uo08-phase-d-regressions.spec.ts`, plus verified against live `uo08_scratch` PostgreSQL (`PG-G1 PASS`, §6).

---

## 3. Flutter Integration Audit & Code Improvements (All 10 Flows)

Reviewing the Flutter layer against Phase F/G backend contracts surfaced concrete gaps in wire-level testability, double-submit guards, async server hydration, and error classification:

1. **`mobile/lib/core/api/identity_api.dart`:**
   - Added optional `AuthorizedHeadersLoader? authorizedHeadersLoader` (defaulting to `OwambeApiAuth.authorizedHeaders`, zero change to production token loading) so `IdentityApi` can be exercised end-to-end over `package:http/testing.dart` `MockClient` with real JSON serialization and HTTP status parsing.
   - Added `http.ClientException` catch alongside `SocketException` (`HTTP_CONNECTION`) in `_request` so package:http transport failures map cleanly to `IdentityApiException.isApiUnavailable`.
   - Added `saveOnboardingDraft({required String workspace, Map<String, dynamic>? draft, String? step, int? completionPct})` (`PATCH /me/roles/:workspace/onboarding`) using null-aware map entries (`'draft': ?draft`, `'step': ?step`, `'completionPct': ?completionPct`) so omitted `draft` is never sent as `{}`.

2. **`mobile/lib/features/activation/screens/workspace_activation_screen.dart`:**
   - Added missing `if (_busy) return;` guard at the start of `_beginActivation` (line 27) to prevent concurrent duplicate `POST /me/roles/activate` calls when rapidly tapped.

3. **`mobile/lib/portals/attendee/screens/attendee_onboarding_screen.dart`:**
   - Added async hydration from `attendeeProfileProvider` via `ref.listenManual` (lines 65–76), skipping `onboardingStep == 'not_started'` and guarding local edits via `_userEdited` so saved attendee preferences restore on re-entry without clobbering active user input.
   - Updated `_isApiUnreachable` (lines 152–161) to recognize `IdentityApiException.isApiUnavailable` (`502/503/504`, `HTTP_CONNECTION`, `HTTP_TIMEOUT`) as actionable API outage errors.

4. **`mobile/lib/features/identity/screens/organizer_onboarding_screen.dart`:**
   - Added `_hydrateSavedProgress()` (lines 54–85) backed by `GET /me/organizer-profile` so saved `displayName`, `organizationName`, `phoneE164`, and in-progress step (`1` phone, `2` profile, `3` organization) resume cleanly across re-entry.
   - Added `if (_busy) return;` and `if (!mounted) return;` guards on all four organizer step handlers (`_markEmailVerified`, `_savePhone`, `_saveProfile`, `_saveOrganization`).

5. **`mobile/lib/features/vendor/providers/vendor_profile_providers.dart`, `mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart`, & `mobile/lib/features/vendor/widgets/vendor_business_offerings_editor.dart`:**
   - Added Riverpod providers (`eventConfigApiProvider`, `vendorOfferingsApiProvider`, `vendorAuthTokenGuardProvider`, `vendorAuthMetadataUpdaterProvider`) wired in production to the identical underlying auth guard, HTTP clients, and `Supabase.instance.client.auth.updateUser` calls, enabling deterministic widget-level failure/retry tests for `VendorOnboardingScreen` and `VendorBusinessOfferingsEditor` without bypassing any production code path.
   - Fixed a real hydration race in `VendorOnboardingScreen`: replaced one-shot `ref.read(vendorWorkspaceProfileProvider)` with `ref.listenManual` plus `_userEditedBusinessName`, `_userEditedPhone`, and `_userEditedEmail` tracking flags (lines 122–140, 195–262) so async `GET /me/vendor-profile` hydration overwrites the temporary session-name/email fallback once loaded, while preserving any edits the user already typed. Also disposed replaced initial `_ServiceDraft` `TextEditingController`s when hydrating saved services, added `if (_busy) return;` in `_next()` and `_finish()`, and updated `_friendlyError` (lines 571–599) to handle `401`/`UNAUTHORIZED` and `SocketException`/`isApiUnavailable`.

---

## 4. Full Flutter Test Results & 10-Flow Coverage Matrix

- **Full suite command (`mobile/`):** `C:\flutter\bin\flutter.bat test --no-pub`
  - **Result:** **`300 passed, 0 failed`** (exit code 0; runtime `02:11`; 0 skipped).
- **Phase G integration suite (`mobile/test/features/workspace_integration_phase_g_test.dart`):** `C:\flutter\bin\flutter.bat test --no-pub test/features/workspace_integration_phase_g_test.dart`
  - **Result:** **`14 passed, 0 failed`** (exit code 0; runtime `00:18`).

| Required Flow | Verified Scenarios & Files |
|---|---|
| 1. Attendee onboarding & profile update | `workspace_integration_phase_g_test.dart`: hydrates saved preferences, recovers from `HTTP_TIMEOUT`, blocks double submit, completes `client` workspace; `AttendeeProfileEditScreen` updates `attendee_profiles`, recovers from `403 ATTENDEE_WORKSPACE_REQUIRED`, blocks double submit. Plus `attendee_onboarding_failure_test.dart` (3) & `attendee_profile_default_view_test.dart` (3). |
| 2. Organizer onboarding resume & profile update | `workspace_integration_phase_g_test.dart`: `OrganizerOnboardingScreen` resumes saved step 3 (`organization`) with saved fields intact; `OrganizerProfileEditSheet` saves via `PATCH /me/organizer-profile`, handles `403 ORGANIZER_WORKSPACE_REQUIRED` + retry, preserves contact fields. Plus `workspace_flows_phase_f_test.dart` (5 organizer tests). |
| 3. Vendor onboarding & profile update | `workspace_integration_phase_g_test.dart`: `VendorOnboardingScreen` hydrates async server `businessName`/contact over session fallback, assigns capabilities (`SERVICE_PROVIDER`), completes `workspace: 'vendor'`, recovers from `401` / `403 VENDOR_WORKSPACE_REQUIRED` / `503`, blocks double submit; `VendorProfileEditSheet` updates description while preserving contact & recovers from initial `GET` `503` outage + `403` + double submit. |
| 4. Workspace activation & reactivation | `workspace_integration_phase_g_test.dart`: `WorkspaceActivationScreen` activates attendee/vendor, preserves draft on reactivation, guards double submit (`workspace_flows_phase_f_test.dart` adds 7 activation/error tests). |
| 5. Draft preservation | `workspace_integration_phase_g_test.dart`: `IdentityApi.saveOnboardingDraft` omits `draft` key on step-only `PATCH /me/roles/:workspace/onboarding` and `WorkspaceActivationScreen` reactivation omits `draft` when not explicitly provided (`PG-G1` confirms real PG retention). |
| 6. Vendor business name & contact preservation | `workspace_integration_phase_g_test.dart`: asserts `VendorOnboardingScreen` sends business name as vendor `displayName` while keeping `vendor_profiles.business_name`, `contactPhone`, `contactEmail` intact; asserts `VendorProfileEditSheet` preserves `businessName`, `contactPhone`, and `contactEmail` across partial updates (`PG-G3` confirms canonical `users.display_name` remains untouched). |
| 7. Workspace switching & navigation | `workspace_integration_phase_g_test.dart`: `WorkspaceSwitcher` lists only active workspaces, calls `POST /me/active-workspace`, updates active workspace & navigates; `JoinOwanbeAsScreen` routes `active -> home`, `in_progress -> onboarding`, `not_activated -> activation`, `suspended -> snackbar`. Plus `join_owanbe_as_navigation_test.dart`, `universal_profile_routing_test.dart`, `workspace_platform_test.dart`. |
| 8. HTTP `401` / `403` / `5xx` error handling | `workspace_integration_phase_g_test.dart`: real `IdentityApi` + `MockClient` wire tests verifying `401`, `403 ATTENDEE_WORKSPACE_REQUIRED` / `ORGANIZER_WORKSPACE_REQUIRED` / `VENDOR_WORKSPACE_REQUIRED`, `500` JSON, `502`/`503` HTML gateway bodies, plus widget error rendering across Activation, Attendee, Organizer, and Vendor flows. |
| 9. Outage recovery & retry | `workspace_integration_phase_g_test.dart`: `SocketException`, `http.ClientException`, `TimeoutException`, initial `GET` `503` retry (`Retry` button in `VendorProfileEditSheet`), and in-flow `503`/`HTTP_TIMEOUT` retry-to-success across screens. |
| 10. Double-submit protection | `workspace_integration_phase_g_test.dart`: verifies disabled `onPressed == null` while in flight and single-request submission counts on `WorkspaceActivationScreen`, `AttendeeOnboardingScreen`, `AttendeeProfileEditScreen`, `VendorOnboardingScreen`, and `VendorProfileEditSheet` (alongside `workspace_flows_phase_f_test.dart` and `attendee_onboarding_failure_test.dart`). Also covers `CrmSseClient.stop()` clean timer disposal. |

---

## 5. Flutter Static Analyzer Results

- **Command (`mobile/`):** `C:\flutter\bin\flutter.bat analyze --no-pub`
- **Result:** **`439 issues found` — `0 errors`, `112 warnings`, `327 infos`** (exit code 1 due to pre-existing warnings/infos).
- **Baseline comparison vs Phase F (`services/api/.uo08-local/phase-f/analyze_working_tree_final.txt`):**
  - Phase F baseline: **0 errors, 112 warnings, 327 infos (439 total)**.
  - Phase G final: **0 errors, 112 warnings, 327 infos (439 total)**.
  - **Net Phase G delta: `0` errors, `0` warnings, `0` infos.** Every Phase G new/fixed file (`workspace_integration_phase_g_test.dart`, `crm_sse_client.dart`, `crm_realtime_providers.dart`, `event_module_registry.dart`, `event_desktop_registry_test.dart`, `admin_finance_providers.dart`, `workspace_activation_screen.dart`, `attendee_onboarding_screen.dart`, `vendor_profile_providers.dart`, `vendor_business_offerings_editor.dart`) has **0** analyzer findings; pre-existing warnings/infos in untouched parts of `identity_api.dart`, `organizer_onboarding_screen.dart`, `vendor_onboarding_screen.dart`, `vendor_crm_providers.dart`, and line 2 of `workspace_platform_test.dart` match Phase F verbatim.

---

## 6. Backend & Real PostgreSQL (`uo08_scratch`) Verification Results

1. **NestJS TypeScript type-check & build (`services/api/`):**
   - `npx tsc --noEmit` → **exit 0**
   - `npx tsc -p tsconfig.build.json` → **exit 0**

2. **Full NestJS Jest suite (`services/api/`):**
   - `npx jest --runInBand` → **31 passed, 31 total suites; 310 passed, 310 total tests; 0 failed** (up from Phase F 30 suites / 273 tests, reflecting Phase G additions + `rentals-v2v-lifecycle.spec.ts` / `rentals-buyer.util.spec.ts` / `D2b`).

3. **Real PostgreSQL (`uo08_scratch`, local `owanbe-postgres` port `5436`) verification:**
   - **`node .uo08-local/phase-f/verify-lg5-scratch.cjs`:**
     - `[PG-1 PASS]` Fresh user canonical `display_name` isolated from vendor `businessName`.
     - `[PG-2 PASS]` Cross-user concurrent slug collision (`4` vendors + `4` organizers, matching 8-hex UUID prefixes) serialized cleanly with unique slugs (`sharedslug`, `sharedslug-f1000001`, `sharedslug-f2000002`, `sharedslug-f3000003`) and retry idempotency (`1` vendor row).
     - `[PG-3 PASS]` 15-way mixed concurrency burst (`10 completeOnboarding` + `5 activateWorkspace` with distinct `displayName`s) serialized cleanly (`vendors=1, vendor_profiles=1, user_roles=1`).
     - `[PG-4 PASS]` Missing role seed throws `422 ROLE_NOT_CONFIGURED` and rolls back cleanly (`0/0/0`, `syncCalls` unchanged).
   - **Phase G `uo08_scratch` contract verification (isolated user IDs cleaned up in `finally`):**
     - `[PG-G1 PASS]` `WorkspaceService.saveOnboardingDraft` with omitted `draft` preserves stored `onboarding_draft` across `client` (`attendee_profiles`), `organizer` (`organizer_profiles`), and `vendor` (`vendor_profiles`) while updating `onboarding_step`.
     - `[PG-G2 PASS]` Role gates (`VendorProfileService.upsertProfile`, `OrganizerProfileService.upsertProfile`, `IdentityService.upsertOrganizerProfile`) reject role-less users with `403 VENDOR_WORKSPACE_REQUIRED` / `ORGANIZER_WORKSPACE_REQUIRED` and create `0` profile rows.
     - `[PG-G3 PASS]` Activated vendor & organizer profile updates preserve canonical `users.display_name` (`Canonical Person`) isolated from `vendor_profiles.business_name` (`Lagos Catering Co`) and `organizer_profiles.display_name` / `organization_name` (`Eko Gala Org` / `Eko Gala Ltd`).
   - **Prior Phase F scratch driver baseline (`services/api/.uo08-local/phase-f/results.json`):** `38 PASS / 0 FAIL / 0 inconclusive` covering D5, F-AZ-1..9, and LG5 fault injection/idempotency/concurrency.

---

## 7. API Contract Compatibility Matrix

| Endpoint / Surface | Backend Contract (Phase F/G) | Flutter Client Alignment | Verified By |
|---|---|---|---|
| `GET /auth/me`, `GET /me/workspaces` | Read-only status derivation (`client`/`organizer`/`vendor` independent) | Consumed via `IdentityApi.fetchMe()` / `fetchWorkspaces()`, `UserIdentityNotifier` | Jest `universal-profile-identity.spec.ts` + Flutter `universal_profile_routing_test.dart`, `workspace_platform_test.dart` |
| `POST /me/roles/activate` | Grants workspace role, ensures business/profile row, preserves non-empty `onboarding_draft` when `draft` omitted, sets `last_active_workspace` | `WorkspaceActivationScreen` sends `{workspace}` without blank `draft`, enforces `_busy` double-submit lock | Jest D2 + Flutter `workspace_integration_phase_g_test.dart` |
| `PATCH /me/roles/:workspace/onboarding` | `COALESCE($3::jsonb, <table>.onboarding_draft)` preserves stored draft when `draft` omitted; replaces when supplied (including `{}`) | `IdentityApi.saveOnboardingDraft` omits `draft` key when null (`'draft': ?draft`) | Jest D2b + `PG-G1` + Flutter `workspace_integration_phase_g_test.dart` |
| `POST /auth/complete-onboarding` | Single transaction + advisory lock (`BEGIN` → lock → role → business → profile → `COMMIT`); isolates workspace `displayName` from `users.display_name` | `AttendeeOnboardingScreen` (`client`), `OrganizerOnboardingScreen` (`organizer`), `VendorOnboardingScreen` (`vendor` with `businessName` only) | Jest LG5 + `PG-1..4` + Flutter `workspace_integration_phase_g_test.dart` |
| `GET`/`PUT`/`PATCH /me/attendee-profile`, `/me/organizer-profile`, `/me/vendor-profile` | `GET` returns defaults read-only (`200`); `PUT`/`PATCH` enforce `403 ATTENDEE_WORKSPACE_REQUIRED` / `ORGANIZER_WORKSPACE_REQUIRED` / `VENDOR_WORKSPACE_REQUIRED` with 0 writes on rejection; preserves `vendor_profiles.business_name` & `contact_*` on partial updates | Screens/sheets hydrate from `GET`, handle `401`/`403`/`5xx`/outages with retry & double-submit locks, preserve untouched business/contact fields | Jest `uo08-phase-f-regressions.spec.ts` + `PG-G2..G3` + Flutter `workspace_integration_phase_g_test.dart` |
| `PATCH /me/vendor-services/:id` | `assertWorkspaceRole(..., 'vendor')` before read-only vendor lookup; rejects non-vendors with `403`, cross-user/tenant with `404` | Surfaces error cleanly without faking local state | Jest D5 + Phase F driver F-D5-1..6 |
| `POST /me/active-workspace` | Updates `users.last_active_workspace` only for active workspace | `WorkspaceSwitcher` filters to `WorkspaceStatus.active`, posts switch, updates provider & routes | Flutter `workspace_integration_phase_g_test.dart` |

---

## 8. Remaining Risks & Untested Flows

1. **Live Supabase verification (`UO_08_LIVE_VERIFICATION_BLOCKED`):**
   - Flutter widget & `IdentityApi` integration tests exercise the real widget tree, Riverpod providers, and `IdentityApi` JSON/HTTP error mapping over `package:http/testing.dart` `MockClient` and overridden auth/taxonomy providers, **not** live staging Supabase Auth or a running remote API.
   - Real Supabase JWT minting/refresh (`OwambeApiAuth.ensureFreshAccessToken`, `syncUserAppMetadata` post-`COMMIT`), email verification links, and production network latency/RLS behavior remain unverified locally by design.
2. **Legacy data topologies in live environments:**
   - Live accounts that hold a `vendor_profiles` or `organizer_profiles` deep link *without* the corresponding `user_roles` entry (`client`/`organizer`/`vendor`/`vendor_pending`) will now receive HTTP `403 *_WORKSPACE_REQUIRED` on profile writes until they activate the workspace. Live user enumeration was not performed.
3. **Untouched pre-existing Flutter analyzer backlog:**
   - `439` pre-existing analyzer issues (`112` warnings, `327` infos, `0` errors) remain in untouched modules outside Phase G scope.
4. **Phases 14–18 Freeze:**
   - Frozen Phase 14–18 modules (publishing, RSVP, check-ins, organizer finance, read-only analytics) were not modified and were not re-QA'd live.
5. **Direct HTTP-level `phase-d` / `phase-f` driver re-run after D2b:**
   - After the Phase G `saveOnboardingDraft` fix, D2b was verified by Jest unit/contract tests (`6` cases) and direct Nest service execution against real `uo08_scratch` PostgreSQL (`PG-G1`..`PG-G3`, plus `verify-lg5-scratch.cjs` `PG-1`..`PG-4`). The long `phase-f/driver.cjs` HTTP suite (which uses 65 s throttle quiet windows) was not re-run since it was already `38 PASS / 0 FAIL` on the underlying Phase F code and `saveOnboardingDraft` is covered directly on `uo08_scratch` via `PG-G1`.

---

## 9. Git, Secret-Safety, and Database Preservation Evidence

- **Git state at completion:**
  - Branch: `rv_code`
  - `HEAD`: `3c40da3` (`git stash list` empty; no resets, cherry-picks, switches, or worktrees performed after Phase G resumed)
  - Uncommitted files at completion: `mobile/lib/core/api/identity_api.dart`, `mobile/test/features/workspace_integration_phase_g_test.dart`, and `docs/UO_08_PHASE_G_FLUTTER_INTEGRATION_VERIFICATION_REPORT.md` (no `.env` or secret files tracked or staged).
- **`owanbe` database fingerprint (`node .uo08-local/phase-f/fp.cjs`) — Before vs After Phase G:**

| Table Hash | Phase F Baseline (`owanbe_fingerprint_phase_f_before.txt`) | Post-Phase G Check (`fp.cjs`) | Match |
|---|---|---|---|
| `fp_users` | `2e16d32719ecd1a804281e54c1f9ae00` | `2e16d32719ecd1a804281e54c1f9ae00` | Yes |
| `fp_attendee` | `d53d57931d264f6ff12826b7db31e6ee` | `d53d57931d264f6ff12826b7db31e6ee` | Yes |
| `fp_organizer` | `f4a4cb90ae0232c0eafedce8e26d751a` | `f4a4cb90ae0232c0eafedce8e26d751a` | Yes |
| `fp_vendor` | `9932722477e32e5fad244dfc3033070b` | `9932722477e32e5fad244dfc3033070b` | Yes |
| `fp_user_roles` | `5cc209dfdd36219b57c497e1eb5e5dee` | `5cc209dfdd36219b57c497e1eb5e5dee` | Yes |
| `fp_vendors` | `3699831be8c1c369a54cb604ec94a215` | `3699831be8c1c369a54cb604ec94a215` | Yes |
| `fp_organizers` | `e373448f9764debaf2f51efc3dcb63c1` | `e373448f9764debaf2f51efc3dcb63c1` | Yes |
| `fp_vendor_services` | `e3604e1c998bf33b93b4096019df814a` | `e3604e1c998bf33b93b4096019df814a` | Yes |
| `count_users` | `10` | `10` | Yes |

- **Supabase & secret safety:** Guard counter `0`; zero live tokens, passwords, or service-role secrets appear in any Phase G code, test, or report artifact.

---

**Final UO-08 Status:** **`UO_08_LIVE_VERIFICATION_BLOCKED`**
