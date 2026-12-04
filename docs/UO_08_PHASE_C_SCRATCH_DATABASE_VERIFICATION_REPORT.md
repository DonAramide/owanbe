# UO-08 Phase C — Scratch Database Verification Report

**Verdict for UO-08: `UO_08_LIVE_VERIFICATION_BLOCKED` (unchanged).**
Nothing in this report is live Supabase / staging identity verification. The protected Supabase project `iozdkiwcwblydsomxhxa` was never contacted, and `invify3@gmail.com` was never authenticated.

- Code under test: branch `rv_code` @ `9118e90` plus the uncommitted UO-01..UO-07 changes plus the Phase C local-dev auth provider (all uncommitted).
- Run date: 2026-12-03.
- Result summary: **48 PASS · 3 FAIL · 4 NOT_TESTED · 0 BLOCKED** (55 checks).
- The 3 FAILs are real defects in existing code. Each is analysed in section 6. **No fix has been applied**; approval is requested below.

Report sections:

1. Local scratch DB verification (setup, identity, isolation, cleanup)
2. Local-dev auth provider (design and proof)
3. Local HTTP auth verification and per-test evidence (section 3 holds all 55 checks, split into the two classes)
4. Existing legacy-data findings
5. Remaining live staging blockers
6. Defects found, fix proposals and approval request
7. Safety and preservation confirmations

---

## 1. Local scratch DB verification

| Item | Value |
|---|---|
| Container | existing `owanbe-postgres` (postgres:14, `localhost:5436`); no container, volume or image was created or modified |
| Scratch database | `uo08_scratch` (new database inside that container) |
| Creation | `CREATE DATABASE uo08_scratch;` then `pg_dump --schema-only` of `owanbe` piped into it, plus **reference data only**: `tenants`, `roles`, `permissions`, `role_permissions`, `schema_migrations` (1 tenant, 10 roles, **0 users** at start) |
| Identity check | the driver connects to `uo08_scratch` and asserts `current_database()` plus the 0-user baseline before running any test; the API launcher refuses any other DB name and any non-`localhost:5436` host |
| Fixtures | disposable users `uo08-*@example.test` with random UUIDs generated per run; no real person data and no copied user rows |
| Run reproducibility | scratch DB was dropped and recreated before the final run, so the run started from 0 users and ended with 6 |
| Existing `owanbe` DB | read-only before/after fingerprint (md5 over `users`, `attendee_profiles`, `organizer_profiles`, `vendor_profiles`, `user_roles` + user count) — **identical** |

Cleanup / rollback (documented, not executed — the scratch DB is kept for reviewer inspection):

```text
docker exec owanbe-postgres psql -U postgres -d postgres -c "DROP DATABASE uo08_scratch WITH (FORCE);"
```

Dropping it affects nothing else. The untracked `services/api/.uo08-local/` directory can be deleted to remove the launchers, driver and evidence. The new tracked/source files can be reverted by deleting `local-dev-auth.ts`, `local-dev-auth.spec.ts` and reverting the small edits to `auth.module.ts` and `jwt-auth.guard.ts`.

---

## 2. Local-dev auth provider

Files: `services/api/src/auth/local-dev-auth.ts` (new), `auth.module.ts` and `common/guards/jwt-auth.guard.ts` (small edits), `test/local-dev-auth.spec.ts` (new).

Design:

- A second, separate verification path inside `JwtAuthGuard`. The Supabase JWT strategy is **not modified or weakened**.
- It is considered only when `LOCAL_DEV_AUTH_ENABLED=true` **and every one** of these holds (otherwise the API **refuses to boot** when it was requested; fail closed):
  - `NODE_ENV=development` and `INTEGRATIONS_MODE=development`
  - explicit acknowledgement string `I_UNDERSTAND_THIS_IS_LOCAL_ONLY`
  - `DATABASE_URL` host is loopback and DB name is in `LOCAL_DEV_AUTH_ALLOWED_DATABASES` and matches `uo08_scratch*`
  - `SUPABASE_URL` is empty or loopback; `PUBLIC_API_BASE_URL` is loopback if set
  - `LOCAL_DEV_AUTH_SECRET` of at least 32 characters, different from `SUPABASE_JWT_SECRET`
  - `LOCAL_DEV_AUTH_ALLOWED_USER_IDS` is a non-empty list of UUIDs
- Token acceptance: HS256 only, issuer and audience `owanbe-local-dev`, mandatory `exp`, zero clock tolerance, `sub` must be an allowlisted UUID, tenant claim required. Identity is **never** taken from headers, query or body (AU6).
- When disabled the branch is never entered, so a local-dev token falls through to the Supabase strategy and is rejected.
- It never opens a network connection. The scratch launcher additionally patches `dns.lookup` and `net.Socket.connect` to count and block any Supabase host: **0 attempts** were observed.

Proof: `test/local-dev-auth.spec.ts` — **39 tests, all PASS**:

- 18 environment-gate rejection cases (staging/production `NODE_ENV`, non-loopback DB/Supabase/API URL, DB name not allowed or not `uo08_scratch*`, missing ack, short or reused secret, empty or non-UUID allowlist, etc.)
- service fail-closed behaviour at construction
- token rejections: expired, wrong secret, wrong issuer, wrong audience, non-allowlisted `sub`, non-UUID `sub`, missing `exp`, missing tenant, HS512, `alg=none`
- `JwtAuthGuard` integration: enabled, disabled, no bearer, identity headers ignored

Full suite after the change: `tsc --noEmit` exit 0; **jest 27 suites / 195 tests PASS**.

Known limitation: the file imports `jsonwebtoken`, which is available transitively through `passport-jwt` but is not a declared dependency in `package.json`. I did not edit `package.json` or the lock file (it would risk `npm ci`). Recommend declaring it explicitly if this provider is kept.

---

## 3. Local HTTP auth verification and per-test evidence

Setup: the real NestJS API built from the current tree (`dist/main.js`) was launched on `127.0.0.1:8099` against `uo08_scratch` with the local-dev provider. All requests are real HTTP calls with controlled test identities; the DB evidence was read from the scratch DB after each step. Tokens and secrets are not recorded.

Class A — local HTTP auth verification: groups `HTTP authentication` and `Identity resolution` (AU1–AU10, ID1–ID5). These prove the bearer handling, expiry/signature rejection, tenant isolation and audit trail of the **local-dev** path only. They do not prove anything about Supabase tokens, JWKS or real signup.

Class B — scratch DB behaviour verification: all other groups. These prove the product logic (profile, onboarding, workspaces, ownership, roles, failure handling, legacy-condition prevention) on a real schema.

Status key: PASS, FAIL (defect in existing code, unfixed), NOT_TESTED (not exercised; reason given), BLOCKED (none).

Machine-readable evidence: `services/api/.uo08-local/phase-c/results.json`. The requested coverage areas map as follows:

| Requested area | Tests |
|---|---|
| 1 Identity resolution | ID1–ID5, AU5 |
| 2 Profile update and refresh | PR1, PR5, PR6 |
| 3 Name and phone preservation | PR4, PR6, PR8, WS1, WS2 |
| 4 `completeOnboarding` | PR3, PR3b, PR4, PR7, WS1, WS3c |
| 5 Client onboarding | WS2 |
| 6 Organizer onboarding | WS3, WS3b, WS3c |
| 7 Vendor onboarding | WS4, WS5, WS7 |
| 8 Vendor business-name / contact-phone independence | WS4, LG3 |
| 9 Workspace switching | SW1, SW2, WS6 |
| 10 Ownership and isolation | OW1, OW2, OW2b, OW3 (not tested), ID5 |
| 11 Role authorization | RA1–RA5 |
| 12 Duplicate profile prevention | ID3, ID4, WS5, LG4 |
| 13 Invalid / expired auth | AU1–AU10 |
| 14 Failure handling and rollback | PR2, PR3, PR0, FH1–FH4, LG5 |

### HTTP authentication

#### AU1 � No token is rejected

- **Status:** `PASS`
- **Expected:** 401
- **Actual:** HTTP 401
- **API response:** `{"code":"AUTH_REQUIRED","message":"Bearer token required","request_id":"9dad5dce-b887-4c41-a9fb-2239b0508812"}`

#### AU2 � Malformed bearer token is rejected

- **Status:** `PASS`
- **Expected:** 401
- **Actual:** HTTP 401
- **API response:** `{"code":"INVALID_TOKEN","message":"Invalid or expired token","request_id":"04c620c6-a9b5-45f4-8b59-7db4984d56f5"}`

#### AU3 � Expired token is rejected

- **Status:** `PASS`
- **Expected:** 401
- **Actual:** HTTP 401
- **API response:** `{"code":"INVALID_TOKEN","message":"Invalid or expired token","request_id":"ab49b30d-5eaf-4027-8612-772610050148"}`

#### AU4 � Token signed with the wrong secret is rejected

- **Status:** `PASS`
- **Expected:** 401
- **Actual:** HTTP 401
- **API response:** `{"code":"INVALID_TOKEN","message":"Invalid or expired token","request_id":"cdab06e7-cab5-4126-a8c3-d01fd5d0a7a7"}`

#### AU5 � Validly signed token for a NON-allowlisted identity is rejected and creates no user

- **Status:** `PASS`
- **Expected:** 401 and no users row
- **Actual:** HTTP 401; users rows=0
- **DB evidence:** select count(*) from users where id=<D> → 0
- **API response:** `{"code":"INVALID_TOKEN","message":"Invalid or expired token","request_id":"29a4554b-069f-412a-8262-2a37f3b440b9"}`

#### AU6 � Identity headers without a token are never accepted

- **Status:** `PASS`
- **Expected:** 401
- **Actual:** HTTP 401
- **API response:** `{"code":"AUTH_REQUIRED","message":"Bearer token required","request_id":"4ea535fe-2e6b-4291-8fd4-7b49b696ebbc"}`

#### AU7 � Valid token + mismatching X-Tenant-Id is rejected

- **Status:** `PASS`
- **Expected:** 403 TENANT_MISMATCH
- **Actual:** HTTP 403 TENANT_MISMATCH
- **API response:** `{"code":"TENANT_MISMATCH","message":"X-Tenant-Id must match JWT tenant when provided","request_id":"a97da715-d5f8-49d2-814b-8abde7bf385e"}`

#### AU8 � HS512 / alg=none tokens with the local-dev issuer are rejected

- **Status:** `PASS`
- **Expected:** 401 for both
- **Actual:** HS512 → 401; none → 401
- **API response:** `{"code":"INVALID_TOKEN","message":"Invalid or expired token","request_id":"74d77cc9-1600-48bc-add1-a1a4ee1804fc"}`

#### AU9 � Unsigned ES256/kid token (Supabase path) is rejected without any outbound Supabase call

- **Status:** `PASS`
- **Expected:** 401; guard-blocked Supabase connections = 0
- **Actual:** HTTP 401; blocked Supabase connection attempts=0
- **API response:** `{"code":"INVALID_TOKEN","message":"Invalid or expired token","request_id":"ab4555aa-dc44-4032-b104-e927fef88cb8"}`

#### AU10 � Failed authentications are audited

- **Status:** `PASS`
- **Expected:** ≥ 6 failed_login rows
- **Actual:** failed_login rows=7
- **DB evidence:** select count(*) from platform_security_events where event_type='failed_login' → 7

### Identity resolution

#### ID1 � First authenticated call provisions exactly one canonical users row for the token subject

- **Status:** `PASS`
- **Expected:** 200; 1 row; id=sub; email; tenant; flag false; no roles; no workspace rows
- **Actual:** HTTP 200; workspaces=client:not_activated,organizer:not_activated,vendor:not_activated; roles=[]
- **DB evidence:** users rows=1; id==sub:true; email=uo08-a@example.test; onboarding_complete=false; profiles a/o/v=0/0/0
- **API response:** `[{"workspace":"client","status":"not_activated","profileCompletionPct":0,"onboardingStep":null,"activatedAt":null},{"workspace":"organizer","status":"not_activated","profileCompletionPct":0,"onboardingStep":null,"activatedAt":null},{"workspace":"vendor","status":"not_activated","profileCompletionPct":0,"onboardingStep":null,"activatedAt":null}]`

#### ID2 � GET /auth/me resolves the same canonical identity

- **Status:** `PASS`
- **Expected:** userId=A; email; onboardingComplete=false; phoneE164=null; roles=[]
- **Actual:** HTTP 200
- **API response:** `{"userId":"bf5dc90d-faa0-4c3b-9b90-8e20a8071a97","email":"uo08-a@example.test","onboardingComplete":false,"phoneE164":null,"roles":[]}`

#### ID3 � Repeated calls never create duplicate users

- **Status:** `PASS`
- **Expected:** 1 row after 3 more calls
- **Actual:** users rows=1
- **DB evidence:** select count(*) from users where id=<A> → 1

#### ID4 � Concurrent first-time calls (race) provision exactly one user

- **Status:** `PASS`
- **Expected:** 5 parallel calls → no 5xx; 1 row
- **Actual:** statuses=200,200,200,200,200; users rows=1
- **DB evidence:** users rows for E=1

#### ID5 � A token whose tenant claim differs cannot resolve the user (tenant isolation)

- **Status:** `PASS`
- **Expected:** 404 and no row created
- **Actual:** HTTP 404; rows in other tenant=0
- **API response:** `{"code":"NOT_FOUND","message":"User not found in tenant","request_id":"4e17b43a-0b67-463d-a636-582f0721e885"}`

### Failure handling

#### PR0 � PATCH /me/profile for a never-provisioned identity fails safely (no 5xx, no user created)

- **Status:** `PASS`
- **Expected:** 4xx; no users row
- **Actual:** HTTP 404 NOT_FOUND
- **DB evidence:** users rows for F=0
- **API response:** `{"code":"NOT_FOUND","message":"User not found in tenant","request_id":"589d9244-ef29-48d1-ba3d-a6a8028e7262"}`

#### PR2 � Invalid phone is rejected and nothing is persisted

- **Status:** `PASS`
- **Expected:** 400 INVALID_PHONE; phone null
- **Actual:** HTTP 400 INVALID_PHONE
- **DB evidence:** phone=null; first_name=null
- **API response:** `{"code":"INVALID_PHONE","message":"Enter a valid phone number in international format, e.g. +2348012345678","request_id":"d8501890-2664-4c8e-9337-405988a08f35"}`

#### PR3 � completeOnboarding without required names is refused and does not complete

- **Status:** `PASS`
- **Expected:** 422 PROFILE_INCOMPLETE; flag false
- **Actual:** HTTP 422 PROFILE_INCOMPLETE
- **DB evidence:** onboarding_complete=false
- **API response:** `{"code":"PROFILE_INCOMPLETE","message":"First name, last name and display name are required to complete your profile","request_id":"450a2204-2e2a-48c2-b812-044a64a4ec6f"}`

#### PR3b � Wrong type for completeOnboarding is rejected by validation

- **Status:** `PASS`
- **Expected:** 400; flag false
- **Actual:** HTTP 400
- **DB evidence:** onboarding_complete=false
- **API response:** `{"code":"BAD_REQUEST","message":"completeOnboarding must be a boolean value","request_id":"ce3faa6c-1b31-4c96-9595-ea3cf5f2fb8c"}`

#### FH1 � Invalid workspace value is rejected and no role/profile is created

- **Status:** `PASS`
- **Expected:** 400; counts unchanged
- **Actual:** HTTP 400
- **DB evidence:** E counts {"attendee":1,"organizer":0,"vendor":0,"users":1} → {"attendee":1,"organizer":0,"vendor":0,"users":1}
- **API response:** `{"code":"BAD_REQUEST","message":"workspace must be one of the following values: client, organizer, vendor","request_id":"d038e66e-74e2-4ac5-90ef-242c9240430e"}`

#### FH2 � Failed profile completion leaves the flag false (user E: missing names)

- **Status:** `PASS`
- **Expected:** 422; flag false
- **Actual:** HTTP 422
- **DB evidence:** onboarding_complete=false

#### FH4 � API outage handling in the Flutter client

- **Status:** `NOT_TESTED`
- **Expected:** user-visible error, no false success
- **Actual:** client behavior; covered by earlier Flutter widget tests, not exercised here

### Profile update

#### PR1 � Partial edit changes only that field and never completes the profile

- **Status:** `PASS`
- **Expected:** 200; company set; names null; flag false
- **Actual:** HTTP 200
- **DB evidence:** company=UO08 Test Co; first_name=null; onboarding_complete=false
- **API response:** `{"company":"UO08 Test Co","onboardingComplete":false}`

#### PR8 � Phone normalization matrix (Nigerian local, +234 spaced, 00-prefix, international, clear)

- **Status:** `PASS`
- **Expected:** +2348012345678 / +2348012345678 / +441234567890 / +14155552671 / null
- **Actual:** 08012345678→+2348012345678 \| +234 801 234 5678→+2348012345678 \| 00441234567890→+441234567890 \| +1 (415) 555-2671→+14155552671 \| (empty)→null
- **DB evidence:** users.phone_e164 after each PATCH (user C)

### Profile update / completeOnboarding

#### PR4 � Universal completion persists names + normalized Nigerian phone, sets the flag, and activates nothing

- **Status:** `PASS`
- **Expected:** 200; +2348012345678; flag true; no profile rows; no active workspace
- **Actual:** HTTP 200; workspaces=client:not_activated,organizer:not_activated,vendor:not_activated
- **DB evidence:** first=Ada last=Obi display=Ada Obi phone=+2348012345678 complete=true; profiles a/o/v=0/0/0
- **API response:** `{"phoneE164":"+2348012345678","onboardingComplete":true}`

### Profile update and refresh

#### PR5 � A fresh read returns the persisted values (refresh)

- **Status:** `PASS`
- **Expected:** same names/phone/flag
- **Actual:** HTTP 200
- **API response:** `{"firstName":"Ada","lastName":"Obi","displayName":"Ada Obi","phoneE164":"+2348012345678","onboardingComplete":true}`

### Profile preservation

#### PR6 � A later partial edit preserves names, phone and the completion flag

- **Status:** `PASS`
- **Expected:** unchanged
- **Actual:** HTTP 200
- **DB evidence:** bio=UO08 bio; first=Ada; phone=+2348012345678; complete=true

### Duplicate prevention

#### PR7 � Repeated universal completion is idempotent

- **Status:** `PASS`
- **Expected:** still 1 row; same values
- **Actual:** HTTP 200/200
- **DB evidence:** users rows=1; phone kept=+2348012345678

#### WS5 � Repeating activation + completion (and 5 concurrent activations) never duplicates profiles, roles or vendor identity

- **Status:** `PASS`
- **Expected:** 1 row each; 3 roles; same vendor_id
- **Actual:** a/o/v/users=1/1/1/1; user_roles rows=3
- **DB evidence:** vendor_id stable=true; roles=[client,organizer,vendor]

#### LG4 � No duplicate users / profiles / role rows across all scratch users

- **Status:** `PASS`
- **Expected:** 0 duplicates
- **Actual:** {"u":0,"a":0,"o":0,"v":0,"r":0}

### Independent workspace status

#### WS0 � Invify3-like fixture: all three roles started, none active, universal profile incomplete

- **Status:** `PASS`
- **Expected:** 3 roles; client/organizer/vendor in_progress; flag false
- **Actual:** workspaces=client:in_progress,organizer:in_progress,vendor:in_progress
- **DB evidence:** roles=[client,organizer,vendor]; onboarding_complete=false; vendor.business_name=uo08-invify3like; vendor.step=personal; users.display_name=uo08-invify3like
- **API response:** `[{"w":"client","s":"in_progress"},{"w":"organizer","s":"in_progress"},{"w":"vendor","s":"in_progress"}]`

#### WS1 � Completing the UNIVERSAL profile does not activate any workspace and does not touch workspace tables

- **Status:** `PASS`
- **Expected:** flag true; still in_progress ×3; workspace rows unchanged
- **Actual:** HTTP 200; workspaces=client:in_progress,organizer:in_progress,vendor:in_progress; workspace rows unchanged=true
- **DB evidence:** onboarding_complete=true; phone=+2348031112222
- **API response:** `["client:in_progress","organizer:in_progress","vendor:in_progress"]`

### Client onboarding

#### WS2 � Attendee-only fields go to attendee_profiles; only the client workspace activates; canonical fields unchanged

- **Status:** `PASS`
- **Expected:** client active; org+vendor in_progress; users canonical unchanged; attendee prefs persisted
- **Actual:** PUT 200; complete 201; workspaces=client:active,organizer:in_progress,vendor:in_progress
- **DB evidence:** attendee.step=complete; categories=["Music","Food"]; access=Step-free access; diet=Vegetarian; canonical unchanged=true
- **API response:** `{"userId":"82c60c11-31d3-4952-9faf-5e08b7aa8bf2","onboardingComplete":true}`

### Organizer onboarding

#### WS3 � Organizer-only fields go to organizer_profiles; only organizer newly activates; attendee/vendor rows unchanged

- **Status:** `PASS`
- **Expected:** organizer active; client active (prior); vendor in_progress; organizer fields persisted
- **Actual:** PUT 200; complete 201; workspaces=client:active,organizer:active,vendor:in_progress
- **DB evidence:** organizer.org=UO08 Events Ltd; organizer.display=UO08 Events; organizer.phone=+2348055550001; canonical unchanged=false; attendee/vendor rows unchanged=true
- **API response:** `{"userId":"82c60c11-31d3-4952-9faf-5e08b7aa8bf2","onboardingComplete":true}`

### CRITICAL regression — organizer/canonical independence

#### WS3b � Organizer onboarding (PUT /me/organizer-profile with a workspace displayName) must NOT change users.display_name / first / last / phone

- **Status:** `FAIL`
- **Expected:** users canonical fields identical to their values before organizer onboarding
- **Actual:** users.display_name before="Ife Ade" after="UO08 Events"; first Ife→Ife; last Ade→Ade; phone +2348031112222→+2348031112222
- **DB evidence:** users row for B: display_name=UO08 Events; organizer_profiles.display_name=UO08 Events

### Organizer onboarding (isolation of the overwrite path)

#### WS3c � POST /auth/complete-onboarding {workspace:organizer} alone (no organizer-profile PUT) leaves users.display_name unchanged

- **Status:** `PASS`
- **Expected:** unchanged
- **Actual:** complete 201; users.display_name "Hope Eze"→"Hope Eze"
- **DB evidence:** organizer_profiles.display_name=H Org Name

### CRITICAL regression — vendor/canonical independence

#### WS4 � Vendor business name + contact phone (distinct values) are stored in vendor_profiles only; users.display_name / users.phone_e164 unchanged

- **Status:** `PASS`
- **Expected:** users.display_name & phone_e164 identical before/after; vendor values stored; same vendor_id; 1 vendor profile
- **Actual:** PUT 200; complete 201; workspaces=client:active,organizer:active,vendor:active
- **DB evidence:** users.display_name before=UO08 Events after=UO08 Events; users.phone_e164 before=+2348031112222 after=+2348031112222; vendor.business_name=UO08 Catering Co; vendor.contact_phone=+2348077770001; vendor_id stable=true; vendor_profiles rows=1
- **API response:** `{"businessName":"UO08 Catering Co","contactPhone":"+2348077770001"}`

### Completed workspaces

#### WS6 � Re-entering completed workspaces keeps them active (no forced re-onboarding)

- **Status:** `PASS`
- **Expected:** client/organizer/vendor active; steps = complete
- **Actual:** workspaces=client:active,organizer:active,vendor:active
- **DB evidence:** steps a/o/v=complete/complete/complete

### Workspace switching

#### SW1 � Switch client → organizer → vendor with ONE token (no re-login); canonical identity stays the same

- **Status:** `PASS`
- **Expected:** each 2xx; last_active_workspace follows; userId constant
- **Actual:** client:201/client \| organizer:201/organizer \| vendor:201/vendor
- **DB evidence:** users.last_active_workspace after each switch; userId from /auth/me constant

### Workspace switching / role authorization

#### SW2 � Switching to a workspace that is not activated is refused

- **Status:** `PASS`
- **Expected:** 404 WORKSPACE_NOT_ACTIVE; last_active unchanged
- **Actual:** HTTP 404 WORKSPACE_NOT_ACTIVE
- **DB evidence:** last_active before=null after=null
- **API response:** `{"code":"WORKSPACE_NOT_ACTIVE","message":"Workspace \"vendor\" is not activated for this account","request_id":"83fa2350-80e6-4d01-b504-9744e4772efb"}`

### Onboarding state handling

#### WS7 � An in-progress workspace keeps its own saved draft when resumed (user A vendor)

- **Status:** `FAIL`
- **Expected:** draft saved by PATCH roles/vendor/onboarding still present after re-activation
- **Actual:** PATCH 200; vendor status=in_progress; step=business; draft kept=false
- **DB evidence:** draft before={"note":"uo08-draft","step":"business"} after={}

### Workspace ownership & isolation

#### OW1 � A user's vendor-profile endpoints return only that user's data; rows are separate

- **Status:** `PASS`
- **Expected:** A sees A; C sees C; distinct vendor ids
- **Actual:** A sees C data=false; C sees own=true
- **DB evidence:** distinct vendor_profiles.id=true; distinct vendor_id=true

#### OW2 � GET /me/attendee-profile never exposes another user’s attendee data

- **Status:** `PASS`
- **Expected:** G (no workspaces) sees none of B’s attendee data
- **Actual:** HTTP 200; contains B's attendee data=false
- **API response:** `{"userId":"aeb08522-6c74-4fe5-87a1-00fe68cd9c31","preferredDisplayName":null,"preferredEventCategories":[],"interests":[],"accessibilityRequirements":null,"dietaryPreferences":null,"emergencyContactName":null,"emergencyContactRelationship":null,"emergencyContactPhone":null,"notifyEmail":true,"notifySms":false,"notifyPush":true,"privacyShowToOrganizers":true,"privacyShowToAttend…`

#### OW2b � A read-only GET of /me/attendee-profile by a user WITHOUT the client workspace must not create an attendee profile row

- **Status:** `FAIL`
- **Expected:** no attendee_profiles row for G
- **Actual:** attendee_profiles rows for G=1; G roles=[]
- **DB evidence:** G has attendee_profiles row without client role: true

#### OW3 � Cross-user vendor service mutation (PATCH /me/vendor-services/:id with another user’s service id)

- **Status:** `NOT_TESTED`
- **Expected:** 403/404 and no change
- **Actual:** requires vendor service fixtures; not created in this phase

### Role authorization

#### RA1 � User with no roles cannot use role-gated bookings list

- **Status:** `PASS`
- **Expected:** 403
- **Actual:** HTTP 403
- **API response:** `{"code":"FORBIDDEN","message":"Requires one of roles: admin_super, admin_ops, admin_support, client, vendor, vendor_pending","request_id":"9149ccba-2337-4f16-9e25-f7f407e32d8f"}`

#### RA2 � Client-only user cannot use vendor-gated booking status endpoint

- **Status:** `PASS`
- **Expected:** 403
- **Actual:** HTTP 403; E roles=[client]
- **DB evidence:** E roles=[client]
- **API response:** `{"code":"FORBIDDEN","message":"Requires one of roles: vendor, vendor_pending, admin_super, admin_ops, admin_support","request_id":"ab504ffa-5aa2-4408-b4b1-78bc4ee5eaf3"}`

#### RA3 � After vendor activation the same endpoint passes the role gate (404/400 for the non-existent booking, not 403)

- **Status:** `PASS`
- **Expected:** not 403
- **Actual:** HTTP 404
- **API response:** `{"code":"NOT_FOUND","message":"Booking not found","request_id":"986d1134-30f0-4cd3-a8f6-f5bc4ece54f2"}`

#### RA4 � Non-admin users cannot reach admin identity-security endpoints

- **Status:** `PASS`
- **Expected:** 403 for A, B, C
- **Actual:** statuses=403,403,403

#### RA5 � Users cannot self-assign privileged roles via the workspace API

- **Status:** `PASS`
- **Expected:** 400; roles unchanged
- **Actual:** activate 400; complete 400
- **DB evidence:** roles before=[vendor] after=[vendor]

### Failure handling and rollback

#### FH3 � activateWorkspace transaction rollback under a database fault

- **Status:** `NOT_TESTED`
- **Expected:** no partial role/profile rows
- **Actual:** requires fault injection against the DB; not performed

### Legacy-condition prevention

#### LG1 � No role without its own profile row for any NEW scratch user

- **Status:** `PASS`
- **Expected:** 0 missing
- **Actual:** missing=0
- **DB evidence:** role↔profile cross-check over scratch users A,B,C,E

#### LG2 � No profile row without the matching role for any NEW scratch user

- **Status:** `PASS`
- **Expected:** 0 orphans
- **Actual:** orphans=0

#### LG3 � No identical canonical/vendor name+phone pair for any NEW scratch user (vendor onboarding does not copy business data into users)

- **Status:** `PASS`
- **Expected:** 0 identical pairs
- **Actual:** identical pairs=0

#### LG5 � Atomicity of role grant + profile row inside completeOnboarding(workspace)

- **Status:** `NOT_TESTED`
- **Expected:** both or neither
- **Actual:** code inspection only: role insert and profile upsert are separate statements (not one transaction); a mid-sequence DB failure could leave a role without a profile; needs fault injection to prove


---

## 4. Existing legacy-data findings (read-only; nothing repaired)

Source: Phase B read-only inspection of the existing `owanbe` DB (see `UO_08_PHASE_B_LOCAL_INVESTIGATION_ADDENDUM.md`), plus read-only provenance queries in Phase C. Only ids, timestamps and non-secret columns were read. `password_hash` was never selected.

| Finding | Provenance (read-only) | Does the current code prevent it in NEW fixtures? |
|---|---|---|
| **5 role-without-profile pairs** | 3 are seed/dev accounts (`owanbe.dev` ids starting `33333333`, `77777777`, `88888888`): a vendor role was granted a day after creation and no vendor profile exists. 2 belong to one gmail user (`a785a785…`) granted all three roles at creation with only a vendor profile. These pre-date the workspace-activation flow. | **Mostly yes, with one unproven path.** LG1 and LG2 show 0 mismatches for 5 new users; WS5 shows repeated and concurrent activation never produces role-only rows; `activateWorkspace` inserts role and start profile row inside one transaction. `completeOnboarding(workspace)` inserts the role and upserts the profile in **separate statements** (LG5), so a mid-sequence DB fault could leave a role without a profile. Not proven because fault injection was not performed. |
| **3 activated vendors with identical canonical/vendor name and phone** | seed user `22222222…` and gmail users `63863863…` and `a1b2c3d4…`. Consistent with the pre-remediation vendor overwrite but not proof; values may have been entered identically. | **Vendor path: yes.** WS4 and LG3 show distinct business name and contact phone stay in `vendor_profiles` and `users` is unchanged. **Organizer path: no.** WS3b shows organizer onboarding still overwrites `users.display_name` (defect D1). That would not copy a phone, so it does not explain the three identical name+phone pairs. |

Legacy records were not touched, so whether the three vendors are damaged or coincidentally identical is still undetermined. This needs an owner decision, and it needs approval before any repair.

---

## 5. Remaining live staging blockers

UO-08 stays `UO_08_LIVE_VERIFICATION_BLOCKED`. Still required for a live verdict:

1. A staging or test Supabase project that the user explicitly designates, with its URL, JWT secret / JWKS, and anon key supplied by the user. `.env` and the mobile assets point at the protected project, which is off limits.
2. Credentials or a sanctioned way to sign in as `invify3@gmail.com` (or an approved test identity) against that environment. None were provided and none were invented.
3. A staging API deployment at the commit under test (`rv_code` @ `9118e90` + UO-01..07 + fixes). The commit `61e65c0` on `feature/owanbe-event-v2` is not equivalent.
4. A staging DB with the schema at the same migration level, including `infra/db/074_rental_bookings_buyer_context.sql`, which is currently untracked.
5. Real Supabase token behaviour (ES256/JWKS, claims, refresh, email confirmation) is not covered by this local-dev provider. It is not a substitute.
6. Flutter live acceptance on a device or emulator against staging.

---

## 6. Defects found, fix proposals and approval request

None of these was fixed. No code fix was authorized in Phase C.

### D1 — Organizer onboarding overwrites canonical `users.display_name` (HIGH; WS3b FAIL)

- Code: `services/api/src/modules/identity/identity.service.ts`, `upsertOrganizerProfile`, around lines 276–281 (`if (dto.displayName) UPDATE users SET display_name = $3 …`).
- Evidence: before `Ife Ade`, after `UO08 Events`; `organizer_profiles.display_name` is also `UO08 Events`. First name, last name and phone were unchanged.
- Impact: the exact bug class UO-01..07 set out to remove (a workspace value replacing the universal identity), now affecting the organizer workspace. The Flutter `organizer_onboarding_screen.dart` sends `displayName`, so a normal user hits it.
- Proposed fix (approval needed): remove that `UPDATE users` statement. `organizer_profiles.display_name` already stores the workspace name. Add regression tests (WS3b as a jest/driver check). Touches `identity.service.ts` only. No frozen Phase 14–18 file is involved.

### D2 — Re-activating a workspace wipes an in-progress onboarding draft (MEDIUM; WS7 FAIL)

- Code: `services/api/src/modules/users/workspace.service.ts`, `upsertVendorProfileStart`, `upsertOrganizerProfileStart` and `upsertAttendeeProfile` (about lines 366–410). `COALESCE($n::jsonb, existing)` receives `'{}'`, not NULL, so the saved draft is replaced.
- Evidence: draft before `{"note":"uo08-draft","step":"business"}`, after `{}`; status stayed `in_progress`.
- Impact: a user who resumes a half-finished workspace loses saved answers.
- Proposed fix: pass NULL when no draft is supplied, or use `NULLIF($n::jsonb, '{}'::jsonb)`. Add a regression test. Touches `workspace.service.ts`.

### D3 — `GET /me/attendee-profile` creates a row for a user without the client role (LOW/MEDIUM; OW2b FAIL)

- Code: `services/api/src/modules/identity/attendee-profile.service.ts`, `getProfile` calls `ensureRow`.
- Evidence: user `G` has 0 roles and 1 `attendee_profiles` row after a read-only GET.
- Impact: a read endpoint mutates data, and it creates a profile with no matching role (the role-without-profile inverse). The attendee-profile endpoints are also consumed by flows that may rely on this lazy create, so check consumers before changing.
- Proposed fix: make `getProfile` return an empty/default view without inserting, and keep creation to the explicit PUT/PATCH and activation paths. Needs approval, because it could change behaviour that frozen Phase 14–18 flows read.

### NOT_TESTED items

| ID | What | Why |
|---|---|---|
| OW3 | Cross-user vendor service mutation (`PATCH /me/vendor-services/:id` with another user’s id) | needs vendor service fixtures that were not created |
| FH3 | `activateWorkspace` rollback under a DB fault | needs fault injection |
| FH4 | Flutter client behaviour on API outage | client-side; earlier Flutter widget tests cover it, not exercised here |
| LG5 | Atomicity of role + profile inside `completeOnboarding(workspace)` | code inspection only (separate statements); needs fault injection |

---

## 7. Safety and preservation confirmations

| Check | Result |
|---|---|
| Protected Supabase project `iozdkiwcwblydsomxhxa` contacted | **No.** Guard counter of blocked Supabase connection attempts = 0; AU9 (kid/ES256 token) was rejected with no outbound call; the launcher forces `SUPABASE_URL=http://127.0.0.1:9` and an empty service-role key. |
| Authenticated request to any live system | No |
| Staging/production credentials used or invented | No |
| Existing `owanbe` DB mutated | No. Read-only session (`default_transaction_read_only=on`) for every read; before/after fingerprints **identical**. |
| Existing Docker volumes / images / other databases changed | No. Only the new `uo08_scratch` database was created, dropped and recreated (my own disposable DB). |
| Legacy records repaired | No |
| Secrets, JWTs or passwords printed or stored | No. A scan of `results.json` and `api.log` found no JWT-like strings; the test secret exists only in driver memory. |
| Branch and commit | `rv_code` @ `9118e90`; no commit, stash, reset, cherry-pick, checkout, branch switch or worktree |
| UO-01..07 changes and earlier UO-08 reports | preserved and untouched |
| API process | stopped; no listener on 8099 or 8080 |
| Local-dev provider can activate outside local scratch | No (39 jest tests; fail-closed boot) |
| `package.json` / lock | unchanged |
| Real emails, payments, migrations on staging/production | none |

Git status: the new artifacts are untracked and identifiable.

- Source/test: `services/api/src/auth/local-dev-auth.ts`, `services/api/test/local-dev-auth.spec.ts`. Modified: `auth.module.ts`, `common/guards/jwt-auth.guard.ts`.
- Investigation only (untracked): everything under `services/api/.uo08-local/` (`phase-c/` holds the launcher, driver, `results.json`, and the generator for this report), and the UO-08 docs.

## Verdict

**`UO_08_LIVE_VERIFICATION_BLOCKED`** is unchanged. Local scratch-DB verification: 48 PASS, 3 FAIL (D1, D2, D3), 4 NOT_TESTED.
