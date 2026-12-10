# UO-08 Phase O — Remaining Warnings Investigation

Investigation only. **No production code changes. No commit. No live/staging/Supabase.**

| | |
|---|---|
| **Phase O verdict** | **`UO_08_PHASE_O_INVESTIGATION_COMPLETE`** |
| **Overall UO-08 live status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Implementation** | **Not started** — approval required before any of the proposed remediations |

---

## 1. Git baseline

| Check | Result |
|---|---|
| Branch | `rv_code` |
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Reset / stash / cherry-pick / merge / rebase / switch / worktree | **Not performed** |
| Prior uncommitted G–N work | **Preserved** |
| This report | Additive untracked `docs/UO_08_PHASE_O_REMAINING_WARNINGS_INVESTIGATION_REPORT.md` |

J1–J4 remediations were not modified.

---

## 2. O1 — Public ticket lookup

### 2.1 Actual behavior

`POST /public/ticket-invitations/lookup` is `@Public()` (no JWT). Tenant comes from `X-Tenant-Id` (`catalogTenantId`). Body: optional `email` / `phone`. Service matches issued entitlements in **that tenant** on `guest_email` / `guest_phone_e164` or holder `users` contacts.

**Response includes:** entitlement `id`, **`ticketCode`**, tier name, `eventId`, title, city, venue, `startsAt`, status.

**Rate limit:** `@Throttle({ strict: { limit: 20, ttl: 60_000 } })` tracked as `tenant:IP` (`OwanbeThrottlerGuard`).

**Flutter:** `IdentityApi.lookupInvitations` posts **without** Authorization. `attendeePendingTicketInvitationsProvider` calls it with `session.email`. The hub maps results to `CustomerInvitationCard` and **drops `ticketCode`** (event title/time/venue only).

Door check-in (`EventOperationsService.checkIn`) **requires an organizer who owns the event**. A leaked `ticketCode` alone does not let a stranger check someone in.

### 2.2 Exploitability (not assumed)

| Question | Finding |
|---|---|
| Enumeration of ticket **ownership / attendance** | **Yes**, if attacker knows/guesses email or phone **and** tenant UUID. Empty vs miss is the same `items: []` (no user-existence oracle beyond tickets). |
| Discovery of ticket **existence** | **Yes** — non-empty `items` confirms issued tickets for that contact in the tenant. |
| Cross-user disclosure | **Yes, by contact**, not by user id. Knowing victim email discloses their issued guest/holder tickets in the catalog tenant. |
| Cross-tenant | **No**, unless attacker also supplies that tenant’s UUID. Wrong tenant → empty list. |
| Automated lookup | **Partially mitigated** — 20/min/IP/tenant. Distributed IPs can still probe. |
| Predictable identifiers | Contacts (email/phone) are guessable. Entitlement UUIDs and ticket codes are **not** enumerated without a matching contact. |
| Claim / IDOR of holder | **No** — claim path remains J1-fixed (`POST me/ticket-entitlements/link`). |

**Confirmed issue:** unauthenticated disclosure of **door credential `ticketCode` plus entitlement UUID** for anyone who can supply a contact + tenant header. Check-in still needs organizer auth, so this is **privacy / pass leakage**, not silent check-in.

Severity: **MEDIUM** (information disclosure). Not HIGH because holder takeover is already blocked and door write is organizer-gated.

### 2.3 Proposed secure response (not implemented)

Keep guest discovery; stop handing credentials to anonymous callers.

1. Public lookup returns **coarse event cards only** (`eventTitle`, `eventId`, `startsAt`, `eventCity`, `eventVenue`, `status`). Omit `ticketCode` and entitlement `id` (or replace id with a non-reusable opaque token that cannot check in).
2. Full codes remain on authenticated `GET` entitlements / after `link`.
3. Keep 20/min throttle; do not add CAPTCHA in this phase.
4. Flutter hub already ignores `ticketCode` — redaction is compatible with current UI.

**Do not** silently 404 all public lookup: attendee pending-invitation UX depends on it.

---

## 3. O2 — Completed onboarding draft JSON

### 3.1 Actual behavior

Phase L freezes `onboarding_step`, `profile_completion_pct`, and `activated_at` after completion unless `resetProgress: true`. **`onboarding_draft` is still COALESCE-replaced** when a JSON object (including `{}`) is sent.

Authoritative workspace identity is **not** this JSON. Organizer/vendor/attendee profile fields are written via `PUT/PATCH me/*-profile` with `assertWorkspaceRole`. Status derivation uses step / `activated_at` / roles, **not** draft contents.

### 3.2 Product use

Production Flutter onboarding **does not call** `saveOnboardingDraft`. Organizer/vendor/attendee wizards upsert **workspace profiles** then `completeOnboarding`. `saveOnboardingDraft` exists on `IdentityApi` and Phase G MockClient tests only.

No production screen reads `onboarding_draft` after complete. Post-complete draft writes cannot:

- Flip workspace to `in_progress` (step/`activated_at` frozen)
- Change display name / business name / phone on profile tables
- Grant roles

They can only mutate a scratch JSON column. If `resetProgress` is later used, that JSON would become the restart payload — so a silent post-complete overwrite could poison a future reset.

### 3.3 Proposed behavior (not implemented)

After complete, **ignore/preserve `onboarding_draft` unless `resetProgress: true`**, same CASE as step/pct. Intentional post-complete notes would then require reset or a dedicated profile API (already exists).

Severity: **LOW** (integrity of unused scratch JSON; no current privilege).

---

## 4. O3 — Flutter `resetProgress` contract

### 4.1 Actual behavior

Backend: `PATCH me/roles/:workspace/onboarding` with `resetProgress: true` (boolean, authenticated JWT, **own** `userId`/`tenantId`). Clears `activated_at` and applies supplied step/pct/draft under the same advisory lock as completion. No extra confirmation, no admin role, no idempotency key beyond SQL.

Flutter: **no** `resetProgress` field, **no** restart/start-over UI, **no** onboarding screens calling `saveOnboardingDraft`. Canonical restart does not exist in product.

Activation is `POST me/roles/activate` (grants role, starts profile). Completion is `POST auth/complete-onboarding`. Those are not resets.

### 4.2 Proposed behavior (not implemented)

**Do not add a reset button.** There is no product flow, confirmation copy, or navigation target.

If later product wants restart:

1. Confirmation dialog on the hub (“Start organizer onboarding again?”).
2. `IdentityApi.saveOnboardingDraft(..., resetProgress: true)` only from that confirmed action.
3. Treat `status: in_progress` as success; 403/lock errors as failure; duplicate reset is safe (already incomplete).

Until then: keep API for support/tests only.

Severity: **INFO** (contract unused). **No Flutter UI change requested.**

---

## 5. O4 — Flutter `metadataSync` contract

### 5.1 Actual behavior

Backend success after COMMIT includes `metadataSync: { status: 'synced' \| 'deferred' \| 'skipped', ... }` on complete/activate/signup.

Flutter:

- `completeOnboarding` is `Future<void>` — any status `< 400` succeeds; **body discarded**.
- `activateWorkspace` returns `Map<String, dynamic>` but callers only `await` it, then switch workspace / refresh identity. **`metadataSync` unread.**
- Errors: only HTTP ≥ 400 throw. Deferred sync is **2xx**, so users see **success**, not a false failure.
- Business ops are **not** retried on deferred (correct for J4).
- No pending-sync UI.

### 5.2 Proposed behavior (not implemented)

Preserve backend idempotency. Client should **not** re-call complete/activate because `deferred`.

Optional (UX only):

1. Parse `metadataSync` on complete/activate.
2. Log `deferred` / `skipped`; never throw.
3. Optional non-blocking “account sync pending” chip — **not required** for local RC.

Severity: **LOW** (missing observability, not incorrect error semantics).

---

## 6. O5 — SEC-03 draft without workspace role

### 6.1 Actual behavior

`saveOnboardingDraft` calls `ensureUser` then upserts `*_profiles` for the JWT user. **No `hasWorkspaceRole` / `assertWorkspaceRole`.**

`activateWorkspace` **grants the role first**, then inserts the profile. Production Flutter: Activation screen → `activateWorkspace` → onboarding route. Draft PATCH is unused in production UI.

`deriveWorkspaceStatus`: `in_progress` if `hasRole` **OR** step ≠ `not_started` **OR** `pct > 0`. A role-less draft with `step: 'business'` can mark that workspace **in_progress** without a `user_roles` row.

`active` still requires role **and** (`activated_at` or step `complete`). Profile PUT/PATCH still 403 without role. Drafts are `(tenant_id, user_id)` — **no cross-user association**.

Legitimate pre-role draft storage is **not** required by current Flutter. Phase G tests hit MockClient, not this 403.

### 6.2 Proposed authorization (not implemented)

Require `hasWorkspaceRole` on `saveOnboardingDraft`; else `403` / `WORKSPACE_NOT_ACTIVE` (same as `setActiveWorkspace`). Reset still only for the authenticated owner with the role.

Canonical order remains: **activate (role) → drafts/profile → complete**.

Severity: **LOW–MEDIUM** (status spoof to `in_progress`, not `active`, not cross-user).

---

## 7. O6 — Durable metadata recovery

### 7.1 Current vs alternatives

| Strategy | Crash recovery | Ordering | Cost | Fit |
|---|---|---|---|---|
| Bounded immediate retry (3) + in-process deferred (5, `unref`) | **Same process only** | Latest snapshot coalesced per user | Low | **Current** |
| Client idempotent re-invoke | Yes, if client retries complete/activate | DB snapshot at retry | Low | Already true |
| Durable DB outbox + worker | Yes | Needs design | High — new table/worker | **Not approved; not implemented** |
| Scheduled reconciliation | Yes (batch) | Snapshot PUT | Medium | Could reuse 60s `AutomationSchedulerService` **only if** a dedicated metadata job type is designed — current `automation_jobs` is marketing/automation, **wrong domain** |
| Existing Bull/Redis | None in API | — | — | Not present |

Sync is an idempotent Auth Admin **full snapshot PUT** from DB. Duplicate delivery is safe. Exhaustion is logged `METADATA_SYNC_EXHAUSTED`.

### 7.2 Recommendation

**Do not implement a new queue in this phase.** Current behavior is sufficient for local RC if clients treat 2xx as primary success (they do). Cross-process lag until next complete/activate is an accepted remaining risk.

A later **approved** option: a small `user_metadata_sync_pending` flag + scheduler sweep that calls `syncUserAppMetadataReliable` from DB — still not a generic outbox. Requires separate authorization.

Severity: **INFO** (architecture). **No code in Phase O.**

---

## 8. Remediation proposal and approval matrix

| ID | Severity | Root cause | Files (if approved) | Proposed behavior | Tests | Compatibility | Approval |
|---|---|---|---|---|---|---|---|
| **O1** | MEDIUM | Public lookup returns `ticketCode` + entitlement id | `identity.service.ts` `lookupTicketInvitations`; Flutter parser if fields become optional | Redact credentials from **public** lookup; keep event card fields | Jest: public payload omits `ticketCode`; authenticated/link still returns codes; throttle unchanged | Attendee hub already ignores `ticketCode` | **REQUESTED** |
| **O2** | LOW | Draft JSON not in completion CASE | `workspace.service.ts` `saveOnboardingDraft` | Freeze `onboarding_draft` after complete unless `resetProgress` | Extend Phase L: completed + explicit draft does not replace JSON; reset still replaces | Production Flutter unused | **REQUESTED** |
| **O3** | INFO | No product restart | None now | No reset button; keep API | None | None | **DEFER** (no UI) |
| **O4** | LOW | Client discards 2xx body | `identity_api.dart` complete/activate | Parse `metadataSync`; never throw/retry on `deferred` | Dart unit: 200 + deferred still success | Callers unchanged | **REQUESTED** (parse/log only) |
| **O5** | LOW–MEDIUM | Draft upsert without role | `workspace.service.ts` | 403 without workspace role | Jest: role-less PATCH 403; after activate, draft OK | Production activate-first; MockClient tests OK | **REQUESTED** |
| **O6** | INFO | No durable outbox | None | No new queue | Existing J4 suite | None | **REJECT for this phase** (document only) |

J1–J4 production paths must remain untouched except where the table names them.

---

## 9. What was **not** done

- No production fixes
- No Jest/tsc/Flutter/scratch verification of new code (none written)
- No staging / Supabase
- No commit

---

## 10. Final recommendation

**`UO_08_PHASE_O_INVESTIGATION_COMPLETE`**

Approve **O1, O2, O4 (parse-only), O5** for a follow-up implementation phase. **Defer O3 UI. Do not build O6 outbox** without a separate design approval.

Overall live status remains **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
