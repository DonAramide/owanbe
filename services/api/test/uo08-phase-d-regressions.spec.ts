import { IdentityService } from '../src/modules/identity/identity.service';
import { WorkspaceService, draftParam } from '../src/modules/users/workspace.service';
import type { JwtUser } from '../src/common/types/jwt-user';

/**
 * UO-08 Phase D regression tests (mocked pools only; no database, no network).
 *   D1 - organizer onboarding must never mutate the canonical `users` identity.
 *   D2 - (re)activating a workspace must keep a saved draft and still seed `{}` for new rows.
 * The end-to-end behaviour is additionally verified against the scratch database by
 * services/api/.uo08-local/phase-d/driver.cjs.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0b012085-1753-495b-8a8a-2ba7ba9e9bbf';
const user: JwtUser = {
  userId: USER_ID,
  email: 'regression@example.test',
  tenantId: TENANT,
  jwtRoleHints: [],
  roles: [],
};

interface Captured {
  sql: string;
  params: unknown[];
}

function capturingClient(captured: Captured[]) {
  return {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params });
      if (/SELECT id FROM (organizers|vendors)/.test(sql)) return { rows: [{ id: 'biz-1' }] };
      return { rows: [{ id: 'row-1' }] };
    }),
    release: jest.fn(),
  };
}

describe('D1 - organizer profile upsert never writes the canonical users identity', () => {
  function run(dto: Record<string, unknown>) {
    const captured: Captured[] = [];
    const client = capturingClient(captured);
    const pool = {
      connect: jest.fn(async () => client),
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        // Phase F: organizer writes are role-gated; this fixture models an organizer-role holder.
        if (/FROM user_roles/i.test(sql)) return { rows: [{ code: 'organizer' }] };
        return {
          rows: [
            {
              organizer_id: 'org-1',
              display_name: 'Brand',
              organization_name: 'Brand Ltd',
              phone_e164: null,
              onboarding_step: 'profile',
              email_verified_at: null,
              phone_verified_at: null,
              completed_at: null,
            },
          ],
        };
      }),
    };
    const svc = new IdentityService(pool as never);
    return { captured, promise: svc.upsertOrganizerProfile(TENANT, USER_ID, dto as never) };
  }

  it.each<[string, Record<string, unknown>]>([
    ['displayName + organizationName', { displayName: 'Brand', organizationName: 'Brand Ltd' }],
    ['displayName only', { displayName: 'Brand' }],
    ['organizationName only', { organizationName: 'Brand Ltd' }],
    ['phone + step', { phoneE164: '+2348031112222', onboardingStep: 'profile' }],
  ])('issues no UPDATE against users (%s)', async (_label, dto) => {
    const { captured, promise } = run(dto);
    await promise;
    expect(captured.some((c) => /INSERT INTO organizer_profiles/i.test(c.sql))).toBe(true);
    const writesToUsers = captured.filter((c) => /UPDATE\s+users\b/i.test(c.sql) || /INSERT\s+INTO\s+users\b/i.test(c.sql));
    expect(writesToUsers).toEqual([]);
  });

  it('stores the workspace display name only in organizer_profiles', async () => {
    const { captured, promise } = run({ displayName: 'Brand', organizationName: 'Brand Ltd' });
    await promise;
    const upsert = captured.find((c) => /INSERT INTO organizer_profiles/i.test(c.sql));
    expect(upsert).toBeDefined();
    expect(upsert!.params).toContain('Brand');
    expect(upsert!.params).toContain('Brand Ltd');
  });
});

describe('D2 - draftParam', () => {
  it.each<[unknown]>([[undefined], [null], [{}], [[]], ['x' as unknown]])(
    'returns null for no meaningful draft (%p) so an existing draft is preserved',
    (input) => {
      expect(draftParam(input as never)).toBeNull();
    },
  );

  it('serialises a non-empty draft', () => {
    expect(draftParam({ step: 'business', note: 'a' })).toBe(JSON.stringify({ step: 'business', note: 'a' }));
  });
});

describe('D2 - workspace start upserts preserve the saved draft', () => {
  type StartMethod = 'upsertAttendeeProfile' | 'upsertOrganizerProfileStart' | 'upsertVendorProfileStart';
  const cases: Array<[StartMethod, string]> = [
    ['upsertAttendeeProfile', 'attendee_profiles'],
    ['upsertOrganizerProfileStart', 'organizer_profiles'],
    ['upsertVendorProfileStart', 'vendor_profiles'],
  ];

  async function invoke(method: StartMethod, draft?: Record<string, unknown>) {
    const captured: Captured[] = [];
    const client = capturingClient(captured);
    const svc = new WorkspaceService({} as never, {} as never, {} as never) as unknown as Record<
      StartMethod,
      (c: unknown, u: JwtUser, d?: Record<string, unknown>) => Promise<void>
    >;
    await svc[method](client, user, draft);
    return captured;
  }

  it.each(cases)('%s: reactivation without a draft sends NULL and keeps the stored draft', async (method, table) => {
    const captured = await invoke(method);
    const upsert = captured.find((c) => new RegExp(`INSERT INTO ${table}`).test(c.sql))!;
    expect(upsert).toBeDefined();
    // Existing draft is retained on conflict...
    expect(upsert.sql).toMatch(new RegExp(`onboarding_draft = COALESCE\\(\\$\\d::jsonb, ${table}\\.onboarding_draft\\)`));
    // ...and the draft parameter is NULL, never '{}'.
    expect(upsert.params).not.toContain('{}');
    expect(upsert.params.filter((p) => p === null)).toHaveLength(1);
  });

  it.each(cases)('%s: an explicit empty draft is also non-destructive', async (method, table) => {
    const captured = await invoke(method, {});
    const upsert = captured.find((c) => new RegExp(`INSERT INTO ${table}`).test(c.sql))!;
    expect(upsert.params).not.toContain('{}');
  });

  it.each(cases)('%s: a brand-new row still receives an initial {} draft', async (method, table) => {
    const captured = await invoke(method);
    const upsert = captured.find((c) => new RegExp(`INSERT INTO ${table}`).test(c.sql))!;
    expect(upsert.sql).toMatch(/VALUES \([^)]*COALESCE\(\$\d::jsonb, '\{\}'::jsonb\)/);
  });

  it.each(cases)('%s: an explicit non-empty draft is stored as supplied', async (method) => {
    const captured = await invoke(method, { step: 'business' });
    const upsert = captured.find((c) => /INSERT INTO (attendee|organizer|vendor)_profiles/.test(c.sql))!;
    expect(upsert.params).toContain(JSON.stringify({ step: 'business' }));
  });
});

describe('D2b - saveOnboardingDraft preserves stored draft when draft is omitted', () => {
  const wsCases: Array<['client' | 'organizer' | 'vendor', string]> = [
    ['client', 'attendee_profiles'],
    ['organizer', 'organizer_profiles'],
    ['vendor', 'vendor_profiles'],
  ];

  async function runSaveDraft(
    workspace: 'client' | 'organizer' | 'vendor',
    draft?: Record<string, unknown>,
    step?: string,
    completionPct?: number,
  ) {
    const captured: Captured[] = [];
    const respond = async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params });
      if (/FROM users WHERE id/.test(sql)) {
        return {
          rows: [
            {
              id: user.userId,
              tenant_id: user.tenantId,
              email: user.email,
              display_name: 'Ada',
              status: 'active',
              onboarding_complete: true,
            },
          ],
        };
      }
      if (/FROM user_roles/.test(sql)) return { rows: [{ code: workspace }] };
      return { rows: [] };
    };
    const client = {
      query: respond,
      release: jest.fn(),
    };
    const pool = {
      query: respond,
      connect: async () => client,
    };
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    await svc.saveOnboardingDraft(user, workspace, draft, step, completionPct);
    return captured;
  }

  it.each(wsCases)(
    '%s: omitting draft updates step/completionPct without overwriting stored onboarding_draft',
    async (workspace, table) => {
      const captured = await runSaveDraft(workspace, undefined, 'business', 40);
      const upsert = captured.find((c) => new RegExp(`INSERT INTO ${table}`).test(c.sql))!;
      expect(upsert).toBeDefined();
      expect(upsert.sql).toMatch(
        new RegExp(
          `onboarding_draft = CASE[\\s\\S]*COALESCE\\(\\$3::jsonb, ${table}\\.onboarding_draft\\)`,
        ),
      );
      expect(upsert.params[2]).toBeNull();
      expect(upsert.params[3]).toBe('business');
    },
  );

  it.each(wsCases)(
    '%s: supplying an explicit draft (including {}) replaces stored onboarding_draft',
    async (workspace, table) => {
      const nonEmpty = await runSaveDraft(workspace, { note: 'saved-draft' }, 'business', 40);
      const u1 = nonEmpty.find((c) => new RegExp(`INSERT INTO ${table}`).test(c.sql))!;
      expect(u1.params[2]).toBe(JSON.stringify({ note: 'saved-draft' }));

      const cleared = await runSaveDraft(workspace, {}, 'business', 40);
      const u2 = cleared.find((c) => new RegExp(`INSERT INTO ${table}`).test(c.sql))!;
      expect(u2.params[2]).toBe('{}');
    },
  );
});

