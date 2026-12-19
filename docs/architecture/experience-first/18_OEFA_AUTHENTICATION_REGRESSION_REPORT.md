# 18 — Authentication Regression Report

| Check | Result |
|---|---|
| Anonymous `/home` allowed | PASS (unit) |
| Anonymous `/organizer` → `/auth` | PASS (unit) |
| Admin binary entry unchanged | PASS (code: admin still `adminAuth`) |
| Mobile signed-out walkthrough/auth preserved when flag off / non-web | PASS (unit + flag logic) |
| Password recovery routes still registered | PASS (router) |
| Full login/registration E2E | **NOT_RUN** |
| Staff/admin isolation E2E | **NOT_RUN** |

**Verdict: `PARTIAL_PASS`**
