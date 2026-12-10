# UO-08 Phase L — J3 Onboarding Draft Progress Integrity Remediation

| | |
|---|---|
| **Phase L Verdict** | **`UO_08_PHASE_L_PASS`** |
| **Overall UO-08 Live Status** | **`UO_08_LIVE_VERIFICATION_BLOCKED`** (unchanged) |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Scope** | J3 only (`saveOnboardingDraft` progress integrity) |
| **J1 / J2** | Preserved (Phase K remediations untouched this phase) |
| **J4** | Unchanged |
| **DB mutations** | `uo08_scratch` only (cleaned up) |
| **Existing `owanbe` DB** | Untouched |
| **Commit** | **Not created** |

---

## 1. Git baseline and preservation

| Check | Result |
|---|---|
| HEAD | `3c40da313251787aa47b15aac9516119208d9195` |
| Branch | `rv_code` |
| Reset / stash / cherry-pick / merge / rebase / switch | **Not performed** |
| Prior Phase G–K uncommitted work | **Preserved** |

Working tree includes prior Phase G polish, Phase K J1/J2 source + tests/reports, plus Phase L additions (this report, J3 remediation, Phase L tests).

---

## 2. Root cause

`WorkspaceService.saveOnboardingDraft` used:

```sql
onboarding_step = COALESCE($4, existing)
profile_completion_pct = COALESCE($5, existing)
```

SQL `COALESCE` treats any provided value (including earlier step names and `0`) as authoritative. After `completeOnboarding` set `onboarding_step = 'complete'`, `profile_completion_pct = 100`, and `activated_at`, a delayed/stale/concurrent `PATCH /me/roles/:workspace/onboarding` with `step=personal` and/or `completionPct=0` silently overwrote completed progress.

Draft omit preservation already worked (`NULL` → keep stored draft). There was **no** post-completion guard and **no** advisory lock on draft saves (completion/activation already used `lockUserWorkspaceWrites`).

---

## 3. L1 — Intended semantics (established)

### 3.1 What is durable completion?

Workspace completion is **server-side durable state**, not inferred from percentage alone:

| Signal | Role |
|---|---|
| `*_profiles.activated_at` | Set by `completeOnboarding` / mark-complete; primary durable activation |
| `*_profiles.onboarding_step = 'complete'` | Durable completion marker |
| `profile_completion_pct` | Progress hint; **not** sole authority |
| `users.onboarding_complete` | Universal profile flag; **independent** of workspace completion (`deriveWorkspaceStatus`) |

`deriveWorkspaceStatus` treats a workspace as `active` when `activatedAt || onboardingStep === 'complete'`.

### 3.2 Callers and flows

| Flow | Path | Behavior |
|---|---|---|
| Draft save | Flutter `IdentityApi.saveOnboardingDraft` → `PATCH me/roles/:workspace/onboarding` | Optional `draft` / `step` / `completionPct` |
| Completion | `POST auth/complete-onboarding` | Sets step=`complete`, pct=100, `activated_at` under advisory lock |
| Activation start | `POST me/roles/activate` | Role + profile start; draft preserve via `draftParam` |
| Explicit restart API (pre-Phase L) | **None** found | Product had no dedicated reset endpoint |

Flutter production onboarding screens call `completeOnboarding` at the end; they do not continuously patch drafts after completion in the inspected screens. Stale in-flight draft patches remain the integrity risk.

### 3.3 Intended behavior matrix

| Scenario | Intended behavior |
|---|---|
| Ordinary draft edits (incomplete) | Update draft/step/pct as supplied |
| Backward navigation before completion | **Allowed** (step/pct may decrease) |
| Delayed older request after completion | **Must not** regress step/pct/activated_at; request may still update draft JSON |
| Concurrent draft vs completion | Serialize with same per-user advisory lock; completed state wins over regressive draft |
| Explicit restart/reset | **Only** when `resetProgress: true` — clears `activated_at`, applies step/pct |
| Completed onboarding (no reset) | Preserve `onboarding_step`, `profile_completion_pct`, `activated_at` |
| Omitted draft | Preserve stored `onboarding_draft` |
| Null draft | Preserve stored `onboarding_draft` (treated like omit) |
| Empty draft `{}` | Replace stored draft |

---

## 4. L2 — Remediation (exact code changes)

### 4.1 Files changed

| File | Change |
|---|---|
| `services/api/src/modules/users/workspace.service.ts` | Completion-preserving SQL CASE; advisory lock transaction; `resetProgress` |
| `services/api/src/modules/users/dto/workspace.dto.ts` | Optional `resetProgress: boolean`; tighten `completionPct` validators |
| `services/api/src/modules/users/workspace.controller.ts` | Pass `dto.resetProgress === true` |
| `services/api/test/uo08-phase-l-j3-draft-integrity.spec.ts` | **New** Phase L regressions (10+ cases) |
| `services/api/test/uo08-phase-j-security-integrity.spec.ts` | J3 block updated to remediated assertions |
| `services/api/test/uo08-phase-d-regressions.spec.ts` | D2b mock supports `pool.connect()` |

**Not modified:** J1/J2 identity/JWT remediations, J4 `auth-signup` metadata sync order, Flutter app code.

### 4.2 Concurrency strategy

Reused existing architecture — **no new persistence model**:

1. `BEGIN`
2. `lockUserWorkspaceWrites` → `pg_advisory_xact_lock(hashtext('owanbe:workspace:' || userId))` (same key as activate / completeOnboarding)
3. Upsert with completion CASE guards
4. `COMMIT`

This serializes draft saves against completion and other draft writers without introducing version columns.

### 4.3 SQL guard (vendor/organizer pattern)

On conflict update:

- If `resetProgress` → apply COALESCE step/pct; set `activated_at = NULL`
- Else if `activated_at IS NOT NULL OR onboarding_step = 'complete'` → **keep** existing step/pct/`activated_at`
- Else → COALESCE step/pct (backward nav allowed)

Draft column unchanged: `COALESCE($3::jsonb, existing)`.

Attendee profiles use the same step/`activated_at` guard (no pct column).

---

## 5. L3 / L4 — Regression evidence

### 5.1 Unit / contract

| Suite | Result |
|---|---|
| `uo08-phase-l-j3-draft-integrity.spec.ts` | **PASS** (cases 1–10 + step-only complete guard) |
| Updated Phase J3 block | **PASS** |
| Phase D D2b draft omit/replace | **PASS** |
| LG5 atomic onboarding | **PASS** |
| Phase K J1/J2 suite | **PASS** (preservation) |
| Full backend Jest | **PASS** — **34** suites, **359** tests |
| `npx tsc --noEmit` | **exit 0** |
| `npx tsc -p tsconfig.build.json` | **exit 0** |

Covered: completed+lower step, completed+0%, backward nav, explicit reset, stale delayed, concurrent lock usage, omitted/null/empty draft, post-complete draft-only, completion-via-step-without-activated_at.

### 5.2 Scratch PostgreSQL (`uo08_scratch`)

Script: `services/api/.uo08-local/phase-l/verify-j3-draft-integrity-scratch.cjs` (real `WorkspaceService` from `dist/`).

| Check | Result |
|---|---|
| Completed + lower step | **PASS** (step stays `complete`, status `active`) |
| Completed + zero pct | **PASS** |
| Omitted draft preserves | **PASS** |
| Explicit `resetProgress` | **PASS** (`activated_at` null, step `personal`, status `in_progress`) |
| Backward nav before complete | **PASS** |
| Scratch cleanup | **PASS** |
| `owanbe` fingerprint unchanged | **PASS** (`users=10`, tables md5 `e26b3b48163d98855277313fd6d1e70d`) |

---

## 6. J1/J2 preservation evidence

| Artifact | Status |
|---|---|
| `identity.service.ts` link ownership | Unchanged this phase (still Phase K trusted-contact logic) |
| `supabase-jwt.strategy.ts` fail-closed tenant | Unchanged this phase |
| `uo08-phase-k-j1-j2-security-remediation.spec.ts` | **PASS** in relevant + full Jest runs |
| Phase K report | Not overwritten |

---

## 7. Compatibility impact

| Client behavior | Impact |
|---|---|
| Incomplete wizard save/back | Unchanged |
| Post-complete stale step/pct | No longer regresses (silent preserve) — intentional |
| Post-complete draft JSON update | Still allowed |
| Explicit restart | Requires new optional body flag `resetProgress: true` (Flutter does not send it yet; no silent reset) |
| Completion via `auth/complete-onboarding` | Unchanged |

---

## 8. Remaining risks

1. **J4** — Post-commit Supabase metadata sync still cannot roll back DB success (out of scope).
2. **Flutter reset UX** — No mobile caller yet for `resetProgress`; intentional restart from the app needs a product UI if required.
3. **Draft JSON after complete** — Still writable; only step/pct/`activated_at` are protected. If draft mutation after complete must also be frozen, that would be a follow-up product rule.
4. **Live / staging** — Still blocked; overall status remains `UO_08_LIVE_VERIFICATION_BLOCKED`.

---

## 9. Final verdict

**`UO_08_PHASE_L_PASS`**

J3 completed-onboarding regression via `saveOnboardingDraft` is remediated with completion-preserving SQL, explicit `resetProgress`, advisory-lock concurrency aligned to existing workspace writes, and unit + full Jest + `uo08_scratch` evidence. J1/J2 preserved. J4 untouched. No commit. Live status unchanged: **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
