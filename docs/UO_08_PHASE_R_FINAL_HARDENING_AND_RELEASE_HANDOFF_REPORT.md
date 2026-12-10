# UO-08 Phase R — Final Hardening Investigation and Release Handoff

Investigation and documentation only. **No production code changes. No commit. No staging/Supabase/live access.**

| | |
|---|---|
| **Phase R verdict** | **`UO_08_RELEASE_HANDOFF_READY_WITH_WARNINGS`** |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Code changes this phase** | **None** |
| **Remediations proposed** | R1 (auth-bound lookup), R2 (UUID `extractTenantId`) — **awaiting approval** |

Index: `docs/UO_08_RELEASE_HANDOFF_INDEX.md`

---

## 1. Git baseline

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree create | **Not performed** |
| Reports G–Q | **Preserved** |
| Production source | Unchanged from Phase P/Q working tree |

---

## 2. R1 — Public ticket lookup attendance confirmation

### 2.1 Actual contract

`POST /public/ticket-invitations/lookup`

| Aspect | Behavior |
|---|---|
| Auth | `@Public()` — no JWT |
| Tenant | Anonymous `X-Tenant-Id` UUID → `catalogTenantId` (`TenantHeaderGuard`) |
| Body | Optional `email`, `phone` (`LookupTicketInvitationsDto`); at least one required or `400 CONTACT_REQUIRED` |
| Match | Issued entitlements in **that tenant** on `guest_email` / `guest_phone_e164` **or** holder `users` contacts |
| Events | `INNER JOIN events` — **no** `status = published` filter |
| Response (post-O1) | `tierName`, `eventId`, `eventTitle`, `eventCity`, `eventVenue`, `startsAt`, `status` |
| Not returned | `ticketCode`, entitlement `id`, QR, holder PII |
| Throttle | `@Throttle({ strict: { limit: 20, ttl: 60_000 } })`; tracker `tenant:IP` |
| Miss | `items: []` (same as no tickets) |
| Check-in | Independent: organizer must own the event |

Flutter `IdentityApi.lookupInvitations` uses **public** headers. `attendeePendingTicketInvitationsProvider` runs only when `session.email` is present, then calls this public path.

### 2.2 Is knowledge of email/phone + tenant UUID enough?

**Yes, for event participation metadata.** An unauthenticated caller who knows a victim contact and a valid catalog tenant UUID can learn:

- That issued tickets exist for that contact in the tenant.
- Event id, title, city, venue, start time, tier label, `issued` status.

They **cannot** obtain door credentials, claim the ticket (J1), or check someone in.

Severity remains **LOW** (privacy / attendance confirmation), not holder-takeover.

### 2.3 Proof of possession

The current Flutter caller is **already signed in**. The gap is the **API**, not the product flow: the hub does not send a JWT.

| Option | OTP needed? | Hub compatible? | Abuse resistance |
|---|---|---|---|
| **A. Require JWT; match trusted account contacts only (J1 pattern)** | No | Yes, if hub uses authorized headers | Stops unauthenticated enumeration |
| B. Coarsen public payload to boolean “has invitations” | No | Weakens UX | Still an existence oracle |
| C. Email/SMS OTP challenge | Yes — **not approved**; needs provider design | Breaks current hub until wired | Strongest for anonymous guests |
| D. Leave public (O1 redaction only) | No | Yes | 20/min/IP; residual enumeration |

**Recommendation (request approval): Option A.** Do **not** implement SMS/email OTP in this phase.

Option A proposed behavior:

1. Keep path or add authenticated `POST me/ticket-invitations/lookup`.
2. Ignore body email/phone except mismatch → `403 ENTITLEMENT_CONTACT_MISMATCH` (same as link).
3. Query with trusted `users.email` / `phone_e164` only.
4. Keep throttle and tenant JWT scoping.
5. Flutter hub: `authorizedHeaders` instead of `publicHeaders`.
6. Unauthenticated lookup: `401` or empty — hub already requires session.

Preserve organizer check-in. Do not restore `ticketCode` / entitlement id on this card.

**Approval required before implementation.**

---

## 3. R2 — `extractTenantId` UUID validation

### 3.1 Current input and outcomes

```ts
export function extractTenantId(payload, claimPath): string | undefined {
  const v = getByPath(payload, claimPath);
  if (typeof v === 'string' && v.length > 0) return v;
  const top = payload.tenant_id;
  if (typeof top === 'string') return top; // empty string is returned
  return undefined;
}
```

Callers: `SupabaseJwtStrategy.validate`, `LocalDevAuthService.authenticate`.

| Input | Today |
|---|---|
| Missing / non-string | `undefined` → strategy `401 INVALID_TOKEN` |
| Valid UUID string | Authenticated `JwtUser.tenantId` |
| Any other non-empty string (`not-a-uuid`, SQL fragments) | **Accepted** as tenant |
| Empty `payload.tenant_id` | Returned as `""` (top-level fallback has no `length > 0` check) |

Anonymous `X-Tenant-Id` **is** UUID-validated (`TenantHeaderGuard` `UUID_RE`). Authenticated tenant is **not**.

Malformed JWT tenant then reaches `WHERE tenant_id = $n` on UUID columns → PostgreSQL `22P02` → typically **500**, not 400/401/403.

Trusted system/service identities in this codebase already use catalog UUIDs in `app_metadata.tenant_id` (Phase K tests). There is **no** documented non-UUID tenant namespace.

### 3.2 Proposed boundary (request approval)

Validate **inside `extractTenantId`** with the **same** `UUID_RE` as `TenantHeaderGuard` / local-dev `sub` allowlist:

`/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`

Invalid or empty → `undefined` → existing `401 INVALID_TOKEN` (“Missing tenant_id in JWT”). Do **not** fall back to `X-Tenant-Id`. Do **not** change claim path. Local-dev tokens already require a tenant claim; they would fail closed on garbage instead of 500.

Tests: valid UUID still authenticates; missing still 401; `not-a-uuid` 401 (no DB round-trip); header still cannot mint tenant.

**Approval required before implementation.**

---

## 4. R3 — Release-handoff package

### 4.1 Architecture summary

Owanbe UO-08 identity is **one user, many workspaces** (attendee/client, organizer, vendor) in a **catalog tenant**.

- Auth: Supabase JWT (`HS256` / `ES256` JWKS). Tenant from `app_metadata.tenant_id` only.
- Authorization: DB `user_roles` (not JWT role hints alone). Workspace writes gated by `assertWorkspaceRole`.
- Activation: `POST me/roles/activate` grants role + starts profile (LG5 txn + advisory lock).
- Completion: `POST auth/complete-onboarding` (workspace-scoped; does not write canonical `users.display_name` / universal `onboarding_complete` when `workspace` is set).
- Drafts: `PATCH me/roles/:workspace/onboarding` — role required; completed step/pct/draft/`activated_at` frozen unless `resetProgress`.
- Tickets: public discovery (redacted) vs authenticated **link** (trusted contacts) vs organizer **check-in** (ownership).
- Metadata: post-commit idempotent Auth Admin snapshot PUT; `metadataSync` on 2xx; **no durable outbox**.

Canonical personal profile: `PATCH me/profile`. Workspace profiles: `me/attendee-profile`, `me/organizer-profile`, `me/vendor-profile`.

### 4.2 Security remediation register

| ID | Defect | Status | Path |
|---|---|---|---|
| J1 | Body email/phone claimed others’ guest tickets | **Remediated (K)** | `linkTicketEntitlements` |
| J2 | Missing JWT tenant accepted `X-Tenant-Id` | **Remediated (K)** | `SupabaseJwtStrategy` + `TenantHeaderGuard` |
| J3 | Stale draft regressed completed step/pct | **Remediated (L)** | `saveOnboardingDraft` CASE |
| J4 | Post-commit sync throw looked like primary failure | **Remediated (M)** | `syncUserAppMetadataReliable` |
| O1 | Public lookup returned `ticketCode` + id | **Remediated (P)** | `lookupTicketInvitations` |
| O2 | Completed `onboarding_draft` still replaced | **Remediated (P)** | draft CASE |
| O3 | No Flutter reset UI | **Deferred** (no product flow) | — |
| O4 | Client ignored `metadataSync` | **Observability only (P)** | `inspectMetadataSync` |
| O5 | Draft save without workspace role | **Remediated (P)** | `assertWorkspaceRole` |
| O6 | No durable metadata outbox | **Rejected** this program | in-process deferred only |
| R1 | Attendance confirmation via public lookup | **Open** — Option A proposed | this report |
| R2 | Non-UUID JWT tenant accepted | **Open** — fail-closed UUID proposed | this report |

### 4.3 Known limitations register

| Item | Severity | Notes |
|---|---|---|
| Live/staging unverified | BLOCKER for live | Status `UO_08_LIVE_VERIFICATION_BLOCKED` |
| Uncommitted K–P working tree | Handoff | Deploy this tree or an authorized commit of it |
| Public lookup attendance oracle | LOW | R1 Option A pending |
| `extractTenantId` not UUID-validated | LOW | R2 pending |
| No metadata outbox | INFO | Crash lag until idempotent re-invoke |
| No reset UI | INFO | API `resetProgress` exists |
| Analyzer 439 (0 errors) | INFO | Unchanged from Phase G |
| Dual HS256/ES256 JWT | INFO | Staging JWKS must be staging project |
| Extra worktree `.kilo/.../silken-kilogram` @ `70129b4` | INFO | Do not deploy |

### 4.4 Backend API contract (identity / workspace / tickets)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/v1/public/ticket-invitations/lookup` | Public + `X-Tenant-Id` | Redacted event cards; 20/min |
| POST | `/v1/me/ticket-entitlements/link` | JWT | Trusted contacts only |
| POST | `/v1/me/roles/activate` | JWT | Grants role; returns `metadataSync` |
| PATCH | `/v1/me/roles/:workspace/onboarding` | JWT + role | 403 `*_WORKSPACE_REQUIRED`; optional `resetProgress` |
| POST | `/v1/me/active-workspace` | JWT + role | 404 `WORKSPACE_NOT_ACTIVE` |
| GET | `/v1/me/workspaces` | JWT | Status derivation |
| POST | `/v1/auth/complete-onboarding` | JWT | 2xx + `metadataSync`; workspace complete does not write canonical personal fields |
| POST | `/v1/auth/complete-signup` | JWT | `metadataSync` |
| GET/PUT/PATCH | `/v1/me/{attendee,organizer,vendor}-profile` | JWT + role | 403 workspace required |
| PATCH | `/v1/me/profile` | JWT | Global profile; optional `completeOnboarding` |

Check-in: organizer-owned event; `ticketCode` or `entitlementId`.

### 4.5 Flutter integration contract

| Client | Server | Rule |
|---|---|---|
| `activateWorkspace` | 2xx + optional `metadataSync` | Success; log status; **never retry** on `deferred` |
| `completeOnboarding` | 2xx void | Same |
| `lookupInvitations` | public cards without credentials | Hub de-dupes by `eventId` |
| `saveOnboardingDraft` | unused in production screens | Does not send `resetProgress` |
| 403 `*_WORKSPACE_REQUIRED` | Profile/draft | Surface + retry after activate |
| 502/503 | | `isApiUnavailable` |

### 4.6 Database / schema inventory (identity-critical)

Apply `infra/db` in numeric order on the **staging** database (not `uo08_scratch`, not protected hosted DB). Identity/workspace/ticket set includes at least:

- `owanbe_core.sql`, `007_roles_hardening_audit.sql`, `028_identity_v101.sql`, `029_identity_dev_seed.sql` (dev seed — **do not** treat as staging data)
- `016`/`020` ticket commerce, `038` invitations
- `046_unified_identity.sql`, `047_deprecate_signup_portal.sql`, `049_global_user_profile.sql`
- `050_attendee_workspace_profile.sql`, `051_organizer_workspace_profile.sql`, `052_vendor_workspace_profile.sql`

K–P remediations are **application SQL**, not new migration files.

### 4.7 Environment configuration checklist (no secrets)

**API staging (templates: `infra/staging/.env.staging.example`, `services/api/.env.example`):**

- `NODE_ENV=production`, `INTEGRATIONS_MODE=production`
- `DATABASE_URL` — staging Postgres, **not** `uo08_scratch`, **not** local `:5436/owanbe` as the live target
- `SUPABASE_URL` / `SUPABASE_JWT_SECRET` / optional service role — **staging project only**
- `JWT_TENANT_CLAIM_PATH=app_metadata.tenant_id`
- `PUBLIC_API_BASE_URL`, `PUBLIC_APP_BASE_URL`, `CORS_ORIGINS` — staging hosts
- `EMAIL_SECRETS_ENCRYPTION_KEY` — **required to boot** (missing from staging example; must be set in secret manager)
- **Do not set** `LOCAL_DEV_AUTH_ENABLED=true` (fail-closed unless scratch + loopback + `NODE_ENV=development`)

**Flutter staging (`mobile/assets/env/owanbe_config.staging.example`):**

- Staging `SUPABASE_URL` + **anon** key only
- `OWANBE_API_BASE=https://api.staging.owanbe.com/v1`
- `ALLOW_MOCK_PERSISTENCE_FALLBACK=false`

Copy to gitignored `assets/env/owanbe_config`. Never commit real keys.

### 4.8 Staging access requirements

1. Independent staging Supabase project ref **explicitly not** `iozdkiwcwblydsomxhxa`.
2. Tokens include `app_metadata.tenant_id` (UUID).
3. Operators/credentials supplied out of band (not chat).
4. Read-only verification authorized before any mutation.

### 4.9 Read-only staging verification plan

After access is authorized, **read-only** first:

1. Confirm JWT `app_metadata.tenant_id` present (decode locally; do not log tokens).
2. `GET /health`, `GET /v1/auth/me` as a test user.
3. `GET /v1/me/workspaces` — statuses match DB roles/profiles.
4. Public lookup against **own** contact: cards have no `ticketCode`/`id`.
5. Confirm `LOCAL_DEV_AUTH` is off (API start logs must not say local dev auth enabled).
6. Confirm `SUPABASE_URL` host is the staging ref, not the protected project.

### 4.10 Live mutation approval checklist

Do **not** run until a separate mutation authorization exists:

- [ ] Link entitlements (writes `holder_user_id`)
- [ ] Activate / complete onboarding
- [ ] Profile PUT/PATCH
- [ ] Check-in
- [ ] Payments / Quaser sandbox charges
- [ ] Auth Admin metadata PUT (needs service role)

Each item needs tenant, user, and rollback owner named.

### 4.11 Rollback and recovery

| Layer | Rollback |
|---|---|
| App | Redeploy previous API/Flutter artifact; K–P are code-only |
| DB | No K–P migrations to revert; do not restore `owanbe` from scratch |
| JWT lag | Re-invoke complete/activate/signup (idempotent snapshot) |
| Failed staging identity | Stop; do not point at protected project |

### 4.12 Final local regression evidence (Phase Q, unchanged code)

| Gate | Result |
|---|---|
| Jest | 36 suites / 397 tests, exit 0 |
| Both `tsc` | exit 0 |
| Flutter tests | 309 passed |
| Analyzer | 0 errors, 439 issues |
| Scratch K/L/M/P | PASS |
| `owanbe` fingerprints | users=10, te=9, tables md5 `e26b3b48163d98855277313fd6d1e70d` |

This phase did not modify production code. Spot-check Jest (K + P + `jwt-payload.util`): **3 suites / 41 tests, exit 0**. Phase Q full-suite numbers remain the last complete local RC.

---

## 5. R4 — Release configuration audit (templates only)

| Check | Result |
|---|---|
| Staging vs local templates | Distinct: `infra/staging/.env.staging.example` (`NODE_ENV=production`, `INTEGRATIONS_MODE=production`) vs `services/api/.env.example` (`development`) |
| Local-only auth on staging | **Not** in staging example. Provider refuses to start unless `NODE_ENV=development`, scratch DB `uo08_scratch*`, loopback, ACK, and empty/loopback `SUPABASE_URL` |
| Scratch as deploy target | Staging example uses generic `HOST:5432/owanbe`, not `uo08_scratch` |
| Protected project in **templates** | Placeholders `YOUR_PROJECT_REF` / `YOUR_PROJECT.supabase.co` — **no** protected ref in `.example` files |
| Protected ref in **tests/docs** | Present as **forbidden** examples (`local-dev-auth.spec.ts`, UO-08 reports) |
| Runtime `.env` / `owanbe_config` | **Gitignored** |
| Flutter mocks | Staging example `ALLOW_MOCK_PERSISTENCE_FALLBACK=false` |
| Template gap | Staging example omits required `EMAIL_SECRETS_ENCRYPTION_KEY` and `JWT` paths are present; `SUPABASE_URL` empty placeholder |
| Tracked secrets | `.env.example` files contain placeholders only (no live JWT/service-role values) |

**Did not** read or modify runtime `.env` files.

---

## 6. Approval request (no implementation this phase)

| ID | Proposed change | Risk if skipped |
|---|---|---|
| **R1-A** | Authenticated lookup bound to trusted contacts; Flutter hub authorized headers | Residual attendance enumeration |
| **R2** | UUID-validate `extractTenantId`; invalid → 401 | Malformed JWT tenant can 500 |
| Template | Add `EMAIL_SECRETS_ENCRYPTION_KEY=` placeholder to staging example | Staging boot failure if forgotten |

Do **not** implement OTP. Do **not** implement outbox. Do **not** add reset UI.

---

## 7. Final verdict

**`UO_08_RELEASE_HANDOFF_READY_WITH_WARNINGS`**

Handoff documentation is complete. Local RC from Phase Q still stands. R1 and R2 are documented, not coded. Live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`** until a non-protected staging project is identified and read-only verification is authorized.
