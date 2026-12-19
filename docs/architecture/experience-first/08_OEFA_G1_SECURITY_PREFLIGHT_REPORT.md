# 08 — OEFA G1 Security Preflight Report

**Phase:** 1 entry gate (G1-B)  
**Worktree:** `C:\dev\owanbe-oefa-phase1` / `feature/oefa-phase1`  
**Base commit:** `36a2dcd`  
**Date:** 2026-12-17  
**Method:** Static code path analysis + guard semantics. Live HTTP financial probes against staging money rails: **not executed** (forbidden). Local Nest boot negative HTTP: attempted via unit/code proof below.

---

## 1. Organizer Finance Controller

| Item | Finding |
|---|---|
| File | `services/api/src/modules/commerce/organizer-finance.controller.ts` |
| Class decorators | `@Public()` **and** `@UseGuards(CommerceAuthGuard)` |
| Endpoints | `GET events/:eventId/finance/summary\|transactions\|payouts\|refunds`, `POST .../refunds`, `POST .../refunds/:caseId/:action`, `GET .../export/:kind`, `GET organizers/me/finance/hub`, `POST organizers/:organizerId/payouts`, … |

### Effective authentication

1. Global `JwtAuthGuard`: `@Public()` allows request **without** Bearer (no `req.user`).
2. `CommerceAuthGuard` always calls `CommerceAuthService.resolveActor(req, req.user)`.
3. `resolveActor` **throws `UnauthorizedException(AUTH_REQUIRED)`** when `!jwtUser?.userId` (`commerce-auth.service.ts:29-31`).
4. Also requires valid `X-Tenant-Id` matching JWT tenant (`TENANT_REQUIRED` / `TENANT_MISMATCH`).

**Anonymous outcome:** HTTP 401 `AUTH_REQUIRED` (or 400 `TENANT_REQUIRED` if header missing before auth check order). **No confirmed anonymous read/mutation of organizer finance.**

### Risk classification

| Risk | Severity | Notes |
|---|---|---|
| Confirmed anonymous financial exposure | **Not confirmed** | Guard chain denies |
| Misleading `@Public()` on finance | **P1 design / defense-in-depth** | If `CommerceAuthGuard` were removed, routes would become JWT-optional |
| Same pattern on `TicketCommerceController` | **P1 design** | Same `@Public()` + `CommerceAuthGuard` |

**Remediation plan (requires freeze/exception approval — not executed in Phase 1):** remove class-level `@Public()` from finance/ticket-commerce controllers so global JWT is mandatory; keep `CommerceAuthGuard` for actor resolution. Touches Phase 17-adjacent commerce — **GOV-01 applies**.

**Phase 1 action:** Do **not** call organizer finance APIs from the public website.

---

## 2. Rentals & vendor public endpoints

### Allowed for Phase 1 website (public catalogue reads)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `rentals/catalog` | `@Public()` | Marketplace catalogue |
| GET | `rentals/catalog/:itemId/availability` | `@Public()` | Availability read |
| GET | `vendors` | `@Public()` | Active catalog; needs catalog tenant header |
| GET | `vendors/:vendorId/services` | `@Public()` | Published services |

Tenant for public: `TenantHeaderGuard` sets `catalogTenantId` from `X-Tenant-Id` (`tenant-header.guard.ts`).

### Not for Phase 1 website (mutations / private)

All `vendors/:vendorId/rentals/inventory|blackouts|bookings*` with `@Public()` + `CommerceAuthGuard` — **AUTH_REQUIRED** via `resolveActor`. Treat as authenticated Vendor OS, not website.

---

## 3. Public events

Visibility rules in `event-visibility-rules.ts`:

- Discover: `isPubliclyDiscoverable` → published-family + `PUBLIC_TICKETED` + `listingVisibility=public`.
- Direct page: `isPublicEventPageAllowed` → blocks draft/hidden/private; invite-only deep link nuances preserved.
- Purchase eligibility separate (`assertEventPurchaseEligible`).

Flutter client: `EventsApi.listPublicEvents` / `getPublicEvent` with `OwambeApiAuth.publicHeaders`.

**Phase 1:** Consume only these public event APIs. Do not enable mock fallback as live inventory (`ALLOW_MOCK_PERSISTENCE_FALLBACK` must remain false in staging/public builds).

Live matrix of draft/private/deleted IDs against a running DB: **NOT_RUN** in this preflight (no isolated DB harness invoked here). Code rules are present and must be covered by Nest unit tests where they exist; gaps tracked as limitations.

---

## 4. Public response field review (targeted)

| Surface | Status |
|---|---|
| Organizer finance responses | Not consumed by Phase 1 public UI |
| Vendor catalog | Service-mediated `listCatalog` — Phase 1 must not display non-public fields if present; UI maps display-safe fields only |
| Event public DTO mapping | Flutter `mapPublicEvent` — verify no private guest lists in mapper during implementation |

Full field-by-field certification of every `@Public()` Nest handler: **NOT claimed**. Verdict remains partial for API surface breadth.

---

## 5. Negative test evidence (code-level)

```typescript
// commerce-auth.service.ts — anonymous actor resolution
if (!jwtUser?.userId) {
  throw new UnauthorizedException({ code: 'AUTH_REQUIRED', message: 'Sign in required' });
}
```

Automated Nest test specifically named for anonymous finance GET: run in baseline (`09`) if present; otherwise document as code-enforced.

---

## Security preflight verdict

**`PARTIAL_PASS`**

- No confirmed critical anonymous financial exposure on Organizer Finance (effective AUTH_REQUIRED).
- Misleading `@Public()` remains a defense-in-depth issue → **do not expand public API consumption** to finance/ticket mutations.
- Public catalogue reads for vendors/rentals/events are acceptable for Phase 1 **with** tenant header + published-only rules.
- Exhaustive live IDOR matrix and full DTO allowlist certification: **NOT_RUN** / incomplete → public website must stay on reviewed read paths only.

**Gate decision:** Proceed with Phase 1 **public UI + reviewed public reads only**. Do not activate public features that call finance or authenticated rental mutations.
