# 02 — OEFA Feature Inventory

**Phase:** 0  
**Method:** Code-first (Flutter screens/providers + Nest modules). Docs alone do not prove completeness.  
**Status key:** Fully implemented | Partially implemented | UI-only | Backend-only | Mock-dependent | Not implemented | Blocked

---

## Inventory

| Module | Flutter evidence | API evidence | Status | OEFA relevance |
|---|---|---|---|---|
| **Public Discover** | `DiscoverScreen`, `public_providers`, event detail/tickets UI | `eventsApi.listPublicEvents` (+ mock store fallback) | Partially implemented | Core PUBLIC surface; LandingScreen unwired |
| **Public marketing website** | `LandingScreen` unwired; no SSR site | N/A | Not implemented | Phase 1 |
| **Walkthrough** | `WalkthroughScreen` | N/A | Fully implemented (onboarding chrome) | Replace as default entry |
| **Attendee portal / hub / passes** | `portals/attendee/**`, commerce routes | Identity + ticket APIs | Partially–Fully (workspace mature; depends on env) | Guest preview + AUTH boundaries |
| **Organizer portal / dashboard / wizard** | `organizer_*`, `event_create_wizard_v2` | Event/workspace modules | Partially–Fully | Guest draft wizard (Phase 4) |
| **Organizer event OS (guests, tickets, wall, ops)** | `portals/customer/screens/customer_event_*` | Event modules; freeze 14–16 | Fully / freeze | Reuse; DEMO preview only for guests |
| **Organizer360 (Control Tower)** | `organizer_360_workspace_screen` under super_admin | Super-admin APIs | Partially implemented (admin) | Not guest; distinguish from organizer event OS |
| **Vendor portal / Vendor OS / CRM** | `vendor_*`, CRM providers, rentals screens | vendors, vendor-operations, rentals | Partially implemented | Guest preview + draft profile |
| **Marketplace / rentals** | marketplace screens + rentals providers | Large `@Public()` rentals surface | Partially implemented | PUBLIC browse; AUTH for booking mutations |
| **Ticketing / checkout** | ticket select, checkout, payment success | ticket-payments, capture, Quasar | Partially implemented | **Blocked** for live $ by Quasar staging cert |
| **Invitations / RSVP** | invitations screens; public RSVP path | Invitation APIs; freeze 15 | Fully / freeze | Token RSVP stays PUBLIC |
| **Event budgeting** | `customer_event_budget_screen` | Budget-related services | Partially implemented | Guest budget draft OK; real wallet not |
| **Procurement / contracts** | event vendor pipeline / funds UI | Related commerce modules | Partially implemented | AUTH_REQUIRED |
| **Commerce360** | super_admin commerce_360 | commerce + finance APIs | Partially implemented | PRIVILEGED / organizer AUTH |
| **Communications / broadcast** | communication_center (admin) | notifications / broadcast | Partially implemented | Not guest |
| **Finance / wallets / Quasar** | organizer finance UI; Quasar module | `modules/quasar/**`, payouts | Partially implemented + **Blocked** | Never guest-mutable |
| **EOS framework** | `eos/**` adaptive shell, tables | N/A | Fully implemented (design system) | Reuse for public + previews |
| **Super Admin Control Tower** | `features/super_admin/**` | super-admin, control-plane, SOC | Partially–Fully (staging WIP) | PRIVILEGED governance for OEFA flags |
| **Universal identity / multi-workspace** | UO-08 screens/tests (rv_code) | identity, workspace services | Partially–Fully | Post-auth migration target |
| **Staff accounts** | staff screens (untracked WIP) | staff-accounts module (WIP) | Partially implemented | PRIVILEGED |
| **Guest session engine** | — | — | Not implemented | Phase 2 |
| **Contextual auth gateway** | Generic `/auth` redirects | — | Not implemented | Phase 6 |
| **Intent continuation / draft migration** | — | — | Not implemented | Phase 7 |
| **Experience analytics** | — | — | Not implemented | Phase 9 |
| **SSR/SSG public site** | Flutter web only | nginx static | Not implemented | Architecture decision G1 |

---

## Mock / demo caution

- `OrganizerEventStore` seeded public catalog is a **fallback**, not canonical production truth.
- Staging flags: `ALLOW_MOCK_PERSISTENCE_FALLBACK`, `ALLOW_MOCK_FINANCE_FALLBACK`, `VENDOR_OS_DEMO_MODE`, `STAFF_INVITE_DRY_RUN` — must stay explicit and never labeled as live money/ops.

---

## Formal verdict

**`PASS`** — Inventory is sufficient for roadmap planning; classifications will be refined with staging live probes in later gates (not claimed here).
