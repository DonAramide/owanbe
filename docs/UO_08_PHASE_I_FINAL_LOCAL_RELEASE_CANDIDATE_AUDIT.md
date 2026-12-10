# UO-08 Phase I — Final Local Release-Candidate Audit

**Local-only audit of identity and multi-workspace implementation for controlled staging handoff readiness.**

| | |
|---|---|
| **Local RC Verdict** | **`UO_08_LOCAL_RC_PASS_WITH_WARNINGS`** |
| **Overall UO-08 Live Status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged; Phase H staging identity still unverified) |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Scope executed** | Local code audit + local regression suite only |
| **Scope not executed** | Staging API/Supabase/auth/DB connections; live mutations; automatic defect fixes |
| **DB mutations** | `uo08_scratch` only |
| **Existing `owanbe` DB** | Untouched (fingerprints identical) |
| **Protected Supabase** | Never contacted (`blocked-count.txt = 0`) |

---

## 1. Executive Summary

Phase I confirms that the UO-08 identity/multi-workspace implementation remains locally regression-green and architecturally consistent with Phases A–G:

- Flutter: **300 passed / 0 failed**
- Analyzer: **439 issues (0 errors / 112 warnings / 327 infos)** — unchanged vs Phase G/F
- Nest Jest: **31 suites / 310 tests passed**
- TypeScript: `tsc --noEmit` and `tsc -p tsconfig.build.json` both **exit 0**
- Scratch PostgreSQL LG5: **PG-1..PG-4 PASS**
- `owanbe` fingerprint: **identical** to Phase F baseline; `count_users=10`

Code-path review confirms universal-vs-workspace isolation, role gates on profile writes, draft COALESCE preservation, activation/switch routing, SSE/timer disposal, and LG5 single-transaction completion.

Local RC is **PASS WITH WARNINGS** because of pre-existing adjacent security/architecture residuals that are not demonstrated blockers of the UO-08 onboarding contract itself, but must be tracked before unrestricted production exposure:

1. **HIGH** — ticket entitlement link accepts caller-supplied email/phone without binding to JWT identity.
2. **MEDIUM** — JWT tenant fallback trusts `X-Tenant-Id` when tenant claim is missing.
3. **MEDIUM** — unlocked `saveOnboardingDraft` can regress completed step/pct.
4. **MEDIUM** — post-commit Supabase metadata sync failure can return API error after DB success.

No automatic fixes were applied. Staging verification remains blocked pending Phase H owner inputs.

---

## 2. Verified Git Baseline

| Check | Expected | Actual | Match |
|---|---|---|---|
| Repo root | `C:/Users/HorizonPay/IIPS/owambe` | `C:/Users/HorizonPay/IIPS/owambe` | Yes |
| Branch | `rv_code` | `rv_code` | Yes |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` | `3c40da313251787aa47b15aac9516119208d9195` | Yes |
| Stash list | empty | empty | Yes |
| Staged changes | none | none | Yes |
| Pre-existing worktree | `.kilo/worktrees/silken-kilogram` | present @ `70129b4` (detached); untouched | Yes |

Working tree preserved (not amended/cleaned):

- `M mobile/lib/core/api/identity_api.dart`
- `M mobile/test/features/workspace_integration_phase_g_test.dart`
- `?? docs/UO_08_PHASE_G_FLUTTER_INTEGRATION_VERIFICATION_REPORT.md`
- `?? docs/UO_08_PHASE_H_STAGING_ACCESS_AND_LIVE_VERIFICATION_REPORT.md`

Phase G and Phase H reports remain present and were not overwritten.

Discrepancies vs expected baseline: **none**.

---

## 3. Identity Architecture Review

### 3.1 Verified execution paths

| Concern | Path evidence | Assessment |
|---|---|---|
| Universal profile identity | `GET /auth/me` → `UsersService.getMe` → Flutter `IdentityApi.fetchMe` / `UserIdentityNotifier`; hub updates via `PATCH /me/profile` → `updateGlobalProfile` (writes `users` only) | Sound |
| Attendee / organizer / vendor roles | Activation `POST /me/roles/activate` grants role + profile start; write gates via `assertWorkspaceRole` / client-role checks before profile writes | Sound |
| Profile hydration | GET missing rows return defaults without inventing roles/rows; Flutter screens hydrate with edit-protection flags | Sound |
| Missing-profile behavior | Attendee/vendor default `not_started`; organizer default `profile`; GETs remain read-only | Sound (minor default-step inconsistency noted as LOW) |
| Canonical display-name isolation | Workspace `completeOnboarding` does not `UPDATE users.display_name`/`phone_e164`; organizer identity upsert comments and SQL avoid canonical writes; vendor business name stays in vendor tables | Sound |
| Workspace-specific names | Organizer display/org name and vendor business/contact persist in workspace tables | Sound |
| Profile update authorization | Mutators use JWT `userId` + `tenantId`; role gates reject missing workspace roles with `*_WORKSPACE_REQUIRED` | Sound for profile surfaces |
| Cross-user access (profiles/services) | Vendor-service patch role-gates then scopes by owner vendor id; foreign/cross-tenant → 404/403 with zero writes | Sound |
| Activation / reactivation | Activate upserts preserve drafts via `draftParam` NULL → SQL COALESCE; Flutter activation does not send blank draft | Sound |
| Draft preservation | Backend `saveOnboardingDraft` omitted draft → `null` → COALESCE preserve; Flutter null-aware map entries omit null keys | Sound |
| Workspace switching / routing | Switcher posts `/me/active-workspace` for active workspaces; activation → onboarding routes; launcher destinations cover active/in_progress/not_activated/suspended | Sound |

### 3.2 Architecture conclusions

The UO-08 multi-workspace identity model remains coherent:

- Universal profile (`users`) is independent of workspace completion.
- Workspace activation and completion are role/profile scoped.
- Draft preservation and business-name isolation contracts are implemented end-to-end locally.

---

## 4. Backend Transaction and Concurrency Findings

### 4.1 `completeOnboarding` / LG5 path

Reviewed `AuthSignupService.completeOnboarding`, `markWorkspaceOnboardingComplete`, and `WorkspaceService.lockUserWorkspaceWrites` / business ensure helpers.

| Check | Result |
|---|---|
| Single-client transaction ownership | Confirmed: `BEGIN` → advisory lock → role/business/profile writes → `COMMIT` on one `PoolClient` |
| Advisory lock | `pg_advisory_xact_lock(hashtext('owanbe:workspace:<userId>'))` serializes same-user activate/complete |
| Rollback on failure | Stage fault injection covered by Jest LG5/F; no committed partial role/business/profile |
| Role seed validation | Missing role → 422 `ROLE_NOT_CONFIGURED` and full rollback (`PG-4`) |
| Conflict-safe slug handling | `ON CONFLICT DO NOTHING` + fallback candidates; cross-user concurrent slug test `PG-2` PASS |
| Canonical identity updates | Workspace completion path does not mutate `users.display_name` / `phone_e164` (`PG-1`, UO-06 Jest) |
| Post-commit Supabase sync | Runs after COMMIT; failure can surface API error while DB remains consistent (**MEDIUM residual**) |

### 4.2 Related residuals (no redesign applied)

1. **MEDIUM** — Post-commit metadata sync failure returns error after DB success (retryable; DB consistent).
2. **MEDIUM** — `saveOnboardingDraft` is unlocked and can overwrite `onboarding_step` / `completionPct` after completion if callers send those fields.
3. **MEDIUM residual** — Schema lacks unique constraint on `owner_user_id`; correctness depends on lock discipline of callers (current activate/complete paths lock).
4. **LOW** — `activateWorkspace` ROLLBACK does not swallow secondary rollback failures (complete path does).
5. **INFORMATIONAL** — Pre-txn `ensureUser` is a separate commit by design.

No CRITICAL transaction defect demonstrated in the LG5 completion path.

---

## 5. Flutter Integration Review

### 5.1 Phase G working-tree deltas reviewed

- `identity_api.dart`: null-aware omitted fields for `saveOnboardingDraft` (`'draft': ?draft`, etc.).
- `workspace_integration_phase_g_test.dart`: attendee activation/draft/double-submit coverage and vendor profile 503/403/double-submit recovery using real `IdentityApi` + `MockClient` (not pure fakes for status mapping).

### 5.2 Integration contract checks

| Concern | Assessment |
|---|---|
| IdentityApi request/response mapping | Real JSON encode/decode + status → `IdentityApiException.code/message` |
| 401 / 403 / 500 / 502 / 503 | Wire-level Phase G tests cover mapping; 403 role codes preserved |
| Network / timeout | `SocketException`/`ClientException` → `HTTP_CONNECTION`; `TimeoutException` → `HTTP_TIMEOUT` |
| Retry / outage UX | Vendor profile edit Retry on GET 503; attendee unreachable mapping via `isApiUnavailable` |
| Double-submit | Activation/onboarding/profile save `_busy` / disabled `onPressed` |
| Draft preservation | Activation omits draft; draft PATCH omits null draft key |
| Business/contact preservation | Vendor onboarding/edit hydration protects user edits and preserves contact fields on partial updates |
| Workspace switching | Active-only switcher + route destinations verified by tests |
| SSE / poll timer disposal | `CrmSseClient.stop()` cancels backoff timer and closes owned client; CRM/admin poll providers cancel `Timer.periodic` in `onDispose` |
| Tickets visibility | Restored `visible: (e) => e.isPublicTicketed` |

### 5.3 Test authenticity note

Phase G integration tests exercise actual `IdentityApi` HTTP parsing through `MockClient`, and widget trees for activation/onboarding/edit/switcher with provider overrides. They are stronger than pure fake-exception unit tests, but still **not** live staging evidence.

---

## 6. Security Findings

### Defect register (security-focused)

| ID | Severity | Finding | Evidence | Impact | Proposed change (not applied) | Regression coverage | Remediation risk |
|---|---|---|---|---|---|---|---|
| SEC-01 | **HIGH** | `linkTicketEntitlements` accepts caller-supplied email/phone and can claim another guest’s issued tickets | `identity.service.ts` `linkTicketEntitlements`: `matchEmail = normEmail ?? user?.email`, first OR arms match `guest_email`/`guest_phone` without requiring equality to JWT user’s contacts | Authenticated user can hijack unclaimed guest entitlements | Ignore body contacts or require exact match to authenticated `users.email`/`phone_e164`; return 403 on mismatch | Add Nest Jest cases for mismatch rejection and same-user success | Medium — changes ticket-linking contract; needs product confirmation |
| SEC-02 | **MEDIUM** | JWT strategy falls back to client `X-Tenant-Id` when tenant claim missing | `supabase-jwt.strategy.ts` `validate()` | Cross-tenant write risk if JWTs lack `app_metadata.tenant_id` | Fail closed when tenant claim absent; never accept header as authenticated tenant identity | Guard/unit tests for missing claim | Medium — may break clients relying on header-only tenant bootstrap |
| SEC-03 | **LOW** | `PATCH /me/roles/:workspace/onboarding` can create draft profile rows without workspace role | `saveOnboardingDraft` has no `assertWorkspaceRole` | Draft-before-activate UX; not alone sufficient to become `active` | Optionally require role or restrict to activated workspaces | Add regression for role-less draft create policy | Low/Medium depending product intent |
| SEC-04 | **INFORMATIONAL** | Local-dev auth and env exclusions look fail-closed / gitignored correctly | local-dev-auth gates; `.gitignore` excludes `.env`, `.uo08-local`, `owanbe_config(.admin)` | Residual ops risk if misconfigured outside local | Keep ACK/env gates; never enable outside scratch | Existing `local-dev-auth.spec.ts` | Low |

### Security positives

- Global JWT guard with public opt-in routes.
- Workspace role gates before organizer/vendor profile writes and vendor-service patches.
- Vendor-service ownership scoped by tenant + owner vendor id.
- No secrets printed; Phase I did not open local secret env file contents.
- No Supabase connections performed.

---

## 7. Regression Test Results

Compared with Phase G baseline.

| Gate | Command | Exit | Phase G | Phase I | Delta |
|---|---|---|---|---|---|
| Flutter tests | `C:\flutter\bin\flutter.bat test --no-pub` (`mobile/`) | **0** | 300 pass / 0 fail | **300 pass / 0 fail** | Unchanged |
| Flutter analyzer | `C:\flutter\bin\flutter.bat analyze --no-pub` | **1** (warnings/infos) | 0/112/327 (439) | **0/112/327 (439)** | Unchanged |
| Nest typecheck | `npx tsc --noEmit` | **0** | pass | **pass** | Unchanged |
| Nest Jest | `npx jest --runInBand` | **0** | 31 / 310 | **31 suites / 310 tests pass** | Unchanged |
| Nest build types | `npx tsc -p tsconfig.build.json` | **0** | pass | **pass** | Unchanged |
| Scratch LG5 | `node .uo08-local/phase-f/verify-lg5-scratch.cjs` | **0** | PG-1..4 PASS | **PG-1..4 PASS** | Unchanged |

No tests were skipped, deleted, weakened, or rewritten during Phase I.

---

## 8. Database Preservation Evidence

Read-only fingerprint (`node .uo08-local/phase-f/fp.cjs`) vs Phase F baseline (`owanbe_fingerprint_phase_f_before.txt`):

| Metric | Baseline | Phase I | Match |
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

Scratch mutations were confined to `uo08_scratch` via the LG5 verifier (cleanup in script `finally`).

---

## 9. Environment and Supabase Isolation Evidence

| Check | Result |
|---|---|
| Docker Postgres | `owanbe-postgres` healthy on `0.0.0.0:5436->5432/tcp` |
| Protected project | `iozdkiwcwblydsomxhxa` — **not contacted** |
| Guard counter | `services/api/.uo08-local/phase-f/blocked-count.txt` = **0** |
| Staging connections | None (Phase H still `STAGING_PROJECT_IDENTITY_UNVERIFIED`) |
| Secret printing | None; env contents not dumped |
| Unexpected env-file edits | None observed in `git status` |
| Local-only auth | Remains scratch-gated; not used for staging |

Local regression evidence is **not** live staging evidence.

---

## 10. Defect Register

| ID | Severity | Area | Summary | Evidence | Impact | Proposed change | Coverage needed | Fix authorized? |
|---|---|---|---|---|---|---|---|---|
| D-01 | **HIGH** | Security / tickets | Ticket entitlement link IDOR via arbitrary email/phone | `identity.service.ts` `linkTicketEntitlements` | Cross-user ticket claim | Bind to JWT identity contacts only | Nest authz tests for mismatch | **No** (document only) |
| D-02 | **MEDIUM** | Auth / tenancy | JWT missing tenant claim accepts `X-Tenant-Id` | `supabase-jwt.strategy.ts` | Possible cross-tenant writes | Fail closed on missing claim | Strategy unit tests | **No** |
| D-03 | **MEDIUM** | Workspace drafts | Unlocked draft save can regress completed step/pct | `workspace.service.ts` `saveOnboardingDraft` | Active workspace can appear in-progress | Gate step/pct after complete; optional lock | D2b extensions + concurrency case | **No** |
| D-04 | **MEDIUM** | Post-commit sync | Supabase metadata sync failure after COMMIT returns API error | `auth-signup.service.ts` / `activateWorkspace` | Client sees failure despite DB success; JWT lag until retry | Explicit post-commit sync error contract / async retry | Existing LG5 post-commit failure test already documents behavior | **No** |
| D-05 | **MEDIUM** | Organizer create path | IdentityService organizer business create weaker than locked activation path | `identity.service.ts` upsert organizer business | Concurrent race residual | Reuse locked ensure-business helpers | Concurrency tests | **No** |
| D-06 | **LOW** | Offline switch | `ActiveWorkspaceNotifier.switchTo` swallows server switch failures | `identity_provider.dart` | Local/UI vs server `last_active_workspace` desync | Surface failure / retry | Widget/provider tests | **No** |
| D-07 | **LOW** | Defaults | Organizer missing-profile default step `profile` vs attendee/vendor `not_started` | organizer/attendee/vendor profile services | Hydration heuristic inconsistency | Align defaults | Profile GET tests | **No** |
| D-08 | **INFORMATIONAL** | Analyzer backlog | 439 pre-existing analyzer findings | `flutter analyze` | Noise / maintainability | Separate cleanup track | N/A | **No** |
| D-09 | **INFORMATIONAL** | Live verification | Staging identity/access still incomplete | Phase H report | Cannot claim live PASS | Complete Phase H owner inputs then H-C | Live matrix | **No** |

No CRITICAL UO-08 onboarding/transaction defect was demonstrated.

---

## 11. Outstanding Risks

1. Live staging identity still unverified; overall UO-08 remains blocked for live claims.
2. Ticket-link IDOR (D-01) is adjacent to identity surfaces and should be remediated before broad production ticket-claim use.
3. Tenant-header fallback (D-02) is a multi-tenant safety residual if JWT metadata stamping is incomplete.
4. Draft-step regression (D-03) can confuse workspace status under concurrent/late draft writes.
5. Post-commit metadata lag (D-04) can confuse clients after successful DB completion.
6. Analyzer warning backlog remains large but error-free.
7. Architecture freeze Phases 14–18 were not live-revalidated; Phase I did not modify frozen domains.

---

## 12. Staging Handoff Prerequisites

From Phase H-B (still required before H-C):

1. Independently confirmed staging Supabase project URL/ref (**not** `iozdkiwcwblydsomxhxa`).
2. Staging anon/public key secure handoff method.
3. Approved staging API base URL.
4. Authorized sign-in method for `invify3@gmail.com`.
5. Approved read-only DB verification path **or** explicit API/UI-only evidence scope.
6. Expected roles/workspace memberships/ownership for the test account.
7. Explicit authorization for read-only live staging access.
8. Separate future approval for any staging mutations (profiles, onboarding, activation).

Recommended local-to-staging handoff package:

- This Phase I report + Phase G/H reports.
- Uncommitted Phase G polish diffs preserved on `rv_code` @ `3c40da3`.
- Known residual defect register (especially D-01..D-04).
- Confirmation that local RC PASS WITH WARNINGS ≠ live verification PASS.

---

## 13. Final Verdict

### Local release-candidate verdict (required single selection)

**`UO_08_LOCAL_RC_PASS_WITH_WARNINGS`**

Rationale:

- All required local regression gates are green and match Phase G.
- Core UO-08 identity/multi-workspace architecture and LG5 transactional guarantees hold under local evidence.
- Pre-existing HIGH/MEDIUM residuals (ticket-link IDOR, tenant-header fallback, draft regression, post-commit sync lag) justify warnings rather than a clean PASS.
- No CRITICAL local blocker of the UO-08 onboarding release-candidate path was demonstrated.

### Overall UO-08 live status (unchanged)

**`UO_08_LIVE_VERIFICATION_BLOCKED`**

A local RC PASS WITH WARNINGS does **not** mean staging identity/multi-workspace verification passed.

---

## Preservation Statement

Phase I performed no Git history changes, no branch switches, no stash/reset/rebase/merge/cherry-pick, no worktree creation, no staging/Supabase/live auth connections, no production configuration changes, and no modifications to the existing `owanbe` database. Existing Phase G/H reports were not overwritten. No defects were auto-fixed.
