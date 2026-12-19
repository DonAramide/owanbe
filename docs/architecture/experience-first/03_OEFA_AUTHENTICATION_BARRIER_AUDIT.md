# 03 — OEFA Authentication Barrier Audit

**Phase:** 0  
**Question:** Where does Owanbe force authentication, and is that force justified?

---

## 1. Primary barrier (P0 product gap)

| Barrier | Mechanism | Justified? | Impact |
|---|---|---|---|
| Post-splash signed-out users land on `/auth` (after optional walkthrough) | `AppEntrypoint.signedOutDestination` + `AppBootstrapNotifier._destination` | **No** for discovery/marketing | Users cannot experience Owanbe value before commitment |
| Unwired `LandingScreen` | Not in `GoRouter` | N/A | Existing public UI unused as home |

This is the central authentication-first behavior OEFA must reverse **without** opening privileged or financial surfaces.

---

## 2. Necessary barriers (must remain)

| Action / surface | Why required |
|---|---|
| Complete ticket purchase / own digital ticket | Money movement, ownership, fraud |
| Publish event | Spam, liability, Phase 14 rules |
| Send invitations / manage private guest lists | Privacy, abuse |
| Create permanent organizer/vendor records | Identity binding (UO-08) |
| Vendor accept booking / contracts / CRM writes | Business commitments |
| Wallet, escrow, payouts, Quasar ops | Financial + KYC/KYB governance |
| Super Admin / staff / SOC | Privileged operations |
| Access another user’s tickets, drafts, messages | Privacy / BOLA |

---

## 3. Barriers that can become guest/public (with controls)

| Today | Proposed OEFA class | Conditions |
|---|---|---|
| Marketing home / how-it-works / help | PUBLIC | No private data; SEO-safe |
| Browse discover & public event detail | PUBLIC (already partial) | Published-only; DTO allowlist |
| Browse public vendors / packages | PUBLIC (partial) | Verified badges only if true |
| Ticket selection / price estimate | GUEST_INTERACTIVE | No capture/charge |
| Organizer planning wizard draft | GUEST_INTERACTIVE | No publish; retention limits |
| Vendor profile/catalogue draft | GUEST_INTERACTIVE | No publish; no CRM writes |
| Workspace UI chrome exploration | DEMO_PREVIEW | Isolated fixtures; labeled |
| RSVP via invitation token | PUBLIC (already) | Keep token security |

---

## 4. Session & identity facts

- Authenticated session = Supabase Auth JWT; Nest validates HS256/ES256 (+ JWKS).
- No first-class **guest session** identity exists.
- Local draft stores exist for discover UX (`saved_events_store`, `recently_viewed_events_store`) — device-local, not migration-grade.
- Password recovery and email verification are customer-public flows and must not route to Control Tower (recently hardened).

---

## 5. UX anti-patterns to avoid in OEFA

- Countdown coercion to register.
- Silent auto-charge after login.
- Demo balances presented as real wallets.
- Guest drafts becoming permanent organizer/vendor rows without explicit onboarding.

---

## Formal verdict

**`PASS`** — Barriers identified and classified. Implementation of removals requires Phase 1–7 approvals.
