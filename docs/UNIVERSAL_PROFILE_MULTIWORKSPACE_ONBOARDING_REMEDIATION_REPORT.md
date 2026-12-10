# Universal Profile & Multi-Workspace Onboarding — Remediation Report (UO-01 … UO-07)

Branch: `rv_code` @ `9118e90` (pre-existing dirty tree preserved). Scope: local implementation and local automated tests only.
Basis: `docs/UNIVERSAL_PROFILE_MULTIWORKSPACE_ONBOARDING_AUDIT.md`.

**Not done (by instruction):** no commit/push/merge, no deploy, no DB migration or SQL change, no Supabase config change, no email sent, no new test account, no mutation of `invify3@gmail.com`, no live/staging calls. No branch switch, reset, clean or stash.

---

## 1. Files changed

### Backend (`services/api`)
| File | Change |
|---|---|
| `src/modules/users/workspace.util.ts` | `deriveWorkspaceStatus` no longer takes `userOnboardingComplete`; active ⇔ role present AND (`activated_at` OR `onboarding_step === 'complete'`). |
| `src/modules/users/workspace.service.ts` | `listWorkspaces` stops passing the user flag; `loadUserContext` derives attendee completion from the attendee record (legacy `client` role without an `attendee_profiles` row still treated as complete). |
| `src/modules/users/phone.util.ts` (new) | `normalizeE164Phone`. |
| `src/modules/users/dto/update-global-profile.dto.ts` | Added `phoneE164`, `completeOnboarding`. |
| `src/modules/users/users.service.ts` | `MeResponseDto.phoneE164`; `getMe` selects `u.phone_e164`; `updateGlobalProfile` validates/normalizes phone and handles the completion flag. |
| `src/modules/users/auth-signup.service.ts` | `completeOnboarding(workspace)` is workspace-scoped and never writes `users.display_name` / `users.phone_e164` / `users.onboarding_complete`. Legacy no-workspace call kept for compatibility. |
| `test/universal-profile-identity.spec.ts` (new) | 49 tests. |

### Flutter (`mobile`)
| File | Change |
|---|---|
| `lib/core/api/identity_api.dart` | `AuthMeResult.phoneE164`; `updateGlobalProfile(phoneE164, completeOnboarding)`. |
| `lib/identity/user_identity.dart` | `phoneE164` on `OwanbeUserIdentity`. |
| `lib/identity/workspace_lifecycle.dart` | `needsUniversalProfile`, `postLoginDestination`, `afterUniversalProfileDestination`. |
| `lib/auth/app_entrypoint.dart` | `signedInDestination` delegates to `WorkspaceLifecycle`. |
| `lib/router/experience_routes.dart` | `/hub/join`, `/onboarding/profile`, `isUniversalProfilePath`, `isHubPath` covers join. |
| `lib/router/experience_onboarding.dart` | `universalProfileRouteGuard`. |
| `lib/router/app_router.dart` | Guard wired before workspace guard; `/onboarding/profile` route; `/hub/join` nested route; `unifiedIdentityRedirectForTest`. |
| `lib/router/router_notifier.dart` | Re-evaluates redirect when `onboardingComplete` / workspace signature changes. |
| `lib/features/onboarding/screens/universal_profile_onboarding_screen.dart` (new) | First-time profile screen. |
| `lib/features/home/widgets/hub_global_profile_edit_sheet.dart` | Phone field, onboarding mode, error mapping. |
| `lib/profile/repository/global_profile_repository.dart`, `profile_validators.dart`, `profile_edit_layout.dart` | Phone/completion plumbing, `optionalPhone`/`requiredName`, `guardPop`. |
| `lib/features/home/screens/join_owanbe_as_screen.dart` | `open` uses `context.push('/hub/join')`; proper back handling. |
| `lib/portals/attendee/screens/attendee_onboarding_screen.dart` | Persists attendee-only fields to `attendee_profiles`. |
| `lib/features/identity/screens/organizer_onboarding_screen.dart` | Prefill from canonical profile. |
| `lib/features/vendor/screens/vendor_onboarding_screen.dart` | No longer writes personal display name/phone; business name only goes to the vendor record. (File was already dirty; edits are minimal.) |

### Tests
New: `test/identity/universal_profile_routing_test.dart`, `test/features/onboarding/universal_profile_onboarding_test.dart`, `test/features/home/join_owanbe_as_navigation_test.dart`, `services/api/test/universal-profile-identity.spec.ts`.
Updated (intentional behavior change, assertions not loosened to hide failures): `test/workspace_platform_test.dart`, `test/identity/unified_identity_phase1_test.dart`.

## 2. Existing components reused
`ProfileEditLayout`, `ProfileEditController.runSave`, `ProfileValidators`, `GlobalProfileRepositoryImpl`, `HubGlobalProfileEditSheet` (extended, not duplicated), `AttendeeProfileRepository`, `JoinOwanbeAsScreen`, `WorkspaceLifecycle`, `experienceWorkspaceRouteGuard`, `UserIdentityNotifier`, `PATCH /v1/me/profile`. No new profile table, no second profile model.

## 3. API contract changes (additive, backward compatible)
- `GET /v1/me` → adds `phoneE164: string | null`.
- `PATCH /v1/me/profile` accepts:
  - `phoneE164?: string | null` — normalized server-side to E.164 (`^\+[1-9]\d{7,14}$`; `0…` → `+234…`, `00…` → `+…`); empty/null clears; invalid → **400 `INVALID_PHONE`**.
  - `completeOnboarding?: true` — sets `users.onboarding_complete = true` only if first name, last name and display name are all present (after merging with stored values); otherwise **422 `PROFILE_INCOMPLETE`** with a `missing` array.
- Partial edits (no `completeOnboarding`) never change the flag.
- `completeOnboarding(workspace)` (signup/workspace service) no longer touches `users` fields.

## 4. Routing changes
- New `/onboarding/profile` (UniversalProfileOnboardingScreen) and declarative child route `/hub/join`.
- One decision function: `WorkspaceLifecycle.needsUniversalProfile` = identity known ∧ `!onboardingComplete` ∧ no active workspace ∧ not (workspace list failed to load with roles present) ∧ not fully suspended.
- `universalProfileRouteGuard` (in `_unifiedIdentityRedirect`):
  - needs profile → hub/workspace/activation/customer-auth/legacy-portal-auth/`/walkthrough` redirect to `/onboarding/profile`;
  - doesn't need it and is on `/onboarding/profile` → `afterUniversalProfileDestination` (Hub if any workspace is active, else `/hub/join`);
  - identity null/loading/error → never redirects (no trap, no loop); public routes untouched.
- Incomplete workspaces still resume their own onboarding via the existing per-workspace guards.
- `JoinOwanbeAsScreen.open` is a GoRouter push; Back pops (falls back to `/hub`); entering an active workspace uses `go`, which removes the selection page; deep link `/hub/join` builds `[/hub, /hub/join]`.

## 5. Independent workspace completion
Workspace status derives only from that workspace's own record (`activated_at` or `onboarding_step === 'complete'`) plus role presence. `users.onboarding_complete` is now exclusively the universal-profile flag and no longer influences attendee/organizer/vendor status. Completing the universal profile activates nothing; completing one workspace does not affect the others. Covered by tests with an invify3-like state (universal complete, all workspaces in progress).

## 6. Canonical identity integrity
- One `users.id` for all workspaces; `users.display_name`, `users.phone_e164`, first/last name are written only by `PATCH /me/profile` (and the legacy no-workspace path).
- Vendor business name/phone are stored in `vendor_profiles` only; the vendor screen no longer sends `display_name` to Supabase `updateUser` nor a phone to `completeOnboarding`.
- Organizer/vendor ON CONFLICT updates use the trimmed workspace display name only for the workspace tables.
- No duplicate profile records created (existing tables, `ON CONFLICT` upserts).

## 7. Attendee / organizer / vendor separation
- Attendee: preferred categories, accessibility, dietary, notification/privacy → `attendee_profiles` via existing repository, then `completeOnboarding(workspace: 'client')`. Offline fake-success fallback removed.
- Organizer: prefilled from canonical profile; writes to `organizer_profiles` only.
- Vendor: business data to `vendor_profiles` only; prefilled but never writes back to `users`.
- Not added (per instruction): date of birth, gender, residential address.

## 8. Test results

| Suite | Result |
|---|---|
| NestJS `tsc --noEmit` | **PASS** (no output) |
| NestJS full jest | **PASS** — 26 suites, 156 tests (incl. 49 new in `universal-profile-identity.spec.ts`) |
| Flutter `test/features/onboarding` (10 tests: prefill, required validation, client phone validation, success → completeOnboarding sent + routes to `/hub/join`, API error + retry, network error, no fabricated completion, duplicate-tap guard, non-onboarding sheet never sends flag, error mapping) | **PASS** |
| Flutter `test/features/home/join_owanbe_as_navigation_test.dart` (6) | **PASS** |
| Flutter `test/identity/*` incl. `universal_profile_routing_test.dart` | **PASS** |
| Flutter `flutter analyze` on changed areas | **PASS** — 0 errors (existing warnings/infos only) |
| Flutter full `flutter test` | **PARTIAL** — 263 pass, 5 fail (below) |
| Live / staging end-to-end | **NOT_TESTED** (not authorized) |
| Real device / Android back-gesture behavior | **NOT_TESTED** |
| Flutter vendor-screen test asserting the outgoing request body | **NOT_IMPLEMENTED** (covered at the backend level only) |

Failing Flutter tests (none exercise code I changed; code under test is unmodified in `git status`; baseline not re-run on a clean tree because stash/reset was forbidden):
1. `workspace_platform_test.dart` — "launcherDestination routes by workspace status" (expects `/home`, gets `/organizer`): stale pre-existing expectation; I did not edit it to force a pass.
2. `attendee_flow_scaffold_test.dart` — "provides Material context for Chip widgets".
3. `event_desktop_registry_test.dart` — "desktopSections exposes planning and commerce modules for private events".
4. `vendor_services_availability_null_test.dart` — 2 tests (EosTokens / theme-related).

## 9. Migration requirements
**None.** Uses existing columns (`users.phone_e164`, `users.onboarding_complete`, workspace profile columns). No SQL written or applied. The untracked `infra/db/074_rental_bookings_buyer_context.sql` pre-dates this work and was not touched.

## 10. Remaining limitations
- Semantics change of `users.onboarding_complete`: accounts where it was set `true` by an older workspace flow are treated as having a complete universal profile even if first/last name were never captured. Such users are not blocked, but may have sparse canonical data until they edit their profile. Consider a later opt-in backfill/prompt (needs separate approval).
- Conversely, an account with `onboarding_complete=false` but an already active workspace is not forced through `/onboarding/profile` (by design, to avoid blocking returning users).
- Legacy no-workspace `completeOnboarding` path still writes `users` fields (kept for older clients).
- Phone normalization defaults `0…` to Nigeria (+234); other national formats must be entered with `+`/`00`.
- Mobile app must be rebuilt/redeployed together with the API; an old client against the new API keeps working (additive contract) but won't show the new screen.
- Frozen Phase 14–18 modules were not modified.

## 11. Next live-testing steps (require explicit approval before any mutation)

**Controlled plan for `invify3@gmail.com` — nothing below has been run.**

0. Pre-approval checklist: confirm target environment, confirm API build with these changes is deployed to staging (separate approval), take a read-only snapshot of the account's `users` / `attendee_profiles` / `organizer_profiles` / `vendor_profiles` rows (secrets redacted), and approve restoration SQL.
1. **Read-only (no approval needed once env is deployed):** sign in; `GET /v1/me` and `GET /v1/me/workspaces` — expect `phoneE164` present, workspace statuses derived from their own records only, user flag no longer activating workspaces; verify routing: returning user lands on Hub, not `/onboarding/profile`; `/hub/join` deep link + Back.
2. **Approved mutation A (universal profile edit):** `PATCH /me/profile` partial edit (e.g. company) → verify `onboarding_complete` unchanged and no workspace table writes. Then a phone edit with an invalid value (expect 400 `INVALID_PHONE`) and a valid value (expect E.164), then restore original values.
3. **Approved mutation B (workspace independence):** in an in-progress workspace, complete only that workspace's onboarding → verify only that workspace flips to active, `users.display_name`/`phone_e164` unchanged (vendor business name/phone must not leak), other workspaces unchanged.
4. **Approved mutation C (attendee persistence):** submit attendee onboarding; verify `attendee_profiles` row contains the attendee-only fields and no duplicate rows.
5. **Switching:** switch attendee ↔ organizer ↔ vendor with no re-login; same `userId` throughout.
6. **First-time flow:** requires a fresh account; creating one needs separate explicit approval (none created here).
7. Report each step PASS / FAIL with redacted evidence; restore any changed data.

**Stopping here — awaiting separate authorization for live end-to-end testing.**
