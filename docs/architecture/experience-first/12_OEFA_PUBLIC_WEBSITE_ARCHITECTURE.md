# 12 — Public Website Architecture

## Layers

| Layer | Implementation |
|---|---|
| Flag | `PublicWebsiteFlags` / `PUBLIC_WEBSITE_ENABLED` |
| Entry | `AppEntrypoint.signedOutDestination` / `signedInDestination` (web) → `/home` |
| Chrome | `PublicSiteShell` (header, drawer, footer) |
| Pages | `PublicHomeScreen`, experience/content screens, existing `DiscoverScreen`, `/vendors` |
| Data | `publicEventsProvider` → Nest public events API; mock fallback must stay off for live claims |
| Auth | Existing `/auth`; Continue to Workspace → `WorkspaceLifecycle.postLoginDestination` |

## Hybrid-ready contracts

- Stable public paths in `ExperienceRoutes`  
- Published-only event visibility rules remain Nest-owned  
- No Flutter-only persistence for canonical public inventory
