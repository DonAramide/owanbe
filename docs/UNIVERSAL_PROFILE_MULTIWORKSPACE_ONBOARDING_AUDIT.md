# OWANBE — UNIVERSAL PROFILE & MULTI-WORKSPACE ONBOARDING AUDIT (PHASE UO-AUDIT)

**Date:** 2026-12-02  
**Branch / HEAD:** `rv_code` @ `9118e90`  
**Mode:** Strictly Read-Only Discovery Audit (no source code, schema, data, Auth, or deployment modifications)  
**Deliverable:** `docs/UNIVERSAL_PROFILE_MULTIWORKSPACE_ONBOARDING_AUDIT.md`

---

## Executive Summary

**The Universal Profile infrastructure is already largely implemented in both NestJS and Flutter — it is NOT missing at the backend or shared-component level; it is disconnected from post-login onboarding navigation, omitted from `UpdateGlobalProfileDto` for `phoneE164`, and semantically hijacked by Attendee onboarding (`users.onboarding_complete`).**

| Audit Area | Verdict | Core Finding |
|---|---|---|
| Canonical Identity & Auth (`ensure-user`, `/auth/me`) | **PASS** | Single Supabase `sub` = single `users.id`; `IdentitySyncCoordinator` hydrates `userIdentityProvider` automatically after sign-in. |
| Backend Global Profile (`users` + `PATCH /v1/me/profile`) | **PARTIAL** | `049_global_user_profile.sql`, `UsersService.updateGlobalProfile`, and `PATCH /me/profile` exist and persist shared fields on `users` — **but** `UpdateGlobalProfileDto` lacks `phoneE164` and `updateGlobalProfile` never sets a universal-profile completion flag. |
| Flutter Global Profile UI (`mobile/lib/profile/` + `HubGlobalProfileEditSheet`) | **PARTIAL** | Reusable `mobile/lib/profile/` package and `HubGlobalProfileEditSheet` already exist — **but** are only wired as an optional `"Edit Profile"` bottom sheet on Hub Tab 2 (`HomeProfileTab`) and `AttendeeProfileCardSheet`, with **no onboarding route or gate**. |
| Post-Login & Hub Routing (`WorkspaceLifecycle`, `_unifiedIdentityRedirect`) | **BLOCKED** | `WorkspaceLifecycle.postLoginDestination()` unconditionally returns `/hub`, `_unifiedIdentityRedirect()` never checks universal profile completion, and `CustomerHomeWelcomeTab` (`"Explore Owanbe"`) pushes `JoinOwanbeAsScreen` imperatively with zero profile gate. |
| Workspace Isolation vs Completion State (`deriveWorkspaceStatus`, `completeOnboarding`) | **PARTIAL** | Per-workspace tables (`attendee_profiles`, `organizer_profiles`, `vendor_profiles`) are cleanly 1:1 per `(tenant_id, user_id)`, **but** `completeOnboarding(workspace: 'client')` sets global `users.onboarding_complete = true`, and `deriveWorkspaceStatus` leaks `userOnboardingComplete` to mark un-onboarded `organizer`/`vendor` roles as `active`. |
| Navigation Stack (`JoinOwanbeAsScreen` + `AttendeeOnboardingScreen`) | **PARTIAL** | `JoinOwanbeAsScreen.open` uses imperative `Navigator.of(context).push(PageRouteBuilder(...))` rather than a `GoRoute`, while `openHomeWorkspace` uses `context.push(...)` without closing it — leaving `"Join Owanbe As"` in the imperative stack behind/after declarative GoRouter transitions. |
| Test Account (`invify3@gmail.com`) | **PASS** (read-only verified) | Single canonical UUID `0b012085-1753-495b-8a8a-2ba7ba9e9bbf` across Auth, `users`, `user_roles`, and all three workspace profiles (`in_progress`/`profile`/`personal`, all `activated_at = NULL`, `onboarding_complete = false`); all global profile columns except `display_name = "Invify3"` are `NULL`/empty. |

---

## 1. Current Observed Flow

Live user walkthrough reported on a newly authenticated account:

1. **Owanbe landing page:** User lands on `/hub` (`OwanbeHomeScreen`, Tab 0 = `CustomerHomeWelcomeTab`) showing *"Bringing every event to your doorstep."* and gold CTA **`Explore Owanbe`**.
2. **Click `"Explore Owanbe"`:** Triggers `CustomerHomeWelcomeTab._openJoinAs()` (`mobile/lib/features/home/widgets/customer_home_welcome_tab.dart:36`).
3. **Attendee setup screen appears:** User sees `AttendeeOnboardingScreen` (`/attendee/onboarding`, `mobile/lib/portals/attendee/screens/attendee_onboarding_screen.dart:135-176`).
4. **Screen contents observed:**
   - AppBar title: `Attendee setup`
   - Headline: `Welcome, guest`
   - Field 1: `Full name`
   - Field 2: `Phone (optional)`
   - Primary CTA: `Continue to Attendee Portal`
5. **After continuing:** Application displays **`Join Owanbe As`** (`JoinOwanbeAsScreen`, `mobile/lib/features/home/screens/join_owanbe_as_screen.dart:135-170`) listing:
   - `Attendee`
   - `Organizer`
   - `Vendor`

| Observation Check | Status | Evidence |
|---|---|---|
| Exact screen matching Step 1–2 | **PASS** | `CustomerHomeWelcomeTab` renders `"Explore Owanbe"` (`CustomerHomeExploreButton`, `customer_home_design.dart:102`) on `/hub`. |
| Exact screen matching Step 3–4 | **PASS** | `AttendeeOnboardingScreen` renders `"Attendee setup"`, `"Welcome, guest"`, `"Full name"`, `"Phone (optional)"`, `"Continue to Attendee Portal"` (`attendee_onboarding_screen.dart:135-176`). |
| Exact screen matching Step 5 | **PASS** | `JoinOwanbeAsScreen` renders `"Join Owanbe As"` with `Attendee`, `Organizer`, `Vendor` (`join_owanbe_as_screen.dart:36-61, 135`). |
| Observed skipping of Universal Profile Onboarding | **PASS** (confirmed defect) | No route, redirect, or Hub trigger navigates to `HubGlobalProfileEditSheet` or any universal profile onboarding screen after sign-in or before workspace selection. |

---

## 2. Intended Flow

Per `docs/UNIFIED_IDENTITY_PRODUCT_ARCHITECTURE.md` and Phase UO-AUDIT architectural requirements:

1. **Authenticate once:** Supabase Auth sign-up / sign-in → `POST /v1/auth/ensure-user` creates one canonical `public.users` row.
2. **A — Universal Profile Onboarding (first-time only, once per human):** Collect/confirm shared personal identity (`first_name`, `last_name`, `display_name`, `phone_e164`, optional `avatar_url`, `bio`, `occupation`, `company`, `interests`, `social_links`) once on `users`, setting a universal profile completion state.
3. **B — Workspace Selection (`Join Owanbe As` / Hub):** User chooses `Attendee`, `Organizer`, or `Vendor` without re-authenticating or re-entering shared personal profile details.
4. **C — Workspace-Specific Onboarding:**
   - **Attendee:** Event preferences, accessibility, dietary, emergency contact, notifications, privacy (`attendee_profiles`), **not** asking for universal full name/phone again.
   - **Organizer:** Organization identity, verification/jurisdiction metadata, support contact, branding (`organizer_profiles` + `organizers`), **not** re-asking personal display name/phone as if it were global user setup.
   - **Vendor:** Business name, capability (`SERVICE_PROVIDER`/`RENTAL_PROVIDER`), categories, location, hours, services/pricing (`vendor_profiles` + `vendors`), **not** overwriting global `users.display_name` / `users.phone_e164`.
5. **D — Workspace Activation:** `POST /v1/me/roles/activate` + workspace onboarding completion sets that specific workspace's `onboarding_step = 'complete'` and `activated_at` without contaminating sibling workspaces.
6. **E — Hub Switching:** Authenticated user navigates via `/hub` or `WorkspaceSwitcher` between activated workspaces using the same JWT/session.

---

## 3. Complete Route / Navigation Trace (Phase A)

### 3.1 Step-by-Step Code Trace: Cold Start → Auth → Hub → Workspace Onboarding

| Step | Trigger / Source Location | Method / Widget | Destination / API / State Change | Status |
|---|---|---|---|---|
| 1. App entry | `mobile/lib/main.dart:12-30` | `main()` → `bootstrapSupabase()` → `OwambeApp` | Mounts `MaterialApp.router(routerConfig: ref.watch(goRouterProvider))` (`mobile/lib/app.dart:11-21`). Initial location: `'/'` (`app_router.dart:197`). | **PASS** |
| 2. Splash bootstrap | `mobile/lib/features/public/screens/splash_screen.dart:28-43`; `mobile/lib/core/bootstrap/app_bootstrap.dart:38-230` | `AppBootstrapNotifier.start()` → `_finishReady()` → `_destination()` | If signed out & `show_walkthrough == true`: `/walkthrough`. If signed out & false: `/auth`. **If signed in: `AppEntrypoint.signedInDestination()` = `/hub` (`app_entrypoint.dart:57-61`).** | **PASS** |
| 3. Router guard on `/` / `/walkthrough` | `mobile/lib/router/app_router.dart:88-190` | `_unifiedIdentityRedirect()` | Password recovery check → Admin/Customer binary isolation → `experienceWorkspaceRouteGuard()` → if `session == null` on protected route → `/auth`. When signed in on `/auth`, `/portal-gate`, or `/walkthrough` (line 174-177): returns `WorkspaceLifecycle.postLoginDestination(identity)` = **`/hub`**. | **PASS** |
| 4. Universal Sign-Up / Sign-In | `mobile/lib/features/auth/screens/universal_auth_screen.dart:83-130, 160-178` | `_submitEmail()` → `AuthNotifier.signUpUniversalWithEmail()` / `signInUniversalWithEmail()` | Creates/signs in Supabase Auth user → sets `authSessionProvider` → calls `ref.read(userIdentityProvider.notifier).refresh()`. | **PASS** |
| 5. Identity Hydration | `mobile/lib/identity/identity_provider.dart:22-72`; `mobile/lib/identity/identity_sync.dart:25-39` | `UserIdentityNotifier._loadIdentity()` → `IdentitySyncCoordinator.synchronize()` | Calls **`POST /v1/auth/ensure-user`** (`WorkspaceService.ensureUser`) then **`GET /v1/auth/me`** (`AuthMeController.me` → `UsersService.getMe`), then `AuthNotifier.applyIdentityFromApi(me)`. | **PASS** |
| 6. Post-Login Destination | `mobile/lib/identity/workspace_lifecycle.dart:8-10`; `mobile/lib/identity/experience_navigation.dart:51-52` | `WorkspaceLifecycle.postLoginDestination(identity)` | **Hardcoded return: `ExperienceRoutes.hub` (`/hub`). Never checks `onboardingComplete` or missing global profile fields.** | **PARTIAL** (defect) |
| 7. Landing Page (`/hub`) | `mobile/lib/features/home/screens/owanbe_home_screen.dart:21-114`; `mobile/lib/features/home/widgets/customer_home_welcome_tab.dart:10-195` | `OwanbeHomeScreen` (`_tabIndex = 0` → `CustomerHomeWelcomeTab`) | Displays `"Bringing every event to your doorstep."` + `"Explore Owanbe"` button + `⋮` button. Bottom nav has tabs: `0=Home`, `1=Activity`, `2=Profile`. **No profile onboarding check or prompt on tab 0.** | **PARTIAL** (defect) |
| 8. Tap `"Explore Owanbe"` | `mobile/lib/features/home/widgets/customer_home_welcome_tab.dart:36`; `mobile/lib/features/home/screens/join_owanbe_as_screen.dart:16-35` | `_openJoinAs()` → `JoinOwanbeAsScreen.open(context)` | Calls **`Navigator.of(context).push<void>(PageRouteBuilder(...))`** — pushes `JoinOwanbeAsScreen` (`"Join Owanbe As"`) as an **imperative pageless route** on the root `Navigator` (not a `GoRoute`). | **PARTIAL** (stack defect) |
| 9. Tap workspace on `"Join Owanbe As"` | `mobile/lib/features/home/screens/join_owanbe_as_screen.dart:155-167`; `mobile/lib/features/home/home_workspace_actions.dart:10-32` | `openHomeWorkspace(context, ref, ws, state)` | Switch on `WorkspaceStatus`:<br>• `active` → `activeWorkspaceProvider.switchTo(ws)` + `context.go('/attendee' \| '/organizer' \| '/vendor')`<br>• `inProgress` → **`context.push('/<ws>/onboarding')`** (does NOT pop `JoinOwanbeAsScreen`!)<br>• `notActivated` → **`context.push('/activate/<ws>')`** | **PARTIAL** (defect) |
| 10. Workspace Activation (if `notActivated`) | `mobile/lib/features/activation/screens/workspace_activation_screen.dart:26-43` | `_beginActivation()` | Calls `POST /v1/me/roles/activate`, updates `activeWorkspaceProvider`, refreshes `userIdentityProvider`, then **`context.go(ExperienceRoutes.onboardingFor(widget.workspace))`**. | **PASS** |
| 11. Workspace Guard on `/attendee*`, `/organizer*`, `/vendor*` | `mobile/lib/router/experience_onboarding.dart:11-41` | `experienceWorkspaceRouteGuard()` | If `notActivated` → `/activate/<ws>`. If `inProgress` and not already an onboarding path → `/<ws>/onboarding`. If `suspended` → `/hub`. **Does not check universal profile.** | **PASS** |
| 12. Attendee Setup (`/attendee/onboarding`) | `mobile/lib/portals/attendee/screens/attendee_onboarding_screen.dart:53-110` | `AttendeeOnboardingScreen._complete()` → `_goPostOnboarding()` | Updates Supabase `user_metadata.display_name`, calls `POST /v1/auth/complete-onboarding` (`workspace: 'client'`), refreshes `userIdentityProvider`, executes **`context.go('/attendee')`**. | **PARTIAL** (acts as surrogate global form) |
| 13. Organizer Onboarding (`/organizer/onboarding`) | `mobile/lib/features/identity/screens/organizer_onboarding_screen.dart:41-145` | `OrganizerOnboardingScreen` 4-step wizard (`_markEmailVerified`, `_savePhone`, `_saveProfile`, `_saveOrganization`) | Calls `PUT /v1/me/organizer-profile` then `POST /v1/auth/complete-onboarding` (`workspace: 'organizer'`), refreshes identity, calls `context.go('/organizer')`. | **PASS** (re-asks name/phone) |
| 14. Vendor Onboarding (`/vendor/onboarding`) | `mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart:367-573` | `VendorOnboardingScreen._finish()` | Calls `PATCH /v1/me/vendor-profile`, capability APIs, updates Supabase `user_metadata`, calls `POST /v1/auth/complete-onboarding` (`workspace: 'vendor'`) passing business `displayName` + `phone`, refreshes identity, calls `context.go('/vendor')`. | **PARTIAL** (overwrites `users.display_name` & `users.phone_e164`) |
| 15. Hub Return / Workspace Switching | `mobile/lib/features/workspace/widgets/workspace_experience_shell.dart:73-108`; `workspace_switcher.dart:41-116` | `ExperienceNavigation.returnToHub(context)` → `EnterpriseNavigationService.returnToHub()` | `router.go('/hub')`, preserving JWT and session; `WorkspaceSwitcher` calls `activeWorkspaceProvider.switchTo(ws)` + `context.go(...)`. | **PASS** |

### 3.2 Dead / Disconnected Routing & Guard Artifacts Found

| Artifact | Location | Current Status | Status |
|---|---|---|---|
| `PortalRoutes.needsOnboarding(AuthSession)` | `mobile/lib/router/portal_routes.dart:54-61` | Defined, checks `!session.onboardingComplete` or placeholder display name — **zero callers in `mobile/lib`**. | **NOT_FOUND** (callers) |
| `organizerOnboardingRedirect(WidgetRef)` | `mobile/lib/features/identity/screens/organizer_onboarding_screen.dart:210-226` | Defined — **zero callers in `mobile/lib`**. | **NOT_FOUND** (callers) |
| `OnboardingFormScreen` (`/onboarding/complete`) | `mobile/lib/applications/owanbe_customer/screens/onboarding_form_screen.dart:24-426`; `app_router.dart:484-496` | Legacy single-role form with `Future.delayed(1s)` mock (no API call); **zero navigation callers**. | **PARTIAL** (legacy stub) |
| `LivingHomeFeed` | `mobile/lib/features/home/widgets/living_home_feed.dart:18` | Older Hub workspace-card launcher feed; replaced in `OwanbeHomeScreen` Tab 0 by `CustomerHomeWelcomeTab` (now only `HomeProfileTab` renders compact workspace cards). | **PARTIAL** (superseded on Tab 0) |

---

## 4. Existing Universal Profile Components (Phase B)

Keyword searches across `mobile/` and `services/api/` and `infra/db/` (`UniversalProfile`, `UserProfile`, `ProfileCompletion`, `Onboarding`, `completeOnboarding`, `ensure-user`, `display_name`, `full_name`, `phone`, `avatar_url`, `date_of_birth`, `address`, `profileCompletionPct`) confirm:

### 4.1 What Already Exists

| Layer | Component / File | Symbol / Widget / Method | Route / Trigger | Status |
|---|---|---|---|---|
| **DB Schema** | `infra/db/049_global_user_profile.sql:6-24` | `ALTER TABLE users` | Extends `users` with `first_name`, `last_name`, `avatar_url`, `bio`, `occupation`, `company`, `interests`, `social_links`. | **PASS** |
| **DB Schema** | `infra/db/owanbe_core.sql:85-98`; `045_portal_signup.sql:4-7`; `046_unified_identity.sql:58-60` | `users` base & identity columns | `id`, `tenant_id`, `email`, `phone_e164`, `display_name`, `status`, `onboarding_complete`, `last_active_workspace`. | **PASS** |
| **NestJS DTO** | `services/api/src/modules/users/dto/update-global-profile.dto.ts:13-60` | `UpdateGlobalProfileDto` | Validates `firstName`, `lastName`, `displayName`, `avatarUrl`, `bio`, `occupation`, `company`, `interests`, `socialLinks`. (**Gap:** no `phoneE164`, no `dateOfBirth`, no `address`). | **PARTIAL** |
| **NestJS Service** | `services/api/src/modules/users/users.service.ts:72-197` | `UsersService.getMe`, `UsersService.updateGlobalProfile` | Reads/writes global fields on `users` only; derives `display_name` from `first_name + last_name` if `displayName` omitted; never writes workspace tables. | **PASS** |
| **NestJS Controller** | `services/api/src/modules/users/workspace.controller.ts:62-67` | `WorkspaceController.updateGlobalProfile` (`PATCH /v1/me/profile`) | Saves global Hub profile and returns updated `MeResponseDto`. | **PASS** |
| **NestJS Controller** | `services/api/src/modules/users/auth-me.controller.ts:13-19` | `AuthMeController.me` (`GET /v1/auth/me`) | Returns global profile fields + `roles` + `onboardingComplete` + `lastActiveWorkspace` + `workspaces[]`. | **PASS** |
| **Flutter Identity Model** | `mobile/lib/identity/user_identity.dart:4-96`; `mobile/lib/core/api/identity_api.dart:49-87, 420-507` | `OwanbeUserIdentity`, `AuthMeResult`, `IdentityApi.fetchMe`, `IdentityApi.updateGlobalProfile` | Hydrates and updates all `users` global profile fields except `phoneE164` (note `OwanbeUserIdentity` does **not** currently parse/store `phoneE164`!). | **PARTIAL** |
| **Flutter Shared Profile Infra** | `mobile/lib/profile/` (`profile.dart`, `profile_edit_layout.dart`, `profile_edit_controller.dart`, `profile_validators.dart`, `profile_avatar_editor.dart`, `profile_media_uploader.dart`, `profile_text_field.dart`, `profile_text_area.dart`, `profile_chip_selector.dart`, `profile_social_links_form.dart`, `profile_network_avatar.dart`, `global_profile_repository.dart`, `profile_repository.dart`) | `ProfileEditLayout`, `ProfileEditController`, `ProfileValidators`, `GlobalProfileRepositoryImpl` | Complete reusable UI chrome, avatar uploader (`POST /media/presign` purpose `'avatar'`), validators, dirty/discard protection, and `PATCH /me/profile` repository. | **PASS** |
| **Flutter Shared Profile UI** | `mobile/lib/features/home/widgets/hub_global_profile_edit_sheet.dart:26-248` | `showHubGlobalProfileEditor`, `HubGlobalProfileEditSheet` | **Existing shared profile form!** Edits `avatar`, `firstName`, `lastName`, `displayName` (required), `bio`, `occupation`, `company`, `interests`, `socialLinks`. Saves via `GlobalProfileRepositoryImpl.save()` + refreshes `userIdentityProvider`. | **PARTIAL** (sheet-only, not routed/gated) |
| **UI Entry Points for Global Profile** | `mobile/lib/features/home/widgets/home_profile_tab.dart:119-123`; `mobile/lib/portals/attendee/screens/attendee_profile_card_sheet.dart:209-216` | `"Edit Profile"` button on Hub Tab 2; `"Edit Global Profile"` button on Attendee card sheet | Only two places in the entire app where `showHubGlobalProfileEditor` is invoked. | **PARTIAL** (buried behind Tab 2) |

### 4.2 Answer to Phase B Questions on Existing Shared Profile Form

- **Does a shared profile form already exist?** **YES** — `HubGlobalProfileEditSheet` (`mobile/lib/features/home/widgets/hub_global_profile_edit_sheet.dart`), backed by `mobile/lib/profile/` (`ProfileEditLayout`, `ProfileEditController`, `GlobalProfileRepositoryImpl`) and `PATCH /v1/me/profile` (`UsersService.updateGlobalProfile`).
- **Its route:** **None.** It is a modal bottom sheet (`showProfileEditSheet`), not registered in `GoRouter` (`app_router.dart`).
- **Its fields:** Avatar (`avatarUrl`), First name (`firstName`), Last name (`lastName`), Display name (`displayName`, required), Bio (`bio`), Occupation (`occupation`), Company (`company`), Interests (`interests`), Social links (`instagram`, `twitter`, `linkedin`, `facebook`, `tiktok`, `youtube`, `website`). *(Does not include `phoneE164`, `dateOfBirth`, or `address`.)*
- **Its save API:** `GlobalProfileRepositoryImpl.save()` → `IdentityApi.updateGlobalProfile()` → `PATCH /v1/me/profile` (plus `MediaApi` presign/PUT when avatar changes) → `userIdentityProvider.notifier.refresh()`.
- **Its completion state:** **None.** `updateGlobalProfile()` does not touch `users.onboarding_complete` or any universal profile completion flag; `HomeProfileTab._overallCompletion()` (lines 21-26) averages only *activated workspace* `profileCompletionPct` values and ignores global profile fields completely.
- **Why it is not shown in the current journey:**
  1. `WorkspaceLifecycle.postLoginDestination()` sends every logged-in user straight to `/hub`.
  2. `OwanbeHomeScreen` opens Tab 0 (`CustomerHomeWelcomeTab`), whereas `showHubGlobalProfileEditor` is only on Tab 2 (`HomeProfileTab`) as an optional `"Edit Profile"` button.
  3. `_unifiedIdentityRedirect()` has no check for universal profile completion or `onboardingComplete`.
  4. `CustomerHomeWelcomeTab` (`"Explore Owanbe"`) navigates straight to `JoinOwanbeAsScreen` without checking whether the user's shared profile has been completed.

### 4.3 Search Hits That Are NOT Universal Profile Implementations

| Symbol / File | Why it is NOT the universal profile | Status |
|---|---|---|
| `UniversalProfileScreen` / `UserProfileScreen` | Does not exist in Flutter or NestJS (`Grep` returned 0 hits). | **NOT_FOUND** |
| `OnboardingFormScreen` (`mobile/lib/applications/owanbe_customer/screens/onboarding_form_screen.dart`) at `/onboarding/complete` | Legacy mock form (`Future.delayed(1s)`), takes single `UserRole`, zero backend calls, zero callers. | **NOT_FOUND** (API persistence) |
| `CustomerProfileScreen` (`mobile/lib/portals/customer/screens/customer_profile_screen.dart`) | Legacy Organizer `"More"` tab (read-only name/email + theme toggle + links to tickets/discover/sign-out). | **PARTIAL** |
| `AttendeeOnboardingScreen` (`/attendee/onboarding`) | Workspace-scoped route for Attendee, though in practice it collects `Full name` + `Phone` and flips `users.onboarding_complete = true`! | **PARTIAL** (conflated) |

---

## 5. Existing Shared Profile Fields (`public.users`)

Verified against `infra/db/owanbe_core.sql`, `045_portal_signup.sql`, `046_unified_identity.sql`, `047_deprecate_signup_portal.sql`, `049_global_user_profile.sql`, `025_phase8_security.sql`, `062_identity_security.sql`, and live Postgres `\d users` via `SELECT` inspection:

| Column (`public.users`) | Type / Default | API Exposure (`GET /auth/me` & `PATCH /me/profile`) | Frontend Consumer | Required / Optional | Notes |
|---|---|---|---|---|---|
| `id` | `UUID PK` | `userId` (`GET /auth/me`) | `OwanbeUserIdentity.userId`, `AuthSession.userId` | Required | Equals Supabase Auth `sub`. |
| `tenant_id` | `UUID FK` | `tenantId` (`GET /auth/me`) | `OwambeApiAuth.resolveTenantId()` | Required | Default tenant `11111111-1111-4111-8111-111111111111`. |
| `email` / `email_normalized` | `TEXT` / generated | `email` (`GET /auth/me`) | `OwanbeUserIdentity.email`, `HomeProfileTab` | Required | Immutable from Auth JWT on `ensureUser`. |
| `display_name` | `TEXT` | `displayName` (`GET /auth/me`, `PATCH /me/profile`, `POST /auth/ensure-user`, `POST /auth/complete-onboarding`) | `HubGlobalProfileEditSheet` (required), `LauncherWelcomeHeader`, `HomeProfileTab`, `AttendeeOnboardingScreen` | Required in Hub editor; auto-derived from `firstName+lastName` or email prefix on `ensureUser` | Overwritten by `AttendeeOnboardingScreen` AND `VendorOnboardingScreen` via `complete-onboarding`! |
| `first_name` | `TEXT` | `firstName` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet` (`ProfileValidators.firstName`, max 80) | Optional | Added by `049`. Never requested during onboarding. |
| `last_name` | `TEXT` | `lastName` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet` (`ProfileValidators.lastName`, max 80) | Optional | Added by `049`. Never requested during onboarding. |
| `phone_e164` | `TEXT` | **Read:** NOT in `GET /auth/me`! **Write:** `POST /auth/complete-onboarding` only (**NOT** in `PATCH /me/profile`) | `AttendeeOnboardingScreen`, `VendorOnboardingScreen` (passes business contact phone!) | Optional | **Gap:** Stored on `users.phone_e164`, yet missing from `MeResponseDto`, `OwanbeUserIdentity`, `UpdateGlobalProfileDto`, and `HubGlobalProfileEditSheet`. |
| `avatar_url` | `TEXT` | `avatarUrl` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet`, `HomeProfileTab`, `AttendeeTopBar`, `AttendeeProfileCardSheet` | Optional | Uploaded via `POST /media/presign` (`purpose: 'avatar'`). |
| `bio` | `TEXT` | `bio` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet`, `HomeProfileTab`, `AttendeeProfileCardSheet` | Optional | Max 1000 chars. |
| `occupation` | `TEXT` | `occupation` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet`, `HomeProfileTab`, `AttendeeProfileCardSheet` | Optional | Max 120 chars. |
| `company` | `TEXT` | `company` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet`, `HomeProfileTab`, `AttendeeProfileCardSheet` | Optional | Max 120 chars. |
| `interests` | `JSONB default '[]'` | `interests` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet`, `HomeProfileTab`, `AttendeeProfileCardSheet` (fallback) | Optional | Max 24 items, max 48 chars each. |
| `social_links` | `JSONB default '{}'` | `socialLinks` (`GET /auth/me`, `PATCH /me/profile`) | `HubGlobalProfileEditSheet`, `AttendeeProfileCardSheet` | Optional | Keys: `instagram`, `twitter`, `linkedin`, `facebook`, `tiktok`, `youtube`, `website`. |
| `onboarding_complete` | `BOOLEAN NOT NULL DEFAULT false` | `onboardingComplete` (`GET /auth/me`) | `HomeProfileTab` verification card; `PortalRoutes.needsOnboarding` (unused) | System flag | Currently flipped to `true` ONLY by `completeOnboarding` when `workspace` is omitted or `'client'`. |
| `last_active_workspace` | `TEXT` | `lastActiveWorkspace` (`GET /auth/me`, `POST /me/active-workspace`, `POST /me/roles/activate`) | `ActiveWorkspaceNotifier`, `OwanbeUserIdentity.suggestedWorkspace` | System hint | `'client' \| 'organizer' \| 'vendor'`. |

---

## 6. Workspace-Specific & Shared Field Ownership Matrix (Phase C)

Legend: **Yes** = persisted in owning table/API; **Mock** = UI-only in disconnected `OnboardingFormScreen` (no DB/API); **Unused** = DB column exists from migration `046` with no API DTO/UI consumer; **—** = not present.

| Information | Canonical Profile (`users`) | Attendee (`attendee_profiles`) | Organizer (`organizer_profiles` / `organizers`) | Vendor (`vendor_profiles` / `vendors`) | Required / Optional | Duplication & Sync Behavior |
|---|---|---|---|---|---|---|
| **Full name** | `users.display_name` (via `AttendeeOnboardingScreen` "Full name" / `ensureUser` / `PATCH /me/profile`) | — (no `full_name` col; `AttendeeOnboardingScreen` writes to `users.display_name`!) | — (`OrganizerOnboardingScreen` step `"Your name"` writes `organizer_profiles.display_name`) | — (`VendorOnboardingScreen` optional `"Display name"` passes to `completeOnboarding` → `users.display_name`!) | Required in `AttendeeOnboardingScreen` & `HubGlobalProfileEditSheet` | **Duplicated in 3 onboarding flows.** `VendorOnboardingScreen` overwrites `users.display_name` with business/vendor display name. |
| **First name / Last name** | `users.first_name`, `users.last_name` (`PATCH /me/profile`, `GET /auth/me`, `HubGlobalProfileEditSheet`) | — | — | — | Optional (`max 80`) | Canonical only on `users` (not duplicated in workspaces). |
| **Display name** | `users.display_name` (`PATCH /me/profile`, `GET /auth/me`) | `attendee_profiles.preferred_display_name` (`GET/PUT/PATCH /me/attendee-profile`, `AttendeeProfileEditScreen`) | `organizer_profiles.display_name` + `organizers.display_name` (`GET/PUT/PATCH /me/organizer-profile`, `OrganizerProfileEditSheet`, `OrganizerOnboardingScreen`) | — (uses `business_name`) | `users.display_name` required on Hub edit; workspace overrides optional | **Duplicated.** Attendee card (`getPublicAttendeeProfile`) prefers `preferred_display_name` then falls back to `users.display_name`. Organizer & global stay independent unless `completeOnboarding` runs. |
| **Email** | `users.email` (immutable auth identity, `GET /auth/me`) | — | `organizer_profiles.support_email` (business support email, `OrganizerProfileEditSheet`) | `vendor_profiles.contact_email` (business email, `VendorOnboardingScreen` required + `VendorProfileEditSheet`) | `users.email` required; business contact emails optional/required in vendor onboarding | Clean distinction (personal auth email vs public business contact email), though Vendor Onboarding prefills from `session.email`. |
| **Phone** | `users.phone_e164` (written by `complete-onboarding`; **missing from `GET /auth/me` & `PATCH /me/profile`**) | `attendee_profiles.phone_e164` (**Unused** in DTO/UI) + `emergency_contact_phone` | `organizer_profiles.phone_e164` (onboarding step 1, required) + `support_phone` | `vendor_profiles.contact_phone` (step 5, required in `VendorOnboardingScreen`) | Optional on Attendee; required in Organizer & Vendor onboarding | **Duplicated & cross-contaminated.** `OrganizerOnboardingScreen` writes `organizer_profiles.phone_e164` (not `users`). `VendorOnboardingScreen` writes both `vendor_profiles.contact_phone` AND overwrites `users.phone_e164`! |
| **Profile photo / Avatar** | `users.avatar_url` (`PATCH /me/profile`, `GET /auth/me`, `HubGlobalProfileEditSheet`) | — (Attendee card reads `users.avatar_url`) | `organizer_profiles.logo_url`, `cover_image_url` (`OrganizerProfileEditSheet`) | `vendor_profiles.logo_url`, `cover_image_url` (`VendorOnboardingScreen` + `VendorProfileEditSheet`) | Optional | Clean separation: personal avatar on `users` vs business logo/cover on Organizer & Vendor. |
| **Date of birth** | **NOT_FOUND** (no column, no API) | **NOT_FOUND** | **NOT_FOUND** | **NOT_FOUND** | Mock only in disconnected `OnboardingFormScreen` | Only exists in unpersisted `OnboardingFormScreen` (`app_router.dart:484`). No DB column or DTO anywhere. |
| **Gender** | **NOT_FOUND** | **NOT_FOUND** | **NOT_FOUND** | **NOT_FOUND** | Mock only in `OnboardingFormScreen` | Same — unpersisted mock UI only. |
| **Residential address / Landmark** | **NOT_FOUND** | `attendee_profiles.country`, `state`, `city` (**Unused** in DTO/UI; `046` stub only) | — | — | Mock only in `OnboardingFormScreen` (`Country`, `State`, `LGA`, `Landmark`) | No residential address columns exist on `users`. |
| **Bio / About** | `users.bio` (`PATCH /me/profile`, `GET /auth/me`, `HubGlobalProfileEditSheet`) | — (Attendee card reads `users.bio`) | `organizer_profiles.bio` (`OrganizerProfileEditSheet`) | `vendor_profiles.bio` (`businessDescription`, `VendorOnboardingScreen` & `VendorProfileEditSheet`) | Optional | Intentionally separate (personal bio vs organizer bio vs vendor business description). |
| **Occupation / Company** | `users.occupation`, `users.company` (`PATCH /me/profile`, `GET /auth/me`, `HubGlobalProfileEditSheet`) | — (Attendee card reads from `users`) | — | — | Optional | Canonical only on `users`. |
| **Interests** | `users.interests` (`JSONB`, `PATCH /me/profile`, `HubGlobalProfileEditSheet`) | `attendee_profiles.interests` (`JSONB`, `GET/PUT/PATCH /me/attendee-profile`, `AttendeeProfileEditScreen`) | — | — | Optional | **Intentionally separate** per `049`/`050` comments; `getPublicAttendeeProfile` falls back to `users.interests` if `attendee_profiles.interests` is empty. |
| **Social links** | `users.social_links` (`PATCH /me/profile`, `HubGlobalProfileEditSheet`) | — | `organizer_profiles.social_links` (`OrganizerProfileEditSheet`) | `vendor_profiles.social_links` (`VendorOnboardingScreen` hours/IG/FB + `VendorProfileEditSheet`) | Optional | Separate personal vs business social links. |
| **Attendee prefs / safety / privacy** | — | `preferred_event_categories`, `accessibility_requirements`, `dietary_preferences`, `emergency_contact_name`, `emergency_contact_relationship`, `emergency_contact_phone`, `notify_email/sms/push`, `privacy_show_to_organizers/attendees` (`AttendeeProfileEditScreen`) | — | — | Optional (defaults for bools) | Owned exclusively by `attendee_profiles`. **None** collected in `AttendeeOnboardingScreen`! |
| **Organization name / Business name** | — | — | `organizer_profiles.organization_name` (`businessName`, `OrganizerOnboardingScreen` required, `OrganizerProfileEditSheet`) | `vendor_profiles.business_name` + `vendors.business_name` (`VendorOnboardingScreen` required, `VendorProfileEditSheet`) | Required in Organizer & Vendor onboarding | Separate per workspace (`organizers` vs `vendors`). |
| **Business type / Event experience** | — | — | `organizer_profiles.business_type`, `years_of_experience` (`OrganizerProfileEditSheet`) | `vendor_profiles.years_of_experience` (`VendorProfileEditSheet`), capabilities (`vendor_business_capability_assignments`) | Optional in edit sheet; capabilities required in Vendor onboarding | Separate per workspace. |
| **Business category / Subcategory / Offerings** | — | — | — | `vendor_profiles.category`, `subcategory`, `services_offered`, `service_areas`, `vendor_services`, `vendor_offering_category_selections` | Categories & capabilities required in `VendorOnboardingScreen` | Owned exclusively by Vendor tables. |
| **Business address / City / State / Country** | — | — | `organizer_profiles.business_address`, `city`, `state`, `country` (`OrganizerProfileEditSheet`) | `vendor_profiles.business_address`, `city`, `state`, `country` (`VendorOnboardingScreen` country/state required, `VendorProfileEditSheet`) + `vendors.country_code`, `city` | Country/State required in Vendor onboarding | Separate business locations per workspace. |
| **Business portfolio / Pricing / Capacity** | — | — | `organizer_profiles.website` | `vendor_profiles.portfolio_images`, `portfolio_videos`, `portfolio_website`, `starting_price`, `price_range`, `team_size`, `max_event_capacity`, `available_for_bookings`, `advance_booking_notice` | Optional | Owned by respective workspace profile tables. |
| **Registration / Tax / Verification docs** | — | — | `organizer_profiles.registration_number`, `registration_authority`, `registration_country`, `tax_id`, `tax_authority`, `verification_status`, `verification_documents` | `vendor_profiles.business_registration_number`, `tax_id`, `verification_documents` (+ `vendor_kyc_submissions`) | Optional | Owned by respective workspace profile tables. |

---

## 7. API Contract Inventory (Phase D)

All routes below are mounted under NestJS global prefix `/v1` (`services/api/src/main.ts`) behind `JwtAuthGuard` + `TenantHeaderGuard` unless marked `@Public()`.

| Endpoint | Controller & Method | Service Method | DTO / Validation | Read / Mutate Targets | Audit Status & Notes |
|---|---|---|---|---|---|
| `POST /v1/auth/ensure-user` (`POST /v1/me/ensure-user`) | `AuthSignupController.ensureUser` (`auth-signup.controller.ts:26`); `WorkspaceController.ensureUser` (`workspace.controller.ts:24`) | `WorkspaceService.ensureUser` (`workspace.service.ts:42-112`) | `EnsureUserDto` (`displayName?`) | `INSERT INTO users (...) ON CONFLICT (id) DO NOTHING`; backfills `display_name` if null/empty/email-local | **PASS** — Idempotent canonical user creation (`onboarding_complete = false`). |
| `GET /v1/auth/me` | `AuthMeController.me` (`auth-me.controller.ts:13`) | `UsersService.getMe` (`users.service.ts:72-118`) | Returns `MeResponseDto` | Reads `users`, `user_roles`, `roles`, and `WorkspaceService.listWorkspaces` | **PARTIAL** — Returns global fields (`firstName`, `lastName`, `displayName`, `avatarUrl`, `bio`, `occupation`, `company`, `interests`, `socialLinks`, `onboardingComplete`, `workspaces[]`) — **omits `phoneE164`**. |
| `PATCH /v1/me/profile` | `WorkspaceController.updateGlobalProfile` (`workspace.controller.ts:62-67`) | `UsersService.updateGlobalProfile` (`users.service.ts:124-197`) | `UpdateGlobalProfileDto` (`update-global-profile.dto.ts`) | Updates `users` only (`first_name`, `last_name`, `display_name`, `avatar_url`, `bio`, `occupation`, `company`, `interests`, `social_links`); returns `MeResponseDto` | **PARTIAL** — **Already persists global Hub profile**, **but** lacks `phoneE164` and does not set any universal onboarding completion flag. |
| `GET /v1/me/workspaces` | `WorkspaceController.listWorkspaces` (`workspace.controller.ts:29-33`) | `WorkspaceService.listWorkspaces` (`workspace.service.ts:114-128`) + `deriveWorkspaceStatus` (`workspace.util.ts:49-101`) | Returns `WorkspaceStateDto[]` (`client`, `organizer`, `vendor`) | Ensures user row, reads `user_roles` + `attendee_profiles` + `organizer_profiles` + `vendor_profiles` | **PARTIAL** — **Defect in `deriveWorkspaceStatus`:** `userOnboardingComplete` promotes any role in `user_roles` to `active` (`100%`) even if that workspace's `onboarding_step` is incomplete and `activated_at` is `NULL`! |
| `POST /v1/me/roles/activate` | `WorkspaceController.activateRole` (`workspace.controller.ts:35-39`) | `WorkspaceService.activateWorkspace` (`workspace.service.ts:130-192`) | `ActivateWorkspaceDto` (`workspace`, `draft?`) | Grants role in `user_roles`, creates profile stub (+ `organizers` / `vendors` row for organizer/vendor), updates `users.last_active_workspace` | **PASS** — Lazy, idempotent activation. |
| `PATCH /v1/me/roles/:workspace/onboarding` | `WorkspaceController.saveOnboarding` (`workspace.controller.ts:41-54`) | `WorkspaceService.saveOnboardingDraft` (`workspace.service.ts:194-243`) | `SaveWorkspaceOnboardingDto` (`draft?`, `step?`, `completionPct?`) | Saves `onboarding_draft`, `onboarding_step`, `profile_completion_pct` on workspace profile table | **PASS** (unused by Flutter onboarding screens today). |
| `POST /v1/me/active-workspace` | `WorkspaceController.setActiveWorkspace` (`workspace.controller.ts:56-60`) | `WorkspaceService.setActiveWorkspace` (`workspace.service.ts:245-258`) | `SetActiveWorkspaceDto` (`workspace`) | Updates `users.last_active_workspace` if role already granted | **PASS**. |
| `POST /v1/auth/complete-onboarding` | `AuthSignupController.completeOnboarding` (`auth-signup.controller.ts:44-48`) | `AuthSignupService.completeOnboarding` (`auth-signup.service.ts:326-450`) | `CompleteOnboardingDto` (`displayName?`, `phoneE164?`, `workspace?`) | Updates `users.display_name` & `users.phone_e164`; sets `users.onboarding_complete = true` **when `workspace` omitted or `'client'`**; marks workspace profile `onboarding_step = 'complete'` & `activated_at = now()` | **PARTIAL** — Conflates global `users.onboarding_complete` with Attendee (`client`) onboarding and allows Vendor/Organizer onboarding calls to overwrite `users.display_name` & `users.phone_e164`. |
| `GET /v1/me/vendor-id` | `IdentityController.resolveVendorId` (`identity.controller.ts:166-170`) | `IdentityService.resolveVendorId` | `{ vendorId: string \| null }` | `SELECT id FROM vendors WHERE tenant_id = $1 AND owner_user_id = $2 LIMIT 1` | **PASS** — Consumed by `canonicalVendorIdProvider` (`vendor_providers.dart`). |
| `GET \| PUT \| PATCH /v1/me/attendee-profile` | `IdentityController` (`identity.controller.ts:104-125`) | `AttendeeProfileService` (`attendee-profile.service.ts`) | `UpsertAttendeeProfileDto` | Dedicated `attendee_profiles` only | **PASS**. |
| `GET \| PUT \| PATCH /v1/me/organizer-profile` | `IdentityController` (`identity.controller.ts:56-101`) | `OrganizerProfileService` + `IdentityService` | `UpsertOrganizerProfileDto` | Dedicated `organizer_profiles` (+ `organizers` on onboarding) | **PASS**. |
| `GET \| PUT \| PATCH /v1/me/vendor-profile` | `IdentityController` (`identity.controller.ts:128-148`) | `VendorProfileService` | `UpsertVendorProfileDto` | Dedicated `vendor_profiles` (+ `vendor_services` sync) | **PASS**. |
| `GET /v1/me/attendee-profile-card`, `GET /v1/users/:userId/attendee-profile-card` | `PublicProfileController` (`public-profile.controller.ts`) | `UsersService.getPublicAttendeeProfile` (`users.service.ts:203-325`) | `PublicAttendeeProfileDto` | Read-only join of `users` + `attendee_profiles` with privacy filtering | **PASS** — Demonstrates the intended shared `users` + workspace-specific `attendee_profiles` merge pattern. |
| `POST /v1/auth/complete-signup`, `validate-portal`, `portal-lookup`, `admin/users/migrate-portal` | `AuthSignupController` (`auth-signup.controller.ts:32-68`) | Retired (`GoneException`) | — | Returns `410 PORTAL_AUTH_RETIRED` | **PASS** (cleanly retired). |

---

## 8. Database Ownership Map (Phase D)

| Table | Canonical Primary Key | Link to Canonical User | Cardinality per `(tenant_id, user_id)` | Migrations | Source of Truth For |
|---|---|---|---|---|---|
| `public.users` | `id UUID` (= Supabase Auth `sub`) | Self (`id`) | **1:1** (`UNIQUE (tenant_id, email_normalized)`) | `owanbe_core.sql`, `008`, `025`, `045`, `046`, `047`, `049`, `062` | Canonical user identity, auth linkage, global Hub profile (`first_name`, `last_name`, `display_name`, `phone_e164`, `avatar_url`, `bio`, `occupation`, `company`, `interests`, `social_links`), `onboarding_complete`, `last_active_workspace`. |
| `public.roles` | `id SMALLSERIAL` (`code` UNIQUE) | — | Reference catalog | `owanbe_core.sql`, `029`, etc. | Role codes: `client`, `organizer`, `vendor`, `vendor_pending`, `guest`, `admin_super`, `admin_ops`, `admin_support`, `platform_admin`, `super_admin`. |
| `public.user_roles` | `(user_id, role_id)` | `user_id -> users(id)` | **1:Many** roles per user | `owanbe_core.sql` | RBAC & activated workspace role grants. |
| `public.attendee_profiles` | `id UUID` | `user_id -> users(id)` | **1:1** (`CONSTRAINT attendee_profiles_user_unique UNIQUE (tenant_id, user_id)`) | `046`, `050` | Attendee-specific preferences, privacy toggles, emergency contact, attendee onboarding state (`onboarding_step`, `activated_at`, `onboarding_draft`). |
| `public.organizers` | `id UUID` | `owner_user_id -> users(id)` | Schema allows **1:Many** (`UNIQUE (tenant_id, slug)` only); app code enforces **1:1** via `SELECT ... LIMIT 1` | `016` | Organizer commercial/ledger entity (`events`, ticket payouts). |
| `public.organizer_profiles` | `id UUID` | `user_id -> users(id)`, `organizer_id -> organizers(id)` | **1:1** (`CONSTRAINT organizer_profiles_user_unique UNIQUE (tenant_id, user_id)`) | `028`, `046`, `051` | Organizer-specific business/verification profile & onboarding state (`onboarding_step`, `profile_completion_pct`, `activated_at`, `onboarding_draft`). |
| `public.vendors` | `id UUID` | `owner_user_id -> users(id)` | Schema allows **1:Many** (`UNIQUE (tenant_id, slug)` only); app code enforces **1:1** via `SELECT ... LIMIT 1` | `owanbe_core.sql` | Vendor commercial/marketplace entity (`vendor_services`, `vendor_business_capability_assignments`, bookings, payouts). |
| `public.vendor_profiles` | `id UUID` | `user_id -> users(id)`, `vendor_id -> vendors(id)` | **1:1** (`CONSTRAINT vendor_profiles_user_unique UNIQUE (tenant_id, user_id)`) | `046`, `052` | Vendor-specific business/service profile & onboarding state (`onboarding_step`, `profile_completion_pct`, `activated_at`, `onboarding_draft`). |

### Duplicated / Synchronized Data & Cross-Contamination Findings

1. **Historical cross-contamination in live DB (`users.display_name`):** Read-only Postgres inspection shows `akwajadaniel875@gmail.com` has `users.display_name = "REVEREND AIRLINES"` (matching `vendor_profiles.business_name`), and `prospersimon159@gmail.com` has `users.display_name = "INTERNATIONAL REVREND"` (matching `vendor_profiles.business_name`) because `VendorOnboardingScreen._finish()` calls `completeOnboarding(displayName: ..., phoneE164: ..., workspace: 'vendor')`, which overwrites `users.display_name` and `users.phone_e164`!
2. **No automatic merge across profile tables (by design):** Per `Profile Management v1.0`, `PATCH /me/profile`, `/me/attendee-profile`, `/me/organizer-profile`, and `/me/vendor-profile` never cross-write each other's tables. Only `completeOnboarding` and `getPublicAttendeeProfile` bridge `users` and workspace tables.

---

## 9. Existing Test Account State (Phase E — Read-Only Verified `2026-12-02`)

Read-only verification against local Docker PostgreSQL (`localhost:5436/owanbe`) and `docs/INVIFY3_NEST_IDENTITY_ALIGNMENT_REPORT.md` (zero mutations; no passwords, JWTs, or keys printed):

| Property | Verified Value | Status |
|---|---|---|
| **Email** | `invify3@gmail.com` | **PASS** |
| **Supabase Auth User ID (`sub`)** | `0b012085-1753-495b-8a8a-2ba7ba9e9bbf` | **PASS** |
| **Canonical NestJS `users.id`** | `0b012085-1753-495b-8a8a-2ba7ba9e9bbf` (tenant `11111111-1111-4111-8111-111111111111`) | **PASS** |
| **Duplicate records across tables** | `users=1`, `attendee_profiles=1`, `organizer_profiles=1`, `organizers=1`, `vendor_profiles=1`, `vendors=1` (`0` duplicates) | **PASS** |
| **`users` global profile fields** | `display_name = "Invify3"`, `first_name = NULL`, `last_name = NULL`, `phone_e164 = NULL`, `avatar_url = NULL`, `bio = NULL`, `occupation = NULL`, `company = NULL`, `interests = []`, `social_links = {}` | **PASS** |
| **Universal onboarding status** | `users.onboarding_complete = false`, `last_active_workspace = NULL`, `status = 'active'` | **PASS** |
| **Granted roles (`user_roles`)** | `['client', 'organizer', 'vendor']` | **PASS** |
| **Attendee workspace status** | `attendee_profiles.id = 012c44a4-e895-4344-b4f3-b31639c1fb34`, `onboarding_step = 'in_progress'`, `activated_at = NULL`, API `status = 'in_progress'` (`0%`) | **PASS** |
| **Organizer workspace status** | `organizer_profiles.id = 6611010f-8370-4336-b822-5b8a2877a14b` (`organizer_id = cf1d54a2-8694-4393-b3d4-6dc7235a8f9e`), `display_name = 'invify3'`, `organization_name = ''`, `onboarding_step = 'profile'`, `profile_completion_pct = 0`, `activated_at = NULL`, API `status = 'in_progress'` (`0%`) | **PASS** |
| **Vendor workspace status** | `vendor_profiles.id = 9f23ab53-8b03-47e6-97b5-d5412e74c029` (`vendor_id = ed5fead9-1e77-44ac-9bee-0edb434d2485`), `business_name = 'invify3'`, `category = ''`, `onboarding_step = 'personal'`, `profile_completion_pct = 0`, `activated_at = NULL`, API `status = 'in_progress'` (`0%`) | **PASS** |

**Critical Side-Effect Observed on `invify3@gmail.com`:**  
Because `invify3@gmail.com` already holds all three rows in `user_roles` (`client`, `organizer`, `vendor`), completing **only** Attendee onboarding (`/attendee/onboarding`) right now would call `completeOnboarding(workspace: 'client')`, set `users.onboarding_complete = true`, and immediately cause `deriveWorkspaceStatus` (`workspace.util.ts:70`) to report **Organizer and Vendor as `status: 'active'` (`100%`)** even though `organizer_profiles.onboarding_step = 'profile'` (`0%`) and `vendor_profiles.onboarding_step = 'personal'` (`0%`)!

---

## 10. Root Cause of the Skipped Shared Onboarding Step (Phase F)

### Primary & Contributing Classifications

| Classification | Confirmed? | Proof |
|---|---|---|
| **1. Missing UI Connection (Primary Root Cause)** | **YES** | Global Profile editing (`HubGlobalProfileEditSheet`, `mobile/lib/profile/`, `PATCH /v1/me/profile`) was implemented as an optional post-login edit sheet on Hub Tab 2 (`HomeProfileTab:120`) and `AttendeeProfileCardSheet:211` — **never** wired as a first-time onboarding route or pre-workspace gate. |
| **2. Navigation / Route Defect (Primary Root Cause)** | **YES** | (a) `WorkspaceLifecycle.postLoginDestination()` always returns `/hub`; `_unifiedIdentityRedirect()` never redirects incomplete users (`!identity.onboardingComplete`) to universal profile onboarding; no universal profile route exists in `app_router.dart` or `ExperienceRoutes`.<br>(b) `JoinOwanbeAsScreen.open` pushes an imperative `PageRouteBuilder` via `Navigator.of(context).push` instead of a `GoRoute`, while `openHomeWorkspace` uses `context.push(...)` without closing it — keeping `"Join Owanbe As"` in the mixed imperative/declarative stack so returning or replacing declarative routes reveals `"Join Owanbe As"` around/after onboarding transitions. |
| **3. Onboarding State Defect (Primary Root Cause)** | **YES** | (a) `users.onboarding_complete` is NOT updated by `PATCH /v1/me/profile`, and is instead treated as "Attendee setup complete" (`AuthSignupService.completeOnboarding` sets `users.onboarding_complete = true` only when `workspace` is `'client'` or omitted).<br>(b) `deriveWorkspaceStatus` (`workspace.util.ts:70`) uses `input.userOnboardingComplete` to mark workspaces `active`, conflating universal onboarding with workspace-specific completion.<br>(c) `AttendeeOnboardingScreen` (`Welcome, guest` / `Full name` / `Phone (optional)`) actually collects universal personal fields and writes `users.display_name` + `users.phone_e164` + `users.onboarding_complete = true` while saving zero attendee-specific profile fields. |
| **4. Missing Backend Contract (Minor Gap)** | **PARTIAL** | `GET /v1/auth/me` and `PATCH /v1/me/profile` exist and work, **but** `phoneE164` is missing from `MeResponseDto`, `UpdateGlobalProfileDto`, `UsersService.getMe/updateGlobalProfile`, `AuthMeResult`, `OwanbeUserIdentity`, and `HubGlobalProfileEditSheet`. (If universal profile onboarding also needs `phone_e164` or a completion flag update, `PATCH /me/profile` needs `phoneE164` and `markProfileComplete` / `onboardingComplete` support.) |
| **5. Provider / State-Management Defect** | **NOT_CAUSE** | `userIdentityProvider` (`IdentitySyncCoordinator`) loads `POST /auth/ensure-user` and `GET /auth/me` cleanly; `OwanbeUserIdentity` already exposes `onboardingComplete` and all global profile fields except `phoneE164`. |
| **6. Router Using Attendee as Default Destination** | **NOT_CAUSE** (for Customer app) | Customer post-login defaults to `/hub`, not `/attendee`. Only the legacy `EnterpriseAuthenticationShell._enterControlTower()` fallback (`_ => '/attendee'`) defaults to Attendee. |
| **7. Existing Functionality Not Implemented** | **NO (for global profile)** / **YES (for DOB/address)** | Shared profile editing (`users` + `PATCH /me/profile` + `mobile/lib/profile/` + `HubGlobalProfileEditSheet`) **does exist**. Only `date_of_birth` / `gender` / `residential address` (from the disconnected mock `OnboardingFormScreen`) have no DB/API implementation. |

### Why Attendee Setup + "Join Owanbe As" Appeared in That Flow

1. After auth, `WorkspaceLifecycle.postLoginDestination` landed the user on `/hub` (`CustomerHomeWelcomeTab`), skipping universal profile onboarding because **no route or redirect gate checks `identity.onboardingComplete` or empty shared profile fields**.
2. Because `AttendeeOnboardingScreen` (`/attendee/onboarding`) is the **only** onboarding screen asking basic personal identity (`Full name` + `Phone (optional)`) and setting `users.onboarding_complete = true` (acting as a surrogate universal profile step), entering Attendee setup (e.g., via `in_progress` `client` state or returning from `/attendee/onboarding`) runs personal name/phone capture there instead of before workspace selection.
3. Because `JoinOwanbeAsScreen` is opened via imperative `Navigator.of(context).push(...)` (`join_owanbe_as_screen.dart:17`) rather than a `GoRoute` and is not dismissed before `openHomeWorkspace` calls `context.push(...)`, navigating through `/attendee/onboarding` → `context.go('/attendee')` or returning back leaves/reveals `"Join Owanbe As"` in the navigation stack.

---

## 11. Exact Files and Methods Responsible

| File | Class / Method / Symbol | Defect / Responsibility | Status |
|---|---|---|---|
| `mobile/lib/identity/workspace_lifecycle.dart` | `WorkspaceLifecycle.postLoginDestination` (lines 8–10) | Always returns `/hub`; ignores universal profile completion state. | **BLOCKED** (root cause) |
| `mobile/lib/router/app_router.dart` | `_unifiedIdentityRedirect` (lines 88–190), `goRouterProvider` routes (lines 217–640) | No universal profile onboarding route; no redirect gate when universal profile is incomplete; legacy mock route `/onboarding/complete` still mounted (lines 484–496). | **BLOCKED** (root cause) |
| `mobile/lib/router/experience_routes.dart` | `ExperienceRoutes` | No route constant for universal profile onboarding (e.g., `/onboarding/profile`). | **PARTIAL** |
| `mobile/lib/features/home/widgets/customer_home_welcome_tab.dart` | `_CustomerHomeWelcomeTabState._openJoinAs` (line 36) | `"Explore Owanbe"` goes directly to `JoinOwanbeAsScreen.open(context)` with no universal profile completion check. | **PARTIAL** |
| `mobile/lib/features/home/screens/join_owanbe_as_screen.dart` | `JoinOwanbeAsScreen.open` (lines 16–35) | Uses imperative `Navigator.of(context).push(PageRouteBuilder(...))` instead of `GoRouter` route. | **PARTIAL** (stack bug) |
| `mobile/lib/features/home/home_workspace_actions.dart` | `openHomeWorkspace` (lines 10–32) | Calls `context.push` on top of imperative `JoinOwanbeAsScreen` without popping it or gating on universal profile. | **PARTIAL** |
| `mobile/lib/features/home/widgets/hub_global_profile_edit_sheet.dart` | `showHubGlobalProfileEditor`, `HubGlobalProfileEditSheet` | Existing global profile form is modal-sheet-only on Tab 2 (`HomeProfileTab`) and lacks `phoneE164` & onboarding-completion hook. | **PARTIAL** |
| `mobile/lib/portals/attendee/screens/attendee_onboarding_screen.dart` | `AttendeeOnboardingScreen._complete` (lines 53–102) | Collects global `Full name` & `Phone` and sets global `users.onboarding_complete = true` instead of collecting Attendee-specific preferences. | **PARTIAL** (conflated) |
| `mobile/lib/features/vendor/screens/vendor_onboarding_screen.dart` | `VendorOnboardingScreen._finish` (lines 506–512) | Sends vendor business `displayName` + `contactPhone` to `completeOnboarding` — overwriting global `users.display_name` & `users.phone_e164`. | **PARTIAL** (cross-contamination) |
| `services/api/src/modules/users/workspace.util.ts` | `deriveWorkspaceStatus` (line 70) | Uses `input.userOnboardingComplete` to mark any role in `user_roles` as `'active'` (`100%`), overriding incomplete workspace `onboarding_step`. | **BLOCKED** (state bug) |
| `services/api/src/modules/users/auth-signup.service.ts` | `AuthSignupService.completeOnboarding` (lines 326–390) | Sets `users.onboarding_complete = true` only when `workspace` is `'client'` or omitted; mixes global profile fields into workspace completion. | **PARTIAL** |
| `services/api/src/modules/users/dto/update-global-profile.dto.ts` & `users.service.ts` | `UpdateGlobalProfileDto`, `UsersService.getMe`, `UsersService.updateGlobalProfile` | Already implement `users` global profile CRUD, but omit `phoneE164` and a universal-profile completion toggle. | **PARTIAL** |
| `mobile/lib/router/portal_routes.dart` | `PortalRoutes.needsOnboarding` (lines 54–61) | Dead/unused onboarding predicate; checks `signupPortal`/`UserRole.client` legacy rules. | **NOT_FOUND** (callers) |

---

## 12. Existing Components That Should Be Reused (Do Not Rebuild)

| Component | Path | Reuse Role in Minimal Remediation |
|---|---|---|
| Shared Profile Package | `mobile/lib/profile/*` (`ProfileEditLayout`, `ProfileEditController`, `ProfileValidators`, `ProfileAvatarEditor`, `ProfileMediaUploader`, `ProfileTextField`, `ProfileTextArea`, `ProfileChipSelector`, `ProfileSocialLinksForm`, `GlobalProfileRepositoryImpl`) | Directly powers the first-time Universal Profile Onboarding screen without duplicating forms, validation, dirty-state handling, or avatar upload logic. |
| Global Profile Form Fields | `mobile/lib/features/home/widgets/hub_global_profile_edit_sheet.dart` | Extract/share the field body between `HubGlobalProfileEditSheet` (Hub edit mode) and the new/wired Universal Profile Onboarding screen (first-time mode). |
| Canonical User & Profile APIs | `POST /v1/auth/ensure-user`, `GET /v1/auth/me`, `PATCH /v1/me/profile` (`UsersService.getMe`, `UsersService.updateGlobalProfile`) | Keep `public.users` as sole canonical source of truth for personal profile fields; extend `UpdateGlobalProfileDto` / `MeResponseDto` additively rather than adding a new profile service or table. |
| Identity State & Sync | `IdentitySyncCoordinator`, `userIdentityProvider`, `OwanbeUserIdentity` | Already refreshes and distributes global profile fields + `onboardingComplete` + `workspaces[]` across the app. |
| Workspace Activation & Switcher | `WorkspaceActivationScreen`, `POST /v1/me/roles/activate`, `WorkspaceSwitcher`, `ExperienceNavigation.returnToHub`, `openHomeWorkspace` | Keep lazy workspace activation, `inProgress` resume, and zero-reauth Hub switching intact. |
| Workspace Profile Editors & APIs | `AttendeeProfileEditScreen` (`/me/attendee-profile`), `OrganizerProfileEditSheet` & `OrganizerOnboardingScreen` (`/me/organizer-profile`), `VendorProfileEditSheet` & `VendorOnboardingScreen` (`/me/vendor-profile`) | Keep all workspace-specific models/tables strictly separate from `users`. |

---

## 13. Missing Functionality (Gaps Only)

1. **Dedicated Universal Profile Onboarding Route & Screen** (e.g., `/onboarding/profile` in `ExperienceRoutes` & `app_router.dart`), wrapping the shared `mobile/lib/profile/` global profile fields for first-time account completion.
2. **Router / Hub Gate for Incomplete Universal Profile:**
   - Gate in `WorkspaceLifecycle.postLoginDestination()` / `_unifiedIdentityRedirect()` (and/or `"Explore Owanbe"` guard) sending authenticated customer accounts with incomplete universal profile to `/onboarding/profile` **before** workspace selection (`Join Owanbe As`) or workspace activation.
3. **Explicit Separation Between Universal Profile Completion and Workspace Activation:**
   - Remove `input.userOnboardingComplete` from `deriveWorkspaceStatus()` (`workspace.util.ts:70`) so `users.onboarding_complete` (universal profile done) NEVER auto-activates un-onboarded `organizer`, `vendor`, or `client` workspaces.
   - Add `phoneE164` (and optional `completeUniversalOnboarding` / `onboardingComplete` boolean) to `GET /v1/auth/me` (`MeResponseDto`), `PATCH /v1/me/profile` (`UpdateGlobalProfileDto` + `UsersService.updateGlobalProfile`), `AuthMeResult`, `OwanbeUserIdentity`, `GlobalProfileRepositoryImpl`, and `HubGlobalProfileEditSheet`.
4. **Declarative Route for `JoinOwanbeAsScreen`:**
   - Register `JoinOwanbeAsScreen` as a `GoRoute` (e.g., `/hub/join-as`) or replace imperative `Navigator.of(context).push` so `openHomeWorkspace` uses clean GoRouter navigation with no lingering pageless overlay.
5. **Decouple Workspace Onboarding Screens from Re-Asking/Overwriting Universal Identity:**
   - `AttendeeOnboardingScreen`: focus on attendee preferences/privacy/emergency contact (or pre-fill/skip personal full name + phone when already completed in universal profile; call `completeOnboarding(workspace: 'client')` without conflating it as universal profile setup).
   - `OrganizerOnboardingScreen`: pre-fill contact phone / display name from `OwanbeUserIdentity` or focus strictly on organization details (`organizationName`, `businessType`, support contact, etc.).
   - `VendorOnboardingScreen`: stop calling `completeOnboarding` with business `displayName` / business `contactPhone` in a way that overwrites personal `users.display_name` / `users.phone_e164`!
6. **Optional Product Decision (`date_of_birth`, `residential address`):**
   - Currently **neither DB nor API** stores `date_of_birth`, `gender`, or `residential address` (only the dead `OnboardingFormScreen` mock UI shows them). If product wants DOB or residential address in the Universal Profile, additive columns + DTO/UI fields are required; otherwise, retire `/onboarding/complete` (`OnboardingFormScreen`).

---

## 14. Minimal Remediation Plan (Architecture-Preserving)

*No implementation is performed in Phase UO-AUDIT. This plan reuses 100% of existing identity, shared-profile, and workspace infrastructure:*

1. **Step 1 — Fix Universal vs Workspace Completion Coupling (Backend — Small, Safe):**
   - In `services/api/src/modules/users/workspace.util.ts` (`deriveWorkspaceStatus`), stop letting `userOnboardingComplete` auto-promote `organizer`/`vendor`/`client` to `active`; require workspace-level completion (`activatedAt` or `onboardingStep === 'complete'`) per workspace!
   - Add `phoneE164` to `MeResponseDto`, `UsersService.getMe`, `UpdateGlobalProfileDto`, and `UsersService.updateGlobalProfile` (`PATCH /v1/me/profile`), plus allow `PATCH /v1/me/profile` (when `displayName` / required minimum fields are saved or `completeOnboarding: true` is passed) to set `users.onboarding_complete = true` without touching any workspace table.
   - Update `AuthSignupService.completeOnboarding(workspace)` so `workspace: 'organizer' | 'vendor'` does **not** overwrite `users.display_name` / `users.phone_e164` with business details (or stops passing business name/phone as personal user fields from `VendorOnboardingScreen`).

2. **Step 2 — Expose Universal Profile Onboarding Screen Using Existing `mobile/lib/profile/` + `HubGlobalProfileEditSheet` (Flutter — Small, Safe):**
   - Extract the form fields of `HubGlobalProfileEditSheet` into a shared widget (adding `phone_e164`), and wrap it in a routed `UniversalProfileOnboardingScreen` mounted at `/onboarding/profile` (`ExperienceRoutes.universalOnboarding`) in `app_router.dart`.
   - On save, call `GlobalProfileRepositoryImpl.save()` (`PATCH /v1/me/profile`) → refresh `userIdentityProvider` → navigate to `/hub` (or `/hub/join-as` / `"Join Owanbe As"`).

3. **Step 3 — Wire Post-Login & Explore Gate + Fix `JoinOwanbeAsScreen` Routing (Flutter — Small, Safe):**
   - Update `WorkspaceLifecycle.postLoginDestination(identity)` and `_unifiedIdentityRedirect()` so when `identity != null && !identity.onboardingComplete`, the customer app routes to `/onboarding/profile` (leaving `/hub` accessible or gating `"Explore Owanbe"` / protected workspaces via `onboardingComplete`).
   - Convert `JoinOwanbeAsScreen` from imperative `Navigator.of(context).push` to a proper `GoRoute` (e.g., `/hub/join`) so transitioning from `"Join Owanbe As"` → `/activate/<ws>` → `/<ws>/onboarding` → workspace home cleanly replaces/pops `"Join Owanbe As"`.

4. **Step 4 — Slim Workspace Onboarding Screens to Workspace-Only Fields (Flutter — Small, Safe):**
   - Update `AttendeeOnboardingScreen` to collect Attendee-specific details (saving via `/me/attendee-profile` + `completeOnboarding(workspace: 'client')`) rather than duplicating personal Full Name / Phone when already present on `users`.
   - Update `OrganizerOnboardingScreen` & `VendorOnboardingScreen` so they pre-fill from `OwanbeUserIdentity` where helpful and never overwrite `users.display_name` / `users.phone_e164` with business branding.
   - Retire or redirect `/onboarding/complete` (`OnboardingFormScreen`).

---

## 15. Test Plan (Post-Implementation Verification)

1. **Automated Unit / Widget / API Tests:**
   - **NestJS unit tests:**
     - `deriveWorkspaceStatus` with `userOnboardingComplete = true` and `organizer` / `vendor` / `client` at `in_progress` + `activatedAt = null` → must remain `in_progress`, NOT `active`!
     - `PATCH /v1/me/profile` persists `firstName`, `lastName`, `displayName`, `phoneE164`, `avatarUrl`, `bio`, `occupation`, `company`, `interests`, `socialLinks`, sets `users.onboarding_complete = true`, and leaves all 3 workspace tables untouched.
     - `completeOnboarding(workspace: 'vendor')` marks `vendor_profiles` complete without mutating `users.display_name` or `users.phone_e164`.
   - **Flutter unit & widget tests:**
     - `WorkspaceLifecycle.postLoginDestination` & `_unifiedIdentityRedirect`: `onboardingComplete == false` → `/onboarding/profile`; `onboardingComplete == true` → `/hub`.
     - Universal onboarding save updates `userIdentityProvider` (`onboardingComplete == true`) and navigates to workspace selection without looping.
     - `JoinOwanbeAsScreen` GoRouter transition to `/attendee/onboarding` → `/attendee` does NOT leave `"Join Owanbe As"` in back stack.
     - `flutter analyze` and existing `unified_identity_phase1_test.dart` pass.
2. **Live E2E Verification with Existing Test Account (`invify3@gmail.com`) & Fresh Account:**
   - Sign in as `invify3@gmail.com` (`users.onboarding_complete == false`): verify app presents Universal Profile Onboarding first (pre-populated email, `displayName`), saves shared profile (`PATCH /v1/me/profile`), then presents `"Join Owanbe As"` (`Attendee`, `Organizer`, `Vendor`).
   - Verify after saving universal profile that all three workspaces in `GET /v1/me/workspaces` remain `in_progress` (`0%`) until each workspace's own onboarding is completed.
   - Enter `Attendee` → complete Attendee-only setup → enter Attendee Workspace → return to Hub → enter `Organizer` → complete Organizer setup → return to Hub → enter `Vendor` → complete Vendor setup — all under the same canonical UUID without re-authenticating or losing shared personal profile fields.

---

## 16. Risks and Dependencies

| Risk / Dependency | Impact | Mitigation |
|---|---|---|
| **Architecture Freeze (`Phases 14–18`)** | Check-in, ticket commerce, organizer finance, and analytics workflows are frozen. | Keep all edits confined to `users`/identity onboarding (`services/api/src/modules/users/` + `mobile/lib/identity/`, `mobile/lib/router/`, `mobile/lib/features/home/`, `mobile/lib/profile/`, and workspace onboarding screens); do not touch frozen commerce/event/finance flows. |
| **Existing Users with `onboarding_complete = false` vs `true` in DB** | Accounts like `invify3@gmail.com` and `invify638@gmail.com` have `onboarding_complete = false` (some with `vendor` already `active`, like `invify638@gmail.com`!). | Ensure returning users who already have at least one `active` workspace are not locked out of their active workspace if `users.onboarding_complete` was never flipped when Vendor/Organizer onboarding finished; backfill or gate only when *no* workspace is active + profile incomplete, or separate `users.profile_completed_at` from legacy `users.onboarding_complete`. |
| **`deriveWorkspaceStatus` Legacy Seed Accounts** | Dev seed `organizer@owanbe.dev` has `users.onboarding_complete = false`, `organizer_profiles.onboarding_step = 'complete'`, `activated_at = NULL`. `attendee@owanbe.dev` has `users.onboarding_complete = true`. | Removing `userOnboardingComplete` from `deriveWorkspaceStatus` still keeps `organizer@owanbe.dev` `active` because `organizer_profiles.onboarding_step === 'complete'`. Verify all 4 control accounts (`attendee@`, `organizer@`, `vendor@`, `superadmin@`) before merging! |
| **`SUPABASE_SERVICE_ROLE_KEY` Empty in Local `.env`** | Server-side `supabaseAdmin.syncUserAppMetadata` skips syncing app metadata outward in local lab (`INVIFY3_NEST_IDENTITY_ALIGNMENT_REPORT.md`). | Nest DB (`users` + `user_roles` + workspace tables) remains authoritative via `GET /auth/me` and `GET /me/workspaces`; never rely on Supabase `app_metadata.onboarding_complete` for routing. |
| **Dirty Working Tree (`rentals` & `vendor_rentals_screen.dart`)** | Workspace has active uncommitted Marketplace/Rentals V2V work (`18` modified + untracked audit files). | Remediation must touch only identity/profile/routing files and preserve all existing dirty Rentals/V2V changes. |
