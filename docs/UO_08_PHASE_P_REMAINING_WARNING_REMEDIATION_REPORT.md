# UO-08 Phase P — Remaining Warning Remediation

| | |
|---|---|
| **Phase P verdict** | **`UO_08_PHASE_P_PASS`** |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Authorized** | O1, O2, O4 (parse/log only), O5 |
| **Not implemented** | **O3** (no reset UI), **O6** (no durable outbox / queue / worker) |
| **DB mutations** | `uo08_scratch` only (cleaned up) |
| **Existing `owanbe` DB** | Untouched (fingerprints identical) |
| **Supabase / staging** | **Not contacted** |
| **Commit** | **Not created** |

---

## 1. Verified baseline

| Check | Result |
|---|---|
| Repo | `C:/Users/HorizonPay/IIPS/owambe` |
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` (verified before edit and after) |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree | **Not performed** |
| Prior uncommitted G–O work | **Preserved** |
| This report | Additive `docs/UO_08_PHASE_P_REMAINING_WARNING_REMEDIATION_REPORT.md` |

J1–J4 remediations were re-run and still pass. No outbox table, worker, or reset UI was added.

---

## 2. P1 / O1 — Public ticket lookup redaction

### Before

`POST /public/ticket-invitations/lookup` (`@Public()`, `@Throttle({ strict: { limit: 20, ttl: 60_000 } })`) returned entitlement **`id`** and **`ticketCode`**. Those values are door credentials (`EventOperationsService.checkIn` accepts `ticketCode` or `entitlementId`). Check-in still required organizer ownership, so this was credential leakage, not silent check-in.

Consumers inspected:

| Consumer | Use of credentials |
|---|---|
| Flutter `IdentityApi.lookupInvitations` | Parsed `id` + `ticketCode` |
| `attendeePendingTicketInvitationsProvider` | Used `e.id` to de-dupe vs owned entitlements; card UI used title/time/venue only |
| Authenticated `GET` entitlements / `link` | Unchanged; still return codes |
| Organizer check-in | Unchanged; still `assertOrganizerOwnsEvent` first |

### After

`IdentityService.lookupTicketInvitations` no longer **selects** `te.id` or `te.ticket_code` and does not serialize them (no aliases such as `entitlementId`). Public cards keep `tierName`, `eventId`, `eventTitle`, `eventCity`, `eventVenue`, `startsAt`, `status`.

Flutter `TicketInvitationSummary` has no `id` / `ticketCode` fields; `fromJson` ignores leaked keys if present. The attendee hub de-dupes by **`eventId`** and uses `eventId` as the card key.

Throttle, tenant header scoping, and organizer-owned check-in are unchanged.

### Files

- `services/api/src/modules/identity/identity.service.ts`
- `mobile/lib/core/api/identity_api.dart`
- `mobile/lib/portals/attendee/providers/attendee_hub_providers.dart`
- `services/api/test/uo08-phase-p-remaining-warnings.spec.ts`
- `mobile/test/core/api/identity_api_phase_p_test.dart`
- `services/api/.uo08-local/phase-p/verify-o1-o2-o5-scratch.cjs`

### Compatibility

Attendee pending-invitation cards still appear. Residual: knowing email/phone + tenant UUID still discloses **that** an issued ticket exists for an event (event metadata only). That is remaining LOW enumeration, not credential disclosure.

---

## 3. P2 / O2 — Completed draft JSON protection

### Before

Phase L froze `onboarding_step`, `profile_completion_pct`, and `activated_at` unless `resetProgress: true`. `onboarding_draft` still used `COALESCE($3::jsonb, existing)`, so a post-complete `{}` or nonempty object replaced stored JSON and could poison a later reset.

### After

`onboarding_draft` uses the same completion CASE as step/pct:

- Completed (`activated_at IS NOT NULL` OR `onboarding_step = 'complete'`): preserve stored draft.
- Incomplete: omitted/null → preserve; explicit object including `{}` → replace.
- `resetProgress: true`: apply supplied draft (and clear `activated_at` / apply step/pct).

Same `BEGIN` + `pg_advisory_xact_lock` as activate/complete.

### Files

- `services/api/src/modules/users/workspace.service.ts`
- `services/api/test/uo08-phase-l-j3-draft-integrity.spec.ts` (harness + completed omitted/null/nonempty/`{}`)
- `services/api/test/uo08-phase-d-regressions.spec.ts` (SQL regex)
- `services/api/test/uo08-phase-j-security-integrity.spec.ts` (completed `{}` now gated)

### Compatibility

Production Flutter still does not call `saveOnboardingDraft`. Incomplete backward navigation and explicit reset are unchanged.

---

## 4. P3 / O4 — Flutter `metadataSync` observability

### Before

`completeOnboarding` was `Future<void>` and discarded 2xx bodies. `activateWorkspace` returned the map but callers ignored `metadataSync`. Deferred sync is 2xx, so users were not shown a false error and business ops were not retried. Missing observability only.

### After

- `inspectMetadataSync` recognizes `synced` | `deferred` | `skipped`.
- Absent / unknown (`exhausted`, non-map) → `absent` / `unrecognized`.
- `completeOnboarding`, `activateWorkspace`, and `completeSignup` log `IdentityApi <op> metadataSync: <status>` via existing `debugPrint`.
- Logs include **only** the status name — no tokens, contacts, `lastError`, or snapshot body.
- HTTP `< 400` still succeeds; deferred **never throws** and **never retries**.
- No new UI, chip, or notification.

Backend J4 retry semantics were not changed.

### Files

- `mobile/lib/core/api/identity_api.dart`
- `mobile/test/core/api/identity_api_phase_p_test.dart`

### Compatibility

Callers of `completeOnboarding` / `activateWorkspace` are unchanged. Phase G tests still pass (they now log `metadataSync: absent` on mock 200 bodies).

---

## 5. P4 / O5 — Draft save role authorization

### Before

`saveOnboardingDraft` called `ensureUser` then upserted `*_profiles` with no workspace role check. A role-less caller could create a profile row and spoof `in_progress`. Drafts could not attach to another user (JWT `userId` only). Production Flutter activates first, so this was API-only.

### After

`assertWorkspaceRole` runs **before** `ensureUser` and before any transaction:

| Workspace | Missing role |
|---|---|
| client | `403 ATTENDEE_WORKSPACE_REQUIRED` |
| organizer | `403 ORGANIZER_WORKSPACE_REQUIRED` |
| vendor | `403 VENDOR_WORKSPACE_REQUIRED` (`vendor_pending` is allowed) |

Unauthorized: zero writes (no `users` INSERT, no profile INSERT, no role grant, no `pool.connect`). Authorized: existing draft/progress behavior. `activateWorkspace` is **not** gated (it is the path that grants the role).

### Files

- `services/api/src/modules/users/workspace.service.ts`
- `services/api/test/uo08-phase-p-remaining-warnings.spec.ts`

### Compatibility

Canonical order remains activate → drafts/profile → complete. Phase G MockClient tests do not hit this 403.

---

## 6. Explicit non-implementation

| ID | Status |
|---|---|
| **O3** | **Not implemented.** No reset button, confirmation dialog, or Flutter `resetProgress` field. Backend reset API remains for support/tests. |
| **O6** | **Not implemented.** No durable outbox, `user_metadata_sync_pending` table, new worker, or scheduler job. `syncUserAppMetadataReliable` still documents “no durable outbox is introduced”. |

---

## 7. Regression evidence

| Gate | Phase N | Phase P |
|---|---|---|
| Backend Jest | 35 suites / 373 tests | **36 suites / 397 tests, 0 failed** |
| `uo08-phase-p-remaining-warnings.spec.ts` | n/a | **20 passed** |
| J1/J2 `uo08-phase-k-…` | PASS | **PASS** |
| J3 `uo08-phase-l-…` | PASS | **PASS** (plus completed-draft freeze cases) |
| J4 `uo08-phase-m-…` | PASS | **PASS** |
| LG5 / D / F / J / universal-profile | PASS | **PASS** |
| `npx tsc --noEmit` | 0 | **0** |
| `npx tsc -p tsconfig.build.json` | 0 | **0** |
| Flutter `flutter test --no-pub` | 300 passed | **309 passed, 0 failed** |
| Flutter `flutter analyze --no-pub` | 0 errors, 112 warnings, 327 infos (**439**) | **0 errors, 112 warnings, 327 infos (439)** |
| Scratch K / L / M | PASS | **PASS** |
| Scratch P (`verify-o1-o2-o5-scratch.cjs`) | n/a | **PASS** |

Phase P Flutter tests cover: lookup without credentials; `inspectMetadataSync` for synced/deferred/skipped/absent/unknown; complete/activate 200 deferred with **one** HTTP call; 400 still fails.

Scratch P: lookup redacted (`ticketCode` / entitlement id absent from payload); nonmatching empty; cross-tenant empty; completed `{ poison: true }` left `{ keep: true }`; reset replaced draft; role-less vendor draft 403 `VENDOR_WORKSPACE_REQUIRED` with 0 profile/role rows.

---

## 8. Database and Git preservation

| Check | Result |
|---|---|
| `owanbe` users | **10** before and after |
| `owanbe` ticket_entitlements | **9** |
| tables md5 | `e26b3b48163d98855277313fd6d1e70d` |
| Content fingerprints | `fp_users=2e16d327…` identical before/after scratch |
| `uo08_scratch` | Temporary rows deleted (`scratch_cleaned`) |
| Protected Supabase `iozdkiwcwblydsomxhxa` | **Not contacted** |
| Guard `services/api/.uo08-local/phase-f/blocked-count.txt` | **0** |
| Secrets | Not printed |
| HEAD | Unchanged `3c40da3…` |
| Commit | **Not created** |
| Reports G–O | Preserved |

---

## 9. Remaining warnings

1. Live / staging still unverified — overall status **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
2. **O3** — no product restart UI (deferred by authorization).
3. **O6** — no durable metadata outbox; cross-process lag until idempotent re-invoke remains accepted.
4. Public lookup can still confirm **event attendance** given email/phone + tenant UUID (no door credential).
5. Analyzer baseline **439** (0 errors) — unchanged from Phase G.
6. `extractTenantId` is still not UUID-validated (pre-existing).

---

## 10. Final verdict

**`UO_08_PHASE_P_PASS`**

Approved remediations O1, O2, O4 (observability only), and O5 are implemented, tested, and compatible with J1–J4. O3 and O6 were not implemented.

Overall UO-08 status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**. No staging or live verification was performed.
