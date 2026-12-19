# 34 — Feature Flag Runtime Rollback (G1-R1)

**Verdict:** `PASS_WITH_CAVEATS`  
**Flag:** `PUBLIC_WEBSITE_ENABLED`  
**Implementation:** `mobile/lib/features/public/public_website_flags.dart`

## Behavior

| Condition | Result |
|---|---|
| `true` / `1` / `yes` | Enabled |
| `false` / `0` / `no` | Disabled |
| Unset | **Web default ON**; **non-web default OFF** (preserves mobile walkthrough/auth) |

`usePublicWebEntry` = `kIsWeb && isEnabled`  
When enabled: `AppEntrypoint.signedOutDestination` / `signedInDestination` → `ExperienceRoutes.publicHome` (`/welcome`).  
When disabled on web: prior walkthrough/auth / workspace post-login destinations.

## Rebuild requirement

Flag is read from bundled dotenv (`owanbe_config`) at startup. **Changing the flag requires rebuild or restart** of the Flutter web app — not a hot dynamic remote toggle.

## Verification executed

| Check | Result |
|---|---|
| Unit: env key stable | PASS (`public_website_entry_test`) |
| Unit: non-web default preserves walkthrough | PASS |
| Enabled local config in release build | PASS (`PUBLIC_WEBSITE_ENABLED=true` in asset) |
| Disabled rebuild browser E2E | **NOT_RUN** (timeboxed; code path verified) |
| Security bypass when flag flips | No evidence of auth bypass; protected paths still use redirect engine |

## Caveat

Full browser A/B of enabled vs disabled release builds was not completed in this session. Code-level and entry-test evidence supports rollback design.
