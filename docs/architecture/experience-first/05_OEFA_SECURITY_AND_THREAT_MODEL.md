# 05 — OEFA Security and Threat Model

**Phase:** 0 (threat model + current controls; no new attack surface introduced by this phase)

---

## 1. Trust boundaries

| Zone | Actors | Assets |
|---|---|---|
| Public internet | Anonymous visitors | Public event/vendor DTOs, marketing content |
| Guest (future) | Temporary session | Drafts, shortlists, intents |
| Authenticated customer | Attendee/organizer/vendor users | PII, tickets, events, CRM, finances |
| Privileged | Staff / super_admin | Tenants, SOC, config, payouts ops |
| Payment rail | Quasar (+ PSP) | VA, transfers, webhooks |

---

## 2. Current controls (reuse)

- Supabase Auth + Nest `JwtAuthGuard` / JWKS-HS256 dual verify.
- `@Public()` explicit carve-out (but surface is wide — audit needed).
- Tenant claim requirements on authenticated JWT paths (UO-08 hardening).
- Throttling via `OwanbeThrottlerGuard`; security event recording on auth failures.
- Dual Flutter binary separation for Control Tower.
- Architecture freeze on finance/door/analytics truths.

---

## 3. Threats amplified by experience-first

| ID | Threat | Impact | Mitigations required in OEFA |
|---|---|---|---|
| T1 | BOLA on public event/vendor IDs | Private event leakage | Published-only queries; IDOR tests |
| T2 | Over-broad `@Public()` mutations | Guest writes business data | Action policy; separate read vs write public |
| T3 | Guest session fixation/hijack | Draft theft / migration abuse | Rotate on auth; bind intent to session; httpOnly |
| T4 | Unauthorized draft migration | Attach attacker draft to victim account | Ownership proof; idempotency; conflict UX |
| T5 | Replay migration / double purchase | Financial loss | Idempotency keys; revalidate stock/price; confirm step |
| T6 | Demo preview mutating prod | Data corruption | Isolated fixtures; no real service calls |
| T7 | Open redirects after auth | Phishing | Allowlisted return routes |
| T8 | Enumeration via discover/search | Privacy | Rate limits; constant-time where needed |
| T9 | Storage exhaustion via guest drafts | DoS | Size/TTL quotas; cleanup jobs |
| T10 | Guest financial ops | Direct $ loss | Hard deny; Quasar policy unchanged |
| T11 | XSS on public pages | Session/draft theft | Existing Flutter web CSP review; sanitize CMS later |
| T12 | Privileged route exposure on customer web | Control Tower leak | Keep binary + redirect denies |

---

## 4. Integration blockers (do not bury)

From `docs/QUASAR_BLOCKERS_AND_DEPENDENCIES.md` (still authoritative for money paths):

- **QSR-BLK-01..05** — Quasar test-plane / webhook / VA funding / transfer contract / credentials.
- **OWB-BLK-*** — Owanbe-side fail-closed webhook registration, isolation, env hygiene, observability gaps.
- **GOV-01** — Architecture freeze gate before modifying Phase 17 commerce files.

**OEFA implication:** Guest checkout continuation may restore UI selection, but **live payment certification remains BLOCKED** until Quasar staging UAT clears. Do not mock success as certification.

---

## 5. Privacy / retention (guest)

- Collect minimum fields; no passwords/OTPs/PAN in intents.
- Define TTL (proposal: 7 days drafts, shorter for intents).
- Analytics: no secrets; aggregate in Super Admin governance later.
- Do not index guest drafts or private events for SEO.

---

## Formal verdict

**`PASS_WITH_CAVEATS`** — Threat model documented. Caveat: exhaustive public endpoint field audit and live BOLA probes are deferred to Phase 2/10 (marked NOT_RUN here).
