# UO-08 Phase K — J1/J2 Security Remediation Report

| | |
|---|---|
| **Phase K Verdict** | **`UO_08_PHASE_K_PASS`** |
| **Overall UO-08 Live Status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged; no live/staging/Supabase) |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Authorization scope** | **J1 + J2 only** (J3 draft progress and J4 metadata sync **unchanged**) |
| **DB mutations** | `uo08_scratch` only (cleaned up) |
| **Existing `owanbe` DB** | Untouched (fingerprints identical) |
| **Commit** | **Not created** (per authorization) |

---

## 1. Git baseline and preservation

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` (matches expected) |
| Reset / stash / cherry-pick / merge / rebase / switch | **Not performed** |
| Prior uncommitted Phase G polish | **Preserved** |

Working tree after Phase K (additive; no prior files discarded):

- `M mobile/lib/core/api/identity_api.dart` (pre-existing Phase G)
- `M mobile/test/features/workspace_integration_phase_g_test.dart` (pre-existing Phase G)
- `M services/api/src/modules/identity/identity.service.ts` (**K1**)
- `M services/api/src/auth/supabase-jwt.strategy.ts` (**K2**)
- `?? docs/UO_08_PHASE_G_…` through `…PHASE_J_…` (preserved)
- `?? docs/UO_08_PHASE_K_J1_J2_SECURITY_REMEDIATION_REPORT.md` (this report)
- `?? services/api/test/uo08-phase-j-security-integrity.spec.ts` (J1/J2 assertions updated to remediated behavior; J3/J4 left as investigation)
- `?? services/api/test/uo08-phase-k-j1-j2-security-remediation.spec.ts` (new regressions)
- Local evidence script: `services/api/.uo08-local/phase-k/verify-j1-j2-scratch.cjs` (scratch-only)

---

## 2. K1 — Ticket entitlement ownership (was J1)

### 2.1 Before

`IdentityService.linkTicketEntitlements` preferred request-body contacts:

```ts
const matchEmail = normEmail ?? user?.email?.toLowerCase() ?? null;
const matchPhone = normPhone ?? user?.phone_e164 ?? null;
```

The UPDATE matched guest rows on `$3`/`$4` alone. An authenticated attacker could supply a victim guest email/phone and claim the entitlement (`holder_user_id = attacker`).

### 2.2 After

Exact path: `services/api/src/modules/identity/identity.service.ts` → `linkTicketEntitlements`.

Required behavior now:

1. Load **trusted** `users.email` / `users.phone_e164` for `(userId, tenantId)`.
2. Missing user row → `{ linkedCount: 0 }` (fail closed for claim).
3. Body email/phone, if present, must **equal** trusted normalized contacts; otherwise `403 ENTITLEMENT_CONTACT_MISMATCH` and **no UPDATE**.
4. Empty/invalid trusted contacts → no UPDATE (`linkedCount: 0`).
5. UPDATE match set uses **only** trusted contacts; redundant third `EXISTS` arm removed.
6. Preserved safeguards: `te.tenant_id = $1`, `status = 'issued'`, `holder_user_id IS NULL OR = $2`.

Controller still accepts optional body contacts (`identity.controller.ts`); they are now treated as an optional consistency check, never as ownership authority.

### 2.3 Guest-flow handling

| Flow | Status |
|---|---|
| Guest ticket with `guest_email`/`guest_phone_e164` | Unchanged at issuance |
| Public lookup `POST public/ticket-invitations/lookup` | Unchanged (discovery only) |
| Legitimate claim after signup with **same** account email/phone | **Preserved** — trusted contacts drive the match |
| Flutter passing session email equal to `users.email` | Compatible |
| Guest redeeming tickets for a contact **not** on the authenticated account | **Rejected** by design — requires a separate verified proof (OTP / magic link / invitation token). **Not** silently broken for same-contact ownership; product may add a verified guest mechanism later |

No new authentication provider was introduced.

### 2.4 Regression coverage (K1)

Suite: `services/api/test/uo08-phase-k-j1-j2-security-remediation.spec.ts` + updated J1 block in `uo08-phase-j-security-integrity.spec.ts`.

| Case | Result |
|---|---|
| Matching authenticated identity | **PASS** |
| Body email impersonation | **PASS** (403, no UPDATE) |
| Body phone impersonation | **PASS** (403, no UPDATE) |
| Missing authenticated contacts | **PASS** (no UPDATE) |
| Cross-user claims | **PASS** |
| Cross-tenant claims (tenant-scoped SELECT/UPDATE) | **PASS** |
| Duplicate claims | **PASS** |
| Concurrent claims | **PASS** |
| Replay attempts | **PASS** (guest contacts cleared after link → subsequent match empty) |

Scratch PG (`uo08_scratch`) via `verify-j1-j2-scratch.cjs` + real `IdentityService` from `dist/`:

| Check | Result |
|---|---|
| Body email impersonation | **PASS** |
| Matching identity claim | **PASS** (`linkedCount: 1`) |
| Cross-user not claimed | **PASS** |
| Duplicate/replay | **PASS** (`linkedCount: 0` after clear) |
| Cross-tenant user missing | **PASS** |
| Concurrent claims | **PASS** (`c1=1`, `c2=0`) |
| Scratch TE cleanup | **PASS** (`te=0`) |

---

## 3. K2 — Tenant isolation (was J2)

### 3.1 Before

`SupabaseJwtStrategy.validate` fell back to client `X-Tenant-Id` when `app_metadata.tenant_id` (or configured claim path) was missing, if the header was a UUID. That minted an authenticated `JwtUser.tenantId` from an untrusted header.

### 3.2 After

Exact path: `services/api/src/auth/supabase-jwt.strategy.ts` → `validate`.

- Authenticated tenant identity comes **only** from `extractTenantId(payload, JWT_TENANT_CLAIM_PATH)`.
- Missing claim → `401 INVALID_TOKEN` (`Missing tenant_id in JWT (configure app_metadata.tenant_id)`).
- Header UUID fallback and `UUID_RE` removed from the strategy.
- `TenantHeaderGuard` unchanged: optional header must match JWT tenant or `403 TENANT_MISMATCH`; omitted header uses JWT tenant; anonymous catalog still requires header (not authenticated identity).

### 3.3 Tenant / service-account handling

| Caller | Behavior |
|---|---|
| Normal user JWT with `app_metadata.tenant_id` | Unchanged success path |
| JWT missing tenant + forged/valid `X-Tenant-Id` | **Rejected** (fail closed) |
| Conflicting header vs claim | Strategy keeps claim; guard rejects mismatch |
| Local-dev auth (`LocalDevAuthService`) | Already required tenant claim — compatible |
| Dedicated system/service account provider | **None found** in codebase; any privileged caller must carry tenant in JWT. No new provider introduced |

### 3.4 Regression coverage (K2)

| Case | Result |
|---|---|
| Valid tenant claim | **PASS** |
| Missing tenant claim (+ header present) | **PASS** (Unauthorized) |
| Conflicting header and token | **PASS** (strategy + guard) |
| Forged header | **PASS** |
| Invalid JWT (missing `sub`) | **PASS** |
| Cross-tenant resource via header switch | **PASS** (guard deny) |
| Trusted system/service (JWT claim only) | **PASS** |
| Existing tenant-scoped API (match / omit header) | **PASS** (`tenant-header.guard.spec.ts` included) |

---

## 4. K3 — Verification results

| Gate | Result |
|---|---|
| New Phase K J1/J2 regressions | **PASS** (`uo08-phase-k-j1-j2-security-remediation.spec.ts`) |
| Updated Phase J suite (J1/J2 remediated; J3/J4 investigation intact) | **PASS** |
| Related suites (`tenant-header.guard`, `jwt-payload.util`) | **PASS** |
| Full backend Jest | **PASS** — **33** suites, **348** tests |
| `npx tsc --noEmit` | **exit 0** |
| `npx tsc -p tsconfig.build.json` | **exit 0** |
| Scratch PG J1 ownership checks | **PASS** (see §2.4) |
| Supabase / staging / live | **Not contacted** |
| Protected project guard | **0** connections attempted |

---

## 5. Compatibility impact

| Surface | Impact |
|---|---|
| Clients that send body email/phone **equal** to account contacts | No change |
| Clients that omit body contacts | Uses trusted account contacts (intended) |
| Clients that send **mismatched** body contacts | Now **403** — intentional security break of the IDOR path |
| Guests whose ticket contact ≠ authenticated account | Cannot claim via this endpoint until contacts match or a future verified guest proof exists |
| JWTs **with** tenant claim | No change |
| JWTs **without** tenant claim relying on `X-Tenant-Id` | Now **401** — intentional; clients must embed tenant in token metadata |
| Anonymous catalog `X-Tenant-Id` | Unchanged (not authenticated tenant) |

---

## 6. Explicit non-changes (K4)

| Item | Status |
|---|---|
| J3 `saveOnboardingDraft` COALESCE step/pct | **Unchanged** (`workspace.service.ts` still uses `COALESCE($4, …)` / `COALESCE($5, …)`) |
| J4 post-commit Supabase metadata sync order | **Unchanged** |
| Transaction boundaries | **Unchanged** |
| New auth providers | **None** |
| Production secrets / deployment config | **Unchanged** |
| Live staging tests | **Not performed** |
| Git commit | **Not created** |

---

## 7. Database preservation evidence

| Database | Evidence |
|---|---|
| `owanbe` | Read-only session; fingerprint before/after identical: `users=10`, `te=9`, tables md5 `e26b3b48163d98855277313fd6d1e70d` |
| `uo08_scratch` | Temporary event/order/line/entitlements inserted for K1 claim proofs; all deleted; final `ticket_entitlements` count `0` |
| Docker volume / other DBs | Untouched |

---

## 8. Remaining risks

1. **J3** — Explicit lower `onboarding_step` / `completionPct: 0` can still regress stored progress (`COALESCE` semantics). Out of Phase K scope.
2. **J4** — Post-commit Supabase `app_metadata` sync failure still cannot roll back committed workspace rows. Out of Phase K scope.
3. **Guest cross-contact redemption** — Intentionally blocked; product needs a separate verified guest claim design if that UX is required.
4. **Account contact integrity** — Claim strength equals strength of `users.email` / `users.phone_e164` (and how they are set at ensure-user). Compromised account contacts remain a trust boundary.
5. **Live / staging verification** — Still blocked; overall status remains `UO_08_LIVE_VERIFICATION_BLOCKED`.

---

## 9. Final verdict

**`UO_08_PHASE_K_PASS`**

J1 ticket entitlement IDOR and J2 untrusted tenant-header fallback are remediated with unit, related, full Jest, TypeScript, and `uo08_scratch` PostgreSQL regression evidence. J3 and J4 were not modified. No commit. Live status unchanged: **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
