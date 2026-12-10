# UO-08 Phase T — Independent Security Verification and Staging Readiness Audit

Audit only. **No production, test, configuration, or existing-report modifications. No commit. No staging/Supabase/live access.**

| | |
|---|---|
| **Phase T verdict** | **`UO_08_PHASE_T_PASS_WITH_WARNINGS`** |
| **Local release handoff** | **Ready with warnings** (Phase S remediations independently confirmed; Phase R snapshot is stale; staging identity still missing) |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Code changes this phase** | **None** |

This audit re-read source, tests, and G–S reports. It does **not** treat Phase S pass counts as proof by themselves.

---

## 1. Git baseline and preservation

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree create | **Not performed** |
| Reports G–S | **Present and not overwritten** |
| Production code / tests / config | **Not modified** |

Uncommitted Phase G–S work is preserved. This file is the only new artifact.

---

## 2. T1 — Independent R1-A audit

### 2.1 Backend route and guard order

`POST /public/ticket-invitations/lookup` (`IdentityController.lookupInvitations`):

- **No** `@Public()`. Global `APP_GUARD` order is `JwtAuthGuard` → `TenantHeaderGuard` → throttler → roles.
- Missing bearer: `JwtAuthGuard` throws `401 AUTH_REQUIRED` **before** the handler.
- Invalid/expired bearer: `401 INVALID_TOKEN` **before** the handler.
- Handler uses `@CurrentUser() user: JwtUser` and passes `user.tenantId` / `user.userId` into the service. It does **not** use `catalogTenantId` or anonymous `X-Tenant-Id` as the lookup tenant.

**Finding T1-A (confirmed).** JWT authentication is enforced at the route by removing `@Public()` under a global JWT guard. Authentication occurs before `IdentityService` / SQL.

The path name remains `public/...` for compatibility. That is labeling only; the route is authenticated.

### 2.2 Trusted contacts and body override

`resolveTrustedContacts` loads `users.email` and `users.phone_e164` for `id = userId AND tenant_id = tenantId`.

- JWT `payload.email` is **not** the match key.
- Request-body email/phone are normalized and compared to those trusted values.
- Mismatch throws `403 ENTITLEMENT_CONTACT_MISMATCH` after the user SELECT and **before** the entitlement SELECT (Phase S tests assert `pool.query` once and no `ticket_entitlements` SQL).
- Omitted body uses trusted contacts only.

**Finding T1-B (confirmed).** Authoritative contacts are the `users` row. Body cannot expand or replace the match set.

### 2.3 Tenant, throttle, redaction, extra disclosure

| Check | Independent result |
|---|---|
| Tenant scoping | Entitlement SQL `te.tenant_id = $1` with JWT tenant; `holder_user_id = $2` is the JWT user |
| Rate limit | `@Throttle({ strict: { limit: 20, ttl: 60_000 } })` remains on the handler; global throttler guard is still registered. **Not** HTTP-replayed this phase |
| Ticket code / entitlement id | SELECT lists `te.metadata, te.event_id, te.status, e.title, city, venue, starts_at` only. Mapper does not include `id` or `ticketCode` |
| Additional fields | Cards still include event title, city, venue, start, tier label, `issued` status. **No** guest PII, holder PII, QR, or door credential |
| Event status filter | Still **absent** (`INNER JOIN events` with no `published` predicate). Now limited to the authenticated holder’s issued tickets / guest-contact matches — residual **LOW** for unpublished events the caller already holds |

### 2.4 Organizer check-in

`POST events/:eventId/check-ins` is `@Public()` + `CommerceAuthGuard` (frozen commerce pattern). `checkIn` calls `assertOrganizerOwnsEvent` **before** entitlement SELECT. Phase P still asserts ownership denial does not query entitlements.

**Finding T1-C (confirmed).** Lookup remediation did not weaken door authorization. Check-in still requires organizer ownership (owner or active org member).

### 2.5 Flutter attendee hub

| Check | Result |
|---|---|
| Authenticated client | `IdentityApi.lookupInvitations` uses `_authorizedHeaders` (Bearer from existing session loader) |
| Match key | Hub calls `lookupInvitations()` with **no** email/phone. Session email is not sent |
| Signed-out | `session == null` → `[]` and **zero** API calls |
| 401 / 403 | `IdentityApiException.isUnauthorized` / `isForbidden` and `OwambeAuthRequiredException` → `[]` |
| Owned-event filter | Lookup cards whose `eventId` is already in `attendeeTicketsSyncProvider` are dropped. Duplicate lookup rows for the same pending event are **not** uniqued |
| Legitimate cards | Title/city/venue/start mapping preserved |

### 2.6 Empty list on 401/403 — UX / security trade-off

**Finding T1-D (INFO, do not change without approval).**

The hub maps auth failures to the same empty invitation list as “no pending tickets”:

- **Security benefit:** 401/403 cannot be rendered as attendance cards (no false-positive participation).
- **UX cost:** an expired session, missing token, or contact mismatch is indistinguishable from “you have no invitations.” The user is not prompted to re-authenticate from this widget.
- The `catch (_)` arm also swallows 5xx/parse errors as empty, so API outages are similarly silent.

This is an accepted product trade-off for this phase. It is **not** a security bypass of R1-A (the API still returns 401/403). Optional later work: surface a session-expired state without inventing cards.

---

## 3. T2 — Independent R2 tenant validation audit

### 3.1 Authenticated pipeline

`extractTenantId` returns a string only if `CATALOG_TENANT_UUID_RE` matches. The pattern is the same as `TenantHeaderGuard`’s `UUID_RE` (duplicated literals; jwt-payload tests assert the guard source contains the regex `.source`).

Callers:

1. `SupabaseJwtStrategy.validate` — missing/invalid → `401 INVALID_TOKEN` (“Missing tenant_id in JWT…”). Request headers are ignored.
2. `LocalDevAuthService.authenticate` — same helper; malformed tenant fails closed (`tenant claim required` → guard `INVALID_TOKEN`). Fail-closed local-dev gates (scratch DB, loopback, ACK) are unchanged.

`TenantHeaderGuard` for `req.user`: sets `req.tenantId = jwtUser.tenantId`. Conflicting `X-Tenant-Id` → `403 TENANT_MISMATCH`. Header **cannot** mint tenant when JWT is absent or invalid (strategy throws first).

**Finding T2-A (confirmed).** Valid catalog UUIDs authenticate. Missing, empty, and malformed claims fail closed as `401 INVALID_TOKEN` at the strategy. Invalid values never become `JwtUser.tenantId` and therefore cannot reach UUID-backed queries on the JWT path.

### 3.2 Alternate tenant-resolution paths

| Path | Bypass of `extractTenantId`? |
|---|---|
| Anonymous `X-Tenant-Id` (`catalogTenantId`) | UUID-validated; **lookup no longer uses this** (not `@Public`) |
| `SkipTenant()` | Health, webhooks, control-plane, etc. **Not** on identity lookup |
| `CommerceAuthService.resolveActor` | Prefers `X-Tenant-Id` then `jwtUser.tenantId`, UUID-checks, then **requires** `jwtUser.tenantId === tenantId`. Header cannot mint a different tenant. `jwtUser.tenantId` still comes from `extractTenantId` when JWT ran |
| Lookup controller | Uses `user.tenantId` from JWT, not the header |

**Finding T2-B (INFO).** There is no special-case service-account tenant bypass. Platform/service identities use the same UUID claim. Duplicate UUID regex in `commerce-auth.service.ts` / `TenantHeaderGuard` / `jwt-payload.util.ts` is a drift risk, not a current bypass.

**Finding T2-C (INFO).** `extractTenantId` still falls back to top-level `payload.tenant_id` if the configured claim path is empty. Fallback is UUID-validated. Claim-path configuration remains `app_metadata.tenant_id`.

---

## 4. T3 — Test quality

### 4.1 What Phase S tests actually exercise

| Layer | How tested | Quality |
|---|---|---|
| `IdentityService.lookupTicketInvitations` | Real service + **mocked `pg` pool** | Strong: SQL capture, 403 before entitlement SELECT, trusted params, redaction |
| Controller wiring | Instantiates controller with mock service | Confirms JWT tenant/userId forwarded; **does not** run guards |
| `@Public()` removed / throttle decorator | **Source regex** on `identity.controller.ts` | Adequate as a contract lock; not a runtime 401 |
| `JwtAuthGuard` on this route | **Not** HTTP e2e | Relies on global guard + absence of `@Public()` |
| `SupabaseJwtStrategy.validate` | Real strategy, mocked `ConfigService` | Strong for R2: valid/malformed/empty/missing/service/header spoof |
| `TenantHeaderGuard` | Direct `canActivate` | Matching header allowed; spoof cases covered at strategy |
| Flutter `IdentityApi` | `MockClient` | Asserts `Authorization` Bearer; 401/403 exception mapping |
| Flutter hub | Stub `IdentityApi` subclass | Asserts no body contacts, owned-event filter, 401/403 → empty |

**Finding T3-A (WARNING).** There is no Nest HTTP test that omitted Authorization on `POST /public/ticket-invitations/lookup` returns `401 AUTH_REQUIRED`. Guard behavior is inferred from architecture + source. This is a coverage gap, not evidence that `@Public()` remains.

**Finding T3-B (INFO).** Service tests do not mock away the contact-binding boundary; they assert repository non-invocation on mismatch. Controller tests *do* mock the service — appropriate for wiring, insufficient alone for R1-A.

**Finding T3-C (INFO).** Trusted service identity is covered as “same strategy, UUID tenant, no header bootstrap,” not a separate credential type. That matches the codebase (no distinct service-auth provider).

**Finding T3-D (INFO).** Hub tests prove 401/403 are not shown as cards. They do **not** prove the UI distinguishes expiry from “no invitations” (that gap is product, T1-D).

J1–J4 and O1/O2/O4/O5 unit suites still exist and still pass on spot-check (below). Phase P O1 tests were updated to the authenticated lookup signature rather than left asserting the old public contract.

---

## 5. T4 — Regression baseline

Independent this phase:

| Check | This audit |
|---|---|
| Spot-check Jest S + K + P | **3 suites / 57 tests, exit 0** |
| Full Jest 37/418 | **Not rerun** — accepted from Phase S report |
| `tsc` both | **Not rerun** |
| Full Flutter 318 | **Not rerun** |
| Analyzer 0 errors / 439 issues | **Not rerun** |
| Scratch S/P/K/L/M | **Not rerun** (would mutate `uo08_scratch`) |
| `owanbe` fingerprints | **Not reread** this session |
| Supabase guard `phase-f/blocked-count.txt` | **0** (file read only) |

Scratch and mock evidence are **not** staging evidence.

---

## 6. T5 — Release-handoff documentation

| Artifact | Assessment |
|---|---|
| G–Q reports | Preserved; do not claim staging verification |
| Phase S report | Accurately describes R1-A/R2; live status blocked |
| Handoff index | Links S; states remediations implemented; live still blocked. Does **not** yet link this Phase T report (index not modified this phase) |
| Phase R (frozen snapshot) | **Stale vs current code** — see contradictions |

**Contradictions in Phase R (do not treat as current contract):**

1. Security register lists R1/R2 as **Open**.
2. Known limitations still list public attendance oracle and unvalidated `extractTenantId`.
3. API contract still says lookup is `Public + X-Tenant-Id`.
4. Staging plan step 4 still says “Public lookup against **own** contact.”
5. Env checklist still says staging example omits `EMAIL_SECRETS_ENCRYPTION_KEY` (Phase S added the placeholder).
6. Regression table is Phase Q (36/397, Flutter 309), not Phase S (37/418, Flutter 318).
7. Final R verdict says “R1 and R2 are documented, not coded.”

**Finding T5-A (WARNING, documentation).** Operators using Phase R alone would implement the **wrong** lookup auth model. Source of truth for lookup/tenant is **Phase S + this audit**. Optional follow-up (approval): add a dated delta to the index pointing at S/T for R1-A/R2 without rewriting R.

Phase R still correctly states live verification has **not** occurred and mutations are not authorized.

---

## 7. T6 — Staging access gate (no access attempted)

Prerequisites independently documented vs available:

| Prerequisite | Documented? | Independently available? |
|---|---|---|
| Staging Supabase project ref ≠ `iozdkiwcwblydsomxhxa` | Required in H/R/S | **No** concrete ref supplied |
| Staging API URL | Example host in templates | **Not** confirmed as the live staging host |
| Public/anon key | Template placeholders | **Not** supplied (and must not be in chat) |
| Sign-in method for `invify3@gmail.com` | Named in Phase H | **No** approved method |
| Read-only verification scope | Plan in Phase R §4.9 | **Not** authorized this program |
| Staging DB/API access path | Requirements listed | **Not** granted |
| Expected roles / workspaces / identities | Partial (`invify3` only) | **Incomplete** |
| No live mutation authorized | Explicit in H/R/S/T | **Confirmed** — mutations remain unauthorized |

**Finding T6-A (BLOCKER for live).** Staging project identity is still not independently established. Live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**.

Protected project `iozdkiwcwblydsomxhxa` was **not contacted**.

---

## 8. Defects, limitations, unresolved risks

No **HIGH** defect was found that reverses R1-A or R2.

| ID | Severity | Item | Action |
|---|---|---|---|
| T1-D | INFO | Hub empty-on-401/403 conceals expiry | Optional UX; do not change without approval |
| T3-A | WARNING | No HTTP e2e 401 on lookup | Optional test; architecture currently sound |
| T5-A | WARNING | Phase R contract stale | Optional index/delta; do not silently rewrite R |
| T6-A | BLOCKER (live) | No staging identity / read-only auth | Separate authorization |
| Residual | LOW | Authenticated lookup can show unpublished event titles the user already holds | Accept / later filter |
| Residual | INFO | Path still named `public/` | Compatibility |
| Residual | INFO | Duplicate UUID regex | Drift risk |
| Prior | INFO | O3 reset UI, O6 outbox, analyzer 439, uncommitted K–S tree | Unchanged |

**No new production remediations are requested as a condition of this audit.** Optional follow-ups above need separate approval.

---

## 9. Evidence supporting the verdict

- Controller: `@Public()` absent; `@CurrentUser()`; throttle retained (`identity.controller.ts`).
- Service: trusted `users` contacts; 403 before entitlement SQL; redacted SELECT (`identity.service.ts`).
- Strategy: `extractTenantId` UUID fail-closed; header ignored (`supabase-jwt.strategy.ts`, `jwt-payload.util.ts`).
- Hub: authorized lookup, no body contacts, 401/403 → empty (`attendee_hub_providers.dart`, `identity_api.dart`).
- Check-in: `assertOrganizerOwnsEvent` before entitlement read (`event-operations.service.ts`).
- Spot-check Jest: S + K + P **57/57**.
- Staging: Phase H inventory still incomplete; no connection this phase.

---

## 10. Final verdict

**`UO_08_PHASE_T_PASS_WITH_WARNINGS`**

Phase S R1-A and R2 are independently confirmed in source. Local handoff may proceed to **controlled read-only staging** only after a distinct staging project and read-only authorization exist.

Overall live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
