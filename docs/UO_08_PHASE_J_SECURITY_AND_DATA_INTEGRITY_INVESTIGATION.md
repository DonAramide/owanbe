# UO-08 Phase J — Security and Data Integrity Investigation

**Investigation-only. No production fixes applied. No staging/Supabase/live access.**

| | |
|---|---|
| **Phase J Verdict** | **`UO_08_PHASE_J_INVESTIGATION_COMPLETE`** |
| **Overall UO-08 Live Status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged) |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Evidence suite** | `services/api/test/uo08-phase-j-security-integrity.spec.ts` (**19 passed**) |
| **TypeScript** | `npx tsc --noEmit` **exit 0** |
| **DB mutations** | `uo08_scratch` only (cleaned up) |
| **Existing `owanbe` DB** | Untouched (fingerprints identical; `count_users=10`) |
| **Protected Supabase guard** | `0` |

---

## 1. Verified Git Baseline

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Stash | empty |
| Staged | none |
| Pre-existing worktree | `.kilo/worktrees/silken-kilogram` @ `70129b4` (untouched) |

Preserved working tree (not cleaned/amended):

- `M mobile/lib/core/api/identity_api.dart`
- `M mobile/test/features/workspace_integration_phase_g_test.dart`
- `?? docs/UO_08_PHASE_G_FLUTTER_INTEGRATION_VERIFICATION_REPORT.md`
- `?? docs/UO_08_PHASE_H_STAGING_ACCESS_AND_LIVE_VERIFICATION_REPORT.md`
- `?? docs/UO_08_PHASE_I_FINAL_LOCAL_RELEASE_CANDIDATE_AUDIT.md`
- `?? docs/UO_08_PHASE_J_SECURITY_AND_DATA_INTEGRITY_INVESTIGATION.md` (this report)
- `?? services/api/test/uo08-phase-j-security-integrity.spec.ts` (investigation evidence only)

Phase G/H/I reports were **not** overwritten. Discrepancies vs expected baseline: **none**.

---

## 2. J1 — Ticket Entitlement Ownership (HIGH)

### 2.1 Lifecycle (authoritative ownership model)

| Stage | Path | Ownership source |
|---|---|---|
| Purchase / paid issuance | `ticket-capture.service.ts` / `ticket-orders.service.ts` insert entitlements with `holder_user_id = buyer` | Authenticated buyer user id |
| Invitation issuance | `invite-entitlement.ts` inserts with `holder_user_id` (may be null-capable schema) | Invitation/guest flow metadata |
| Guest pre-account columns | Migration `infra/db/028_identity_v101.sql` adds nullable `holder_user_id`, `guest_email`, `guest_phone_e164`, `linked_at` | Guest contact fields intended as **pre-link** claim keys |
| Public discovery | `POST public/ticket-invitations/lookup` → `IdentityService.lookupTicketInvitations` | Email/phone discovery (throttled, public) |
| Claim / link | `POST me/ticket-entitlements/link` → `IdentityController.linkEntitlements` → `IdentityService.linkTicketEntitlements` | **Intended:** authenticated user binds guest rows to self |
| Post-link authorization | Commerce / ops paths read `holder_user_id` | Linked user id |

**Authoritative ownership after claim:** `ticket_entitlements.holder_user_id`.  
**Pre-claim locator keys:** `guest_email` / `guest_phone_e164` (not proof of identity by themselves).

### 2.2 Root cause

In `IdentityService.linkTicketEntitlements`:

```ts
const matchEmail = normEmail ?? user?.email?.toLowerCase() ?? null;
const matchPhone = normPhone ?? user?.phone_e164 ?? null;
```

Body-supplied `email`/`phone` **override** the authenticated user’s contacts. The UPDATE then matches:

```sql
($3::text IS NOT NULL AND lower(te.guest_email) = $3)
OR ($4::text IS NOT NULL AND te.guest_phone_e164 = $4)
OR ( ... EXISTS users u WHERE u.id = $2 AND contacts match te.guest_* ... )
```

The **first two OR arms** do not require `te.guest_*` to equal the authenticated `users` row. Therefore any authenticated tenant member who knows/guesses a guest contact can set `holder_user_id` to themselves and clear guest contacts.

Controller path: `identity.controller.ts` `POST me/ticket-entitlements/link` passes `dto.email` / `dto.phone` with no equality check.

Flutter callers currently pass session/Google email (`auth_notifier.dart`, `identity_repository.dart`), but the **API contract remains unsafe**.

### 2.3 Reproduction evidence

**Unit (authoritative for Phase J):** `uo08-phase-j-security-integrity.spec.ts` J1 cases — **7/7 PASS**, including:

- Attacker body email `victim@example.test` becomes UPDATE `$3` while attacker user email is `attacker@example.test`.
- Attacker body phone similarly drives `$4`.
- Tenant/status/null-holder safeguards confirmed present on the same UPDATE.

**Scratch PG:** Attempted real claim seed; `uo08_scratch` had **no** `ticket_orders`/`ticket_order_lines` rows, so end-to-end PG IDOR insert was **SKIPPED**. Unit SQL-parameter evidence remains conclusive for the defect.

### 2.4 Impact

- **Security:** Cross-user ticket claim / guest entitlement hijack within a tenant.
- **Data integrity:** Victim guest contacts cleared (`guest_email`/`guest_phone_e164` set NULL); `holder_user_id` reassigned.
- **Amplifiers:** Public lookup returns invitation metadata including `ticketCode` (throttled).

### 2.5 Existing safeguards

- Requires authentication (not public).
- Scoped by `tenant_id`.
- Only `status = 'issued'`.
- Only `holder_user_id IS NULL OR holder_user_id = caller`.
- Third OR arm is identity-bound (insufficient because first two arms bypass it).
- Flutter happy path uses session email (does not eliminate API abuse).

### 2.6 Proposed remediation (NOT applied)

1. Ignore request body email/phone for linking **or** require exact match to authenticated `users.email` / `users.phone_e164`.
2. Prefer server-side contacts only (`matchEmail = user.email`, `matchPhone = user.phone_e164`).
3. Return `403` on mismatch if body is accepted for UX confirmation.
4. Consider removing public lookup’s sensitive fields if product allows.

### 2.7 Regression tests required after fix

- Matching self email/phone → link succeeds.
- Non-matching email/phone → rejected, zero rows updated.
- Email-only / phone-only authenticated identity.
- Missing contacts → no link.
- Duplicate / replay claims → idempotent self-link, no cross-user steal.
- Concurrent claims → single winner; loser gets 0.
- Cross-tenant entitlement id → no update.

### 2.8 Change risk & approval

| Item | Value |
|---|---|
| Risk of changing behavior | **Medium** — breaks clients that intentionally pass alternate contacts |
| Explicit approval needed | **Yes** — product + security approval before API contract change |
| Fix authorized in Phase J | **No** |

---

## 3. J2 — JWT Tenant Isolation / `X-Tenant-Id` Fallback

### 3.1 Trace

1. `SupabaseJwtStrategy.validate` (`supabase-jwt.strategy.ts`):
   - `tenantId = extractTenantId(payload, JWT_TENANT_CLAIM_PATH)`.
   - If missing → accept `X-Tenant-Id` when UUID-shaped.
   - If still missing → `401 INVALID_TOKEN`.
2. `TenantHeaderGuard`:
   - If `req.user` present: header must match `user.tenantId` or be omitted; sets `req.tenantId = jwtTenant`.
   - Anonymous: header becomes `catalogTenantId` only.
3. Downstream repositories typically use `user.tenantId` / `req.tenantId` for scoping.

### 3.2 Root cause

When JWT lacks `app_metadata.tenant_id`, the strategy trusts a client-controlled header as authenticated tenant identity **before** the guard runs. The guard then treats that header-derived `user.tenantId` as authoritative and will even reject a *different* header as “spoof,” which creates a false sense of safety.

### 3.3 Reproduction evidence

`uo08-phase-j-security-integrity.spec.ts` J2 — **6/6 PASS**:

- Missing claim + valid UUID header → `user.tenantId = header` (**CONFIRMED**).
- Claim present + conflicting header → strategy keeps JWT tenant (**CONFIRMED**).
- Missing claim + missing/invalid header → `UnauthorizedException` (**CONFIRMED**).

Existing `tenant-header.guard.spec.ts` — spoof rejection assumes JWT tenant already set (4/4 PASS). That safeguard does **not** prevent header bootstrap when claim is absent.

### 3.4 Impact

- **Security:** If any real tokens omit tenant claims, attacker-chosen tenant UUID becomes authorization tenant for `ensureUser`, workspace activation, and tenant-scoped writes.
- Severity remains **MEDIUM** (High only if production JWTs commonly lack tenant claims).

### 3.5 Existing safeguards

- Fail closed when both claim and header absent.
- Non-UUID headers rejected at strategy fallback.
- Guard rejects header≠JWT once JWT tenant is set.
- Intended metadata sync stamps `tenant_id` into Supabase `app_metadata`.

### 3.6 Proposed remediation (NOT applied)

Fail closed on missing JWT tenant claim. Never accept `X-Tenant-Id` as authenticated tenant identity. Keep header only for anonymous catalog scoping.

### 3.7 Regression tests required after fix

- Valid claim.
- Missing claim → 401 even with header.
- Conflicting header with valid claim → guard still rejects.
- Forged header alone cannot authenticate tenant.
- Invalid token still 401.

### 3.8 Change risk & approval

| Item | Value |
|---|---|
| Risk | **Medium/High** — may break clients relying on header-only tenant bootstrap |
| Explicit approval needed | **Yes** |
| Fix authorized in Phase J | **No** |

---

## 4. J3 — Onboarding Draft Progress Integrity

### 4.1 Intended semantics (as implemented)

`WorkspaceService.saveOnboardingDraft`:

- Omitted `draft` → SQL `NULL` → `COALESCE($3, existing)` **preserves** stored draft.
- Explicit `draft` (including `{}`) **replaces** stored draft.
- `step` / `completionPct` use `COALESCE($n, existing)`:
  - omitted → preserve;
  - provided (including `0` or earlier step names) → overwrite.

No advisory lock / transaction around draft saves. No monotonicity enforcement. No “finalized” guard after `onboarding_step = 'complete'`.

### 4.2 Root cause of regression risk

After completion, a delayed/concurrent `PATCH /me/roles/:workspace/onboarding` with `step=personal` and/or `completionPct=0` overwrites completed progress because SQL `COALESCE` treats provided values as authoritative.

Backward navigation / intentional restart is **not documented** as a supported product rule, but the API currently permits it.

### 4.3 Reproduction evidence

**Unit:** J3 cases in Phase J suite — **5/5 PASS** (step regression, pct `0` overwrite, draft omit preserve, `{}` replace, unlocked `pool.query`).

**Scratch PG:** `[J3-PG PASS]` on `uo08_scratch`:

- Completed vendor workspace via `completeOnboarding`.
- `saveOnboardingDraft(undefined, 'personal', 0)` → `onboarding_step=personal`, `profile_completion_pct=0`.
- Cleanup deleted Phase J users/rows afterward.

### 4.4 Impact

- **Data integrity:** Completed workspace can appear `in_progress` again in status derivation.
- **Concurrency:** Unlocked writes can race with completion (last writer wins).
- **Not necessarily a security exploit** unless combined with other bugs; primarily consistency/UX integrity.

### 4.5 Existing safeguards

- Draft omit preservation works as designed (Phase G/D2b).
- Activation draft path uses `draftParam` NULL preservation.
- Completion path itself is locked/transactional (LG5).

### 4.6 Proposed remediation options (NOT applied; needs product decision)

1. **If backward navigation is unsupported after complete:** reject draft saves when current step is `complete` (or ignore step/pct after complete).
2. **If intentional reset is supported:** require explicit `reset=true` / dedicated restart endpoint.
3. **If monotonic progress desired:** only accept step/pct that do not regress (define step order).
4. Optionally take the same per-user advisory lock for draft saves.

### 4.7 Regression tests required after fix

- Lower step after higher / after complete.
- Lower pct after higher.
- Delayed older request.
- Concurrent draft vs complete.
- Explicit reset path (if approved).
- Omitted/null/empty draft semantics unchanged unless product changes them.

### 4.8 Change risk & approval

| Item | Value |
|---|---|
| Risk | **Medium** — may break legitimate draft revisits if product allows them |
| Explicit approval needed | **Yes** — product must confirm whether post-complete regression is allowed |
| Fix authorized in Phase J | **No** |

---

## 5. J4 — Post-Commit Supabase Metadata Synchronization

### 5.1 Trace

`AuthSignupService.completeOnboarding` (and similarly `WorkspaceService.activateWorkspace`):

1. Pre-txn `ensureUser` (separate commit).
2. `BEGIN` → advisory lock → workspace writes → `COMMIT`.
3. **Then** `rolesService.invalidate` → reload → `supabaseAdmin.syncUserAppMetadata`.

Documented in service comments: external side effects are intentionally post-commit so outbound HTTP cannot hold DB locks or advance external state ahead of a rolled-back txn.

### 5.2 Observed behavior

If sync throws after COMMIT:

- API returns error to client.
- DB workspace role/business/profile remain committed and consistent.
- Retry of `completeOnboarding` is DB-idempotent and can complete sync on second attempt.

### 5.3 Reproduction evidence

Existing LG5 test re-run in Phase J:

`lg5-atomic-workspace-onboarding.spec.ts`  
`"if Supabase app_metadata sync fails AFTER commit, DB remains consistent (not partial) and retry succeeds idempotently"` → **PASS**.

Phase J suite also documents COMMIT-before-sync ordering.

### 5.4 Impact

- Clients may see failure despite successful DB completion (**yes**).
- JWT/`app_metadata` can lag until retry/reconcile.
- Not a partial PostgreSQL state defect.
- No automatic background reconciler / alerting beyond thrown API error.

### 5.5 Existing safeguards

- Sync never runs before COMMIT.
- In-txn failures roll back fully.
- Retry is idempotent for DB rows (LG5).
- Local/scratch environments can stub/skip Supabase admin when unset.

### 5.6 Proposed remediation options (NOT applied)

1. Return **207/200 with warning** after DB success + sync failure (contract change).
2. Enqueue async retry/outbox (requires design approval; do not add queue casually).
3. Keep current fail-after-commit but improve client retry UX + ops metrics.
4. Do **not** move sync inside DB transaction (would worsen lock/latency/rollback coupling).

### 5.7 Regression tests required after any change

- Sync fail after commit → DB consistent.
- Retry succeeds without duplicates.
- Process restart mid-retry still safe.
- No duplicate external side effects beyond idempotent metadata write.

### 5.8 Change risk & approval

| Item | Value |
|---|---|
| Risk | **Medium** if response contract changes; **High** if txn boundaries move |
| Explicit approval needed | **Yes** for contract or queue changes |
| Fix authorized in Phase J | **No** |

---

## 6. Required Tests / Checks Executed

| Command | Result |
|---|---|
| `npx jest --runInBand test/uo08-phase-j-security-integrity.spec.ts` | **19 passed** |
| `npx tsc --noEmit` | **exit 0** |
| `npx jest --runInBand test/lg5-atomic-workspace-onboarding.spec.ts -t "if Supabase app_metadata sync fails AFTER commit"` | **1 passed** |
| `npx jest --runInBand test/tenant-header.guard.spec.ts` | **4 passed** |
| `uo08_scratch` J3 regression script | **PASS** |
| `uo08_scratch` J1 end-to-end claim seed | **SKIP** (no ticket orders in scratch) |
| `node .uo08-local/phase-f/fp.cjs` | matches Phase F baseline; `count_users=10` |
| Supabase guard counter | `0` |

No existing assertions were weakened. No production code fixed.

---

## 7. Cross-Finding Summary Table

| ID | Severity | Confirmed? | Primary evidence | Fix approved? |
|---|---|---|---|---|
| J1 Ticket claim IDOR | **HIGH** | **Yes** | Phase J unit suite (SQL param override) | **No** |
| J2 Header tenant bootstrap | **MEDIUM** | **Yes** | Strategy `validate` unit cases + guard contrast | **No** |
| J3 Draft step/pct regression | **MEDIUM** | **Yes** | Unit + `uo08_scratch` PG | **No** |
| J4 Post-commit sync error | **MEDIUM** | **Yes** (by design) | LG5 harness re-run | **No** |

---

## 8. Explicit Approvals Required Before Remediation

1. **J1:** Approve binding ticket-link contacts exclusively to authenticated user identity (breaking change for alternate-body clients).
2. **J2:** Approve fail-closed JWT tenant claim requirement (breaking for header-only tenant bootstrap).
3. **J3:** Product decision — is post-complete step/pct regression allowed, forbidden, or only via explicit reset?
4. **J4:** Product/ops decision — keep hard failure after DB success, soften response contract, or add approved async reconciliation (no unapproved queue).

---

## 9. Final Verdict

**`UO_08_PHASE_J_INVESTIGATION_COMPLETE`**

All four Phase I residuals were investigated with reproducible local evidence. No fixes were applied. No staging/Supabase/live access occurred. Overall UO-08 live status remains:

**`UO_08_LIVE_VERIFICATION_BLOCKED`**
