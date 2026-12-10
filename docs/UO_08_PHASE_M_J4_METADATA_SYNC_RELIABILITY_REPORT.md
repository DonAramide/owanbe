# UO-08 Phase M — J4 Post-Commit Metadata Sync Reliability

| | |
|---|---|
| **Phase M Verdict** | **`UO_08_PHASE_M_PASS`** |
| **Overall UO-08 Live Status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged) |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Scope** | J4 only (post-commit Supabase `app_metadata` sync) |
| **J1 / J2 / J3** | Preserved (not modified this phase) |
| **DB mutations** | `uo08_scratch` only (cleaned up) |
| **Supabase / staging** | **Not contacted** |
| **Commit** | **Not created** |

---

## 1. Git baseline and preservation

| Check | Result |
|---|---|
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Branch | `rv_code` |
| Reset / stash / cherry-pick / merge / rebase / switch | **Not performed** |
| Prior Phase G–L uncommitted work | **Preserved** |

---

## 2. M1 — Synchronization lifecycle (root cause)

### 2.1 Trace

Authoritative path: `AuthSignupService.completeOnboarding` (also `completeSignup`, `migrateUserPortal`, `WorkspaceService.activateWorkspace`).

1. Optional pre-txn `ensureUser`.
2. `BEGIN` → `lockUserWorkspaceWrites` → DB writes → **`COMMIT`**.
3. `rolesService.invalidate` → reload roles/user from pool.
4. `SupabaseAdminService.syncUserAppMetadata` (HTTP `PUT` Auth Admin `app_metadata`).
5. Return API success body — **previously only if step 4 did not throw**.

Sync is intentionally post-commit so outbound HTTP cannot hold DB locks or advance external state ahead of a rolled-back transaction (LG5 contract).

### 2.2 Distinguishability (before Phase M)

| Failure mode | Client-visible | Distinguishable? |
|---|---|---|
| In-txn failure | Thrown error; DB rolled back | Yes |
| Post-commit sync failure | Thrown `Error` → Nest 500 | **No** — looked like total failure despite committed DB |

PostgreSQL state remained consistent; JWT/`app_metadata` could lag until a later idempotent retry.

### 2.3 Existing infrastructure

| Mechanism | Present? | Fit for metadata sync |
|---|---|---|
| Idempotent DB completion / activation | **Yes** | Retry re-syncs snapshot |
| Backend metadata outbox table | **No** | N/A |
| Dedicated metadata worker / cron | **No** | N/A |
| `automation_jobs` | Yes (automation engine) | Wrong domain |
| Mobile outbox | Client-side only | Not server recovery |

---

## 3. M2 — Recovery strategy evaluation

| Option | Crash recovery | Dup delivery | Ops cost | Decision |
|---|---|---|---|---|
| 1. Client idempotent retry only | Yes (if client retries) | Safe (DB idempotent) | Low | **Keep as cross-process backstop** |
| 2. Server bounded immediate retry | Same-process only | Safe | Low | **Adopt** |
| 3. Durable DB outbox + worker | Yes | Needs careful design | High (new table/worker) | **Not introduced** — existing infra insufficient for durable queue, but idempotent re-invoke already recovers without new persistence |
| 4. Scheduled reconciliation | Yes (batch) | Safe if snapshot-based | Medium | Deferred (ops follow-up) |
| 5. Combination | Best | Safe | Medium | **Selected: 2 + same-process deferred + 1** |

**Rationale for smallest safe fix:** Sync is an idempotent full-snapshot `PUT` from DB. The dangerous bug was **API semantics** (committed work returned as failure). Bounded retries + deferred same-process recovery + success response with `metadataSync` status fix that without a new outbox. Cross-process recovery remains the already-proven idempotent business retry (LG5 / Phase M “new service instance” test). **We do not claim durable outbox recovery.**

---

## 4. M3 — API / transaction semantics

| Scenario | HTTP / return | DB | `metadataSync.status` |
|---|---|---|---|
| Primary transaction fails | Error (unchanged) | Rolled back | Sync not called |
| Commit + sync success | Success | Committed | `synced` |
| Commit + sync fails after retries | **Success** (primary) | Committed | `deferred` (`METADATA_SYNC_DEFERRED`) |
| Metadata retry pending | N/A (background) | Committed | Same-process deferred queue |
| Deferred retry succeeds | Logged | Unchanged | Queue cleared |
| Deferred exhausted | Logged `METADATA_SYNC_EXHAUSTED` | Unchanged | Cross-process: idempotent re-invoke |
| Supabase unset (local/scratch) | Success | Committed | `skipped` |

Clients must treat `metadataSync.status === 'deferred'` as **primary success with mirror lag**, not as a reason to re-run non-idempotent business side effects. Workspace completion/activation remain idempotent if retried.

---

## 5. M4 — Code changes

| File | Change |
|---|---|
| `supabase-metadata-sync.types.ts` | **New** outcome types |
| `supabase-admin.service.ts` | `syncUserAppMetadataReliable`, deferred queue, generation coalescing, test seams |
| `auth-signup.service.ts` | Post-commit reliable sync; `completeSignup` sync moved outside txn catch; response includes `metadataSync` |
| `workspace.service.ts` | `activateWorkspace` uses reliable sync + `metadataSync` on result |
| `uo08-phase-m-j4-metadata-sync.spec.ts` | **New** regressions |
| LG5 / Phase F / universal-profile harnesses | Mock `syncUserAppMetadataReliable` |

**Not modified:** J1 identity claim ownership, J2 JWT tenant fail-closed, J3 draft progress CASE guards.

### Concurrency / ordering

- Per-user deferred map coalesces to **latest** enqueued snapshot.
- Successful sync cancels pending deferred for that user.
- Generation counter supersedes stale deferred work.
- Call sites always re-read roles from DB before syncing.

---

## 6. Regression evidence

| Gate | Result |
|---|---|
| Phase M suite | **PASS** |
| LG5 (incl. post-commit sync case) | **PASS** |
| Phase K J1/J2 | **PASS** |
| Phase L J3 | **PASS** |
| Phase J integrity | **PASS** |
| Full backend Jest | **PASS** — **35** suites, **373** tests |
| `npx tsc --noEmit` | **exit 0** |
| `npx tsc -p tsconfig.build.json` | **exit 0** |
| Scratch `uo08_scratch` | **PASS** (complete + skipped sync; deferred path local stub; cleanup) |
| `owanbe` fingerprint | Unchanged (`users=10`, tables md5 `e26b3b48163d98855277313fd6d1e70d`) |

Covered: sync success, txn failure (no sync), post-commit deferred, retry success, deferred exhaustion, same-process deferred flush, process-restart via new service instance + idempotent retry, duplicate PUT, concurrent coalesce/cancel, metadata ordering.

---

## 7. Remaining risks

1. **No durable outbox** — process crash after commit+deferred can leave Auth metadata stale until the next idempotent business call or ops re-sync. Documented; not claimed as durable queue recovery.
2. **JWT lag** — until sync succeeds, tokens may lack updated `app_metadata.roles` / portal flags; API authorization still uses DB roles for most paths.
3. **Deferred exhaustion** — requires ops visibility on `METADATA_SYNC_EXHAUSTED` logs; optional future scheduled reconciler.
4. **Live / staging** — still blocked.

---

## 8. Final verdict

**`UO_08_PHASE_M_PASS`**

Post-commit Supabase metadata sync failures no longer misrepresent committed primary operations as failed. Bounded immediate retries, same-process deferred recovery, explicit `metadataSync` response contract, and idempotent cross-process retry are in place with Jest + scratch evidence. J1–J3 preserved. No durable outbox claimed. Live status unchanged: **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
