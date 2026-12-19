# 10 — OEFA G1 Architecture Decision Record

## ADR-OEFA-G1-01 — Flutter Public Website First (Option A)

**Status:** Accepted (G0)  
**Context:** Need public homepage without new FE framework.  
**Decision:** Implement public IA inside existing Flutter Web + EOS + GoRouter.  
**Consequences:** SEO/SSR limited; hybrid-ready contracts (public routes, DTOs, flags) kept framework-agnostic for future Option B.  
**Evidence:** Implementation under `features/public/**`, `ExperienceRoutes` public constants, `PUBLIC_WEBSITE_ENABLED`.

## ADR-OEFA-G1-02 — Web-only public entry

**Status:** Accepted  
**Decision:** `PublicWebsiteFlags.usePublicWebEntry` = `kIsWeb && PUBLIC_WEBSITE_ENABLED` (default enabled on web when unset). Mobile walkthrough/auth preserved.  
**Consequences:** Desktop/mobile apps unchanged until Phase 8.

## ADR-OEFA-G1-03 — `/home` public homepage vs splash `/`

**Status:** Accepted  
**Decision:** Keep `/` as splash/bootstrap; public homepage at `/home`; web cold-start destination → `/home`.  
**Consequences:** Coherent deep links; no competing root builders.

## ADR-OEFA-G1-04 — Organizer360 naming

**Status:** Accepted  
**Decision:** Public organizer pages describe Customer Organizer Event OS only; Super Admin Organizer360 remains PRIVILEGED and unlinked.
