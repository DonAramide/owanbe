# UO-08 — Phase B Local-Only Investigation Addendum

**Scope:** local-only. Code under test: `rv_code` @ `9118e90` + uncommitted UO-01…UO-07 changes. Data: existing local Docker Postgres (`owanbe-postgres`, `localhost:5436`) accessed through a **read-only session**. Local fixture: the local `invify3@gmail.com` row.

**This addendum does not change UO-08's live verification status.** `docs/UO_08_LIVE_IDENTITY_MULTIWORKSPACE_VERIFICATION_REPORT.md` remains `UO_08_LIVE_VERIFICATION_BLOCKED`. Nothing here proves live Supabase identity.

Legend: **PASS** = locally verified · **FAIL** = locally disproven · **BLOCKED** = needs staging or further authorization · **NOT TESTED** = not executed.

---

## 1. Environment isolation (approved item 1)

Untracked artifacts created (all under `services/api/.uo08-local/`; no tracked file was edited):
- `env.uo08.local` — non-secret settings only. `SUPABASE_URL=http://127.0.0.1:9` (loopback, unroutable), `SUPABASE_SERVICE_ROLE_KEY=local-disabled`, `INTEGRATIONS_MODE=development`, `CRM_REALTIME_SSE=false`, `PGOPTIONS=-c default_transaction_read_only=on`.
- `launch.cjs` — loads that file into `process.env` *before* Nest starts (so it wins over `services/api/.env`), then:
  - replaces `SUPABASE_JWT_SECRET` with a random **in-memory** value (the protected project's HS256 secret from `.env` is never loaded, and nobody holds a key that can mint an accepted token);
  - **refuses to start** unless `SUPABASE_URL` is loopback, `DATABASE_URL` is `localhost:5436` (read from `.env` for assertion only, never printed), the protected project ref is absent from the process env, and the DB session is read-only;
  - wraps `dns.lookup` / `net.Socket.connect` to block and count any connection to `*.supabase.co|com`.
- `probe.cjs` — read-only Nest application-context probe (no HTTP listener).

The PowerShell pitfall from Phase A (`$env:X=''` *removes* the variable) is avoided by using an explicit loopback value.

**Runtime confirmation (no secrets printed):**
| Check | Result |
|---|---|
| Effective `SUPABASE_URL` host (read through Nest `ConfigService`) = `127.0.0.1` | PASS |
| Service-role key is the disabled placeholder | PASS |
| Protected project ref absent from process env | PASS |
| DB session `transaction_read_only = on` | PASS |
| A write statement is rejected by the session (zero-row `UPDATE` probe → error `25006`) | PASS |
| Outbound Supabase connection attempts seen by guard | PASS — 0 |
| API process's remote connections limited to loopback (`::1`) | PASS |
| API boots under this environment without Supabase configuration | PASS |

No external Supabase request was made. The protected project was not contacted.

## 2. Local identity strategy (approved item 2)

**Finding: the existing architecture has NO isolated local development authentication provider.**
- Only one Passport strategy exists, `supabase-jwt` (`src/auth/supabase-jwt.strategy.ts`), verifying bearer tokens as HS256 (`SUPABASE_JWT_SECRET`) or ES256 (JWKS from `SUPABASE_URL`). `JwtAuthGuard` has no development bypass.
- A search for dev-auth / bypass / mock-auth flags, `X-Dev-User`-style headers and similar found nothing.

**Decision:** per the instruction "if it does not, report the limitation rather than bypassing authentication", I did **not**:
- add a dev-only auth strategy (code change, not authorized);
- mint any JWT, including one signed with a local throw-away secret (that would be a self-asserted identity against a guard whose purpose is to prevent that);
- accept user IDs/emails from unauthenticated requests.

**Consequence:** authenticated HTTP flows (`GET /v1/me`, `PATCH /v1/me/profile`, onboarding, activation, switching) are **not exercisable locally** without either staging Supabase auth or an approved dev-only provider. See §7 for the options.

Local test technique used instead (read-only, no HTTP auth involved): a Nest application context calls `UsersService.getMe(tenantId, userId)` and `WorkspaceService.listWorkspaces(tenantId, userId)` directly against the local DB. This exercises the real service/SQL code but **not** the HTTP/JWT layer.

## 3. Database permissions (approved item 3)

All database access was through a read-only session; no mutation was attempted or performed. See §6 for the mutation proposals that would need approval.

## 4. Local test results (probe, 23 checks: 20 PASS · 2 FAIL (legacy data) · 1 BLOCKED)

### Identity resolution
| ID | Test | Result |
|---|---|---|
| L2a | Exactly one canonical `users` row for the fixture email | **PASS** |
| L2b | `getMe` resolves the same canonical id and email | **PASS** |
| L2c | `getMe` returns `phoneE164` (new contract) and the universal flag straight from `users` (`phoneE164=null`, `onboardingComplete=false`) | **PASS** |
| L2d | A different tenant id cannot resolve the user (tenant isolation) | **PASS** |
| L6 | Fixture `users.id` equals the Supabase Auth user id | **BLOCKED** — needs staging Auth |

### Onboarding state handling / independent workspace status
| ID | Test | Result |
|---|---|---|
| L3a | Fixture: attendee/organizer/vendor all `in_progress`, none active; universal flag false | **PASS** |
| L3b | For **every local user × workspace** (30 combinations), service-derived status equals the workspace's own record completion (`activated_at` or `step=complete`, plus role; legacy client rule honored), independent of `users.onboarding_complete` — 0 mismatches | **PASS** |
| L3c | 3 local users have `onboarding_complete=true`; the flag alone did not force all workspaces active | **PASS** |
| — | Behavior *after completing* the universal profile (flag flips, workspaces must stay unchanged) against the real DB | **BLOCKED** — requires a write |

### Role consistency and duplicate prevention
| ID | Test | Result |
|---|---|---|
| L4a-fixture | Each of the fixture's roles has its own profile row | **PASS** |
| L4a-all | Every role has a profile row across ALL local users | **FAIL** — 5 missing roles↔profile pairs on 4 non-fixture seed/legacy users (3 vendors created 2026-07-04, one client+organizer user created 2026-08-29). Legacy/seed data predating this work; the service already treats the legacy client case; not reachable by the new code paths. Not modified. |
| L4b | No profile row without the matching role | **PASS** |
| L4c | No duplicate attendee/organizer/vendor profiles per user | **PASS** |
| L4d | No duplicate canonical users by normalized email | **PASS** |
| L4e | Unique constraints exist on each profile table's `user_id` and on `users.email_normalized` | **PASS** |

### Profile preservation / vendor overwrite protection
| ID | Test | Result |
|---|---|---|
| L5a-fixture | Fixture has no identical canonical/vendor name+phone pair | **PASS** |
| L5b | Fixture's `users.phone_e164` and `vendor_profiles.contact_phone` are both empty (no cross-copy) | **PASS** |
| L5a-all | No identical canonical/vendor name+phone pair across ALL local users | **FAIL** — 3 non-fixture, fully activated vendors (2026-08) have `users.display_name == business_name` and `users.phone_e164 == contact_phone`. Consistent with, but **not proof of**, the pre-remediation vendor overwrite (UO-AUDIT finding); the values could also have been entered identically. Legacy data, not touched; no remediation attempted. |
| — | Vendor submission with distinct business values leaves `users.display_name`/`users.phone_e164` unchanged, against the real DB | **BLOCKED** — requires a write; covered only by mocked unit tests (`universal-profile-identity.spec.ts`, 49 tests PASS, Phase UO-01…07) |

### Authorization (HTTP, local API on :8080, neutralized env)
| Test | Result |
|---|---|
| `GET /v1/me/workspaces` with no token → 401 | **PASS** |
| Malformed bearer, unsigned ES256/`kid` token, badly signed HS256 token: none accepted (no 2xx). They returned **500**, not 401 | **PASS** (fail-closed) with a **NOTE** |
| JWKS lookup for the ES256/`kid` case went to `127.0.0.1:9` (`ECONNREFUSED`), not to Supabase | **PASS** |
| Verify invalid tokens return **401** (not 500) | **BLOCKED** — see note |

*Note on the 500s:* the log shows Postgres error `25006` (`PreventCommandIfReadOnly`). `JwtAuthGuard` records a `failed_login` security event in its error path; under my read-only session that insert fails and the guard's exception escapes as 500. This is an artifact of the read-only session, not evidence of a defect under normal write access. It does reveal a robustness point worth a later look: failure to *audit* a failed login currently changes the response from 401 to 500 (it still fails closed). I did not alter the guard.

### Not tested
| Test | Status |
|---|---|
| `/onboarding/profile` routing, shared-profile form, required-field validation, phone normalization via the UI | **NOT TESTED** (Flutter app not run; covered by local widget/unit tests in the UO-01…07 phase) |
| `PATCH /v1/me/profile` persistence and refresh | **BLOCKED** (no local auth; write needed) |
| Attendee / Organizer / Vendor onboarding completion and activation | **BLOCKED** (no local auth; writes needed) |
| Hub switching, back navigation, onboarding loops | **NOT TESTED** |
| `last_active_workspace` update on switching | **BLOCKED** (write) |
| Duplicate-submission and failure-handling against real DB | **BLOCKED** (write) |

## 5. Preservation

| Item | Result |
|---|---|
| Branch / HEAD | `rv_code` @ `9118e90` — PASS |
| UO-01…UO-07 changes | untouched — PASS |
| `docs/UO_08_LIVE_IDENTITY_MULTIWORKSPACE_VERIFICATION_REPORT.md` | preserved, still `BLOCKED` — PASS |
| stash / reset / checkout / commit / worktree creation | none |
| DB data | unchanged (fixture `updated_at` and `onboarding_complete` identical before/after) |
| Docker containers / volumes | none created, modified or removed |
| API process | stopped; nothing listening on :8080 |
| New untracked paths | `docs/UO_08_PHASE_B_LOCAL_INVESTIGATION_ADDENDUM.md`, `services/api/.uo08-local/` (env, launcher, probe); the API build wrote to git-ignored `dist/` |

## 6. Mutations that would need approval (none performed)

Each is proposed only; nothing has been executed.

**M1 — Disposable scratch database (recommended before any write test)**
- Operation: `CREATE DATABASE uo08_scratch TEMPLATE owanbe;` (or schema-only dump restore) inside the existing `owanbe-postgres` container; point a second launcher env at it with a **writable** session.
- Affects: only the new database; the `owanbe` database and existing volumes are untouched. (Note: `CREATE DATABASE … TEMPLATE` needs no active connections to `owanbe`; a `pg_dump | psql` copy avoids that.)
- Rollback: `DROP DATABASE uo08_scratch;`.
- Needs: approval of the create/drop, and that the fixture copy may be used as a disposable fixture.

**M2 — Local dev authentication provider (to exercise HTTP flows)**
- Operation: code change adding a dev-only provider (e.g. an additional Passport strategy that is only registered when `NODE_ENV=development` **and** `UO08_LOCAL_AUTH=1` **and** the DB host is loopback, verifying a locally generated signature, and refusing to start otherwise). This modifies tracked code (`auth.module.ts` + new file) and must not be reachable in staging/production.
- Alternative needing less code: sign HS256 tokens with the launcher's in-memory secret for the scratch DB only (self-asserted identity; I consider this a bypass and will not do it without explicit approval).
- Rollback: delete the new file / revert the module change.
- Needs: explicit approval of either option and of the security boundaries above.

**M3 — Write test sequence on the scratch DB only**
- Operations: `PATCH /me/profile` (partial, invalid phone, completion), attendee/organizer/vendor completion, vendor distinct-values regression, workspace switch.
- Affects: `users`, `attendee_profiles`, `organizer_profiles`, `vendor_profiles`, `user_roles` rows of the scratch fixture only.
- Rollback: drop/recreate the scratch DB.

**M4 — Writing on the real local `owanbe` DB** — not proposed. If wanted later, it needs a recorded before/after snapshot and field-level restoration SQL, approved separately.

## 7. Remaining limitations and findings

1. No local authentication provider exists; the HTTP/JWT layer cannot be exercised locally without approval of M2.
2. The Phase A configuration risk stands: `services/api/.env` points `SUPABASE_URL` at the protected project; `launch.cjs` avoids it, but ordinary `npm run start*` would not.
3. Legacy local data shows (a) roles without profile rows and (b) three vendors whose business name+phone equal the canonical ones — consistent with the pre-remediation overwrite; no backfill or cleanup was attempted.
4. Failed-login audit failure turns 401 into 500 (fail-closed) — observed only under the read-only session.
5. Live checks remain **BLOCKED**: Supabase Auth identity, auth id == canonical id, real token flows, staging data, and real-device/browser navigation.

## 8. Exact next action

Choose one:
- **A.** Approve **M1 + M2 + M3** (scratch DB, a dev-only local auth provider with the stated boundaries, then a write-test sequence on the scratch DB); or
- **B.** Approve **M1 only** and test services directly (service-level writes on the scratch DB via the probe context, no HTTP auth) — covers `updateGlobalProfile`, `completeOnboarding` and vendor overwrite protection against a real database without touching authentication; or
- **C.** Provide the independent staging Supabase URL/anon key and an authorized login method for the real live verification.

---

**UO-08 live verification status: unchanged — `UO_08_LIVE_VERIFICATION_BLOCKED`.**
