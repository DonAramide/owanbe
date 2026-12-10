# UO-08 Phase U — Final Evidence Closure and Release-Handoff Reconciliation

Dated **2026-12-08**. Focused HTTP evidence + documentation only. **No production-code change. No commit. No staging/Supabase/live access.**

| | |
|---|---|
| **Phase U verdict** | **`UO_08_PHASE_U_PASS_WITH_WARNINGS`** |
| **Local handoff** | **Ready with warnings** (R1-A/R2 implemented; HTTP 401 evidence added; index reconciled) |
| **Live / staging** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |

---

## 1. Git baseline

| Check | Result |
|---|---|
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree | **Not performed** |
| Production source | **Unchanged** |
| Phase R report | **Preserved** (historical; not rewritten) |
| Reports G–T | **Preserved** |

---

## 2. Exact files changed

| File | Change |
|---|---|
| `services/api/test/uo08-phase-u-lookup-http-auth.spec.ts` | **Added** — JwtAuthGuard + real lookup handler metadata + IdentityController/Service pipeline |
| `docs/UO_08_RELEASE_HANDOFF_INDEX.md` | Reconciled chronology, current contract, T/U links, superseded R lookup text |
| `docs/UO_08_PHASE_U_FINAL_EVIDENCE_CLOSURE_REPORT.md` | This report |

No controller, service, guard, Flutter, env, or migration edits.

---

## 3. U1 — HTTP authentication evidence

Existing suite has **no** `Test.createTestingModule` / listening Nest server (`@nestjs/testing` is not a dependency). Convention is Jest + real `JwtAuthGuard` + `Reflector` + `ExecutionContext` (see `local-dev-auth.spec.ts`).

Phase U uses that stack against the **actual** `IdentityController.lookupInvitations` handler (so `@Public()` metadata is read from the real route) and the **actual** global `JwtAuthGuard` class.

| Requirement | Evidence |
|---|---|
| `POST /public/ticket-invitations/lookup` without Authorization → **401** | Guard `canActivate` on lookup handler + `POST` URL, no `Authorization`, `X-Tenant-Id` present → `UnauthorizedException` `{ code: 'AUTH_REQUIRED' }`, status 401 |
| Lookup service not invoked | `jest.spyOn(svc, 'lookupTicketInvitations')` not called |
| No entitlement / ticket SQL | Mock `pool.query` not called; captured log empty |
| Authenticated request still reaches lookup | `IdentityController.lookupInvitations(jwtUser, {})` returns redacted cards; entitlement SELECT uses JWT tenant + userId |
| Contact mismatch remains 403 | Body `victim@example.test` → `ForbiddenException` `ENTITLEMENT_CONTACT_MISMATCH`; only `users` contact SELECT, no `ticket_entitlements` SQL |
| Global auth not weakened | `app.module.ts` still `{ provide: APP_GUARD, useClass: JwtAuthGuard }`; Reflector `IS_PUBLIC_KEY` on lookup handler is `undefined`; local-dev provider **disabled** in the 401 case |

This is not a listening HTTP port. It is the same guard the HTTP pipeline runs, bound to the real lookup method metadata. No new authentication mechanism.

---

## 4. U2 — Documentation reconciliation

`docs/UO_08_RELEASE_HANDOFF_INDEX.md` now states:

- **R** = historical investigation (R1/R2 open in that snapshot).
- **S** = approved R1-A and R2 implementation.
- **T** = independent verification; **spot-check 57 tests**; full Phase S suites **not** rerun.
- **U** = HTTP 401 evidence + this index update.

Current contract (JWT lookup, trusted `users` contacts, body cannot override, redaction, UUID tenant → `401 INVALID_TOKEN`, same path for service identities) is in the index. Phase R is linked as historical only.

Known warnings and staging prerequisites are preserved. Index does **not** claim staging verification.

---

## 5. Tests executed vs not executed

**Executed this phase**

| Suite | Result |
|---|---|
| `uo08-phase-u-lookup-http-auth.spec.ts` | PASS (5 tests) |
| `uo08-phase-s-r1-r2-security-remediation.spec.ts` | PASS (lookup auth + tenant UUID) |
| `uo08-phase-p-remaining-warnings.spec.ts` | PASS (O1 redaction / O2 / O5) |
| Combined | **3 suites / 43 tests**, exit 0 |
| `tsc --noEmit` | **exit 0** |

**Not executed**

- Full backend Jest (Phase S: 37/418; would be 38 suites with U)
- `tsc -p tsconfig.build.json` (no production compile change)
- Flutter tests / analyzer
- Scratch S/P/K/L/M
- `owanbe` fingerprint reread
- Staging / Supabase / live HTTP

Phase T’s **57-test spot-check** is recorded in the index and is **not** claimed as a Phase U rerun of that exact set (U ran U+S+P = 43, which includes S and P but not K).

---

## 6. Outstanding warnings

Same as Phase T, minus the HTTP-401 coverage gap:

1. Live/staging identity still missing → **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
2. Hub empty-on-401/403 conceals session expiry (security: no false attendance).
3. Authenticated lookup has no `events.status = published` filter.
4. Path still named `public/`.
5. Duplicate UUID regex.
6. O3 / O6 / analyzer 439 / uncommitted K–U tree.

No production defect was found. No additional security change was made.

---

## 7. Staging access gate

Not accessed. Prerequisites from Phase H/T remain incomplete (no distinct staging Supabase ref, no out-of-band API URL/anon key, no approved `invify3@gmail.com` sign-in method, no read-only authorization). Live mutations remain unauthorized.

Protected project `iozdkiwcwblydsomxhxa` was **not contacted**. Credentials were not printed.

---

## 8. Verdict

**`UO_08_PHASE_U_PASS_WITH_WARNINGS`**

Local handoff is ready with the remaining product/staging warnings above. Live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
