# 32 — Authentication Regression Certification (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Date:** 2026-12-17  

## Flutter automated

| Suite | Result | Evidence |
|---|---|---|
| `test/features/public` + `test/auth` + `test/identity` | 64/64 PASS | `evidence/g1-r1/flutter_auth_public_tests.log` |
| `public_website_entry_test` after `/welcome` fix | 5/5 PASS | includes `/home` no longer public |
| Password recovery routing tests | PASS (within auth suite) | |

## Browser

| Case | Result |
|---|---|
| `/auth` Universal Auth UI loads | PASS (visual) |
| Public pages do not force login | PASS |
| Real email delivery / registration E2E | NOT_RUN (synthetic Supabase) |
| Session restoration with live JWT | NOT_RUN |
| Continue to Workspace (authenticated) | NOT_RUN |

## Admin isolation

| Case | Result |
|---|---|
| Customer public routes ≠ admin entry | PASS (code + architecture) |
| Admin binary entry unchanged | PASS (no admin entrypoint edits in Phase 1.1) |
| Customer cannot reach Super Admin via public nav | PASS (no admin links in public shell) |

## Mobile preservation

| Case | Result |
|---|---|
| `PublicWebsiteFlags` default off when unset on non-web | PASS (unit) |
| Mobile startup still walkthrough/auth when flag unset | PASS (unit) |
| Device runtime mobile smoke | NOT_RUN |

## Routing security fix

Removing `/home` from anonymous `isPublicPath` restores auth requirement for Organizer Event OS home — regression **improvement** vs Phase 1 collision.
