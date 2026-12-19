# 01 — OEFA Route and Access Matrix

**Phase:** 0  
**Evidence sources:** `mobile/lib/router/portal_routes.dart`, `experience_routes.dart`, `app_router.dart`, Nest `@Public()` controllers  
**Classification key:** PUBLIC | GUEST_INTERACTIVE (proposed; **not implemented**) | DEMO_PREVIEW (proposed) | AUTH_REQUIRED | VERIFIED_REQUIRED | PRIVILEGED

---

## 1. Customer Flutter — current effective access

| Route / family | Today (code) | OEFA target class | Auth necessity today | Notes |
|---|---|---|---|---|
| `/` Splash | Transient; redirects | PUBLIC shell | N/A | Ends at walkthrough or `/auth` |
| `/walkthrough` | PUBLIC | PUBLIC | Unnecessary as permanent home | First-run only |
| `/auth`, forgot/check/verified/recovery | PUBLIC (auth flows) | PUBLIC | Expected | Recovery must stay customer-bound |
| `/hub`, `/hub/join` | AUTH_REQUIRED (redirect if logged out) | AUTH_REQUIRED (post-login) | Identity / workspace selection | Not a marketing site |
| `/onboarding/profile` | AUTH_REQUIRED | AUTH_REQUIRED | Profile ownership | Universal profile (UO-08) |
| `/activate/*` | AUTH_REQUIRED when logged out | AUTH_REQUIRED | Workspace binding | |
| `/events` Discover | PUBLIC | PUBLIC | Not required | Real API preferred; mock fallback gated |
| `/events/:id` detail | PUBLIC (not mine/create) | PUBLIC | Not required | Subpaths limited |
| `/events/:id/tickets` | PUBLIC | GUEST_INTERACTIVE → AUTH at pay | Purchase needs identity | Prep may stay guest |
| `/events/:id/rsvp` | PUBLIC (token RSVP) | PUBLIC / token | Invitation token | Do not weaken token model |
| `/events/:id/wall/display` | PUBLIC | PUBLIC | Display | |
| `/events/mine`, `/events/create` | AUTH_REQUIRED | AUTH_REQUIRED / guest draft later | Ownership | create currently not guest |
| `/vendors`, `/vendors/*` | PUBLIC | PUBLIC | Browse | Confirm DTO allowlists |
| `/checkout`, `/payment/success` | PUBLIC routes | AUTH_REQUIRED for charge | Financial | Must not charge as guest |
| `/attendee/**` | AUTH_REQUIRED | Preview = DEMO; real = AUTH | Privacy | |
| `/organizer/**`, event OS modules | AUTH_REQUIRED | Preview = DEMO; real = AUTH | Ownership / freeze 14–18 | |
| `/vendor/**` | AUTH_REQUIRED | Preview = DEMO; real = AUTH/VERIFIED | Business identity | |
| `/super-admin/**`, `/admin/**` | Blocked on customer binary | PRIVILEGED | Hard deny | Customer redirect to hub/auth |
| `/auth/admin`, staff activation | Blocked on customer | PRIVILEGED | Admin binary only | |

**Default deny:** `_unifiedIdentityRedirect` sends any non-public, logged-out location to `/auth`.

---

## 2. Admin Flutter — current effective access

| Route / family | Today | Class |
|---|---|---|
| `/auth/admin`, `/auth/staff-activation` | Signed-out allowed | PRIVILEGED entry |
| `/super-admin/**` | Authed staff/super-admin | PRIVILEGED |
| Customer hub/workspace paths | Forced away | Must remain unreachable |

---

## 3. Nest API — illustrative access (not exhaustive)

| Area | Example | Auth | Risk for OEFA |
|---|---|---|---|
| Health | `/health` | Typically open | OK |
| Event config lookups | `@Public()` on several GETs | Public | Field leakage review |
| Vendors list/services | `@Public()` GET | Public | OK if DTO-safe |
| Rentals | Many `@Public()` endpoints | Public | **High review priority** — mutations must not be guest-callable without policy |
| Quasar webhook | `@Public()` + signature | Machine | Keep non-browser |
| Commerce / payouts / tickets capture | JWT + role + Quasar policy | AUTH / VERIFIED | Never guest |
| Super-admin / staff / identity-security | JWT + privileged roles | PRIVILEGED | Never guest |
| Organizer finance controller | Marked `@Public()` at class level in tree | **Investigate** | Treat as security review item before OEFA guest expansion |

> Frontend route allowlists are **insufficient**. OEFA Phase 2+ must publish a versioned action policy enforced in Nest.

---

## 4. Forced authentication map (unnecessary vs necessary)

| Barrier | Location | Necessary? | Rationale |
|---|---|---|---|
| Cold start → `/auth` after walkthrough | `AppEntrypoint.signedOutDestination` | **No** for discovery | Primary OEFA gap |
| Hub / join workspace | Router | Yes for account workspaces | Keep |
| Discover `/events` | Already public | — | Expand & SEO |
| Landing marketing home | Missing from router | — | Phase 1 |
| Ticket purchase completion | Commerce | **Yes** | Money + ticket ownership |
| Event publish / invitations send | Organizer | **Yes** | Abuse / spam / ownership |
| Vendor publish / accept booking | Vendor | **Yes** (+ verification where required) | |
| Wallet / escrow / payout | Quasar/Commerce360 | **Yes** | Financial governance |
| Super Admin | Admin binary | **Yes** | Privileged |

---

## 5. Deep links & refresh

- GoRouter + `deepLinkListenerProvider`; browser refresh re-enters `/` splash then bootstrap destination unless URL is a public path that survives redirect.
- Recovery and email-verified URLs are specially handled.
- Shareable public event URLs exist (`/events/:id`) but marketing IA (Home, Plan, Solutions) does not.

---

## Formal verdict

**`PASS`** for Phase 0 matrix documentation. GUEST_INTERACTIVE / DEMO_PREVIEW columns are **targets**, not current runtime states.
