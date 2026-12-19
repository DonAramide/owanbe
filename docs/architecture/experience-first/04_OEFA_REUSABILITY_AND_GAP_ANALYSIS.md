# 04 — OEFA Reusability and Gap Analysis

**Phase:** 0

---

## 1. Reuse first (do not rebuild)

| Capability | Existing asset | OEFA use |
|---|---|---|
| Design system | `mobile/lib/eos/**` | Public shell, previews, auth gateway chrome |
| Discover & public event models | `features/public/**`, Phase 14 APIs | Expand; do not fork discovery engine |
| Router / role paths | `experience_routes`, `portal_routes`, `app_router` | Extend allowlists + action policy; keep dual binary |
| Auth | Supabase + `auth_notifier` + Nest JWT | Contextual gateway wraps; does not replace |
| Identity / workspaces | UO-08 universal profile, workspace activation | Post-auth migration target |
| Organizer event OS | Customer event module screens (freeze 14–18) | Deep-link after migration; DEMO fixtures for guests |
| Vendor OS / rentals / CRM | Existing portals + Nest modules | Preview + draft → existing onboarding |
| Ticketing / finance | Commerce + Quasar modules | AUTH continuation into existing checkout |
| Control Tower | Super Admin | Feature flags / experience governance only |
| Throttling / security events | `OwanbeThrottlerGuard`, `SecurityEventService` | Extend for public/guest abuse |

---

## 2. Gaps (missing capabilities)

| Gap | Severity | Phase |
|---|---|---|
| Public marketing IA + wired home (Landing unused) | P0 | 1 |
| SEO/SSR decision for Flutter web vs hybrid | P0 decision | G1 |
| Guest Session Engine (lifecycle, fixation resistance) | P0 | 2 |
| Versioned Experience Access Policy (FE+BE) | P0 | 2 |
| Guest Draft Manager + retention/cleanup | P0 | 2–5 |
| Contextual Authentication Gateway | P0 | 6 |
| Intent Continuation + idempotent migration | P0 | 7 |
| Labeled DEMO_PREVIEW fixtures for workspaces | P1 | 3–5 |
| Experience analytics events | P1 | 9 |
| Super Admin experience governance UI | P1 | 9 |
| Mobile first-launch parity | P1 | 8 |
| Public API DTO allowlist certification | P0 security | 2 / 10 |

---

## 3. Proposed architectures (for approval — not built)

### 3.1 Public website

**Recommendation for G1 debate:** Hybrid  

1. Keep Flutter Web as authenticated + interactive workspace host (current staging model).  
2. Add a thin public marketing/discover layer either:
   - **Option A (lower infra):** Wire/extend Flutter public routes (`LandingScreen`, Discover, Marketplace, Plan) with SEO meta via careful web index.html/prerender strategy; or  
   - **Option B (SEO-max):** Separate SSG/SSR public site handing off to Flutter via deep links for interactive guest flows.

Do **not** introduce a new FE framework without G1 approval. Prefer Option A first if staging/nginx complexity must stay minimal; escalate to B if measured SEO/LCP fails.

### 3.2 Guest session

Logical states: `CREATED → ACTIVE → AUTHENTICATION_PENDING → MIGRATION_PENDING → MIGRATED | EXPIRED | REVOKED`.  

Storage: opaque httpOnly cookie / secure mobile storage for session id; drafts either local+encrypted or short-TTL server rows. Never put secrets in URLs. Never treat guest id as `auth.users` subject.

### 3.3 Access policy

Single versioned policy table (code module first; admin-configurable flags later) mapping `action → classification → required auth/verification`. Frontend gateway + Nest guards both consult the same policy identifiers.

### 3.4 Auth continuation

On protected action: create `pending_intent` → present contextual auth → verify ownership → revalidate price/availability → bind draft → restore route → **require explicit confirm** before charge/publish/send.

---

## 4. Non-goals / anti-duplication

- No second CRM, vendor identity, ticket ledger, or Quasar wallet.
- No guest Super Admin.
- No silent resolution of Quasar QSR-BLK-* inside OEFA.

---

## Formal verdict

**`PASS`** — Reuse map and gaps are clear enough to sequence Phases 1–11 pending G0/G1 decisions.
