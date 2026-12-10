# UO-08 Phase S — Approved Security Remediation and Regression Verification

Authorized remediations only: **R1-A**, **R2**, and the optional staging-example `EMAIL_SECRETS_ENCRYPTION_KEY=` placeholder.

| | |
|---|---|
| **Phase S verdict** | **`UO_08_PHASE_S_PASS_WITH_WARNINGS`** |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Commit** | **Not created** |
| **Staging / Supabase / live DB** | **Not accessed** |

---

## 1. Git baseline and working tree

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` (unchanged) |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree create | **Not performed** |
| Reports G–R | **Preserved** (not overwritten) |

Phase S added/modified source, tests, the staging env **example**, the Phase S report, and the handoff index. Prior uncommitted G–R work remains.

### Exact files changed this phase

**Backend**

- `services/api/src/modules/identity/identity.controller.ts` — lookup requires JWT (`@CurrentUser`), `@Public()` removed, throttle kept
- `services/api/src/modules/identity/identity.service.ts` — lookup bound to trusted `users` contacts; shared `resolveTrustedContacts`
- `services/api/src/auth/jwt-payload.util.ts` — `CATALOG_TENANT_UUID_RE` + `extractTenantId` UUID fail-closed
- `services/api/test/uo08-phase-s-r1-r2-security-remediation.spec.ts` — **added**
- `services/api/test/uo08-phase-p-remaining-warnings.spec.ts` — O1 lookup signature / throttle regex
- `services/api/test/jwt-payload.util.spec.ts` — UUID extract cases
- `services/api/.uo08-local/phase-s/verify-r1-r2-scratch.cjs` — **added**
- `services/api/.uo08-local/phase-p/verify-o1-o2-o5-scratch.cjs` — lookup now uses authenticated user id

**Flutter**

- `mobile/lib/core/api/identity_api.dart` — authorized headers; `isUnauthorized` / `isForbidden`
- `mobile/lib/portals/attendee/providers/attendee_hub_providers.dart` — session-gated authenticated lookup; 401/403 → empty
- `mobile/test/core/api/identity_api_phase_p_test.dart` — expects Bearer
- `mobile/test/core/api/identity_api_phase_s_test.dart` — **added**
- `mobile/test/portals/attendee/attendee_hub_lookup_phase_s_test.dart` — **added**

**Config / docs**

- `infra/staging/.env.staging.example` — `EMAIL_SECRETS_ENCRYPTION_KEY=` placeholder only
- `docs/UO_08_PHASE_S_APPROVED_SECURITY_REMEDIATION_REPORT.md` — this file
- `docs/UO_08_RELEASE_HANDOFF_INDEX.md` — Phase S link (G–R files not overwritten)

Runtime `.env`, secret stores, and `owanbe_config` were **not** modified.

---

## 2. S1 / R1-A — authenticated ticket lookup

`POST /public/ticket-invitations/lookup` remains the path (response compatibility). It is **no longer public**.

| Requirement | Implementation |
|---|---|
| JWT required | `@Public()` removed; global `JwtAuthGuard` → missing bearer `401 AUTH_REQUIRED`; invalid/expired `401 INVALID_TOKEN` |
| Trusted contacts | `users.email` / `users.phone_e164` for `userId` + JWT `tenantId` only |
| Body cannot override | Mismatch → `403 ENTITLEMENT_CONTACT_MISMATCH` **before** entitlement SELECT |
| Tenant scoping | Query `te.tenant_id = $1` = JWT tenant; `holder_user_id = $2` = JWT user |
| Rate limit | `@Throttle({ strict: { limit: 20, ttl: 60_000 } })` retained |
| Redaction | Still no `te.id` / `ticket_code` in SELECT or mapped card |
| Check-in | Untouched; organizer ownership still required |
| OTP | **Not introduced** |

Unauthenticated email/phone + tenant UUID can no longer confirm attendance. Enforcement is on the **API**, not only Flutter.

---

## 3. S2 — Flutter attendee hub

- `IdentityApi.lookupInvitations` uses `_authorizedHeaders` (existing session token loader). No hardcoded credentials.
- Hub calls `lookupInvitations()` with **no** body email/phone. Session email is not the match key; the API uses the user row.
- Signed-out → `[]` and **no** HTTP call.
- `401` / `403` / missing session token → `[]` (no false attendance cards).
- Owned-event filter and event-card mapping preserved.

---

## 4. S3 / R2 — tenant UUID validation

`extractTenantId` now returns a value only if it matches `CATALOG_TENANT_UUID_RE` — the same rule as `TenantHeaderGuard`:

`/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`

| Input | Result |
|---|---|
| Valid catalog UUID | Authenticated `JwtUser.tenantId` |
| Malformed / SQL fragment / empty | `undefined` → strategy `401 INVALID_TOKEN` |
| Missing claim | Same fail-closed 401 (including when `X-Tenant-Id` is a valid UUID) |
| Valid service-account UUID tenant | Still authenticates |
| Invalid service-account tenant | 401; no header bootstrap |

Malformed claims never become `JwtUser.tenantId` and therefore cannot reach UUID-backed repositories. Claim path and “no X-Tenant-Id fallback” semantics are unchanged.

---

## 5. S4 — staging example only

`infra/staging/.env.staging.example` now includes:

```
EMAIL_SECRETS_ENCRYPTION_KEY=
```

No real value. Joi still requires 32+ characters at boot. Runtime `.env` files were not edited.

---

## 6. Security test evidence

| Suite | Result |
|---|---|
| `uo08-phase-s-r1-r2-security-remediation.spec.ts` | PASS (R1-A + R2 cases) |
| Focused S + P + K + jwt-payload | **4 suites / 62 tests**, exit 0 |
| Full Jest | **37 suites / 418 tests**, exit 0 |
| J1/J2 (`uo08-phase-k-…`) | PASS |
| J3 (`uo08-phase-l-…`) | PASS |
| J4 (`uo08-phase-m-…`) | PASS |
| O1/O2/O4/O5 (`uo08-phase-p-…`) | PASS |
| LG5 / D / F / J / universal-profile | PASS (in full suite) |
| Flutter focused S/P lookup | **18 passed** |
| Flutter hub: auth lookup, signed-out, 401, expired, 403 | PASS |
| Full Flutter | **318 passed**, 0 failed |
| `tsc --noEmit` and `tsc -p tsconfig.build.json` | exit 0 |
| Analyzer | **0 errors**, 439 issues (unchanged baseline) |

R1-A is enforced in `IdentityService.lookupTicketInvitations` (trusted contacts + 403). R2 rejects malformed tenants in `extractTenantId` before `JwtUser` exists.

---

## 7. Scratch PostgreSQL (`uo08_scratch` only)

| Script | Result |
|---|---|
| Phase S `verify-r1-r2-scratch.cjs` | **PASS** (trusted redacted lookup; body override 403; other user empty; cross-tenant empty; cleaned) |
| Phase P `verify-o1-o2-o5-scratch.cjs` | **PASS** |
| Phase K `verify-j1-j2-scratch.cjs` | **PASS** |
| Phase L `verify-j3-draft-integrity-scratch.cjs` | **PASS** |
| Phase M `verify-j4-metadata-sync-scratch.cjs` | **PASS** |

No staging, Supabase, or `owanbe` mutations.

---

## 8. Protected `owanbe` fingerprints

Read-only, before and after scratch:

| | Before | After |
|---|---|---|
| database | `owanbe` | `owanbe` |
| users | **10** | **10** |
| ticket_entitlements | **9** | **9** |
| tables md5 | `e26b3b48163d98855277313fd6d1e70d` | `e26b3b48163d98855277313fd6d1e70d` |

Identical to the Phase Q/R baseline.

Protected hosted project `iozdkiwcwblydsomxhxa` was **not contacted**. Secrets were not printed.

---

## 9. Outstanding limitations

1. Live/staging still unverified — overall **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
2. Route path remains `public/ticket-invitations/lookup` for compatibility; it now requires JWT.
3. **O3** (reset UI) and **O6** (durable outbox) remain deferred by prior authorization.
4. Analyzer baseline **439** (0 errors).
5. Working tree is still uncommitted (K–S). Deploy this tree or an authorized commit of it.
6. Extra worktree `.kilo/.../silken-kilogram` must not be deployed.

---

## 10. Confirmation

- No staging requests.
- No Supabase connections.
- No live authentication.
- No commits.
- No schema migrations.
- No OTP/SMS/email provider.

---

## 11. Final verdict

**`UO_08_PHASE_S_PASS_WITH_WARNINGS`**

R1-A and R2 are implemented and regression-verified locally. Live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`** until a non-protected staging project is identified and read-only verification is authorized.
