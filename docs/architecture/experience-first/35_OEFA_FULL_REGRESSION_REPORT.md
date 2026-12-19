# 35 — Full Applicable Regression Report (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Date:** 2026-12-17  

## Executed this session

| Command | Matched / scope | Result | Evidence |
|---|---|---|---|
| `npx jest --testPathPattern="oefa-g1r1-\|jwt-payload"` | 3 suites | **20/20 PASS** | `evidence/g1-r1/jest_g1r1_final.log` |
| `flutter test test/features/public test/auth test/identity` | public+auth+identity | **64/64 PASS** | `flutter_auth_public_tests.log` |
| `flutter test test/features/public/public_website_entry_test.dart` | entry | **5/5 PASS** | terminal 699829 |
| `flutter build web --release` | customer web | **PASS** | build_web_release_r3.log |
| `flutter analyze` (public/router subset) | scoped | see log | `flutter_analyze_public.log` |

## Not executed / incomplete

| Item | Status |
|---|---|
| Full `flutter test` (entire package) | NOT_RUN (timeboxed; prior G1 baseline had analyzer infos) |
| Full Nest `npm test` | NOT_RUN |
| Nest production build (`nest build`) as separate gate | NOT_RUN this session (API `npm run start` compiled & booted) |
| Live organizer/vendor/attendee workflow E2E | NOT_RUN |
| Quasar suites | BLOCKED / out of scope |

## Newly introduced failures

None observed in executed suites after `/welcome` remediation.

## Pre-existing / environment

- Local vendor/rentals SQL schema drift → HTTP 500 (not introduced by OEFA UI)
- Synthetic Supabase prevents live auth E2E
