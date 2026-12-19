# 33 — Lighthouse and SEO Evidence (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Architecture recommendation:** `OPTION_A_ACCEPTABLE_WITH_LIMITATIONS`  
**Date:** 2026-12-17  

## Laboratory measurement (local release build)

Command:

```text
npx lighthouse http://127.0.0.1:4173/ --preset=desktop --only-categories=performance,accessibility,best-practices,seo
```

Evidence: `evidence/g1-r1/lighthouse_root.report.html` / `.json`

| Category | Score (0–1) |
|---|---|
| Performance | 0.46 |
| Accessibility | 0.87 |
| Best Practices | 0.77 |
| SEO | 1.00 |

| Metric | Lab value |
|---|---|
| FCP | 0.2 s |
| LCP | 2.6 s |
| CLS | 0 |
| TBT | 1,570 ms |

**Note:** TBT is **not** real-user INP. These are localhost laboratory results, not field RUM.

Earlier attempts failed with Chrome interstitial while the static server was down — discarded as invalid.

## SEO / metadata inspection

| Item | Status |
|---|---|
| `<title>` | `owambe` / `Owambe` (generic) |
| Meta description | Still default *“A new Flutter project.”* in `build/web/index.html` |
| Canonical / OG | Not implemented route-level |
| Robots / sitemap | Not configured for Phase 1 |
| Crawlability | Hash routing (`#/welcome`) limits clean public URLs for crawlers |
| Indexing claim | **Not claimed** from localhost |

## Decision

**OPTION_A_ACCEPTABLE_WITH_LIMITATIONS** — Flutter Web Option A remains acceptable for Phase 1 public foundation with documented SEO/SSR gaps. Option B (SSR/SSG) evaluation is **not** authorized for implementation now; may be proposed later if SEO requirements harden.
