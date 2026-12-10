# INVIFY3_NEST_IDENTITY_ALIGNMENT_REPORT

**Date:** 2026-11-27  
**Branch / HEAD:** `rv_code` @ `9118e90`  
**Scope:** Minimum Nest-DB identity alignment for `invify3@gmail.com` only  
**Basis:** `docs/JWT_ROLE_CLAIM_AUTHENTICATION_INVESTIGATION.md` (approved)

---

## Database target (Nest API)

Confirmed from `services/api/.env` `DATABASE_URL` (secrets not printed):

| Field | Value |
|-------|--------|
| Host | `localhost` |
| Port | `5436` |
| Database | `owanbe` |
| Container | `owanbe-postgres` (healthy) |
| Auth host | Remote Supabase (`iozdkiwcwblydsomxhxa.supabase.co`) — **not** the same as Nest DB |

**Conclusion:** Nest uses local Docker Postgres. Supabase SQL Editor / Auth are separate. Alignment was applied **only** to Nest’s `localhost:5436/owanbe`.

---

## Exact UUID

| Source | Value |
|--------|--------|
| Supabase Auth `sub` (password grant) | `0b012085-1753-495b-8a8a-2ba7ba9e9bbf` |
| Nest `public.users.id` | `0b012085-1753-495b-8a8a-2ba7ba9e9bbf` |
| Tenant | `11111111-1111-4111-8111-111111111111` |
| Email | `invify3@gmail.com` |

**A — PASS:** Auth UUID equals Nest `public.users.id`.

---

## Records inserted / updated

All changes in one transaction (retry after first attempt rolled back on `vendors.country_code` NOT NULL).

| Object | Action | Resulting ID / state |
|--------|--------|----------------------|
| `public.users` | **INSERT** | `0b012085-…`, `status=active`, `onboarding_complete=false`, tenant preserved |
| `public.user_roles` | **INSERT ×3** | `client`, `organizer`, `vendor` (no duplicates; PK conflict-safe) |
| `attendee_profiles` | **INSERT** | `012c44a4-…`, `onboarding_step=in_progress`, `activated_at=NULL` |
| `organizers` | **INSERT** | `cf1d54a2-…`, slug `invify3-org` |
| `organizer_profiles` | **INSERT** | `6611010f-…`, `onboarding_step=profile`, `profile_completion_pct=0`, `activated_at=NULL` |
| `vendors` | **INSERT** | `ed5fead9-…`, slug `invify3`, `country_code=NG` (matches Nest `ensureVendorBusinessRow` pattern) |
| `vendor_profiles` | **INSERT** | `9f23ab53-…`, `onboarding_step=personal`, `profile_completion_pct=0`, `activated_at=NULL` |

### Count delta (Nest DB)

| Table | Before | After | Δ |
|-------|-------:|------:|--:|
| users | 9 | 10 | +1 |
| user_roles | 24 | 27 | +3 |
| organizers | 4 | 5 | +1 |
| vendors | 5 | 6 | +1 |
| attendee_profiles | 5 | 6 | +1 |
| organizer_profiles | 4 | 5 | +1 |
| vendor_profiles | 6 | 7 | +1 |

**Other accounts:** role strings / status / `onboarding_complete` compared before vs after → **OTHER_DRIFT=0**.

---

## Verification results

| Check | Result | Evidence |
|-------|--------|----------|
| **A** Auth UUID = Nest users.id | **PASS** | `INVIFY3_SUB=0b012085-…` matches inserted user |
| **B** Nest `user_roles` has all three | **PASS** | `FINAL_ROLES=client,organizer,vendor` |
| **C** `GET /v1/auth/me` | **PASS** | HTTP 200; roles `client,organizer,vendor`; `onboardingComplete=false` |
| **D** `GET /v1/me/workspaces` | **PASS** | HTTP 200 (see body below) |
| **E** Three workspaces available for onboarding | **PASS** | All `status=in_progress`, steps as required, `activatedAt=null` |
| **F** Control accounts still authenticate | **PASS** | attendee / organizer / vendor / superadmin → `/auth/me` HTTP 200 |
| **G** Unrelated accounts unmodified | **PASS** | `OTHER_DRIFT=0`; only invify3 rows added |

### Workspaces body (`invify3`)

```json
[
  {"workspace":"client","status":"in_progress","profileCompletionPct":0,"onboardingStep":"in_progress","activatedAt":null},
  {"workspace":"organizer","status":"in_progress","profileCompletionPct":0,"onboardingStep":"profile","activatedAt":null},
  {"workspace":"vendor","status":"in_progress","profileCompletionPct":0,"onboardingStep":"personal","activatedAt":null}
]
```

### Also verified

- `POST /v1/auth/ensure-user` → HTTP **201**, `isNewUser=false` (no longer `JWT_ROLE_MISMATCH`)
- Nest API was briefly down during preflight; restarted locally for verification (`HEALTH=ok`). No Auth/RLS/guard code changes.

---

## Re-Verification & Idempotency Confirmation (2026-12-02)

Re-checked on **2026-12-02** against the live running Nest API (`http://127.0.0.1:8080/v1`, `/health` = `ok`) and its confirmed `DATABASE_URL` target (`localhost:5436` / `owanbe`, PostgreSQL 14.19 in Docker at `172.22.0.2:5432`).

- **Zero DB mutations performed on 2026-12-02:** Existing `invify3@gmail.com` (`0b012085-1753-495b-8a8a-2ba7ba9e9bbf`) records, roles, profile IDs (`attendee_profiles=012c44a4-e895-4344-b4f3-b31639c1fb34`, `organizer_profiles=6611010f-8370-4336-b822-5b8a2877a14b`, `vendor_profiles=9f23ab53-8b03-47e6-97b5-d5412e74c029`), and entity IDs (`organizers=cf1d54a2-8694-4393-b3d4-6dc7235a8f9e`, `vendors=ed5fead9-1e77-44ac-9bee-0edb434d2485`) were already aligned and preserved without creating duplicates (`dup_user_roles=0`, `dup_organizers=0`, `dup_vendors=0`, `dup_att=0`, `dup_org_prof=0`, `dup_vnd_prof=0`).
- **Constraints 1–10 verified intact:**
  - `users.id` = Supabase Auth `sub` (`0b012085-1753-495b-8a8a-2ba7ba9e9bbf`)
  - `tenant_id` = `11111111-1111-4111-8111-111111111111` (preserved)
  - `users.status` = `active`, `users.onboarding_complete` = `false`, `users.last_active_workspace` = `null`
  - `user_roles` = `client`, `organizer`, `vendor`
  - `attendee_profiles.onboarding_step` = `in_progress`, `activated_at` = `NULL`
  - `organizer_profiles.onboarding_step` = `profile`, `profile_completion_pct` = `0`, `activated_at` = `NULL`
  - `vendor_profiles.onboarding_step` = `personal`, `profile_completion_pct` = `0`, `activated_at` = `NULL`
  - Unrelated accounts (`attendee@owanbe.dev`, `admin@owanbe.dev`, `superadmin@owanbe.dev`, `organizer@owanbe.dev`, `vendor@owanbe.dev`, `akwajadaniel875@gmail.com`, `prospersimon159@gmail.com`, `invify638@gmail.com`, `akwajadaniel785@gmail.com`) retained identical `updated_at` timestamps and roles.

### Live Verification Results (2026-12-02)

| Check | Result | Live Evidence (2026-12-02) |
|---|---|---|
| **A** Auth UUID = Nest `public.users.id` | **PASS** | Supabase Auth `sub` = `0b012085-1753-495b-8a8a-2ba7ba9e9bbf` = `public.users.id` (`role="authenticated"`). |
| **B** Nest `public.user_roles` contains all three roles | **PASS** | `roles = ["client","organizer","vendor"]` (`roles_version=3`). |
| **C** `GET /v1/auth/me` succeeds | **PASS** | HTTP `200`, `userId="0b012085-1753-495b-8a8a-2ba7ba9e9bbf"`, `roles=["client","organizer","vendor"]`, `onboardingComplete=false`. |
| **D** `GET /v1/me/workspaces` succeeds | **PASS** | HTTP `200`, returned all 3 workspace states. |
| **E** All three workspaces remain available for onboarding | **PASS** | `client` (`in_progress`, step `in_progress`, `activatedAt=null`), `organizer` (`in_progress`, step `profile`, `0%`, `activatedAt=null`), `vendor` (`in_progress`, step `personal`, `0%`, `activatedAt=null`). |
| **F** Control accounts still authenticate | **PASS** | `attendee@owanbe.dev`, `organizer@owanbe.dev`, `vendor@owanbe.dev`, `superadmin@owanbe.dev` → Supabase Auth grant + `GET /v1/auth/me` HTTP `200`. |
| **G** No historical records or unrelated accounts modified | **PASS** | Zero DB writes performed; `total_users=10`, all non-`invify3` `updated_at` timestamps unchanged, duplicate counts = `0` across all tables. |

---

## What was explicitly not changed

- Supabase PostgreSQL roles / JWT top-level `role` (`authenticated`)
- RLS, authentication guards, permission matrix
- Other user accounts
- Auth architecture / Flutter code
- Capability / marketplace / booking data

---

## Remaining issues / notes

1. **Split-brain awareness:** Auth metadata already had `app_metadata.roles=[client,organizer,vendor]` before Nest alignment; Nest DB was the missing half. If Auth and Nest diverge again, prefer syncing Auth **from** Nest `user_roles` (note `SUPABASE_SERVICE_ROLE_KEY` is currently empty in `services/api/.env`, so server-side `syncUserAppMetadata` skips syncing outward).
2. **Fresh organizer/vendor entity IDs** were created in Nest on 2026-11-27 because none existed for this UUID on Docker; they are Nest-local rows (not copies of any remote Supabase SQL Editor entities).
3. Flutter live login UX for `invify3@gmail.com` was API-verified (`auth/me` + `me/workspaces`); full UI onboarding walkthrough remains out of scope for this alignment-only task.

---

## Marker

`INVIFY3_NEST_IDENTITY_ALIGNMENT_REPORT`
