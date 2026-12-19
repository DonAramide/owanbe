# 29 — Public API Security Certification (G1-R1)

**Verdict:** `PARTIAL_PASS`  
**Date:** 2026-12-17  

## Scope

Endpoints intended for Phase 1 website consumption, plus negative tests on finance/rentals mutations that must remain denied.

## Inventory (Phase 1 consumption)

| Method | Path | Guards | Browser anon OK? | Notes |
|---|---|---|---|---|
| GET | `/v1/events` | `@Public` + tenant | Yes (read) | Discover; local DB returned `items:[]` |
| GET | `/v1/events/:id` | `@Public` + tenant | Conditional | Draft → `EVENT_NOT_FOUND`; published returned |
| GET | `/v1/vendors` | `@Public` + tenant | Intended | Local 500 schema drift |
| GET | `/v1/vendors/:id/services` | `@Public` + tenant | Intended | Unknown id → 404 |
| GET | `/v1/rentals/catalog` | `@Public` + tenant | Intended | Local 500 schema drift |
| GET | `/v1/rentals/catalog/:id/availability` | `@Public` | Intended | Not probed this run |
| GET/POST | `/v1/events/:id/finance/*` | `@Public`+`CommerceAuthGuard` | **No** | 401 `AUTH_REQUIRED` |
| GET/POST | `/v1/vendors/:id/rentals/*` mutations | `@Public`+`CommerceAuthGuard` | **No** | 401 anonymous |
| * | Quasar webhooks | machine `@Public` | N/A | Not browser surfaces |

## Evidence

- Jest visibility + commerce auth: `evidence/g1-r1/security_matrix_jest.log` (15 PASS)
- HTTP probes: `evidence/g1-r1/public_api_probe_results.json`
- Field sample: `evidence/g1-r1/public_event_field_sample.txt`

## Findings

1. **Anonymous finance denied** — PASS (runtime HTTP + unit).
2. **Anonymous rental mutations denied** — PASS (HTTP 401).
3. **Draft event direct access** — PASS (`EVENT_NOT_FOUND`).
4. **Public list empty** — expected for local data (no `listingVisibility=public`); not a security failure.
5. **Public event DTO** — `organizerId`, `externalRef` present; contact fields empty on sample. Full allowlist certification: PARTIAL.
6. **Pre-existing `isPublicPath` includes `/checkout` and `/payment/success`** — documented risk; not newly introduced; Phase 1 website does not CTA into live checkout certification.
7. **Vendor/rentals 500** — schema drift; do not claim catalogue integration PASS.

## Verdict rationale

Mandatory anonymous finance denial: **PASS**.  
Full public catalogue integration + exhaustive field allowlist + signed cross-tenant JWT matrix: **incomplete** → overall `PARTIAL_PASS`.
