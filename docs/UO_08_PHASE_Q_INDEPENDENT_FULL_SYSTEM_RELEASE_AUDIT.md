# UO-08 Phase Q — Independent Full-System Release Audit

Investigation and verification only. **No production fixes. No commit. No staging/Supabase/live access.**

| | |
|---|---|
| **Phase Q local verdict** | **`UO_08_LOCAL_RELEASE_READY_WITH_WARNINGS`** |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Mutations** | `uo08_scratch` only (cleaned up) |
| **Existing `owanbe` DB** | Untouched (fingerprints identical) |
| **Commit** | **Not created** |

This audit inspected **production source**, re-ran **Jest / tsc / Flutter / analyzer / scratch**, and did not treat Phases K–P reports as sufficient evidence.

---

## 1. Executive summary

J1 (claim IDOR), J2 (JWT tenant fail-closed), J3 (completion freeze), J4 (post-commit metadata semantics), O1 (public credential redaction), O2 (completed draft freeze), O4 (Flutter parse/log only), and O5 (draft role gate) **hold in the current working tree**.

No HIGH defect was found that would reverse those remediations or block a **controlled** staging attempt.

Warnings remain: no durable metadata outbox, no product reset UI, public lookup still discloses event attendance given contact + tenant UUID, `extractTenantId` is not UUID-validated, analyzer baseline 439, uncommitted K–P work, and live/staging still unverified.

Staging must not start until a non-protected Supabase project identity is independently authorized. Overall live status stays **`UO_08_LIVE_VERIFICATION_BLOCKED`**.

---

## 2. Verified Git baseline

| Check | Result |
|---|---|
| Repository root | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` (matches expected) |
| Staged | **Empty** |
| Stash list | **Empty** |
| Worktrees | (1) repo `3c40da3 [rv_code]` (2) **pre-existing** `C:/Users/HorizonPay/IIPS/owambe/.kilo/worktrees/silken-kilogram` at detached `70129b4` — **not created this phase; not used** |
| Reset / stash / cherry-pick / merge / rebase / switch | **Not performed** |
| Phase G–P reports | All present under `docs/UO_08_PHASE_{G,H,I,J,K,L,M,N,O,P}_*.md` |

Working tree is **dirty** with uncommitted K–P remediations plus reports (expected). `.uo08-local/` is gitignored. No unexpected staged files.

HEAD matches the previously verified SHA. The extra kilo worktree is a preservation note, not a branch switch.

---

## 3. Phase K–P remediation verification (independent)

| Phase | Claim | Independent source result |
|---|---|---|
| **K / J1** | Claim uses trusted `users` contacts only | **Confirmed** in `IdentityService.linkTicketEntitlements` |
| **K / J2** | Missing JWT tenant fails closed; header cannot mint tenant | **Confirmed** in `SupabaseJwtStrategy.validate` + `TenantHeaderGuard` |
| **L / J3** | Completed step/pct/`activated_at` frozen unless `resetProgress` | **Confirmed** SQL CASE in `saveOnboardingDraft` |
| **M / J4** | Post-commit sync never throws; `metadataSync` on 2xx | **Confirmed** `syncUserAppMetadataReliable` after COMMIT |
| **O / investigation** | Remaining warnings catalogued | **Confirmed** O3/O6 still unimplemented |
| **P / O1** | Public lookup omits `ticketCode` and entitlement id | **Confirmed** SELECT + mapper |
| **P / O2** | Completed `onboarding_draft` frozen unless reset | **Confirmed** draft CASE |
| **P / O4** | Flutter parses/logs; never throws/retries on deferred | **Confirmed** `inspectMetadataSync` + `_observeMetadataSync` |
| **P / O5** | Draft save requires workspace role | **Confirmed** `assertWorkspaceRole` before `ensureUser` |

Scratch K/L/M/P re-run this session: **all PASS**. Jest K/L/M/P suites: **PASS**.

---

## 4. Q1 — Ticket entitlement and public lookup

### 4.1 Claim ownership (J1)

**Path:** `POST me/ticket-entitlements/link` → `IdentityService.linkTicketEntitlements`.

| Check | Evidence |
|---|---|
| Authoritative contacts | `SELECT email, phone_e164 FROM users WHERE id = $1 AND tenant_id = $2` then UPDATE uses those values only |
| Body cannot override | Mismatch → `403 ENTITLEMENT_CONTACT_MISMATCH` **before** UPDATE |
| Missing user | `{ linkedCount: 0 }` , no UPDATE |
| Empty contacts | no UPDATE |
| Tenant scope | `te.tenant_id = $1` |
| Duplicate/self | `holder_user_id IS NULL OR = $2`; guest columns cleared after claim |
| Concurrent | SQL predicate; scratch `c1=1, c2=0` |

Legitimate guest claim still works when account email/phone equals `guest_email` / `guest_phone_e164`.

**Finding Q1-A (LOW).** Claim path has no advisory lock. Safety is the UPDATE predicate. Concurrent evidence on scratch is safe. *Action:* optional later lock; not required for staging.

### 4.2 Public lookup (O1)

**Path:** `@Public() @Throttle({ strict: { limit: 20, ttl: 60_000 } }) POST public/ticket-invitations/lookup`.

| Check | Evidence |
|---|---|
| `ticketCode` / id in JSON | **Absent** from mapper; scratch payload has neither |
| SQL | Selects `te.metadata, te.event_id, status, event title/city/venue/starts_at` — **not** `te.id` / `ticket_code` |
| Aliases | Controller returns `{ items }` only |
| Tenant | `te.tenant_id = $1` from `req.tenantId ?? catalogTenantId` |
| Throttle | Decorator unchanged; `OwanbeThrottlerGuard` tracker is `tenant:IP` |
| Nonmatching | `items: []` |
| Check-in | `EventOperationsService.checkIn` calls `assertOrganizerOwnsEvent` **first** |
| Flutter | `TicketInvitationSummary` has no credential fields; hub de-dupes by `eventId` |

**Finding Q1-B (LOW).** Knowing email/phone **and** tenant UUID still discloses **that** an issued ticket exists for an event (title/time/venue). Not a door credential. *Action:* accepted residual; CAPTCHA/auth-gate is a product decision.

**Finding Q1-C (LOW).** SQL still selects full `te.metadata` though only `tier_name` is mapped. Not currently returned. *Action:* later `te.metadata->>'tier_name'` only (defense in depth). Do not treat as a leak today.

**Finding Q1-D (INFO).** Hub de-dupe by `eventId` can hide a second unclaimed ticket for the same event. Compatible with redaction. *Action:* product only.

---

## 5. Q2 — Tenant isolation (J2)

**Path:** Bearer JWT → `SupabaseJwtStrategy.validate` → `extractTenantId(payload, JWT_TENANT_CLAIM_PATH)` → `JwtUser.tenantId`. Then `TenantHeaderGuard`: authenticated requests use JWT tenant; optional `X-Tenant-Id` must match or `403 TENANT_MISMATCH`. Anonymous catalog uses UUID header as `catalogTenantId` only.

| Scenario | Result in source |
|---|---|
| Valid `app_metadata.tenant_id` | Authenticated tenant |
| Missing claim + valid header | `401 INVALID_TOKEN` (header ignored) |
| Conflicting header vs JWT | Strategy keeps JWT; guard `403 TENANT_MISMATCH` |
| No separate service-account bootstrap | System callers still need JWT tenant |
| Cross-tenant claim | UPDATE/lookup scoped to JWT/catalog tenant |

**Finding Q2-A (LOW).** `extractTenantId` accepts any non-empty string; it is **not** UUID-validated. Missing claim still fails closed. A non-UUID JWT tenant would authenticate and likely 500/empty on UUID columns. *Action:* optional UUID check in `extractTenantId` (separate approval). Pre-existing vs J2.

**Finding Q2-B (INFO).** Strategy still verifies HS256 with `SUPABASE_JWT_SECRET` when `alg === HS256` or no `kid`. Dual HS256/ES256 is pre-existing. Staging JWKS must be the **staging** project, not `iozdkiwcwblydsomxhxa`.

---

## 6. Q3 — Workspace role, draft, completion, concurrency

**Paths:** `WorkspaceService.saveOnboardingDraft`, `activateWorkspace`, `AuthSignupService.completeOnboarding` / `markWorkspaceOnboardingComplete`.

Durable completion: `activated_at IS NOT NULL` OR `onboarding_step = 'complete'`.

| Behavior | Source |
|---|---|
| Stale step/pct after complete | CASE preserves unless `resetProgress` |
| Completed draft JSON | CASE preserves unless reset (O2) |
| Incomplete omitted/null | SQL NULL → COALESCE keep |
| Incomplete `{}` | explicit replace |
| Backward nav before complete | COALESCE overwrite |
| Role gate | `assertWorkspaceRole` **before** `ensureUser` / `BEGIN` |
| Unauthorized | `403 *_WORKSPACE_REQUIRED`; no users/profile/role writes (scratch + Jest) |
| `activateWorkspace` | still grants role inside its own txn (not role-gated) |
| Lock | `pg_advisory_xact_lock(hashtext('owanbe:workspace:' \|\| userId))` on save/activate/complete |

`completeOnboarding` with `workspace` **also** grants the workspace role (`ON CONFLICT DO NOTHING`) and completes the profile on the **same client**. That is LG5, not a Phase P expansion of draft authorization.

**Finding Q3-A (INFO).** Two authorized role-grant paths: `activateWorkspace` and `completeOnboarding(workspace=…)`. Draft save is not a grant path. *Action:* none for this audit.

**Finding Q3-B (LOW).** `assertWorkspaceRole` runs outside the advisory lock (same as profile PUT/PATCH TOCTOU). *Action:* optional move inside txn; not blocking.

**Finding Q3-C (INFO).** `hashtext` is 32-bit; theoretical lock aliasing across users. Unobserved. *Action:* later `hashtextextended` if desired.

Scratch this session: completed lower step stayed complete; poison draft `{poison:true}` left `{keep:true}`; reset replaced draft; role-less vendor draft 403 with 0 profile/role rows.

---

## 7. Q4 — Metadata synchronization (J4 + O4)

### Backend

Call sites after COMMIT: `completeSignup`, `migrateUserPortal`, `completeOnboarding`, `activateWorkspace`.

| Mode | Behavior |
|---|---|
| In-txn failure | throw; sync not called; ROLLBACK |
| Sync success | `metadataSync.status = synced` |
| Unconfigured | `skipped` (local) |
| Transport fail after 3 immediate attempts | **2xx** + `deferred`; in-process timers (`unref`) up to 5 more |
| Idempotent re-invoke | snapshot PUT from DB; no duplicate primary rows |

**There is no durable outbox.** In-process deferred recovery **does not** survive process death. Cross-process recovery is idempotent business re-invoke only. Do not claim stronger delivery.

**Finding Q4-A (INFO / accepted).** No outbox (O6 not authorized). *Action:* none this phase.

**Finding Q4-B (LOW).** `syncUserAppMetadata` logs `res.text()` on HTTP failure. Could include provider error bodies in server logs. Flutter does not print it. 200 responses may include `lastError`. *Action:* trim log/response to status code for staging ops.

### Flutter

`inspectMetadataSync` recognizes `synced|deferred|skipped`; absent/unknown are non-fatal. `completeOnboarding` / `activateWorkspace` / `completeSignup` log `IdentityApi <op> metadataSync: <status.name>` only. HTTP `< 400` succeeds. Deferred tests: **one** HTTP call. No `resetProgress` in Dart.

---

## 8. Q5 — Flutter / backend identity compatibility

Traced (not report-only):

| Flow | Backend | Flutter | Mismatch? |
|---|---|---|---|
| Activate | `POST me/roles/activate` grants role + profile | `IdentityApi.activateWorkspace` | No |
| Draft | `PATCH me/roles/:ws/onboarding` role-gated | `saveOnboardingDraft` unused by production screens; no `resetProgress` | Compatible |
| Complete | `POST auth/complete-onboarding` | void; 2xx = success; observes metadataSync | No false failure on deferred |
| Profiles | PUT/PATCH `me/*-profile` + `assertWorkspaceRole` | Phase G screens; 403 codes match | No |
| Switch | `POST me/active-workspace` 404 if no role | `WorkspaceSwitcher` | Compatible |
| Lookup | public redacted cards | hub `eventId` cards | Compatible |
| 401/403/5xx | JSON `code` | `IdentityApiException`; G tests for 403/502/503 | No |
| Double-submit | advisory lock + ON CONFLICT | `_busy` guards in onboarding | No |
| Display name | workspace complete does **not** write `users.display_name` | G tests | Isolated |
| Vendor contact | profile COALESCE, not draft | G preservation tests | Isolated |

**Finding Q5-A (INFO).** `attendeePendingTicketInvitationsProvider` `catch (_) { return [] }` swallows lookup failures (including 401). Empty list, not a crash. Pre-existing UX. *Action:* optional error surface; not a security bypass.

**Finding Q5-B (INFO).** Organizer/vendor onboarding hydration uses best-effort `catch (_)` so isolated tests start at step 0. Production errors on **submit** still surface (Phase G). *Action:* none for staging RC.

No Flutter/backend contract break was found that would duplicate complete/activate on `deferred`.

---

## 9. Q6 — Transaction and database integrity

| Property | Evidence |
|---|---|
| Txn ownership | activate/save/complete: one `PoolClient`, BEGIN → lock → writes → COMMIT; sync **after** release |
| Rollback | catch ROLLBACK; connection-broken swallow preserves original error |
| Role seed miss | `422 ROLE_NOT_CONFIGURED` inside txn → rollback (no completed profile without role) |
| Slug collision | `ON CONFLICT (tenant_id, slug) DO NOTHING` + user-scoped fallbacks |
| Duplicate workspace | profiles unique `(tenant_id, user_id)`; roles `ON CONFLICT DO NOTHING` |
| Retry | complete/activate idempotent; J4 re-sync snapshot |
| Post-commit in txn | **Not observed** — sync after COMMIT |

Scratch mutations targeted `uo08_scratch` only. `owanbe` fingerprints unchanged.

---

## 10. Q7 — Full regression gates (this session)

Commands run independently. Tests were not skipped, weakened, or rewritten.

| Gate | Command | Exit | Result vs Phase P |
|---|---|---|---|
| Full Jest | `npx jest --config jest.config.cjs --no-coverage` | **0** | **36 suites / 397 tests PASS** (same as P) |
| tsc | `npx tsc --noEmit` | **0** | same |
| tsc build | `npx tsc -p tsconfig.build.json` | **0** | same |
| Flutter tests | `flutter test --no-pub` | **0** | **309 passed** (same as P) |
| Analyzer | `flutter analyze --no-pub` | **1** (warnings) | **0 errors, 112 warnings, 327 infos, 439 issues** |
| Scratch K | `verify-j1-j2-scratch.cjs` | **0** | PASS |
| Scratch L | `verify-j3-draft-integrity-scratch.cjs` | **0** | PASS |
| Scratch M | `verify-j4-metadata-sync-scratch.cjs` | **0** | PASS (`skipped` + stub `deferred`, no live Auth) |
| Scratch P | `verify-o1-o2-o5-scratch.cjs` | **0** | PASS |

Jest K/L/M/P files all PASS inside the full run.

---

## 11. Q8 — Independent security findings

No HIGH/CRITICAL defect in the K–P remediations. No mocked-away production gate in the inspected paths (`assertWorkspaceRole` and JWT fail-closed are real). Tests mock pools; scratch reproduced SQL on PostgreSQL.

| ID | Severity | Evidence | Path | Impact | Recommended action |
|---|---|---|---|---|---|
| Q1-A | LOW | No lock on claim UPDATE | `linkTicketEntitlements` | Duplicate concurrent claim already serialized by SQL | Optional lock |
| Q1-B | LOW | Contact + tenant UUID lists event cards | public lookup | Attendance enumeration, not door credential | Product/auth-gate later |
| Q1-C | LOW | `SELECT te.metadata` | lookup SQL | Not serialized; residual over-select | Select `tier_name` only |
| Q2-A | LOW | Non-UUID JWT tenant accepted | `extractTenantId` | Odd tokens may 500 | UUID-validate claim |
| Q3-B | LOW | Role check outside lock | `saveOnboardingDraft` | TOCTOU vs revoke | Move inside txn |
| Q4-B | LOW | Sync failure logs response body; 200 may include `lastError` | `SupabaseAdminService` | Ops log noise / client-visible error string | Redact |
| Q1-D, Q3-A/C, Q4-A, Q5-A/B | INFO | See sections 4–8 | — | Residual / accepted | No code this audit |
| — | — | O3 no reset UI; O6 no outbox | Flutter / admin service | Accepted non-implementation | Do not add without approval |

No weakened assertions, no unintended role creation on O5 reject, no secret print in this session, no outbox, no reset button.

`syncUserAppMetadata` (bare) is only used by `syncUserAppMetadataReliable` — no leftover throwing call site on complete/activate/signup.

---

## 12. Database and Git preservation

| Check | Result |
|---|---|
| `owanbe` users | **10** before and after |
| `owanbe` ticket_entitlements | **9** |
| tables md5 | `e26b3b48163d98855277313fd6d1e70d` |
| Content hashes | `fp_users=2e16d327…` identical |
| Scratch cleanup | K/L/M/P `scratch_cleaned` |
| Guard `blocked-count.txt` | **0** |
| Protected project `iozdkiwcwblydsomxhxa` | **Not contacted** |
| Secrets | Not printed |
| HEAD | Unchanged |
| Staged | Empty |
| Reports G–P | Intact; this report additive |

---

## 13. Remaining risks

1. Live/staging unverified — overall **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
2. Uncommitted K–P working tree must be what staging deploys (or a later authorized commit of the same tree).
3. No durable metadata outbox; Auth `app_metadata` can lag across crash until idempotent re-invoke.
4. Public lookup still confirms event attendance by contact.
5. Analyzer 439 (0 errors) — quality baseline, not a K–P regression.
6. JWT tenant not UUID-validated; dual HS256/ES256 verification.
7. Pre-existing kilo worktree at `70129b4` — do not merge/switch into it for this RC.
8. No product restart UI (`resetProgress` API exists).

---

## 14. Staging handoff readiness

Locally ready for **controlled** staging **after** separate authorization, provided:

1. Staging Supabase project is **explicitly not** `iozdkiwcwblydsomxhxa`.
2. Access tokens include `app_metadata.tenant_id`.
3. Clients treat complete/activate **2xx + `metadataSync.deferred`** as primary success (Flutter already does).
4. Deploy the current dirty `rv_code` working tree (or an authorized commit of it), not `70129b4`.
5. Ops watch `METADATA_SYNC_DEFERRED` / `EXHAUSTED` without treating them as user-facing failure.

This phase did **not** contact staging and did **not** issue a staging access request.

---

## 15. Final verdict

**`UO_08_LOCAL_RELEASE_READY_WITH_WARNINGS`**

Independent inspection and this session’s gates confirm K–P remediations. Remaining items are documented warnings, not regressions of J1–J4 or O1/O2/O4/O5.

Overall UO-08 status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`** until staging project identity and live verification are independently authorized and completed.

No defects in this audit are auto-fixed. Authorization is required before any further production change.
