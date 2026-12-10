import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { deriveWorkspaceStatus, type WorkspaceCode } from '../src/modules/users/workspace.util';
import { normalizeE164Phone } from '../src/modules/users/phone.util';
import { UsersService } from '../src/modules/users/users.service';
import { WorkspaceService } from '../src/modules/users/workspace.service';
import { AuthSignupService } from '../src/modules/users/auth-signup.service';
import type { JwtUser, OwanbeRole } from '../src/common/types/jwt-user';

/**
 * UO-01 / UO-02 / UO-06 / UO-07 — universal profile vs workspace independence.
 * Uses mocked pools only; no database, no network, no live account is touched.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0b012085-1753-495b-8a8a-2ba7ba9e9bbf';
const ALL_ROLES: OwanbeRole[] = ['client', 'organizer', 'vendor'];

type Row = Record<string, unknown>;

function status(
  workspace: WorkspaceCode,
  overrides: Partial<Parameters<typeof deriveWorkspaceStatus>[0]> = {},
) {
  return deriveWorkspaceStatus({
    workspace,
    roles: ALL_ROLES,
    userStatus: 'active',
    onboardingStep: null,
    profileCompletionPct: 0,
    activatedAt: null,
    ...overrides,
  });
}

describe('deriveWorkspaceStatus (UO-01: independent workspace completion)', () => {
  it('does not take any universal-profile input', () => {
    // The universal flag was removed from the contract entirely; it cannot influence status.
    const input = {
      workspace: 'organizer' as WorkspaceCode,
      roles: ALL_ROLES,
      userStatus: 'active',
      onboardingStep: 'profile',
      profileCompletionPct: 0,
      activatedAt: null,
      userOnboardingComplete: true,
    } as unknown as Parameters<typeof deriveWorkspaceStatus>[0];
    expect(deriveWorkspaceStatus(input).status).toBe('in_progress');
  });

  it.each<[WorkspaceCode, string]>([
    ['client', 'in_progress'],
    ['organizer', 'profile'],
    ['vendor', 'personal'],
  ])('keeps %s in_progress while its own onboarding is incomplete', (ws, step) => {
    const s = status(ws, { onboardingStep: step });
    expect(s.status).toBe('in_progress');
    expect(s.activatedAt).toBeNull();
    expect(s.profileCompletionPct).toBe(0);
  });

  it('activates only the workspace whose own record is complete (attendee)', () => {
    expect(status('client', { onboardingStep: 'complete', activatedAt: new Date() }).status).toBe('active');
    expect(status('organizer', { onboardingStep: 'profile' }).status).toBe('in_progress');
    expect(status('vendor', { onboardingStep: 'personal' }).status).toBe('in_progress');
  });

  it('activates only the workspace whose own record is complete (organizer)', () => {
    expect(status('organizer', { onboardingStep: 'complete', activatedAt: new Date() }).status).toBe('active');
    expect(status('client', { onboardingStep: 'in_progress' }).status).toBe('in_progress');
    expect(status('vendor', { onboardingStep: 'personal' }).status).toBe('in_progress');
  });

  it('activates only the workspace whose own record is complete (vendor)', () => {
    expect(status('vendor', { onboardingStep: 'complete', activatedAt: new Date() }).status).toBe('active');
    expect(status('organizer', { onboardingStep: 'profile' }).status).toBe('in_progress');
    expect(status('client', { onboardingStep: 'in_progress' }).status).toBe('in_progress');
  });

  it('never activates a workspace without the corresponding role', () => {
    const s = status('organizer', {
      roles: ['client'],
      onboardingStep: 'complete',
      activatedAt: new Date(),
    });
    expect(s.status).not.toBe('active');
  });

  it('reports suspended when the user is not active (authorization preserved)', () => {
    expect(status('vendor', { userStatus: 'suspended', onboardingStep: 'complete' }).status).toBe('suspended');
  });

  it('reports not_activated when no role and no progress', () => {
    expect(status('organizer', { roles: ['client'] }).status).toBe('not_activated');
  });
});

/** Fake pool that answers WorkspaceService.loadUserContext queries. */
function workspacePool(state: {
  userOnboardingComplete: boolean;
  roles: OwanbeRole[];
  attendee?: Row;
  organizer?: Row;
  vendor?: Row;
}) {
  return {
    query: jest.fn(async (sql: string) => {
      if (sql.includes('FROM users WHERE')) {
        return {
          rows: [
            {
              id: USER_ID,
              email: 'invify3@gmail.com',
              display_name: 'Invify3',
              signup_portal_deprecated: null,
              onboarding_complete: state.userOnboardingComplete,
              status: 'active',
              last_active_workspace: null,
            },
          ],
        };
      }
      if (sql.includes('FROM user_roles')) return { rows: state.roles.map((code) => ({ code })) };
      if (sql.includes('FROM attendee_profiles')) return { rows: state.attendee ? [state.attendee] : [] };
      if (sql.includes('FROM organizer_profiles')) return { rows: state.organizer ? [state.organizer] : [] };
      if (sql.includes('FROM vendor_profiles')) return { rows: state.vendor ? [state.vendor] : [] };
      return { rows: [] };
    }),
  };
}

function workspaceService(pool: unknown) {
  return new WorkspaceService(pool as never, {} as never, {} as never);
}

describe('WorkspaceService.listWorkspaces (UO-01 / UO-07 regression with realistic invify3 state)', () => {
  const incompleteAll = {
    roles: ALL_ROLES,
    attendee: { onboarding_step: 'in_progress', profile_completion_pct: 0, activated_at: null },
    organizer: { onboarding_step: 'profile', profile_completion_pct: 0, activated_at: null },
    vendor: { onboarding_step: 'personal', profile_completion_pct: 0, activated_at: null },
  };

  it('universal profile completed does NOT activate any workspace', async () => {
    const svc = workspaceService(workspacePool({ ...incompleteAll, userOnboardingComplete: true }));
    const states = await svc.listWorkspaces(TENANT, USER_ID);
    expect(states.map((s) => [s.workspace, s.status])).toEqual([
      ['client', 'in_progress'],
      ['organizer', 'in_progress'],
      ['vendor', 'in_progress'],
    ]);
    expect(states.every((s) => s.profileCompletionPct === 0)).toBe(true);
  });

  it('universal profile incomplete does not block an already-active workspace', async () => {
    const svc = workspaceService(
      workspacePool({
        ...incompleteAll,
        userOnboardingComplete: false,
        vendor: { onboarding_step: 'complete', profile_completion_pct: 100, activated_at: new Date() },
      }),
    );
    const states = await svc.listWorkspaces(TENANT, USER_ID);
    expect(states.find((s) => s.workspace === 'vendor')?.status).toBe('active');
    expect(states.find((s) => s.workspace === 'organizer')?.status).toBe('in_progress');
    expect(states.find((s) => s.workspace === 'client')?.status).toBe('in_progress');
  });

  it('attendee completion does not activate organizer or vendor', async () => {
    const svc = workspaceService(
      workspacePool({
        ...incompleteAll,
        userOnboardingComplete: false,
        attendee: { onboarding_step: 'complete', profile_completion_pct: 0, activated_at: new Date() },
      }),
    );
    const byWs = Object.fromEntries((await svc.listWorkspaces(TENANT, USER_ID)).map((s) => [s.workspace, s.status]));
    expect(byWs).toEqual({ client: 'active', organizer: 'in_progress', vendor: 'in_progress' });
  });

  it('organizer completion does not activate vendor or attendee', async () => {
    const svc = workspaceService(
      workspacePool({
        ...incompleteAll,
        userOnboardingComplete: false,
        organizer: { onboarding_step: 'complete', profile_completion_pct: 100, activated_at: new Date() },
      }),
    );
    const byWs = Object.fromEntries((await svc.listWorkspaces(TENANT, USER_ID)).map((s) => [s.workspace, s.status]));
    expect(byWs).toEqual({ client: 'in_progress', organizer: 'active', vendor: 'in_progress' });
  });

  it('vendor completion does not activate organizer or attendee', async () => {
    const svc = workspaceService(
      workspacePool({
        ...incompleteAll,
        userOnboardingComplete: false,
        vendor: { onboarding_step: 'complete', profile_completion_pct: 100, activated_at: new Date() },
      }),
    );
    const byWs = Object.fromEntries((await svc.listWorkspaces(TENANT, USER_ID)).map((s) => [s.workspace, s.status]));
    expect(byWs).toEqual({ client: 'in_progress', organizer: 'in_progress', vendor: 'active' });
  });

  it('preserves legacy attendees that have a client role and no attendee_profiles row', async () => {
    const svc = workspaceService(workspacePool({ userOnboardingComplete: false, roles: ['client'] }));
    const states = await svc.listWorkspaces(TENANT, USER_ID);
    expect(states.find((s) => s.workspace === 'client')?.status).toBe('active');
    expect(states.find((s) => s.workspace === 'organizer')?.status).toBe('not_activated');
  });

  it('every workspace is evaluated for the single canonical user id', async () => {
    const pool = workspacePool({ ...incompleteAll, userOnboardingComplete: true });
    await workspaceService(pool).listWorkspaces(TENANT, USER_ID);
    const profileQueries = pool.query.mock.calls.filter(([sql]) =>
      /FROM (attendee|organizer|vendor)_profiles/.test(String(sql)),
    );
    expect(profileQueries).toHaveLength(3);
    for (const call of profileQueries) {
      expect((call as unknown[])[1]).toEqual([TENANT, USER_ID]);
    }
  });
});

describe('normalizeE164Phone (UO-02)', () => {
  it.each([
    ['+2348012345678', '+2348012345678'],
    ['08012345678', '+2348012345678'],
    ['0801 234 5678', '+2348012345678'],
    ['002348012345678', '+2348012345678'],
    ['2348012345678', '+2348012345678'],
    ['+1 (415) 555-2671', '+14155552671'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeE164Phone(input)).toBe(expected);
  });

  it.each([['   '], [''], [null], [undefined]])('treats %p as clear', (input) => {
    expect(normalizeE164Phone(input as never)).toBeNull();
  });

  it.each([['abc'], ['123'], ['+0123456789'], ['+12'], ['080-ABC-12345'], ['++2348012345678']])(
    'rejects %s',
    (input) => {
      expect(normalizeE164Phone(input)).toBeUndefined();
    },
  );
});

function usersServiceWith(existing: Row) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const meRow = {
    id: USER_ID,
    email: 'invify3@gmail.com',
    display_name: existing.display_name ?? null,
    first_name: existing.first_name ?? null,
    last_name: existing.last_name ?? null,
    phone_e164: existing.phone_e164 ?? null,
    avatar_url: null,
    bio: null,
    occupation: null,
    company: null,
    interests: [],
    social_links: {},
    tenant_id: TENANT,
    signup_portal_deprecated: null,
    onboarding_complete: false,
    last_active_workspace: null,
    roles: ALL_ROLES,
  };
  const pool = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.startsWith('SELECT id, first_name, last_name, display_name')) return { rows: [existing] };
      if (sql.includes('GROUP BY u.id')) return { rows: [meRow] };
      return { rows: [] };
    }),
  };
  const workspaces = { listWorkspaces: jest.fn(async () => []) };
  const svc = new UsersService(pool as never, workspaces as never);
  const updates = () => queries.filter((q) => q.sql.startsWith('UPDATE users SET'));
  return { svc, updates, workspaces };
}

describe('UsersService.updateGlobalProfile (UO-02)', () => {
  const base = { id: USER_ID, first_name: null, last_name: null, display_name: 'Invify3', phone_e164: null };

  it('exposes phoneE164 on the canonical profile response', async () => {
    const { svc } = usersServiceWith({ ...base, phone_e164: '+2348012345678' });
    const me = await svc.getMe(TENANT, USER_ID);
    expect(me.phoneE164).toBe('+2348012345678');
  });

  it('normalizes and persists phone through the global profile endpoint', async () => {
    const { svc, updates } = usersServiceWith(base);
    await svc.updateGlobalProfile(TENANT, USER_ID, { phoneE164: '0801 234 5678' });
    const [u] = updates();
    expect(u.sql).toContain('phone_e164 =');
    expect(u.params).toContain('+2348012345678');
  });

  it('rejects an invalid phone with INVALID_PHONE and writes nothing', async () => {
    const { svc, updates } = usersServiceWith(base);
    await expect(svc.updateGlobalProfile(TENANT, USER_ID, { phoneE164: 'not-a-phone' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(updates()).toHaveLength(0);
  });

  it('clears phone when an empty value is sent', async () => {
    const { svc, updates } = usersServiceWith({ ...base, phone_e164: '+2348012345678' });
    await svc.updateGlobalProfile(TENANT, USER_ID, { phoneE164: '' });
    expect(updates()[0].params).toContain(null);
  });

  it('ordinary partial edits never mark onboarding complete', async () => {
    const { svc, updates } = usersServiceWith(base);
    await svc.updateGlobalProfile(TENANT, USER_ID, {
      firstName: 'Ada',
      lastName: 'Obi',
      displayName: 'Ada Obi',
      phoneE164: '+2348012345678',
      bio: 'hello',
    });
    expect(updates()).toHaveLength(1);
    expect(updates()[0].sql).not.toContain('onboarding_complete');
  });

  it('explicit completeOnboarding=false never marks onboarding complete', async () => {
    const { svc, updates } = usersServiceWith(base);
    await svc.updateGlobalProfile(TENANT, USER_ID, { firstName: 'Ada', completeOnboarding: false });
    expect(updates()[0].sql).not.toContain('onboarding_complete');
  });

  it('completion workflow marks complete atomically when required fields are present', async () => {
    const { svc, updates } = usersServiceWith(base);
    await svc.updateGlobalProfile(TENANT, USER_ID, {
      firstName: 'Ada',
      lastName: 'Obi',
      displayName: 'Ada Obi',
      completeOnboarding: true,
    });
    expect(updates()).toHaveLength(1);
    expect(updates()[0].sql).toContain('onboarding_complete = true');
  });

  it('completion workflow rejects missing required fields and does not write', async () => {
    const { svc, updates } = usersServiceWith(base);
    await expect(
      svc.updateGlobalProfile(TENANT, USER_ID, { firstName: 'Ada', completeOnboarding: true }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(updates()).toHaveLength(0);
  });

  it('completion can reuse already-saved names', async () => {
    const { svc, updates } = usersServiceWith({ ...base, first_name: 'Ada', last_name: 'Obi', display_name: 'Ada Obi' });
    await svc.updateGlobalProfile(TENANT, USER_ID, { completeOnboarding: true });
    expect(updates()[0].sql).toContain('onboarding_complete = true');
  });

  it('never writes workspace profile tables', async () => {
    const { svc, updates } = usersServiceWith(base);
    await svc.updateGlobalProfile(TENANT, USER_ID, { firstName: 'Ada', lastName: 'Obi', completeOnboarding: true });
    for (const u of updates()) {
      expect(u.sql).not.toMatch(/attendee_profiles|organizer_profiles|vendor_profiles/);
    }
  });
});

describe('AuthSignupService.completeOnboarding (UO-06: workspace data cannot overwrite canonical identity)', () => {
  const user: JwtUser = {
    userId: USER_ID,
    tenantId: TENANT,
    email: 'invify3@gmail.com',
    roles: ALL_ROLES,
  } as unknown as JwtUser;

  function build() {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM users WHERE')) {
          return {
            rows: [
              {
                id: USER_ID,
                email: 'invify3@gmail.com',
                display_name: 'Ada Obi',
                signup_portal_deprecated: null,
                onboarding_complete: false,
              },
            ],
          };
        }
        if (sql.includes('FROM user_roles')) return { rows: ALL_ROLES.map((code) => ({ code })) };
        return { rows: [] };
      }),
    };
    // LG5: completeOnboarding now runs on one transaction client (pool.connect()). The client
    // records into the same `queries` list so the assertions below keep covering every statement.
    const client = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (/FROM roles WHERE code/i.test(sql)) return { rows: [{ id: 1 }] };
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    (pool as unknown as { connect: unknown }).connect = jest.fn(async () => client);
    const workspaces = {
      ensureUser: jest.fn(),
      lockUserWorkspaceWrites: jest.fn(async () => undefined),
      ensureOrganizerBusiness: jest.fn(async () => 'org-1'),
      ensureVendorBusiness: jest.fn(async () => 'ven-1'),
      ensureOrganizerBusinessRow: jest.fn(async () => 'org-1'),
      ensureVendorBusinessRow: jest.fn(async () => 'ven-1'),
    };
    const roles = { invalidate: jest.fn() };
    const admin = {
      syncUserAppMetadata: jest.fn(async (_input?: unknown) => undefined),
      syncUserAppMetadataReliable: jest.fn(async (input?: unknown) => {
        await admin.syncUserAppMetadata(input);
        return { status: 'synced' as const, attempts: 1 };
      }),
    };
    const svc = new AuthSignupService(pool as never, roles as never, admin as never, workspaces as never);
    const userWrites = () =>
      queries.filter((q) => /UPDATE users/i.test(q.sql));
    return { svc, queries, userWrites };
  }

  it('vendor completion with business name + business phone never writes users.display_name / users.phone_e164', async () => {
    const { svc, queries, userWrites } = build();
    await svc.completeOnboarding(user, {
      displayName: 'Reverend Airlines Ltd',
      phoneE164: '+2349000000000',
      workspace: 'vendor',
    });
    expect(userWrites()).toHaveLength(0);
    const vendorUpsert = queries.find((q) => q.sql.includes('INSERT INTO vendor_profiles'));
    expect(vendorUpsert).toBeDefined();
    expect(vendorUpsert!.sql).not.toContain('phone_e164');
    // business name stays in the vendor record
    expect(vendorUpsert!.params).toContain('Reverend Airlines Ltd');
  });

  it('vendor completion does not overwrite an existing business name with a fallback', async () => {
    const { svc, queries } = build();
    await svc.completeOnboarding(user, { workspace: 'vendor' });
    const vendorUpsert = queries.find((q) => q.sql.includes('INSERT INTO vendor_profiles'))!;
    // $5 (update value) must be empty so COALESCE(NULLIF('',''), existing) keeps the saved name
    expect(vendorUpsert.params[4]).toBe('');
  });

  it('attendee completion does not set the universal profile flag nor touch other workspaces', async () => {
    const { svc, queries, userWrites } = build();
    await svc.completeOnboarding(user, { displayName: 'Ada', workspace: 'client' });
    expect(userWrites()).toHaveLength(0);
    expect(queries.some((q) => q.sql.includes('INSERT INTO attendee_profiles'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO organizer_profiles'))).toBe(false);
    expect(queries.some((q) => q.sql.includes('INSERT INTO vendor_profiles'))).toBe(false);
  });

  it('organizer completion only touches organizer records (not vendor, not users)', async () => {
    const { svc, queries, userWrites } = build();
    await svc.completeOnboarding(user, { workspace: 'organizer' });
    expect(userWrites()).toHaveLength(0);
    expect(queries.some((q) => q.sql.includes('INSERT INTO organizer_profiles'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO vendor_profiles'))).toBe(false);
    expect(queries.some((q) => q.sql.includes('INSERT INTO attendee_profiles'))).toBe(false);
  });

  it('vendor completion only touches vendor records (not organizer)', async () => {
    const { svc, queries } = build();
    await svc.completeOnboarding(user, { workspace: 'vendor' });
    expect(queries.some((q) => q.sql.includes('INSERT INTO vendor_profiles'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO organizer_profiles'))).toBe(false);
  });

  it('legacy call without a workspace still performs universal completion (API compatibility)', async () => {
    const { svc, userWrites } = build();
    const res = await svc.completeOnboarding(user, { displayName: 'Ada Obi', phoneE164: '+2348012345678' });
    expect(userWrites().length).toBeGreaterThan(0);
    expect(res.userId).toBe(USER_ID);
  });
});
