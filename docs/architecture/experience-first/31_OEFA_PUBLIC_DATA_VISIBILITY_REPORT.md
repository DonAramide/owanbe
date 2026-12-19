# 31 — Public Data Visibility Report (G1-R1)

**Verdict:** `PARTIAL_PASS`  
**Date:** 2026-12-17  

## Domain rules (Jest)

`services/api/test/oefa-g1r1-event-visibility-matrix.spec.ts` — PASS  
Covers published public, draft, cancelled, private, hidden, invite-only, live, completed saleability.

## Local DB inventory (read-only)

| Source | Observation |
|---|---|
| events by status | published=33, draft=3 |
| listingVisibility / eventAccessMode | **all null** in sampled grouping |
| vendors by status | active=1 |

## HTTP

| Case | Result |
|---|---|
| GET public list | `{ items: [] }` — discoverability requires `listingVisibility=public` + `PUBLIC_TICKETED` |
| GET published id `4444…` | 200; `listingVisibility` resolves to `invite_only` default; page-allowed family |
| GET draft id | `EVENT_NOT_FOUND` |
| Vendors list | HTTP 500 (missing column) |
| Rentals catalog | HTTP 500 (missing column) |

## Mock / demo integrity

- `ALLOW_MOCK_PERSISTENCE_FALLBACK=false` in local Flutter config.
- Homepage UI uses honest empty/error states (`PublicHomeScreen`).
- No claim that local empty catalogue is production inventory.

## Gaps

- Suspended/deleted/cancelled HTTP fixtures: **NOT_RUN** (no matching local rows exercised beyond draft/published).
- Vendor unpublished/suspended HTTP: **NOT_RUN** (catalogue endpoint failing on schema).
