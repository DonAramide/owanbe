# UO-08 Phase N — Consolidated Security and Release Verification

Independent verification of Phases K, L, and M. No production fixes. No live/staging/Supabase access. No commit.

| | |
|---|---|
| **Phase N verdict** | **`UO_08_LOCAL_RELEASE_READY_WITH_WARNINGS`** |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Mutations** | `uo08_scratch` only (cleaned up) |
| **Existing `owanbe` DB** | Untouched (fingerprint identical) |
| **Commit** | **Not created** |

---

## 1. Verified Git baseline

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Message | `feat(identity): universal profile multiworkspace onboarding and rentals integration` |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree | **Not performed** |
| Prior uncommitted G–M work | **Preserved** (same dirty set plus this report) |

Working tree at verification close (additive):

- Pre-existing Phase G: `mobile/lib/core/api/identity_api.dart`, `mobile/test/features/workspace_integration_phase_g_test.dart`
- Phase K–M sources and tests as listed in `git status --short`
- Reports G–M preserved; this report added as `docs/UO_08_PHASE_N_CONSOLIDATED_SECURITY_AND_RELEASE_VERIFICATION_REPORT.md`

HEAD was verified before inspection. It still matches `3c40da3`; that was confirmed, not assumed.

---

## 2. K–M remediation summary

| Phase | Authorized defect | Independent outcome |
|---|---|---|
| **K / J1** | Ticket entitlement claim IDOR (body email/phone overrode ownership) | **Remediated and re-verified** |
| **K / J2** | Missing JWT tenant accepted `X-Tenant-Id` as authenticated tenant | **Remediated and re-verified** |
| **L / J3** | Stale `saveOnboardingDraft` could regress completed step/pct | **Remediated and re-verified** |
| **M / J4** | Post-commit Supabase metadata sync throw looked like primary failure | **Remediated and re-verified** (no durable outbox) |

Production paths inspected (not reports-only):

| Finding | Code path |
|---|---|
| J1 | `IdentityService.linkTicketEntitlements` |
| J2 | `SupabaseJwtStrategy.validate` + `TenantHeaderGuard` |
| J3 | `WorkspaceService.saveOnboardingDraft` + `SaveWorkspaceOnboardingDto.resetProgress` |
| J4 | `SupabaseAdminService.syncUserAppMetadataReliable` + post-commit call sites in `AuthSignupService` / `WorkspaceService.activateWorkspace` |

---

## 3. Independent security findings (N1, N2, N7)

### 3.1 J1 — Ticket entitlement ownership

**Confirmed in source:**

- Ownership match set is **only** `users.email` / `users.phone_e164` for `(userId, tenantId)`.
- Body email/phone cannot expand the match set; mismatch throws `403 ENTITLEMENT_CONTACT_MISMATCH` **before** UPDATE.
- Missing user row or empty trusted contacts → `{ linkedCount: 0 }` (no UPDATE).
- UPDATE remains tenant-scoped, `status = 'issued'`, `holder_user_id IS NULL OR = $2`.
- Legitimate same-contact guest claim still works when account contacts equal guest contacts.

**Scratch (`uo08_scratch`) re-run this session:** impersonation blocked; matching identity claimed 1 row; victim guest unclaimed; replay 0; cross-tenant 0; concurrent `c1=1, c2=0`.

| Residual (not a J1 regression) | Severity |
|---|---|
| Public `POST public/ticket-invitations/lookup` still discovers issued tickets by caller-supplied email/phone (discovery, not claim) | LOW — enumeration, not holder takeover |
| Claim path has no advisory lock; safety is SQL `holder_user_id` predicate | LOW — duplicate/concurrent evidence on scratch is safe |

No independent evidence that body contacts can still steal a guest entitlement.

### 3.2 J2 — Tenant isolation

**Confirmed in source:**

- Authenticated tenant identity is **only** `extractTenantId(payload, JWT_TENANT_CLAIM_PATH)`.
- Missing claim → `401 INVALID_TOKEN`. Header UUID fallback **removed**.
- `TenantHeaderGuard`: conflicting header vs JWT → `403 TENANT_MISMATCH`; omitted header uses JWT tenant.
- Anonymous catalog still requires `X-Tenant-Id` as **catalog** scope, not authenticated identity.
- Local-dev auth already requires a tenant claim (no header bootstrap).
- No separate system-account provider; privileged callers must carry tenant in JWT.

**Residual:** `extractTenantId` still accepts any non-empty string (no UUID check). Pre-existing; header can no longer mint tenant. Requires a valid signed JWT.

### 3.3 N7 — Code-review findings (no auto-fix)

| ID | Severity | Finding | Impact on verdict |
|---|---|---|---|
| N7-01 | LOW | Phase L Jest harness **reimplements** completion CASE in JavaScript instead of executing PostgreSQL CASE | Unit tests can drift; **scratch SQL re-run this session passed** |
| N7-02 | LOW | J1 Jest uses a mocked pool (parameter/403 evidence). Real UPDATE predicates proven on scratch, not in that mock | Mitigated by scratch |
| N7-03 | LOW | `SupabaseAdminService` exposes mutable test seams (`sleepFn`, `maxDeferredAttempts`, flush helpers) on the production class | Not a tenant/ownership bypass |
| N7-04 | INFO | `resetProgress: true` is any authenticated user on **their** workspace; Flutter does not send the flag | Intended explicit reset; no extra confirmation |
| N7-05 | INFO | Phase I SEC-03 remains: `saveOnboardingDraft` can create draft rows without a workspace role | Out of K–M authorization; not `active` without completion/activation |
| N7-06 | INFO | J4 `metadataSync.lastError` may return `HTTP <status>` to the client | No secret/body leak observed in throw construction |

No weakened J1/J2 assertions found that restore the old IDOR or header-as-tenant behavior. Phase J J1/J2 cases were updated to **remediated** expectations; that is consistent with K, not a silent rollback of the investigation.

No incorrect transaction boundary that would roll back committed J4 work: `completeSignup` now COMMIT-then-sync outside the ROLLBACK catch (correct).

No unbounded retries: immediate default **3**, deferred default **5**.

No accidental finance/check-in/analytics/Phase 14–18 redesign observed in the K–M diff set.

---

## 4. Transaction and concurrency findings (N3, N4)

### 4.1 J3 — Onboarding draft integrity

**Confirmed in source:**

- Durable completion = `activated_at IS NOT NULL` **OR** `onboarding_step = 'complete'` (not pct alone).
- Completed workspaces preserve step/pct/`activated_at` unless `resetProgress === true`.
- Incomplete backward navigation still overwrites step/pct.
- Omitted/null draft → SQL NULL → COALESCE preserves JSON; explicit `{}` replaces.
- Draft saves now `BEGIN` + same `pg_advisory_xact_lock(hashtext('owanbe:workspace:' || userId))` as activate/complete.

**Scratch re-run:** completed + lower step stayed `complete`/`active`; zero pct stayed 100; omitted draft preserved; explicit reset cleared `activated_at`; backward nav after reset applied.

**Residual:** post-complete **draft JSON** remains writable without reset (documented in Phase L). Not a step/pct regression.

### 4.2 J4 — Metadata synchronization

**Confirmed in source:**

- In-transaction failure still throws; sync is not called.
- After COMMIT, `syncUserAppMetadataReliable` does **not** throw transport failures; API returns success with `metadataSync.status`.
- Immediate retries bounded; deferred is **in-memory same-process** (`Map` + `setTimeout`, `unref()`).
- **No durable outbox table, worker, or cron** for Auth metadata. Independent grep of `services/api/src` shows no metadata outbox.
- Crash after commit+deferred **is not guaranteed to recover** until an idempotent business re-invoke (complete/activate/signup) re-reads DB and syncs the snapshot.

**Scratch re-run:** `completeOnboarding` committed vendor profile with `metadataSync.status = skipped` (empty local Supabase config, no network). Deferred path exercised with a local stub (`isConfigured` forced, sync thrown) → `deferred` after 3 attempts. **No Supabase host contacted.**

Do not claim guaranteed recovery after process termination.

---

## 5. Flutter and backend regression results (N5)

Compared with Phase G baseline (`300` Flutter passed; analyzer `439`; Jest `31` suites / `310` tests).

| Gate | Phase G | Phase N (this session) |
|---|---|---|
| Backend Jest | 31 suites / 310 tests | **35 suites / 373 tests, 0 failed** |
| J1/J2 suite | n/a | `uo08-phase-k-j1-j2-security-remediation.spec.ts` **PASS** |
| J3 suite | n/a | `uo08-phase-l-j3-draft-integrity.spec.ts` **PASS** |
| J4 suite | n/a | `uo08-phase-m-j4-metadata-sync.spec.ts` **PASS** |
| LG5 / Phase D / F / J / universal-profile | PASS | **PASS** |
| `npx tsc --noEmit` | exit 0 | **exit 0** |
| `npx tsc -p tsconfig.build.json` | exit 0 | **exit 0** |
| Flutter `flutter test --no-pub` | **300 passed, 0 failed** | **300 passed, 0 failed** |
| Flutter `flutter analyze --no-pub` | 0 errors, 112 warnings, 327 infos (**439**) | 0 errors, 112 warnings, 327 infos (**439**) |
| Scratch K/L/M scripts | historical | **Re-run PASS this session** |

Jest count increase is new K/L/M suites plus prior UO-08 cases, not deleted Flutter coverage. Analyzer issue count is an **exact match** to Phase G (zero new analyzer issues from K–M; K–M is backend).

Flutter does **not** send `resetProgress` and does **not** interpret `metadataSync` (no Dart matches). Compatible with default server behavior; product wiring is still a warning.

---

## 6. Database preservation evidence (N6)

| Database | Evidence |
|---|---|
| `owanbe` | Read-only fingerprint before/after scratch scripts: `users=10`, `ticket_entitlements=9`, tables md5 `e26b3b48163d98855277313fd6d1e70d` (matches Phases K–M) |
| `uo08_scratch` | Temporary entitlement/onboarding rows inserted then deleted by K/L/M scripts; cleanup checks passed |
| Other Docker DBs | Not targeted |

Security/data checks from this verification:

| Check | Result |
|---|---|
| Cross-user entitlement claim | Rejected (403 / victim row unclaimed) |
| Cross-tenant claim | Empty (user missing in other tenant) |
| Unintended role creation | Not observed in K–M diffs; completion still uses `ON CONFLICT DO NOTHING` |
| Profile identity contamination | Workspace completion still does not write canonical personal fields (LG5 / universal-profile suites still PASS) |
| Onboarding progress regression | Blocked without `resetProgress` |
| Duplicate onboarding records | LG5 concurrent/idempotent suites still PASS |
| Unexpected metadata state | Local skip/deferred only; no live Auth writes |

---

## 7. Supabase isolation evidence

| Check | Result |
|---|---|
| Protected project `iozdkiwcwblydsomxhxa` | **Not contacted** this phase |
| Phase M scratch | Empty `SUPABASE_URL` / service key → `skipped`; deferred test used a **local thrown Error**, not `fetch` to Supabase |
| Phase M Jest | `fetch` mocked; no real network |
| Guard file `services/api/.uo08-local/phase-f/blocked-count.txt` | **0** (read this session) |
| Secrets | Not printed; service-role key not logged by the reliable-sync path (errors are HTTP status / generic message) |

Live authentication and staging were not performed.

---

## 8. Remaining risks

1. **Live / staging still unverified** — overall status remains `UO_08_LIVE_VERIFICATION_BLOCKED`.
2. **J4 has no durable outbox** — Auth `app_metadata` can lag across process crash until idempotent re-invoke.
3. **JWT/`app_metadata` lag** until sync succeeds; API role truth remains DB for most paths.
4. **Public ticket lookup enumeration** by email/phone (not holder IDOR).
5. **Post-complete draft JSON still writable.**
6. **Phase I SEC-03** — draft save without workspace role still allowed.
7. **Flutter** does not expose reset or `metadataSync.deferred` UX.
8. **Analyzer baseline** 439 warnings/infos (0 errors) unchanged from Phase G — not a K–M regression, still a local quality warning.
9. **`extractTenantId` is not UUID-validated** (pre-existing).

---

## 9. Staging handoff readiness

Locally, J1–J4 remediations are implemented, independently inspected, and covered by Jest + TypeScript + Flutter + scratch PostgreSQL.

Staging must **not** start until separately authorized, with:

1. Staging Supabase project identity **explicitly not** `iozdkiwcwblydsomxhxa`.
2. Tokens that include `app_metadata.tenant_id` (header-only tenant bootstrap is gone).
3. Awareness that `completeOnboarding` / activate / signup now return **200 + `metadataSync`** on mirror lag — clients must not treat that as primary failure or duplicate non-idempotent side effects.
4. Ops visibility for `METADATA_SYNC_DEFERRED` / `METADATA_SYNC_EXHAUSTED` logs.

This phase did **not** issue a staging access request.

---

## 10. Final verdict

**`UO_08_LOCAL_RELEASE_READY_WITH_WARNINGS`**

J1–J4 remediations independently hold in production code and in this session’s regression evidence. Warnings remain (no durable metadata outbox, residual lookup/draft/role-draft items, Flutter contract not extended, analyzer baseline, live unverified). Those warnings do not reverse the security fixes.

Overall UO-08 status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`** until independently authorized staging verification.
