# 07 — OEFA Baseline Regression Report

**Phase:** 0  
**Purpose:** Freeze a truthful baseline before OEFA changes.  
**Date:** 2026-12-16

---

## A. Executive summary

Baseline captured from git state and prior session evidence. Full automated regression suite was **not** re-executed during Phase 0; those rows are `NOT_RUN`. No OEFA code changes were made to product binaries in this phase (docs/assets only).

---

## B. Repository baseline

| Item | Value |
|---|---|
| Branch | `feature/owanbe-event-v2` |
| HEAD | `36a2dcddea44254933f181ebb4ebd9221be488f2` |
| Remote sync | Ahead of `origin/feature/owanbe-event-v2` by 3 commits |
| Dirty tracked files | Yes (large WIP: auth UX, Quasar, staff, Control Tower, recovery) |
| Untracked | Extensive docs/infra/release artifacts + staff modules |
| Stash | None retained for OEFA |
| Destructive ops | None |

**Protection rule:** Do not reset/discard user WIP to “clean” OEFA. Use a separate worktree/branch after G0.

---

## C. Known recent staging state (contextual, not re-certified today)

| Surface | Last known | Confidence |
|---|---|---|
| Customer web `owanbe.iips.app` | Release `20261210T122837Z-rv-code-customer-web` | Medium (prior deploy logs) |
| Customer web `staging-owanbe.iips.app` | Same family, host-specific config base | Medium |
| API container image | Not rebuilt in that web deploy | Medium — possible skew |
| Password recovery unit tests | 21/21 passed (2026-12-09 session) | Historical |
| Quasar staging UAT | BLOCKED per blocker register | Documented |

---

## D. Verification matrix (Phase 0)

| Check | Result | Evidence |
|---|---|---|
| Git HEAD / dirty tree recorded | PASS | This report + `00` |
| OEFA product code unmodified | PASS | Only `docs/architecture/experience-first/**` (+ visual assets) |
| Flutter `flutter analyze` full | **NOT_RUN** | Deferred |
| Flutter test suite full | **NOT_RUN** | Deferred |
| Nest `npm test` full | **NOT_RUN** | Deferred |
| Staging public `/events` live probe | **NOT_RUN** | Deferred to G1 prep |
| Authenticated organizer/attendee smoke | **NOT_RUN** | Deferred |
| Quasar payment E2E | **BLOCKED** | External/QSR blockers |

---

## E. Regression risks when OEFA starts

1. Changing `signedOutDestination` may break tests expecting `/auth` after splash.  
2. Expanding `@Public()` without DTO allowlists risks data leaks.  
3. Guest drafts colliding with UO-08 onboarding if migration is naïve.  
4. Touching Phase 17 commerce files without freeze exception.

---

## F. Outstanding issues

- Dirty tree + ahead-3 commits complicate clean PR boundaries.  
- API/web skew on staging.  
- Quasar blockers for paid journeys.

---

## G. Formal verdict

**`PASS_WITH_CAVEATS`**

Caveats: automated regression and live staging probes are `NOT_RUN` in Phase 0; financial E2E remains `BLOCKED` independently of OEFA.

---

## H. Authorization status

| Item | Status |
|---|---|
| Phase 0 audit | Complete |
| Phase 1 implementation | **Not authorized** — awaiting G0 |
| Staging OEFA deploy | **Not authorized** |
| Production deploy | **Not authorized** |
| Quasar certification | **Incomplete / blocked** |
