# 15 — Public API Consumption Register

| UI surface | API | Allowed | Security basis |
|---|---|---|---|
| Homepage featured events | `GET events` public list | Yes | Published discover rules |
| Discover | `GET events` / `GET events/:id` | Yes | Same |
| Vendors browse | `GET vendors`, `GET vendors/:id/services` | Yes | `@Public` catalogue + tenant header |
| Rentals catalogue (if linked later) | `GET rentals/catalog` | Yes (read) | Public read only |
| Organizer finance | any `/finance/*` | **No** | Not consumed; AUTH_REQUIRED via CommerceAuth |
| Ticket orders/payments | ticket-commerce | **No** in Phase 1 website CTAs | Quasar BLOCKED; AUTH_REQUIRED |
| Super Admin | — | **No** | Privileged |

Mock fallback: must remain `ALLOW_MOCK_PERSISTENCE_FALLBACK=false` for any live public claim.
