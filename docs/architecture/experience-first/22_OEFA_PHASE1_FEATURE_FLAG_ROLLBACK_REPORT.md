# 22 — Feature Flag Rollback Report

## Flag

`PUBLIC_WEBSITE_ENABLED` (`PublicWebsiteFlags`)

| Mode | Expected |
|---|---|
| `true` + web | Splash → `/home`; public IA active |
| `false` or non-web | Splash → walkthrough/auth (legacy); mobile preserved |
| Admin binary | Unaffected (`adminAuth`) |

## Evidence

- Unit: non-web defaults to walkthrough/auth when unset.  
- Disable E2E browser proof: **NOT_RUN**.  
- Flag cannot bypass Nest authorization (UI-only gating of entry destination).

**Verdict: `PARTIAL_PASS`**
