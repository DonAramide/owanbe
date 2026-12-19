# 28 — Responsive Runtime Report (G1-R1)

**Verdict:** `PARTIAL_PASS`  
**Date:** 2026-12-17  

## Viewports required

| Viewport | Status |
|---|---|
| 1920×1080 | PARTIAL — Chrome headless capture incomplete for this pass |
| 1440×900 | PASS — primary browser MCP desktop evidence |
| 1024×768 | NOT_RUN / incomplete file set |
| 768×1024 | NOT_RUN / incomplete |
| 390×844 | PARTIAL — `12_welcome_360.png` / mobile intent captured earlier |
| 360×800 | PARTIAL — file present in evidence dir |

## Implementation notes

`PublicSiteShell` switches to drawer navigation when `EosResponsive.isMobile` is true. Desktop uses full top nav + footer.

## Gaps blocking full PASS

Complete screenshot set at all six mandated viewports with overflow checks was not fully retained for every public route in this session. Desktop public IA verified; mobile shell code path present and unit-tested for public classification.
