# 26 — Browser E2E Certification (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Date:** 2026-12-17  
**Local URL:** `http://127.0.0.1:4173/`  
**Public homepage path (remediated):** `/welcome` (`#/welcome` under hash routing)

## Critical remediation discovered in runtime

| Issue | Impact | Fix |
|---|---|---|
| `ExperienceRoutes.publicHome` was `/home` | Collided with `EventRouteRegistry.home` (Organizer Event OS). Anonymous `/home` rendered Organizer Workspace chrome. | Public home moved to `/welcome`; `/home` removed from anonymous public allowlist |

Evidence of correct homepage after fix: `evidence/g1-r1/screenshots/01_welcome_desktop_browser.png`

## Group A — Public entry

| Case | Result | Evidence |
|---|---|---|
| Anonymous → public homepage | PASS (after `/welcome` fix) | Screenshot shows hero, nav, Sign In / Get Started, no forced walkthrough |
| No forced login for public discovery | PASS | Homepage accessible signed-out |
| Honest API failure state | PASS | Featured events shows ClientException when Nest down (not mock data) |
| Authenticated Continue to Workspace | NOT_RUN | Synthetic Supabase; no real session login |

## Group B — Navigation (sample)

| Route | Result |
|---|---|
| `/welcome` | PASS — PublicHomeScreen |
| `/experiences/*`, `/plan`, `/marketplace`, `/events`, `/how-it-works` | IMPLEMENTED; browser spot-checks in progress / screenshots partial |
| `/auth` | PASS — existing Universal Auth UI preserved (screenshot earlier in session) |
| `/home` anonymous | PASS (security) — no longer public; should require auth (organizer shell) |

## Caveats

- Full matrix of back/forward/refresh/deep-link for every public route: PARTIAL (homepage + auth verified visually; remaining routes registered and unit-classified public).
- Authenticated visitor browser path: NOT_RUN (no live Supabase anon key for local project).
- Hash URL strategy (`#/…`) — Flutter Web default; SEO implications documented in doc 33.
