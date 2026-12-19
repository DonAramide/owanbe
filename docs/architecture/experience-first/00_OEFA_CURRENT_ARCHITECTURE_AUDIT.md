# 00 — OEFA Current Architecture Audit

**Initiative:** Owanbe Experience-First Architecture (OEFA v1.0)  
**Phase:** 0 — Audit only (no implementation)  
**Date:** 2026-12-16  
**Branch:** `feature/owanbe-event-v2`  
**HEAD:** `36a2dcddea44254933f181ebb4ebd9221be488f2` (`Merge branch 'rv_code' into feature/owanbe-event-v2`)  
**Verdict:** `PASS_WITH_CAVEATS` (audit complete; dirty working tree preserved; full analyzer/test suite not re-executed in this phase)

---

## 1. Directive understanding

OEFA transitions Owanbe from **authentication-first** entry to **Discover → Explore → Experience → Create → Authenticate → Continue**, without rebuilding frozen business engines (Phases 14–18), without weakening auth/finance, and without inventing parallel guest ledgers/CRM/identity.

Phase 0 is evidence-only. Implementation requires G0 → G1 approval.

---

## 2. Runtime topology (as operated)

| Surface | Binary / host | Entry | Notes |
|---|---|---|---|
| Customer Flutter | `mobile/lib/main.dart` (`SharedBootstrap.isAdmin = false`) | Splash → walkthrough or `/auth` | Staging web: `owanbe.iips.app`, `staging-owanbe.iips.app` |
| Admin / Control Tower Flutter | `mobile/lib/main_admin.dart` | `/auth/admin` → `/super-admin` | Must remain PRIVILEGED; never customer root |
| Nest API | `services/api` | JWT global guard + `@Public()` carve-outs | Staging API on same Contabo host (`:8080`) |
| Auth identity | Supabase Auth (staging project `vtwccgpyhhpdkrdxwtfb`) | Session via `supabase_flutter` | Password recovery routed to customer `/auth/recovery` |

---

## 3. Application architecture findings

### 3.1 Flutter entry & bootstrap

- Customer `main.dart` bootstraps SharedPreferences + Supabase, then `OwambeApp` inside `BootstrapScope`.
- Cold start uses `SplashScreen` at `/` (`app_router.dart`), driven by `appBootstrapProvider`.
- Signed-out destination is **auth-first by policy**:

```53:57:mobile/lib/auth/app_entrypoint.dart
  static String signedOutDestination({required bool showWalkthrough}) {
    if (isAdminApp) return ExperienceRoutes.adminAuth;
    if (showWalkthrough) return '/walkthrough';
    return ExperienceRoutes.auth;
  }
```

- First launch prefers `/walkthrough` (`show_walkthrough` SharedPreferences default `true`); thereafter **`/auth`**, not a public marketing home.
- `LandingScreen` (`features/public/screens/landing_screen.dart`) exists with featured-events UI but is **not registered** in `GoRouter` — dead path relative to production navigation.

### 3.2 Router & redirect engine

- Single customer router: `goRouterProvider` in `app_router.dart`, `initialLocation: '/'`, redirect via `_unifiedIdentityRedirect`.
- Unauthenticated access to non-public paths → `ExperienceRoutes.auth` (`/auth`).
- Public path allowlist lives in `PortalRoutes.isPublicPath` / `ExperienceRoutes.isPublicPath` (see `01_OEFA_ROUTE_AND_ACCESS_MATRIX.md`).
- Admin binary hard-redirects customer surfaces to `/auth/admin` or `/super-admin`.
- Password recovery is a first-class exception (URI `type=recovery` wins over admin deferral).

### 3.3 State / DI

- Riverpod throughout; auth session via `auth_notifier`; identity via `identity_provider` / `WorkspaceLifecycle`.
- No Guest Session Engine, Intent Continuation Engine, or Experience Access Policy Engine as first-class modules today.

### 3.4 Existing public discovery (partial)

- Routes: `/events`, `/events/:id` (limited subpaths), `/vendors`, `/checkout`, `/payment/success`, `/walkthrough`.
- Data: `publicEventCatalogProvider` prefers Nest `eventsApi.listPublicEvents()`; falls back to in-memory `OrganizerEventStore` only when `ALLOW_MOCK_PERSISTENCE_FALLBACK` is enabled.
- Local catalog seed includes picsum imagery — **must not** be presented as live production inventory when fallback is on.

### 3.5 Dual-binary identity model (reuse)

- Customer vs Admin binaries share Supabase users/JWT but separate login UI and landing (`AppEntrypoint`).
- Multi-workspace onboarding (UO-08 / `rv_code` merge) adds universal profile + workspace activation — authenticated path only.

---

## 4. Backend architecture findings

- Global `JwtAuthGuard` with `@Public()` bypass when no Bearer token (`jwt-auth.guard.ts`).
- Broad `@Public()` usage on rentals, some vendor reads, event-config lookups, Quasar webhooks — **public ≠ guest-safe**; field allowlisting and BOLA must be verified per endpoint before OEFA expands guest clients.
- No guest-session / draft-migration controllers found.
- Quasar sandbox module present; staging UAT still blocked by documented QSR/OWB blockers (see roadmap & threat model).

---

## 5. Architecture freeze constraint

`docs/ARCHITECTURE_FREEZE_PHASES_14_18.md` freezes publish → sell → invite → door → finance → analytics. OEFA **must deep-link/reuse** Phase 14 discovery and Phase 15–17 workflows; it must not fork a second ticketing/finance/CRM truth.

---

## 6. Baseline protection (working tree)

| Item | Status |
|---|---|
| Branch tracking | `origin/feature/owanbe-event-v2` **ahead 3** (includes `rv_code` merge) |
| Dirty tree | **Preserved** — ~90+ modified tracked files + large untracked docs/infra/staff/Quasar WIP |
| Destructive git ops | **Not performed** |
| Implementation commits for OEFA | **None** (Phase 0 docs only) |

---

## 7. Visual direction assets (provided for Phase 1+)

Stored under `docs/architecture/experience-first/assets/`:

| Asset | Experience cue |
|---|---|
| `visual-celebration-table.jpg` | Premium celebration / discover |
| `visual-attendee-crowd.png` | Attendee live experience |
| `visual-organizer-planning.png` | Organizer planning professionalism |
| `visual-vendor-catering.jpg` | Vendor marketplace / services |

---

## 8. Caveats

1. Full Flutter analyzer / Nest test suite **not re-run** as part of this audit session (see `07_OEFA_BASELINE_REGRESSION_REPORT.md`).
2. Staging API image was **not** redeployed with the Dec 10 customer-web release; web/API version skew may exist.
3. `@Public()` surface area is large; treating all public Nest routes as OEFA-ready would be unsafe without a field-level audit.

---

## Formal verdict

**`PASS_WITH_CAVEATS`** — Architecture audit complete enough for G0 review. No OEFA implementation performed.
