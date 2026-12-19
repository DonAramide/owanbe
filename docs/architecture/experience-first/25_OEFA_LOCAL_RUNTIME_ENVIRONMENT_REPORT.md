# 25 — Local Runtime Environment Report (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Date:** 2026-12-17  

## Customer Flutter Web

| Item | Value |
|---|---|
| Worktree | `C:\dev\owanbe-oefa-phase1\mobile` |
| Build | `flutter build web --release --no-wasm-dry-run` |
| Evidence | `evidence/g1-r1/build_web_release.log`, `build_web_release_r2.log`, `build_web_release_r3.log` |
| Serve | `npx serve build/web -l tcp://127.0.0.1:4173` |
| URL | `http://127.0.0.1:4173/` (loopback only) |
| Flag | `PUBLIC_WEBSITE_ENABLED=true` |
| API base | `http://127.0.0.1:8080/v1` |
| Browser | Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) + Cursor IDE browser |

### Caveats

- Initial stub config used `example.supabase.co` (failed hostname validation). Replaced with synthetic local-only ref `oefag1r1localtest01.supabase.co` for boot certification — **not** a production Supabase project.
- Real Supabase session/login against a live project was **not** used (no production credential import).

## Local Nest API

| Item | Value |
|---|---|
| Command | `npm run start` in `services/api` |
| Listen | `http://127.0.0.1:8080` |
| Database | Docker `owanbe-postgres` → `localhost:5436/owanbe` |
| Quasar | `QUASAR_LIVE_ENABLED=false`, reconcile disabled |
| Env | Isolated `.env` created from example pattern (no copy of original-repo secrets) |
| Evidence | `evidence/g1-r1/nest_start.log`, `nest_env_isolation_note.txt` |

### Caveats

- `/health` returned 404; versioned business routes under `/v1` responded.
- `GET /v1/vendors` and `GET /v1/rentals/catalog` returned HTTP 500 due to local schema drift (`errorMissingColumn`) — environment limitation, not treated as auth bypass.
- Notification/webhook background sweeps logged missing relations/columns (non-blocking for finance denial probes).

## Isolation

- No staging/production deploy.
- No public tunnel.
- Original repo `C:\dev\owanbe` untouched by OEFA public website files (`ABSENT_OK`).
- Fingerprint: `evidence/g1-r1/00_REPO_FINGERPRINT.txt`.
