import { ForbiddenException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { OwanbeRole } from '../../common/types/jwt-user';
import { hasWorkspaceRole, type WorkspaceCode } from '../users/workspace.util';

const ERROR_CODE: Record<WorkspaceCode, string> = {
  client: 'ATTENDEE_WORKSPACE_REQUIRED',
  organizer: 'ORGANIZER_WORKSPACE_REQUIRED',
  vendor: 'VENDOR_WORKSPACE_REQUIRED',
};

const LABEL: Record<WorkspaceCode, string> = {
  client: 'Attendee',
  organizer: 'Organizer',
  vendor: 'Vendor',
};

/** True when the user holds a role that belongs to `workspace` (read-only query). */
export async function userHasWorkspaceRole(
  db: Pool | PoolClient,
  userId: string,
  workspace: WorkspaceCode,
): Promise<boolean> {
  const { rows } = await db.query<{ code: string }>(
    `SELECT r.code
       FROM user_roles ur
       INNER JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = $1`,
    [userId],
  );
  return hasWorkspaceRole(
    rows.map((r) => r.code as OwanbeRole),
    workspace,
  );
}

/**
 * Authorization gate for workspace-scoped profile WRITES (PUT/PATCH).
 *
 * Must run BEFORE any INSERT/UPDATE. It never grants roles and never creates rows: roles are
 * granted only by the authorized onboarding paths (POST /me/roles/activate, signup,
 * POST /auth/complete-onboarding). Throws 403 `<WORKSPACE>_WORKSPACE_REQUIRED` otherwise.
 */
export async function assertWorkspaceRole(
  db: Pool | PoolClient,
  userId: string,
  workspace: WorkspaceCode,
  action = 'saving a profile',
): Promise<void> {
  if (!(await userHasWorkspaceRole(db, userId, workspace))) {
    throw new ForbiddenException({
      code: ERROR_CODE[workspace],
      message: `Activate the ${LABEL[workspace]} workspace before ${action}`,
    });
  }
}
