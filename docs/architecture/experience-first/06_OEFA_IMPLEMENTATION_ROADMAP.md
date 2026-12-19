# 06 — OEFA Implementation Roadmap

**Phase:** 0 planning only  
**Strategy:** Audit → approve → incremental delivery → evidence → next gate  
**Constraint:** Preserve dirty WIP on `feature/owanbe-event-v2`; prefer isolated OEFA branch/worktree after G0

---

## 1. Complexity estimate

| Area | Complexity | Notes |
|---|---|---|
| Phase 1 public web IA in Flutter | M | Wire Landing + nav; SEO limited |
| Hybrid SSR public site | L–XL | New deploy surface; G1 decision |
| Guest session + drafts | L | Security-sensitive |
| Attendee guest checkout prep | M | Reuse discover/tickets UI |
| Organizer/vendor guest previews | L | Fixture isolation hard |
| Contextual auth + migration | L–XL | Idempotency + conflicts |
| Mobile parity | M | Shared policies |
| Governance + analytics | M | Super Admin flags |
| Full cert (Phase 10–11) | L | Depends on Quasar blockers for $ paths |

**Overall program:** Large (multi-gate). Do not attempt big-bang.

---

## 2. Phased plan & gates

| Phase | Scope | Gate | Exit evidence |
|---|---|---|---|
| **0** | Audit + plan (this pack) | **G0** | Docs 00–07; approval to start Phase 1 |
| **1** | Public website & navigation | G1 | Root ≠ forced `/auth`; shareable public IA; SEO approach chosen |
| **2** | Guest session + access policy | G2 | Session lifecycle; FE+BE policy; rate limits |
| **3** | Attendee guest experience | G3 | Discover→select→auth wall before pay |
| **4** | Organizer guest experience | G4 | Draft wizard + labeled Organizer preview |
| **5** | Vendor guest experience | G5 | Draft profile + labeled Vendor OS preview |
| **6** | Contextual auth gateway | G6 | Action-based prompts; dismissible |
| **7** | Intent continuation / migration | G7 | Idempotent bind; no auto-charge/publish |
| **8** | Mobile alignment | G8 | First-launch discover without forced register |
| **9** | Governance + analytics | G9 | Flags + conversion metrics (real) |
| **10** | Security & regression cert | G10 | Journeys A–F; negative tests |
| **11** | Staging readiness | G11 | Staging only; **prod requires separate authz** |

---

## 3. Required architectural decisions (ask at G0/G1)

1. **Public site host:** Flutter-only public layer vs hybrid SSR/SSG.  
2. **Guest draft persistence:** local-only vs short-TTL Nest drafts.  
3. **OEFA git strategy:** dedicated branch from clean merge vs worktree (recommended: `feature/oefa-phase1` worktree; leave current dirty tree untouched).  
4. **Feature flag store:** env flags vs Super Admin config table (start env; graduate).  
5. **Scope of Phase 1:** marketing+discover only vs include Plan/Marketplace shells.  
6. **Quasar dependency:** accept `PASS_WITH_CAVEATS` on paid checkout until QSR/OWB blockers clear.

---

## 4. Integration blockers (carry forward)

- Quasar QSR-BLK-01..05 / OWB-BLK-* remain open for live money UAT.
- Staging customer web (Dec 10) may be ahead of API image — reconcile before guest checkout E2E.
- Architecture freeze Phases 14–18: any commerce rule change needs explicit freeze exception.

---

## 5. Suggested feature flags (reconcile with existing config)

- `PUBLIC_WEBSITE_ENABLED`
- `GUEST_EXPERIENCE_ENABLED`
- `ATTENDEE_GUEST_EXPERIENCE_ENABLED`
- `ORGANIZER_GUEST_EXPERIENCE_ENABLED`
- `VENDOR_GUEST_EXPERIENCE_ENABLED`
- `WORKSPACE_PREVIEW_ENABLED`
- `CONTEXTUAL_AUTH_ENABLED`
- `GUEST_DRAFT_MIGRATION_ENABLED`
- `EXPERIENCE_ANALYTICS_ENABLED`

Flags must not bypass Nest authorization.

---

## 6. Immediate next step after G0

**Only if approved:** Phase 1 plan → implement public root experience (wire/replace signed-out destination), keep existing `/auth` reachable, no guest writes, no prod deploy.

---

## Formal verdict

**`PASS`** — Roadmap ready for G0 architectural approval. **STOP — no Phase 1 without authorization.**
