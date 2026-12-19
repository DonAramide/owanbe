# 24 — OEFA G1-R1 Execution Plan

**Authorization:** G1-R1 (Phase 1.1)  
**Worktree:** `C:\dev\owanbe-oefa-phase1` / `feature/oefa-phase1`  
**Baseline HEAD:** `36a2dcd` (verified match)  
**Original repo:** `C:\dev\owanbe` / `feature/owanbe-event-v2` — untouched by OEFA files  
**Date started:** 2026-12-17  

## Objective

Close outstanding G1 acceptance gaps with **local runtime** evidence. Phase 2 remains NOT AUTHORIZED.

## Workstream order

| ID | Workstream | Primary deliverable |
|---|---|---|
| A | Local runtime | `25_…ENVIRONMENT_REPORT.md` + serve logs |
| B | Browser E2E | `26_…BROWSER_E2E_CERTIFICATION.md` |
| C | Visual / responsive | `27_…`, `28_…` + screenshots under `evidence/g1-r1/` |
| D | Public API security | `29_…` + Jest/HTTP probes |
| E | Organizer Finance auth | `30_…` + negative matrix |
| G | Visibility / data integrity | `31_…` |
| F | Auth regression | `32_…` |
| H | Lighthouse / SEO | `33_…` |
| I | Feature flag rollback | `34_…` |
| J | Full regression | `35_…` |
| K | Traceability + closure | `36_…`, `37_…` |

## Local runtime strategy

1. **Customer Flutter Web** — `flutter build web` (release) with `PUBLIC_WEBSITE_ENABLED=true`; serve on `http://127.0.0.1:<port>` only.
2. **Nest API** — isolated local process when `.env` / DB available; otherwise unit/guard tests + documented frontend-only boundary.
3. **Browser** — Cursor IDE browser MCP + Chrome for screenshots/Lighthouse.
4. **No** staging/production deploy, tunnels, commits, or frozen-engine edits.

## Evidence root

`docs/architecture/experience-first/evidence/g1-r1/`

## Stop condition

After docs 24–37 and evidence package: **STOP** for architectural/visual review. Do not start Phase 2.
