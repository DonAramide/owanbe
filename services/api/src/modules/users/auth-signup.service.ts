import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Inject,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../database/database.tokens';
import type { JwtUser, OwanbeRole } from '../../common/types/jwt-user';
import { RolesService } from '../../roles/roles.service';
import { SupabaseAdminService } from '../../integrations/supabase/supabase-admin.service';
import type { MetadataSyncOutcome } from '../../integrations/supabase/supabase-metadata-sync.types';
import { WorkspaceService } from './workspace.service';
import { workspacePrimaryRole, type WorkspaceCode } from './workspace.util';
import {
  onboardingCompleteForPortal,
  portalFromRoles,
  portalToPrimaryRole,
  rolesMatchPortal,
  type SignupPortal,
} from './portal.util';

export interface CompleteSignupResult {
  userId: string;
  portal: SignupPortal;
  roles: OwanbeRole[];
  signupPortal: SignupPortal;
  onboardingComplete: boolean;
  isNewRegistration: boolean;
  /** Post-commit Supabase app_metadata mirror status (DB is authoritative). */
  metadataSync?: MetadataSyncOutcome;
}

export interface ValidatePortalResult {
  userId: string;
  portal: SignupPortal;
  roles: OwanbeRole[];
  signupPortal: SignupPortal;
  onboardingComplete: boolean;
}

export interface PortalLookupResult {
  registered: boolean;
  portal?: SignupPortal;
  signupPortal?: SignupPortal;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string | null;
  signup_portal_deprecated: SignupPortal | null;
  onboarding_complete: boolean;
}

@Injectable()
export class AuthSignupService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly rolesService: RolesService,
    private readonly supabaseAdmin: SupabaseAdminService,
    private readonly workspaces: WorkspaceService,
  ) {}

  async completeSignup(
    user: JwtUser,
    portal: SignupPortal,
    displayNameHint?: string,
  ): Promise<CompleteSignupResult> {
    if (portal === 'admin') {
      throw new ForbiddenException({
        code: 'ADMIN_PROVISIONED',
        message: 'Admin accounts are provisioned by platform staff',
      });
    }

    const email = user.email?.trim();
    if (!email) {
      throw new UnprocessableEntityException({
        code: 'EMAIL_REQUIRED',
        message: 'Authenticated user must have an email to complete signup',
      });
    }

    const client = await this.pool.connect();
    let isNewRegistration = false;
    let row: UserRow | null = null;
    try {
      await client.query('BEGIN');

      const emailOwner = await this.findUserByEmail(client, user.tenantId, email);
      if (emailOwner && emailOwner.id !== user.userId) {
        throw new ConflictException({
          code: 'ROLE_MISMATCH',
          message: 'This email is already registered to another Owambe account',
        });
      }

      row = await this.findUserById(client, user.tenantId, user.userId);
      const existingRoles = row ? await this.loadRoleCodes(client, row.id) : [];

      if (row?.signup_portal_deprecated && row.signup_portal_deprecated !== portal) {
        throw new ConflictException({
          code: 'ROLE_MISMATCH',
          message: `Account is registered for the ${row.signup_portal_deprecated} portal, not ${portal}`,
        });
      }

      if (existingRoles.length > 0 && !rolesMatchPortal(existingRoles, portal)) {
        const actual = portalFromRoles(existingRoles);
        throw new ConflictException({
          code: 'ROLE_MISMATCH',
          message: actual
            ? `Account is registered for the ${actual} portal, not ${portal}`
            : 'Account roles do not match this portal',
        });
      }

      const roleCode = portalToPrimaryRole(portal);
      const onboardingComplete = row?.onboarding_complete ?? onboardingCompleteForPortal(portal);

      if (!row) {
        isNewRegistration = true;
        row = await this.insertUser(client, {
          userId: user.userId,
          tenantId: user.tenantId,
          email,
          displayName: displayNameHint?.trim() || email.split('@')[0],
          portal,
          onboardingComplete,
        });
        await this.assignSingleRole(client, row.id, roleCode);
      } else if (existingRoles.length === 0) {
        isNewRegistration = true;
        await client.query(
          `UPDATE users
           SET signup_portal_deprecated = COALESCE(signup_portal_deprecated, $3),
               onboarding_complete = COALESCE(onboarding_complete, $4),
               status = 'active',
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2`,
          [row.id, user.tenantId, portal, onboardingComplete],
        );
        row.signup_portal_deprecated = row.signup_portal_deprecated ?? portal;
        await this.assignSingleRole(client, row.id, roleCode);
      } else if (!row.signup_portal_deprecated) {
        await client.query(
          `UPDATE users SET signup_portal_deprecated = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2`,
          [row.id, user.tenantId, portal],
        );
        row.signup_portal_deprecated = portal;
      }

      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection already broken; the original error is what matters */
      }
      throw err;
    } finally {
      client.release();
    }

    if (!row) {
      throw new UnprocessableEntityException({
        code: 'SIGNUP_INCOMPLETE',
        message: 'Signup transaction completed without a user row',
      });
    }

    // Post-commit side effects only — sync failure must not look like signup failure (J4 / Phase M).
    const roles = await this.loadRoleCodes(this.pool, row.id);
    this.rolesService.invalidate(user.tenantId, user.userId);
    const metadataSync = await this.supabaseAdmin.syncUserAppMetadataReliable({
      userId: user.userId,
      tenantId: user.tenantId,
      roles,
      signupPortal: row.signup_portal_deprecated ?? portal,
      onboardingComplete: row.onboarding_complete,
    });

    return {
      userId: row.id,
      portal,
      roles,
      signupPortal: (row.signup_portal_deprecated ?? portal) as SignupPortal,
      onboardingComplete: row.onboarding_complete,
      isNewRegistration,
      metadataSync,
    };
  }

  async validatePortal(user: JwtUser, portal: SignupPortal): Promise<ValidatePortalResult> {
    const row = await this.findUserById(this.pool, user.tenantId, user.userId);
    if (!row) {
      throw new NotFoundException({
        code: 'NOT_REGISTERED',
        message: 'Complete signup for this portal before signing in',
      });
    }

    const roles = await this.loadRoleCodes(this.pool, row.id);
    if (roles.length === 0) {
      throw new NotFoundException({
        code: 'NOT_REGISTERED',
        message: 'Complete signup for this portal before signing in',
      });
    }

    const signupPortal = (row.signup_portal_deprecated ?? portalFromRoles(roles)) as SignupPortal | null;
    if (signupPortal && signupPortal !== portal) {
      throw new ConflictException({
        code: 'ROLE_MISMATCH',
        message: `Account is registered for the ${signupPortal} portal, not ${portal}`,
      });
    }

    if (!rolesMatchPortal(roles, portal)) {
      const actual = portalFromRoles(roles);
      throw new ConflictException({
        code: 'ROLE_MISMATCH',
        message: actual
          ? `Account is registered for the ${actual} portal, not ${portal}`
          : 'Account roles do not match this portal',
      });
    }

    return {
      userId: row.id,
      portal,
      roles,
      signupPortal: (signupPortal ?? portal) as SignupPortal,
      onboardingComplete: row.onboarding_complete,
    };
  }

  async lookupPortalByEmail(tenantId: string, email: string): Promise<PortalLookupResult> {
    const normalized = email.trim().toLowerCase();
    if (!normalized.includes('@')) {
      throw new UnprocessableEntityException({
        code: 'INVALID_EMAIL',
        message: 'A valid email address is required',
      });
    }

    const { rows } = await this.pool.query<UserRow & { roles: string[] | null }>(
      `SELECT u.id, u.email, u.display_name, u.signup_portal_deprecated, u.onboarding_complete,
        COALESCE(array_agg(r.code ORDER BY r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       WHERE u.tenant_id = $1 AND u.email_normalized = $2
       GROUP BY u.id, u.email, u.display_name, u.signup_portal_deprecated, u.onboarding_complete`,
      [tenantId, normalized],
    );

    const row = rows[0];
    if (!row) {
      return { registered: false };
    }

    const roles = (row.roles ?? []) as OwanbeRole[];
    const portal = (row.signup_portal_deprecated ?? portalFromRoles(roles)) as SignupPortal | undefined;
    if (!portal) {
      return { registered: true };
    }

    return {
      registered: true,
      portal,
      signupPortal: portal,
    };
  }

  async migrateUserPortal(
    tenantId: string,
    actorUserId: string,
    email: string,
    targetPortal: SignupPortal,
    reason: string,
  ): Promise<CompleteSignupResult> {
    const row = await this.findUserByEmail(this.pool, tenantId, email);
    if (!row) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found for email' });
    }

    const roleCode = portalToPrimaryRole(targetPortal);
    const onboardingComplete = onboardingCompleteForPortal(targetPortal);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE users
         SET signup_portal_deprecated = $3, onboarding_complete = $4, updated_at = now()
         WHERE id = $1 AND tenant_id = $2`,
        [row.id, tenantId, targetPortal, onboardingComplete],
      );
      await client.query(`DELETE FROM user_roles WHERE user_id = $1`, [row.id]);
      await this.assignSingleRole(client, row.id, roleCode);
      await client.query(
        `INSERT INTO audit_log (tenant_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, $2, 'user.portal_migrated', 'user', $3, $4::jsonb)`,
        [
          tenantId,
          actorUserId,
          row.id,
          JSON.stringify({ email, targetPortal, reason }),
        ],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    this.rolesService.invalidate(tenantId, row.id);
    const roles = await this.loadRoleCodes(this.pool, row.id);
    const metadataSync = await this.supabaseAdmin.syncUserAppMetadataReliable({
      userId: row.id,
      tenantId,
      roles,
      signupPortal: targetPortal,
      onboardingComplete,
    });

    return {
      userId: row.id,
      portal: targetPortal,
      roles,
      signupPortal: targetPortal,
      onboardingComplete,
      isNewRegistration: false,
      metadataSync,
    };
  }

  /**
   * Public orchestration & transaction-boundary owner for `POST /v1/auth/complete-onboarding`.
   *
   * Exact responsibilities:
   * 1. **Account-anchor precondition (pre-transaction):** Verifies the authenticated user's row
   *    exists in `users` for `(tenantId, userId)`, materialising it via `WorkspaceService.ensureUser`
   *    when missing. For workspace-scoped calls (`input.workspace` set), `displayName` is NOT
   *    forwarded to `ensureUser` so workspace business/organizer names never leak into canonical
   *    `users.display_name` (UO-06).
   * 2. **Single atomic database transaction (`BEGIN` -> `lockUserWorkspaceWrites` -> writes -> `COMMIT`):**
   *    Checks out one `PoolClient`, opens `BEGIN`, acquires the per-user transaction-scoped advisory
   *    lock (`pg_advisory_xact_lock(hashtext('owanbe:workspace:<userId>'))`), and either:
   *    - delegates workspace completion (`client | organizer | vendor`) to
   *      `markWorkspaceOnboardingComplete(client, ...)` on the **same `PoolClient`** without touching
   *      `users.display_name`, `users.phone_e164`, or `users.onboarding_complete`; or
   *    - executes legacy universal completion (`input.workspace` omitted) on `users` on the same
   *      `PoolClient`.
   *    Any failure at any stage executes `ROLLBACK` (swallowing secondary rollback errors on a
   *    broken socket so the root error propagates) and releases `client` in `finally`.
   * 3. **Post-commit external side effects (strictly outside the transaction, only after `COMMIT`):**
   *    Invalidates `RolesService` cache, reloads committed roles and `users` state from `PG_POOL`,
   *    and synchronises Supabase Auth `app_metadata` via
   *    `SupabaseAdminService.syncUserAppMetadataReliable` (bounded retries + deferred same-process
   *    recovery). Sync transport failures never convert a committed primary operation into an
   *    ordinary API failure; the response includes `metadataSync` status instead.
   */
  async completeOnboarding(
    user: JwtUser,
    input?: {
      displayName?: string;
      phoneE164?: string;
      workspace?: WorkspaceCode;
    },
  ): Promise<{ userId: string; onboardingComplete: boolean; metadataSync?: MetadataSyncOutcome }> {
    let row = await this.findUserById(this.pool, user.tenantId, user.userId);
    if (!row) {
      await this.workspaces.ensureUser(user, input?.workspace ? undefined : input?.displayName);
      row = await this.findUserById(this.pool, user.tenantId, user.userId);
      if (!row) {
        throw new NotFoundException({
          code: 'NOT_REGISTERED',
          message: 'Complete signup before finishing onboarding',
        });
      }
    }

    const displayName = input?.displayName?.trim();
    const phoneE164 = input?.phoneE164?.trim();

    // LG5: every database write that makes up "complete onboarding" (role assignment, business /
    // workspace row, profile row, final completion flag) runs on ONE transaction client, so a
    // failure at any stage rolls back all of them. The per-user advisory lock serialises
    // concurrent requests, so retries and double submits cannot create duplicate roles,
    // businesses or profiles. External side effects (Supabase app_metadata sync) run only after
    // COMMIT, below.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.workspaces.lockUserWorkspaceWrites(client, user.userId);
      if (input?.workspace) {
        // Workspace completion is scoped to that workspace's own records. It NEVER writes the
        // canonical personal fields (users.display_name / users.phone_e164) and NEVER sets the
        // universal profile flag (users.onboarding_complete); that is owned by PATCH /me/profile.
        await this.markWorkspaceOnboardingComplete(client, user, input.workspace, displayName);
      } else {
        // Legacy universal completion (no workspace supplied), retained for API compatibility.
        await client.query(
          `UPDATE users
           SET display_name = COALESCE(NULLIF($3, ''), display_name),
               phone_e164 = COALESCE(NULLIF($4, ''), phone_e164),
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2`,
          [user.userId, user.tenantId, displayName ?? '', phoneE164 ?? ''],
        );
        await client.query(
          `UPDATE users SET onboarding_complete = true, updated_at = now()
           WHERE id = $1 AND tenant_id = $2`,
          [user.userId, user.tenantId],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection already broken; the original error is what matters */
      }
      throw err;
    } finally {
      client.release();
    }

    this.rolesService.invalidate(user.tenantId, user.userId);
    const roles = await this.loadRoleCodes(this.pool, user.userId);
    const refreshed = await this.findUserById(this.pool, user.tenantId, user.userId);
    // Post-commit only: DB success must not be returned as an ordinary API failure (J4 / Phase M).
    const metadataSync = await this.supabaseAdmin.syncUserAppMetadataReliable({
      userId: user.userId,
      tenantId: user.tenantId,
      roles,
      signupPortal: refreshed?.signup_portal_deprecated ?? row.signup_portal_deprecated,
      onboardingComplete: refreshed?.onboarding_complete ?? true,
    });

    return {
      userId: user.userId,
      onboardingComplete: refreshed?.onboarding_complete ?? true,
      metadataSync,
    };
  }

  /**
   * Private transaction-participating worker for completing a single workspace (`client`,
   * `organizer`, or `vendor`).
   *
   * Exact responsibilities & preconditions:
   * - **Precondition:** Caller (`completeOnboarding`) owns connection checkout/release, `BEGIN` /
   *   `COMMIT` / `ROLLBACK`, and already holds `WorkspaceService.lockUserWorkspaceWrites(client, user.userId)`.
   * - **Never** opens/commits/rolls back a transaction, **never** queries `this.pool` directly,
   *   **never** mutates `users`, and **never** performs cache invalidation or Supabase calls.
   * - Executes all workspace completion stages on `client` in strict sequence:
   *   1. **Role assignment (`roles` -> `user_roles`):** Resolves `workspacePrimaryRole(workspace)`
   *      in `roles` (throwing `422 ROLE_NOT_CONFIGURED` so the caller rolls back rather than
   *      committing a completed profile without a role) and grants `(user_id, role_id)` with
   *      `ON CONFLICT (user_id, role_id) DO NOTHING`.
   *   2. **Business entity ensure (`organizers` / `vendors`, when applicable):** Calls
   *      `ensureOrganizerBusinessRow(client, ...)` or `ensureVendorBusinessRow(client, ...)` on
   *      `client` to reuse or create the `(tenant_id, owner_user_id)` business row.
   *   3. **Profile upsert & completion (`attendee_profiles` / `organizer_profiles` / `vendor_profiles`):**
   *      Upserts on `(tenant_id, user_id)` setting `onboarding_step = 'complete'`, preserving prior
   *      `activated_at`, business FK, saved `display_name` / `business_name` (when `displayName` is
   *      omitted/blank), and `onboarding_draft` across idempotent retries.
   */
  private async markWorkspaceOnboardingComplete(
    client: PoolClient,
    user: JwtUser,
    workspace: WorkspaceCode,
    displayName?: string,
  ): Promise<void> {
    const name = displayName?.trim() || user.email?.split('@')[0] || 'User';
    const roleCode = workspacePrimaryRole(workspace);
    const { rows: roleRows } = await client.query<{ id: number }>(
      `SELECT id FROM roles WHERE code = $1`,
      [roleCode],
    );
    const roleId = roleRows[0]?.id;
    if (!roleId) {
      throw new UnprocessableEntityException({
        code: 'ROLE_NOT_CONFIGURED',
        message: `Role "${roleCode}" is not configured in the database`,
      });
    }
    await client.query(
      `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [user.userId, roleId],
    );
    switch (workspace) {
      case 'client':
        await client.query(
          `INSERT INTO attendee_profiles (tenant_id, user_id, onboarding_step, activated_at, updated_at)
           VALUES ($1, $2, 'complete', now(), now())
           ON CONFLICT (tenant_id, user_id) DO UPDATE SET
             onboarding_step = 'complete',
             activated_at = COALESCE(attendee_profiles.activated_at, now()),
             updated_at = now()`,
          [user.tenantId, user.userId],
        );
        break;
      case 'organizer': {
        const organizerId = await this.workspaces.ensureOrganizerBusinessRow(client, user, name);
        await client.query(
          `INSERT INTO organizer_profiles (tenant_id, user_id, organizer_id, display_name, onboarding_step, profile_completion_pct, activated_at, updated_at)
           VALUES ($1, $2, $3, $4, 'complete', 100, now(), now())
           ON CONFLICT (tenant_id, user_id) DO UPDATE SET
             organizer_id = COALESCE(organizer_profiles.organizer_id, EXCLUDED.organizer_id),
             display_name = COALESCE(NULLIF($5, ''), organizer_profiles.display_name),
             onboarding_step = 'complete',
             profile_completion_pct = 100,
             activated_at = COALESCE(organizer_profiles.activated_at, now()),
             updated_at = now()`,
          [user.tenantId, user.userId, organizerId, name, displayName?.trim() ?? ''],
        );
        break;
      }
      case 'vendor': {
        const vendorId = await this.workspaces.ensureVendorBusinessRow(client, user, name);
        await client.query(
          `INSERT INTO vendor_profiles (tenant_id, user_id, vendor_id, business_name, onboarding_step, profile_completion_pct, activated_at, updated_at)
           VALUES ($1, $2, $3, $4, 'complete', 100, now(), now())
           ON CONFLICT (tenant_id, user_id) DO UPDATE SET
             vendor_id = COALESCE(vendor_profiles.vendor_id, EXCLUDED.vendor_id),
             business_name = COALESCE(NULLIF($5, ''), vendor_profiles.business_name),
             onboarding_step = 'complete',
             profile_completion_pct = 100,
             activated_at = COALESCE(vendor_profiles.activated_at, now()),
             updated_at = now()`,
          [user.tenantId, user.userId, vendorId, name, displayName?.trim() ?? ''],
        );
        break;
      }
    }
  }

  private async findUserById(
    db: Pool | PoolClient,
    tenantId: string,
    userId: string,
  ): Promise<UserRow | null> {
    const { rows } = await db.query<UserRow>(
      `SELECT id, email, display_name, signup_portal_deprecated, onboarding_complete
       FROM users WHERE id = $1 AND tenant_id = $2`,
      [userId, tenantId],
    );
    return rows[0] ?? null;
  }

  private async findUserByEmail(
    db: Pool | PoolClient,
    tenantId: string,
    email: string,
  ): Promise<UserRow | null> {
    const { rows } = await db.query<UserRow>(
      `SELECT id, email, display_name, signup_portal_deprecated, onboarding_complete
       FROM users WHERE tenant_id = $1 AND email_normalized = lower(trim($2))`,
      [tenantId, email],
    );
    return rows[0] ?? null;
  }

  private async insertUser(
    client: PoolClient,
    input: {
      userId: string;
      tenantId: string;
      email: string;
      displayName: string;
      portal: SignupPortal;
      onboardingComplete: boolean;
    },
  ): Promise<UserRow> {
    const { rows } = await client.query<UserRow>(
      `INSERT INTO users (id, tenant_id, email, display_name, status, signup_portal_deprecated, onboarding_complete)
       VALUES ($1, $2, $3, $4, 'active', $5, $6)
       RETURNING id, email, display_name, signup_portal_deprecated, onboarding_complete`,
      [
        input.userId,
        input.tenantId,
        input.email,
        input.displayName,
        input.portal,
        input.onboardingComplete,
      ],
    );
    return rows[0]!;
  }

  private async loadRoleCodes(db: Pool | PoolClient, userId: string): Promise<OwanbeRole[]> {
    const { rows } = await db.query<{ code: string }>(
      `SELECT r.code FROM user_roles ur
       INNER JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1`,
      [userId],
    );
    return rows.map((r) => r.code as OwanbeRole);
  }

  private async assignSingleRole(
    client: PoolClient,
    userId: string,
    roleCode: OwanbeRole,
  ): Promise<void> {
    const { rows } = await client.query<{ id: number }>(
      `SELECT id FROM roles WHERE code = $1`,
      [roleCode],
    );
    const roleId = rows[0]?.id;
    if (!roleId) {
      throw new UnprocessableEntityException({
        code: 'ROLE_NOT_CONFIGURED',
        message: `Role "${roleCode}" is not configured in the database`,
      });
    }
    await client.query(`DELETE FROM user_roles WHERE user_id = $1`, [userId]);
    await client.query(
      `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [userId, roleId],
    );
  }
}
