# JWT_ROLE_CLAIM_AUTHENTICATION_INVESTIGATION

**Date:** 2026-11-26  
**Branch / HEAD:** `rv_code` @ `9118e90`  
**Subject account:** `invify3@gmail.com` (`sub` / intended user id `0b012085-1753-495b-8a8a-2ba7ba9e9bbf`)  
**Mode:** Read-only investigation — **no fix implemented**

---

## Executive summary

The failure is **not** PostgreSQL rejecting a database login role named `client`.

Supabase access tokens correctly carry top-level JWT claim:

```text
"role": "authenticated"
```

The Nest API `RolesGuard` then reads **application** roles from:

```text
app_metadata.roles  →  ["client","organizer","vendor"]
```

configured via `JWT_ROLES_CLAIM_PATH=app_metadata.roles`.

It requires every JWT application-role **hint** to exist in Nest’s authoritative table `public.user_roles` (joined to `public.roles.code`). For `invify3@gmail.com`, the Nest-connected local DB (`localhost:5436` / `owanbe`) has **no** `public.users` row for that `sub`, so principal roles are `[]`, and the first hint `client` triggers:

```json
{"code":"JWT_ROLE_MISMATCH","message":"JWT claims role \"client\" which is not granted in database"}
```

This blocks even `POST /v1/auth/ensure-user` (403), so the app cannot self-heal by creating the user row first.

Working accounts succeed because their JWT `app_metadata.roles` are a **subset** of Nest DB `user_roles`.

---

## A. Where the incorrect “JWT role” originates

### Clarification of two different “role” concepts

| Claim / store | Value for `invify3` | Meaning |
|---------------|---------------------|---------|
| JWT top-level `role` | `authenticated` | Supabase/GoTrue **Auth** role for PostgREST/RLS (`authenticated` vs `anon`) — **correct** |
| JWT `app_metadata.roles` | `client`, `organizer`, `vendor` | **Owambe application** role codes mirrored into Auth metadata |
| Nest `RolesGuard` error text `"JWT claims role \"client\""` | Taken from **hints** in `app_metadata.roles`, not from JWT `role` | Application mismatch check |

**Origin of the failing hint:**

1. Auth password grant returns an access token whose `app_metadata.roles` includes `"client"` (and organizer/vendor).  
2. `SupabaseJwtStrategy.validate` → `extractJwtRoleHints(payload, 'app_metadata.roles')` → `jwtRoleHints = ['client','organizer','vendor']`.  
3. `RolesGuard.hydrateAndValidateJwtVsDb` loads Nest DB principal; missing user → `roles: []`.  
4. Loop: `client` ∉ `[]` → `JWT_ROLE_MISMATCH`.

**Where `app_metadata.roles` was set:** Auth metadata on the remote Supabase project (`iozdkiwcwblydsomxhxa.supabase.co`). Observed JWT keys for invify3:

```text
app_metadata: onboarding_complete | provider | providers | roles | tenant_id
```

There is **no** evidence in this lab of a custom Access Token Hook rewriting the top-level `role` away from `authenticated`. Local Docker Postgres has **no** `auth` schema; Auth is remote-only.

Likely writers of `app_metadata.roles` (architecture, not a live hook dump):

- Manual / repair SQL against `auth.users.raw_app_meta_data` (same pattern as `scripts/supabase/fix-kelvinnwosu441-roles.sql`, `repair-invify638-identity.sql`)
- Nest `SupabaseAdminService.syncUserAppMetadata` when service role is configured (writes `roles` from DB outward)
- Seed / admin provisioning that stamps roles into Auth **before** Nest DB is aligned

**Not the cause:** missing PostgreSQL role named `client`. Local `pg_roles` probe for `client` / `authenticated` / `authenticator` on Nest’s Docker DB returned **no** such role names in that check — Nest is not authenticating via PG role `client`.

---

## B. Why working accounts authenticate successfully

| Account | JWT `app_metadata.roles` | Nest `public.user_roles` | `GET /v1/auth/me` |
|---------|--------------------------|---------------------------|-------------------|
| `attendee@owanbe.dev` | `client` | `client,organizer,vendor` | **200** |
| `invify638@gmail.com` | `client,organizer,vendor` | `client,organizer,vendor` | (expected OK; same pattern) |
| `invify3@gmail.com` | `client,organizer,vendor` | **user absent** → `[]` | **403** `JWT_ROLE_MISMATCH` |

Rule enforced by design (`RolesGuard`): every JWT role hint must be granted in Nest DB. Working accounts satisfy `JWT roles ⊆ DB roles`. Invify3 fails because Nest DB has **zero** grants (no user row).

---

## C. Smallest safe correction (do not implement until approved)

**Preferred for this single account (metadata / Nest DB alignment — no PG role `client`, no RLS change):**

1. Against the **same database Nest uses** (`DATABASE_URL` → `localhost:5436` / `owanbe`), insert/update:
   - `public.users` for `id = 0b012085-1753-495b-8a8a-2ba7ba9e9bbf`, email `invify3@gmail.com`, `status = active`, `onboarding_complete = false`
   - `public.user_roles` grants for codes **`client`**, **`organizer`**, **`vendor`** (application role table — already used by working accounts)
2. Optionally align attendee/organizer/vendor **profile onboarding steps** if those rows are required for hub UX — without setting `onboarding_complete = true` or `activated_at` if the product intent is incomplete onboarding.
3. Do **not** create a PostgreSQL login/role named `client`.
4. Do **not** strip JWT `role: authenticated`.
5. After Nest DB matches JWT hints, `ensure-user` / `auth/me` should return success; then re-test Flutter login.

**Alternative (Auth metadata first):** clear or empty `auth.users.raw_app_meta_data.roles` for invify3 only, keep `tenant_id`, then call `ensure-user` (hints empty → mismatch skipped), then `POST /me/roles/activate` per workspace, then sync `app_metadata.roles` **from** Nest DB. This is safer long-term for chicken-egg, but changes Auth metadata and depends on activate flows.

**Do not** “fix” by inventing PG grants for a role named `client`.

---

## D. Where the correction belongs

| Layer | Role in this incident |
|-------|------------------------|
| Supabase Auth configuration / custom JWT hook | **Not** the primary fault for top-level `role` (already `authenticated`). No lab evidence of a hook forcing PG role `client`. |
| Account **Auth metadata** (`app_metadata.roles`) | **Partially** — roles were stamped into Auth ahead of Nest DB (or Nest DB never received the user). |
| Nest **application DB** (`users` / `user_roles`) | **Primary gap for lab API** — invify3 missing from Nest’s `DATABASE_URL` database. |
| Application code (`RolesGuard`) | Enforcing by design; optional future hardening: allow `ensure-user` when principal missing / empty DB roles so Auth-ahead metadata cannot deadlock bootstrap. **Not required** for the one-account unblock if Nest DB is aligned. |

**Verdict:** Correction for invify3 belongs primarily in **Nest-connected application account records** (and only if needed, Auth `app_metadata.roles` sync). Not in creating PG role `client`, not in removing RLS.

---

## E. Exact SQL or code change required (proposed only — not applied)

### E1. Account alignment SQL (template — target Nest DB only)

Illustrative pattern (same idea as `scripts/supabase/fix-kelvinnwosu441-roles.sql`, adapted to Nest-local `public` only; **Auth schema absent on Docker**):

```sql
-- PROPOSED ONLY — do not run until approved.
-- Run against Nest DATABASE_URL (local owanbe), NOT as a PG role create.

BEGIN;

INSERT INTO users (id, tenant_id, email, display_name, status, onboarding_complete)
VALUES (
  '0b012085-1753-495b-8a8a-2ba7ba9e9bbf',
  '11111111-1111-4111-8111-111111111111',
  'invify3@gmail.com',
  'invify3',
  'active',
  false
)
ON CONFLICT (id) DO UPDATE SET
  email = EXCLUDED.email,
  status = 'active',
  onboarding_complete = false,
  updated_at = now();

INSERT INTO user_roles (user_id, role_id)
SELECT '0b012085-1753-495b-8a8a-2ba7ba9e9bbf'::uuid, r.id
FROM roles r
WHERE r.code IN ('client', 'organizer', 'vendor')
ON CONFLICT (user_id, role_id) DO NOTHING;

COMMIT;
```

If profile step rows (`attendee_profiles` / etc.) were verified on **another** host, replicate those **incomplete** steps on Nest DB only as needed — still without marking onboarding complete.

If Auth metadata and Nest diverge after SQL, optionally sync Auth `roles` via Admin API **from** Nest `user_roles` (service role), not the reverse.

### E2. Optional application hardening (future — not this incident’s minimal fix)

In `RolesGuard.hydrateAndValidateJwtVsDb`, skip mismatch when no user row exists **or** exempt `POST /auth/ensure-user` so bootstrap can create `users` before roles exist. Any such change needs product approval (security: JWT hints must not grant privileges; DB remains authoritative).

---

## Investigation evidence (commands / results)

### JWT payload (password grant; token not stored)

```text
email=invify3@gmail.com
sub=0b012085-1753-495b-8a8a-2ba7ba9e9bbf
TOP_ROLE=authenticated
AM_ROLES=client,organizer,vendor
tenant_id=11111111-1111-4111-8111-111111111111
```

Working control:

```text
email=attendee@owanbe.dev
TOP_ROLE=authenticated
AM_ROLES=client
```

### Nest API

```text
POST /v1/auth/ensure-user  (invify3) → 403
{"code":"JWT_ROLE_MISMATCH","message":"JWT claims role \"client\" which is not granted in database",...}

GET /v1/auth/me (attendee@owanbe.dev) → 200
```

### Nest DB (`DATABASE_URL` → localhost:5436 / owanbe)

```text
USER|invify3@gmail.com|[]          -- no public.users row
BY_SUB=[]                          -- same for JWT sub
LOCAL_AUTH_SCHEMA=false
ROLES|attendee@owanbe.dev|client,organizer,vendor
ROLES|invify638@gmail.com|client,organizer,vendor
```

**Implication:** A “database verification” that showed invify3 roles/onboarding steps was **not** against the Nest lab DB used by `http://127.0.0.1:8080`, or was Auth-only metadata. Split brain: **Auth has roles; Nest DB does not have the user.**

### Code path

```39:49:services/api/src/common/guards/roles.guard.ts
  private async hydrateAndValidateJwtVsDb(user: JwtUser): Promise<void> {
    const principal = await this.rolesService.loadPrincipal(user.tenantId, user.userId);
    if (user.jwtRoleHints.length > 0) {
      for (const hint of user.jwtRoleHints) {
        if (!principal.roles.includes(hint)) {
          throw new ForbiddenException({
            code: 'JWT_ROLE_MISMATCH',
            message: `JWT claims role "${hint}" which is not granted in database`,
```

```45:58:services/api/src/auth/jwt-payload.util.ts
export function extractJwtRoleHints(...)
// reads JWT_ROLES_CLAIM_PATH default app_metadata.roles
```

```54:56:services/api/src/roles/roles.service.ts
    if (!meta) {
      return { roles: [], rolesVersion: 0, userStatus: 'pending' };
    }
```

---

## Answers to security constraints

| Constraint | Compliance |
|------------|------------|
| Do not create PG role `client` | Recommended fix does **not** |
| Do not blind privilege grants / remove RLS / weaken auth | Investigation only; proposed fix is app `user_roles` alignment |
| Do not change other users / mark onboarding complete | Proposed SQL keeps `onboarding_complete = false`; scoped to invify3 |

---

## Post-approval test plan (when authorized to fix)

1. Apply approved Nest-DB (and if needed Auth sync) correction for **invify3 only**.  
2. Retest: `attendee@owanbe.dev`, an organizer seed, a vendor seed, then `invify3@gmail.com` → `ensure-user` + `auth/me` + Flutter login.  
3. Confirm three workspace roles still listed; onboarding remains incomplete (`onboarding_complete = false`; activated_at null if that was the intent).

---

## STOP

Investigation complete. **No remediation applied.**

**Marker:** `JWT_ROLE_CLAIM_AUTHENTICATION_INVESTIGATION`
