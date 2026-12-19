# 21 — Phase 1 Test Report

## Executed

- `public_website_entry_test.dart` — 5/5 PASS  
- Nest `jwt-payload.util.spec.ts` — 5/5 PASS  
- Targeted `flutter analyze` — 0 errors on touched surfaces  

## Not executed

- Full Flutter / Nest suites  
- Browser E2E Groups A–H against staging  
- Lighthouse  
- Responsive screenshot pack  

## Groups (summary)

| Group | Verdict |
|---|---|
| A Public entry | PARTIAL_PASS (unit + code; no browser) |
| B Navigation | PARTIAL_PASS (routes registered; no browser) |
| C Experience discovery | PARTIAL_PASS (screens present) |
| D Security | PARTIAL_PASS |
| E Auth | PARTIAL_PASS |
| F Data integrity | PARTIAL_PASS (empty/error UI coded; live API **NOT_RUN**) |
| G Regression | PARTIAL_PASS (no frozen engines modified) |
| H Feature flag | PARTIAL_PASS (flag logic unit-tested; disable E2E **NOT_RUN**) |
