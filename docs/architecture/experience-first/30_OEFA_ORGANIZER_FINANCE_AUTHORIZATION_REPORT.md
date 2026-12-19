# 30 — Organizer Finance Authorization Report (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Date:** 2026-12-17  
**Live money movement:** NOT EXECUTED (forbidden)

## Controller

- File: `services/api/src/modules/commerce/organizer-finance.controller.ts`
- Decorators: `@Public()` + `@UseGuards(CommerceAuthGuard)`
- Gate: `CommerceAuthService.resolveActor` → `AUTH_REQUIRED` when `!jwtUser?.userId`

## Automated matrix (Jest)

File: `services/api/test/oefa-g1r1-commerce-auth-matrix.spec.ts`  
Evidence: `evidence/g1-r1/security_matrix_jest.log`  
**Result:** PASS (suite included in 15/15 G1-R1 security matrix tests)

| Case | Outcome |
|---|---|
| Anonymous + tenant | `AUTH_REQUIRED` |
| Missing userId | `AUTH_REQUIRED` |
| Malformed tenant header | `TENANT_REQUIRED` |
| Tenant mismatch | `TENANT_MISMATCH` |
| Matching JWT+tenant | actor resolves (no finance service call) |

## Local HTTP negative probes

Evidence: `evidence/g1-r1/public_api_probe_results.json`, console log

| Probe | Status | Body code |
|---|---|---|
| `GET .../finance/summary` anonymous | 401 | `AUTH_REQUIRED` |
| `GET organizers/me/finance/hub` anonymous | 401 | `AUTH_REQUIRED` |
| `POST organizers/:id/payouts` anonymous | 401 | `AUTH_REQUIRED` |
| summary without tenant | 400 | `TENANT_REQUIRED` |
| summary with malformed Bearer | 401 | `AUTH_REQUIRED` |

Mutation-before-reject DB proof for payout: **NOT_RUN** (request denied at guard; no authorized organizer JWT in isolated harness).

## Cross-tenant / wrong-role JWT

**NOT_RUN** — no signed local JWTs minted against the isolated Nest JWT secret for organizer role matrix beyond malformed token denial.

## Defense-in-depth debt

Class-level `@Public()` remains. Runtime gate is effective for anonymous callers. Removal requires freeze-exception authorization (GOV-01). **Not classified as confirmed P0 exposure.**

## Quasar

Remains `BLOCKED`. No live financial certification claimed.
