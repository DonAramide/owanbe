# 14 — Public Route Access Matrix (Phase 1)

| Route | Class | Notes |
|---|---|---|
| `/` | Bootstrap | Splash only |
| `/home` | PUBLIC | Homepage |
| `/events`, `/events/:id` (limited) | PUBLIC | Existing discover |
| `/vendors` | PUBLIC | Existing catalogue |
| `/marketplace` | PUBLIC | Intro + link to vendors |
| `/plan` | PUBLIC | Intro only — no event create |
| `/experiences/*`, `/for-*`, `/how-it-works` | PUBLIC | Introductions |
| `/about` `/help` `/contact` `/pricing` `/privacy` `/terms` | PUBLIC | Static; content deps documented |
| `/auth` (+ recovery flows) | PUBLIC auth | Preserved |
| `/hub`, `/organizer`, `/attendee`, `/vendor` | AUTH_REQUIRED | Unchanged |
| `/super-admin` | PRIVILEGED | Customer binary blocked |
| `/checkout` | Legacy public route | Not promoted in Phase 1 nav; no Quasar cert |
