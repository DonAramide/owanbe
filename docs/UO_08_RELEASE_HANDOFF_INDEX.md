# UO-08 Release Handoff Index

Local release-candidate package for **controlled staging**. Live verification is **not** included.

This index is the current handoff pointer. **Phase R remains a historical investigation report and is not rewritten.** After Phase S implementation and Phase T independent audit, use the **current contract** in this index (and Phase S/T/U reports) for lookup and tenant authentication.

| | |
|---|---|
| **Handoff verdict** | `UO_08_RELEASE_HANDOFF_READY_WITH_WARNINGS` |
| **Live status** | `UO_08_LIVE_VERIFICATION_BLOCKED` |
| **Branch / HEAD** | `rv_code` @ `3c40da313251787aa47b15aac9516119208d9195` |
| **Current contract / evidence** | Phase S implementation + Phase T audit + [Phase U evidence closure](./UO_08_PHASE_U_FINAL_EVIDENCE_CLOSURE_REPORT.md) |
| **Historical investigation snapshot** | [UO_08_PHASE_R_FINAL_HARDENING_AND_RELEASE_HANDOFF_REPORT.md](./UO_08_PHASE_R_FINAL_HARDENING_AND_RELEASE_HANDOFF_REPORT.md) (R1/R2 were **open** in that document; they are **implemented** as of Phase S) |

Do not deploy `.kilo/worktrees/silken-kilogram` (`70129b4`). Deploy the `rv_code` working tree (uncommitted K–U) or an authorized commit of it.

---

## Chronology (do not collapse)

| Phase | Role | Status of R1-A / R2 |
|---|---|---|
| **R** | Investigation and handoff package. Public lookup attendance oracle and non-UUID `extractTenantId` documented as open. | **Historical.** Proposals only. Do not treat R’s API table as the live contract. |
| **S** | Approved remediations implemented: authenticated lookup (R1-A) and UUID tenant claims (R2). | **Implemented.** |
| **T** | Independent source audit of R1-A and R2. Spot-checked **57** tests (S+K+P). **Did not rerun** full Phase S Jest 418 / Flutter 318 / scratch / tsc / analyzer. | **Independently verified** with warnings (no HTTP 401 e2e; R docs stale). |
| **U** | Closed T’s HTTP evidence gap and reconciled this index. | HTTP 401 pipeline test added; this index is current. |

Phase G–Q reports remain valid for their own scope. They do not claim staging verification.

---

## Current contract (post-S, verified T/U)

- `POST /v1/public/ticket-invitations/lookup` **requires JWT**. It is not `@Public()`. Missing bearer → `401 AUTH_REQUIRED`. Invalid/expired token → `401 INVALID_TOKEN`.
- Trusted email and phone come from the authenticated **`users` row** (`id` + JWT tenant), not from JWT email and not from anonymous `X-Tenant-Id`.
- Request-body email/phone cannot override trusted contacts. Mismatch → `403 ENTITLEMENT_CONTACT_MISMATCH` before entitlement SQL.
- Ticket codes and entitlement IDs remain **redacted** on lookup cards.
- Authenticated tenant claims must match the established catalog UUID rule (`CATALOG_TENANT_UUID_RE` / `TenantHeaderGuard`). Missing, empty, or malformed claims → `401 INVALID_TOKEN`.
- `X-Tenant-Id` cannot mint or replace authenticated tenant context.
- Trusted service identities use the **same** validated tenant path (no special-case bypass).
- Organizer check-in still requires event ownership (`assertOrganizerOwnsEvent`).
- Flutter attendee hub uses authorized headers and does not send session email as the match key. Hub maps 401/403 to an empty card list (no false attendance; also conceals session expiry — documented UX trade-off, not changed).

Path name `public/ticket-invitations/lookup` is compatibility only.

---

## Phase reports (do not overwrite)

| Phase | Document | Role |
|---|---|---|
| B | [UO_08_PHASE_B_LOCAL_INVESTIGATION_ADDENDUM.md](./UO_08_PHASE_B_LOCAL_INVESTIGATION_ADDENDUM.md) | Early local investigation |
| C | [UO_08_PHASE_C_SCRATCH_DATABASE_VERIFICATION_REPORT.md](./UO_08_PHASE_C_SCRATCH_DATABASE_VERIFICATION_REPORT.md) | Scratch DB + local-dev auth gates |
| D | [UO_08_PHASE_D_DEFECT_REMEDIATION_REPORT.md](./UO_08_PHASE_D_DEFECT_REMEDIATION_REPORT.md) | Draft COALESCE / start upserts |
| E | [UO_08_PHASE_E_DEFECT_REMEDIATION_REPORT.md](./UO_08_PHASE_E_DEFECT_REMEDIATION_REPORT.md) | Follow-on defect remediations |
| F | [UO_08_PHASE_F_PHASE_E_REMEDIATION_REPORT.md](./UO_08_PHASE_F_PHASE_E_REMEDIATION_REPORT.md) | Role gates / LG5 |
| G | [UO_08_PHASE_G_FLUTTER_INTEGRATION_VERIFICATION_REPORT.md](./UO_08_PHASE_G_FLUTTER_INTEGRATION_VERIFICATION_REPORT.md) | Flutter identity/workspace integration |
| H | [UO_08_PHASE_H_STAGING_ACCESS_AND_LIVE_VERIFICATION_REPORT.md](./UO_08_PHASE_H_STAGING_ACCESS_AND_LIVE_VERIFICATION_REPORT.md) | Staging access incomplete |
| I | [UO_08_PHASE_I_FINAL_LOCAL_RELEASE_CANDIDATE_AUDIT.md](./UO_08_PHASE_I_FINAL_LOCAL_RELEASE_CANDIDATE_AUDIT.md) | Local RC with warnings |
| J | [UO_08_PHASE_J_SECURITY_AND_DATA_INTEGRITY_INVESTIGATION.md](./UO_08_PHASE_J_SECURITY_AND_DATA_INTEGRITY_INVESTIGATION.md) | J1–J4 investigation |
| K | [UO_08_PHASE_K_J1_J2_SECURITY_REMEDIATION_REPORT.md](./UO_08_PHASE_K_J1_J2_SECURITY_REMEDIATION_REPORT.md) | Claim IDOR + JWT tenant |
| L | [UO_08_PHASE_L_J3_DRAFT_INTEGRITY_REMEDIATION_REPORT.md](./UO_08_PHASE_L_J3_DRAFT_INTEGRITY_REMEDIATION_REPORT.md) | Completion freeze |
| M | [UO_08_PHASE_M_J4_METADATA_SYNC_RELIABILITY_REPORT.md](./UO_08_PHASE_M_J4_METADATA_SYNC_RELIABILITY_REPORT.md) | Post-commit metadataSync |
| N | [UO_08_PHASE_N_CONSOLIDATED_SECURITY_AND_RELEASE_VERIFICATION_REPORT.md](./UO_08_PHASE_N_CONSOLIDATED_SECURITY_AND_RELEASE_VERIFICATION_REPORT.md) | Independent K–M verify |
| O | [UO_08_PHASE_O_REMAINING_WARNINGS_INVESTIGATION_REPORT.md](./UO_08_PHASE_O_REMAINING_WARNINGS_INVESTIGATION_REPORT.md) | Remaining warnings |
| P | [UO_08_PHASE_P_REMAINING_WARNING_REMEDIATION_REPORT.md](./UO_08_PHASE_P_REMAINING_WARNING_REMEDIATION_REPORT.md) | O1/O2/O4/O5 |
| Q | [UO_08_PHASE_Q_INDEPENDENT_FULL_SYSTEM_RELEASE_AUDIT.md](./UO_08_PHASE_Q_INDEPENDENT_FULL_SYSTEM_RELEASE_AUDIT.md) | Independent full audit |
| R | [UO_08_PHASE_R_FINAL_HARDENING_AND_RELEASE_HANDOFF_REPORT.md](./UO_08_PHASE_R_FINAL_HARDENING_AND_RELEASE_HANDOFF_REPORT.md) | **Historical** handoff + R1/R2 proposals |
| S | [UO_08_PHASE_S_APPROVED_SECURITY_REMEDIATION_REPORT.md](./UO_08_PHASE_S_APPROVED_SECURITY_REMEDIATION_REPORT.md) | R1-A + R2 implemented |
| T | [UO_08_PHASE_T_INDEPENDENT_SECURITY_AND_STAGING_READINESS_AUDIT.md](./UO_08_PHASE_T_INDEPENDENT_SECURITY_AND_STAGING_READINESS_AUDIT.md) | Independent verification |
| U | [UO_08_PHASE_U_FINAL_EVIDENCE_CLOSURE_REPORT.md](./UO_08_PHASE_U_FINAL_EVIDENCE_CLOSURE_REPORT.md) | HTTP 401 evidence + this reconciliation |

Related: [UO_08_LIVE_IDENTITY_MULTIWORKSPACE_VERIFICATION_REPORT.md](./UO_08_LIVE_IDENTITY_MULTIWORKSPACE_VERIFICATION_REPORT.md), [infra/staging/DEPLOY_RUNBOOK.md](../infra/staging/DEPLOY_RUNBOOK.md).

Architecture, schema inventory, environment checklist, rollback, and mutation checklist remain in Phase R **except** where this index and Phase S/T/U supersede lookup/tenant/auth contract text. Staging example now includes `EMAIL_SECRETS_ENCRYPTION_KEY=` (Phase S).

---

## Security remediation register (current)

| ID | Status | Notes |
|---|---|---|
| J1–J4 | Remediated (K–M) | Independently verified N/Q/T spot-checks |
| O1, O2, O4, O5 | Remediated (P) | Lookup redaction now on authenticated path |
| O3 | Deferred | No reset UI |
| O6 | Rejected this program | No durable outbox |
| R1-A | **Implemented (S), verified (T), HTTP 401 evidence (U)** | JWT lookup; trusted `users` contacts |
| R2 | **Implemented (S), verified (T)** | UUID `extractTenantId` → 401 |

---

## Known warnings (preserved)

1. Live/staging unverified — **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
2. Hub maps 401/403 to an empty invitation list (no false attendance; conceals session expiry).
3. Authenticated lookup can still show unpublished event titles the caller already holds (no `events.status` filter).
4. Route path remains `public/` (compatibility).
5. Duplicate catalog UUID regex across files (drift risk).
6. O3 / O6 unchanged.
7. Analyzer baseline 439 (0 errors).
8. Uncommitted K–U working tree must be what is deployed (or an authorized commit of it).
9. Extra worktree `.kilo/.../silken-kilogram` must not be deployed.
10. Phase T did **not** rerun full Phase S suites (spot-check 57 only). Phase U ran focused HTTP + S + P tests, not the full 418/318.

Phase R’s old “R1/R2 open” and “lookup is Public” statements are **superseded**.

---

## Staging gate (unchanged)

Read-only staging verification still requires, independently:

- Staging Supabase project ref **other than** `iozdkiwcwblydsomxhxa`
- Staging API URL
- Public/anon key supplied out of band (never in chat)
- Approved sign-in method for `invify3@gmail.com`
- Approved read-only scope and access path
- Expected roles / workspaces / identities
- Confirmation that **no live mutation** is authorized

Until those exist, live status stays **`UO_08_LIVE_VERIFICATION_BLOCKED`**.
