# UO-08 Phase V — Staging Access Readiness and Project Identity Confirmation

Preparation only. **No staging requests, Supabase connections, live authentication, database connections, secret inspection, env-file edits, production-code changes, or commits.**

| | |
|---|---|
| **Phase V verdict** | **`UO_08_PHASE_V_BLOCKED`** |
| **Staging project identity** | **`STAGING_PROJECT_IDENTITY_UNVERIFIED`** |
| **Test-account authorization** | **`STAGING_TEST_AUTHORIZATION_MISSING`** |
| **Overall live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |

Local Phases G–U remain the local release baseline. This phase does not reopen them.

---

## 1. Git baseline and preservation

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree create | **Not performed** |
| Production code / migrations / env files | **Not modified** |
| Reports G–U | **Preserved** (not overwritten) |

**Working-tree difference (recorded, not repaired):** uncommitted Phase G–U source, tests, and reports remain on `rv_code`. Extra pre-existing worktree `.kilo/worktrees/silken-kilogram` was not used. No attempt was made to clean, commit, or restack that tree.

---

## 2. V1 — Staging project identity

**Result: `STAGING_PROJECT_IDENTITY_UNVERIFIED`**

Required evidence vs this session:

| Evidence | Status |
|---|---|
| Staging Supabase project URL | **Not independently supplied** |
| Staging project reference | **Not independently supplied** |
| Owner confirmation that it is the intended staging project | **Absent** |
| Confirmation it is distinct from `iozdkiwcwblydsomxhxa` | **Cannot be completed** without a distinct supplied ref |

Not used as identity (per instruction):

- Local `services/api/.env` / `mobile/assets/env/owanbe_config` — **not read**
- Repository examples (`YOUR_PROJECT.supabase.co`, empty `SUPABASE_URL=`)
- Hostnames in templates (`api.staging.owanbe.com`)
- Phase H/R/T/U reports (they already recorded unverified identity; they are not new confirmation)
- Any unverified copied project ref

Protected project `iozdkiwcwblydsomxhxa` was **not contacted**.

---

## 3. V2 — API and public-key readiness (names only)

Inspected **templates only**. No secret values were read or written into this report.

| Item | Variable / metadata name | Availability |
|---|---|---|
| Staging API base URL | `PUBLIC_API_BASE_URL`, Flutter `OWANBE_API_BASE` | **Template placeholders only** (`https://api.staging.owanbe.com` / `.../v1`). Not confirmed as the live staging host |
| Staging Supabase URL | `SUPABASE_URL` | **Empty / `YOUR_PROJECT.supabase.co` in examples**. No independently supplied URL |
| Staging anon/public key | `SUPABASE_ANON_KEY` | **Placeholder `YOUR_SUPABASE_ANON_KEY`**. Not securely provided this phase |
| JWT tenant claim path | `JWT_TENANT_CLAIM_PATH=app_metadata.tenant_id` | Documented in staging example (non-secret) |
| JWT roles claim path | `JWT_ROLES_CLAIM_PATH=app_metadata.roles` | Documented (non-secret) |
| Mock fallback | `ALLOW_MOCK_PERSISTENCE_FALLBACK=false` | Documented for staging Flutter |
| Service-role key | `SUPABASE_SERVICE_ROLE_KEY` | **Must not be used** for read-only verification. Not requested |

**Missing (do not invent):** independently confirmed staging API URL; independently confirmed staging Supabase URL/ref; anon key via a secret channel (not chat).

---

## 4. V3 — Authorized test identity

Account named in prior UO-08 instructions: `invify3@gmail.com`.

| Requirement | Status |
|---|---|
| Approved authentication method | **Missing.** Product supports password and Google OAuth locally; **neither is approved for staging this phase** |
| Account exists in staging | **Unknown** — must not be inferred from local `owanbe` / `uo08_scratch` |
| Account confirmed and usable | **Unknown** |
| Expected role | **Not supplied** |
| Expected tenant / workspace membership | **Not supplied** |
| Explicit authorization for read-only sign-in testing | **Not granted this phase** |

**Result: `STAGING_TEST_AUTHORIZATION_MISSING`**

No login, password reset, OTP, or auth request was initiated.

---

## 5. V4 — Data access scope

| Route | Authorized this phase? |
|---|---|
| API-only read-only verification | **No** (not granted; this is the **planned default** once identity and read-only auth exist) |
| Approved read-only staging database access | **No** |
| Both | **No** |
| Neither | **Yes — current state** |

Local `owanbe` and `uo08_scratch` are **not** staging substitutes. No database was connected.

---

## 6. V5 — Read-only verification plan (not executed)

Execute **only after** V1 identity is confirmed, V2 endpoints/keys are supplied out of band, V3 sign-in is authorized, and the owner states **API-only read-only**. Stop on first mismatch with the protected project ref or an unexpected write.

| # | Check | Endpoint / operation | Identity | Expected | Read-only? | Evidence | Stop if |
|---|---|---|---|---|---|---|---|
| 1 | Staging identity | Owner-supplied `SUPABASE_URL` / project ref (offline compare) | n/a | Ref ≠ `iozdkiwcwblydsomxhxa`; owner attests staging | Yes | Written ref (no secrets) | Ref missing, matches protected project, or owner cannot attest |
| 2 | Health | `GET /health` on the confirmed staging API host | none (`@Public`) | Process up; no local-dev-auth enabled in logs | Yes | Status body, redacted host | Host is production, protected project, or local `:8080`/`owanbe` |
| 3 | Auth | Approved method for `invify3@gmail.com` against **staging** Supabase only | named account | Session issued; JWT `app_metadata.tenant_id` is a catalog UUID | Yes (sign-in only) | Auth success/fail, claim presence (no token dump) | Wrong project; method unapproved; account missing |
| 4 | Who am I | `GET /v1/auth/me` | staging JWT | Email/userId match expected test identity | Yes | Redacted profile fields | 5xx; user is not the approved account |
| 5 | Profiles | `GET /v1/me/{attendee,organizer,vendor}-profile` | staging JWT | Existing data or documented empty; **no** PUT/PATCH | Yes | Status + whether rows exist | Any write; 2xx that creates a row |
| 6 | Workspaces / roles | `GET /v1/me/workspaces` | staging JWT | Status map matches expected membership | Yes | Workspace list | Unexpected role grant |
| 7 | Tenant isolation | Authenticated calls with conflicting `X-Tenant-Id` | staging JWT | `403 TENANT_MISMATCH` | Yes | Status + code | 200 with foreign tenant data |
| 8 | Ticket lookup | `POST /v1/public/ticket-invitations/lookup` with JWT, **no** body email/phone | staging JWT | 2xx `{ items }`; cards have **no** `ticketCode` / entitlement `id` | Yes | Item shape only | Credentials in payload; 401 if token valid |
| 9 | Contact mismatch | Same path, body email that is not the account | staging JWT | `403 ENTITLEMENT_CONTACT_MISMATCH` | Yes | Status + code | 200 returning another user’s events |
| 10 | Missing tenant claim | Token without `app_metadata.tenant_id` **must not be minted** in staging; if a malformed claim is observed | n/a | `401 INVALID_TOKEN`; do **not** mint test tokens in production auth | Yes | Status + code | Claim accepted; header mints tenant |
| 11 | Organizer vs attendee | Organizer-only GET vs attendee-only GET as the same user | staging JWT | 403 `*_WORKSPACE_REQUIRED` where role missing; 200 where role present | Yes | Status + code | Cross-role data leak |
| 12 | No mutation | Compare GET payloads before/after the session; no POST/PATCH/PUT/DELETE except lookup POST (read query) | staging JWT | Profiles, roles, entitlements, `holder_user_id` unchanged | Yes | Before/after GET hashes or field equality | Any field change, 2xx on write routes |

Lookup POST is classified read-only because it does not update entitlements (link is a different route and is **out of scope**).

---

## 7. V6 — Live mutation boundary

Read-only approval, if later granted, **does not** authorize:

- Profile updates (`PUT`/`PATCH` `/me/*-profile`, `/me/profile`)
- Workspace creation or `POST me/roles/activate`
- Role changes
- Onboarding draft `PATCH` / `resetProgress`
- `POST auth/complete-onboarding` / `complete-signup`
- Ticket link, issuance, or revocation
- Check-in
- Payments / Quaser
- Database writes
- Auth Admin metadata PUT / service-role use
- Configuration or environment changes
- Production or staging **deployment**

Any mutation needs a separate approval naming the **operation**, **tenant**, **user**, and **rollback owner**.

---

## 8. V7 — Protected-resource safety (offline)

No network calls were made. Planned workflow is fail-closed:

| Must not target | Control |
|---|---|
| Protected Supabase `iozdkiwcwblydsomxhxa` | Step 1 stop; do not load local `.env` as staging |
| Production API | Confirmed staging API host required before GET `/health` |
| Production database | No DB path authorized; service role unused |
| Local `owanbe` | Not a staging substitute; this phase did not connect |
| `uo08_scratch` | Local disposable only; this phase did not connect |

---

## 9. Missing prerequisites (exact owner/admin inputs)

Stop until the project owner/administrator supplies **out of band** (not this chat):

1. Staging Supabase **project URL** and **project ref**, with written confirmation it is the intended staging project.
2. Written confirmation that ref is **not** `iozdkiwcwblydsomxhxa`.
3. Staging **API base URL** to use for read-only checks.
4. Staging **anon/public key** via secret manager or private channel (never paste into reports).
5. Approved **sign-in method** for `invify3@gmail.com` (password, Google, magic link, or other).
6. Confirmation whether that account **exists**, is **confirmed**, **role(s)**, and **tenant/workspace** membership.
7. Explicit authorization: **read-only sign-in and API GET/lookup only**.
8. Explicit choice: **API-only** (default) vs approved read-only DB access vs both.

Do not guess these values.

---

## 10. Exact blockers

1. `STAGING_PROJECT_IDENTITY_UNVERIFIED`
2. `STAGING_TEST_AUTHORIZATION_MISSING`
3. Staging API URL and anon key not independently available
4. No authorized data-access scope (neither API-only nor DB)
5. No authorization to execute V5

---

## 11. Recommended next action

1. Owner supplies items in §9 out of band.
2. A following phase repeats V1 identity comparison **offline** first.
3. Only then execute V5 **API-only**, with V6 mutations still forbidden.
4. Deploy the uncommitted `rv_code` working tree (K–U) or an authorized commit of it **only** when staging identity is confirmed; do not deploy `.kilo/worktrees/silken-kilogram`.

---

## 12. Verdict

**`UO_08_PHASE_V_BLOCKED`**

Overall live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**. Local G–U work is unchanged and not a substitute for staging identity.
