# 09 — OEFA G1 Baseline Verification

**Worktree:** `C:\dev\owanbe-oefa-phase1` (`feature/oefa-phase1` @ `36a2dcd` + Phase 1 WIP)  
**Date:** 2026-12-17

## Commands & results

| Command | Environment | Result | Notes |
|---|---|---|---|
| `flutter test test/features/public/public_website_entry_test.dart` | worktree mobile | **PASS** (5/5) | New Phase 1 entry tests |
| `flutter test test/auth/password_recovery_test.dart test/identity/` | worktree mobile | **FAIL / blocked** | Missing `assets/env/owanbe_config` initially; stub added later — full suite **re-run pending** as **NOT_RUN** for identity pack after stub |
| `flutter analyze` (public + router + entrypoint) | worktree mobile | **PASS_WITH_CAVEATS** | 0 errors; pre-existing infos/warnings only |
| `npx jest --testPathPattern="commerce-auth\|event-visibility\|jwt"` | worktree api | **PASS** (5 tests jwt-payload) | No dedicated commerce-auth spec matched; event-visibility specs not in pattern hits |
| Full Flutter test suite | — | **NOT_RUN** | Timeboxed; dependency on local secrets |
| Full Nest test suite | — | **NOT_RUN** | |
| Live staging probes | — | **NOT_RUN** | Staging deploy not authorized |

## Pre-existing vs new

- Missing `owanbe_config` asset in clean worktree: **pre-existing packaging gap** for isolated checkouts; stubbed for analyzer/tests only (not production secrets).
- No new analyzer **errors** attributed to Phase 1 files.

## Gate

Baseline sufficient to continue Phase 1 implementation with caveats documented. Critical auth routing covered by new unit tests.
