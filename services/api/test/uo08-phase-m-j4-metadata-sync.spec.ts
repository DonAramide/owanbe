import { ConfigService } from '@nestjs/config';
import { SupabaseAdminService } from '../src/integrations/supabase/supabase-admin.service';
import { AuthSignupService } from '../src/modules/users/auth-signup.service';
import { WorkspaceService } from '../src/modules/users/workspace.service';
import type { EnvVars } from '../src/config/env.schema';
import type { JwtUser } from '../src/common/types/jwt-user';
import type { SupabaseMetadataSyncInput } from '../src/integrations/supabase/supabase-admin.service';

/**
 * UO-08 Phase M — J4 post-commit metadata sync reliability.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0m0m0m0m-0m0m-4m0m-8m0m-0m0m0m0m0m0m';

function mockConfig(configured: boolean): ConfigService<EnvVars, true> {
  const map: Record<string, string> = {
    SUPABASE_URL: configured ? 'https://example.supabase.co' : '',
    SUPABASE_SERVICE_ROLE_KEY: configured ? 'service-role-test-key' : '',
  };
  return {
    get: (key: string) => map[key] ?? '',
    getOrThrow: (key: string) => {
      const v = map[key];
      if (v === undefined) throw new Error(`missing ${key}`);
      return v;
    },
  } as unknown as ConfigService<EnvVars, true>;
}

function baseInput(overrides?: Partial<SupabaseMetadataSyncInput>): SupabaseMetadataSyncInput {
  return {
    userId: USER_ID,
    tenantId: TENANT,
    roles: ['vendor'],
    signupPortal: 'vendor',
    onboardingComplete: false,
    ...overrides,
  };
}

describe('Phase M - SupabaseAdminService.syncUserAppMetadataReliable', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetch }).fetch = fetchMock as never;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('successful sync returns synced on first attempt', async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => '' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    const out = await svc.syncUserAppMetadataReliable(baseInput());
    expect(out).toEqual({ status: 'synced', attempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('unconfigured returns skipped without throwing', async () => {
    const svc = new SupabaseAdminService(mockConfig(false));
    const out = await svc.syncUserAppMetadataReliable(baseInput());
    expect(out).toEqual({ status: 'skipped', attempts: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retries then succeeds (retry success)', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'busy' })
      .mockResolvedValueOnce({ ok: true, text: async () => '' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    const out = await svc.syncUserAppMetadataReliable(baseInput(), {
      maxAttempts: 3,
      backoffMs: [0, 0, 0],
      scheduleDeferred: false,
    });
    expect(out).toEqual({ status: 'synced', attempts: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('exhausts immediate retries and returns deferred (schedules same-process recovery)', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, text: async () => 'down' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    svc.deferredBackoffMs = [10_000]; // keep timer from firing during assertion
    const out = await svc.syncUserAppMetadataReliable(baseInput(), {
      maxAttempts: 3,
      backoffMs: [0, 0, 0],
      scheduleDeferred: true,
    });
    expect(out.status).toBe('deferred');
    expect(out.code).toBe('METADATA_SYNC_DEFERRED');
    expect(out.attempts).toBe(3);
    expect(svc.getDeferredSyncStateForTests(TENANT, USER_ID)).toBeDefined();
    svc.onModuleDestroy();
  });

  it('deferred flush eventually succeeds (same-process recovery)', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'down' })
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'down' })
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'down' })
      .mockResolvedValueOnce({ ok: true, text: async () => '' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    svc.deferredBackoffMs = [60_000];
    await svc.syncUserAppMetadataReliable(baseInput(), {
      maxAttempts: 3,
      backoffMs: [0, 0, 0],
    });
    const flushed = await svc.flushDeferredSyncForTests(TENANT, USER_ID);
    expect(flushed).toMatchObject({ status: 'synced' });
    expect(svc.getDeferredSyncStateForTests(TENANT, USER_ID)).toBeUndefined();
  });

  it('deferred exhaustion returns exhausted status', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: async () => 'err' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    svc.maxDeferredAttempts = 2;
    svc.deferredBackoffMs = [60_000];
    await svc.syncUserAppMetadataReliable(baseInput(), {
      maxAttempts: 1,
      backoffMs: [0],
    });
    const first = await svc.flushDeferredSyncForTests(TENANT, USER_ID);
    expect(first?.status).toBe('deferred');
    // Re-arm was scheduled; clear timer and flush again to exhaust
    const entry = svc.getDeferredSyncStateForTests(TENANT, USER_ID);
    if (entry?.timer) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    const second = await svc.flushDeferredSyncForTests(TENANT, USER_ID);
    expect(second).toMatchObject({ status: 'exhausted', code: 'METADATA_SYNC_EXHAUSTED' });
    expect(svc.getDeferredSyncStateForTests(TENANT, USER_ID)).toBeUndefined();
  });

  it('concurrent sync requests: later success cancels deferred for same user', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'a' })
      .mockResolvedValueOnce({ ok: true, text: async () => '' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    svc.deferredBackoffMs = [60_000];
    await svc.syncUserAppMetadataReliable(baseInput(), {
      maxAttempts: 1,
      backoffMs: [0],
    });
    expect(svc.getDeferredSyncStateForTests(TENANT, USER_ID)).toBeDefined();
    const second = await svc.syncUserAppMetadataReliable(baseInput({ roles: ['vendor', 'client'] }), {
      maxAttempts: 1,
      scheduleDeferred: false,
    });
    expect(second.status).toBe('synced');
    expect(svc.getDeferredSyncStateForTests(TENANT, USER_ID)).toBeUndefined();
  });

  it('metadata ordering: deferred uses latest enqueued input (coalesced)', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, text: async () => 'down' });
    const svc = new SupabaseAdminService(mockConfig(true));
    svc.sleepFn = async () => undefined;
    svc.deferredBackoffMs = [60_000];
    await svc.syncUserAppMetadataReliable(baseInput({ roles: ['client'] }), {
      maxAttempts: 1,
      backoffMs: [0],
    });
    await svc.syncUserAppMetadataReliable(baseInput({ roles: ['vendor'] }), {
      maxAttempts: 1,
      backoffMs: [0],
    });
    const deferred = svc.getDeferredSyncStateForTests(TENANT, USER_ID);
    expect(deferred?.input.roles).toEqual(['vendor']);
    svc.onModuleDestroy();
  });

  it('duplicate delivery: idempotent PUT snapshot can be applied twice safely', async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => '' });
    const svc = new SupabaseAdminService(mockConfig(true));
    const a = await svc.syncUserAppMetadataReliable(baseInput());
    const b = await svc.syncUserAppMetadataReliable(baseInput());
    expect(a.status).toBe('synced');
    expect(b.status).toBe('synced');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body as string));
    expect(bodies[0].app_metadata.roles).toEqual(['vendor']);
    expect(bodies[1].app_metadata.roles).toEqual(['vendor']);
  });
});

describe('Phase M - completeOnboarding API semantics after commit', () => {
  const user: JwtUser = {
    userId: USER_ID,
    email: 'phase-m@example.test',
    tenantId: TENANT,
    jwtRoleHints: [],
    roles: [],
  };

  function buildSignup(admin: {
    syncUserAppMetadata: jest.Mock;
    syncUserAppMetadataReliable: jest.Mock;
  }) {
    const client = {
      query: jest.fn(async (sql: string) => {
        if (/^\s*BEGIN|^\s*COMMIT|^\s*ROLLBACK|pg_advisory/i.test(sql)) return { rows: [] };
        if (/SELECT id FROM roles/i.test(sql)) return { rows: [{ id: 3 }] };
        if (/INSERT INTO user_roles/i.test(sql)) return { rows: [] };
        if (/INSERT INTO vendor_profiles|INSERT INTO vendors/i.test(sql)) {
          return { rows: [{ id: 'ven-1' }] };
        }
        if (/SELECT id FROM vendors/i.test(sql)) return { rows: [] };
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn(async () => client),
      query: jest.fn(async (sql: string) => {
        if (/FROM users WHERE id/i.test(sql)) {
          return {
            rows: [
              {
                id: USER_ID,
                email: user.email,
                display_name: 'M',
                signup_portal_deprecated: 'vendor',
                onboarding_complete: false,
              },
            ],
          };
        }
        if (/FROM user_roles/i.test(sql) || /JOIN roles/i.test(sql)) {
          return { rows: [{ code: 'vendor' }] };
        }
        return { rows: [] };
      }),
    };
    const roles = { invalidate: jest.fn() };
    const workspaces = new WorkspaceService(pool as never, roles as never, admin as never);
    jest.spyOn(workspaces, 'ensureUser').mockResolvedValue({
      userId: USER_ID,
      email: user.email!,
      isNewUser: false,
    });
    jest.spyOn(workspaces, 'lockUserWorkspaceWrites').mockResolvedValue(undefined);
    jest.spyOn(workspaces, 'ensureVendorBusinessRow').mockResolvedValue('ven-1');
    const svc = new AuthSignupService(pool as never, roles as never, admin as never, workspaces);
    return { svc, client, pool, roles, admin };
  }

  it('transaction failure never reaches metadata sync', async () => {
    const admin = {
      syncUserAppMetadata: jest.fn(),
      syncUserAppMetadataReliable: jest.fn(),
    };
    const { svc, client } = buildSignup(admin);
    client.query.mockImplementation(async (sql: string) => {
      if (/^\s*BEGIN/i.test(sql)) return { rows: [] };
      if (/pg_advisory/i.test(sql)) return { rows: [] };
      if (/^\s*ROLLBACK/i.test(sql)) return { rows: [] };
      throw new Error('injected txn failure');
    });
    await expect(svc.completeOnboarding(user, { workspace: 'vendor' })).rejects.toThrow(
      /injected txn failure/,
    );
    expect(admin.syncUserAppMetadataReliable).not.toHaveBeenCalled();
  });

  it('committed + sync success returns synced metadataSync', async () => {
    const admin = {
      syncUserAppMetadata: jest.fn(async () => undefined),
      syncUserAppMetadataReliable: jest.fn(async () => ({ status: 'synced' as const, attempts: 1 })),
    };
    const { svc } = buildSignup(admin);
    const out = await svc.completeOnboarding(user, { workspace: 'vendor' });
    expect(out).toMatchObject({
      userId: USER_ID,
      metadataSync: { status: 'synced', attempts: 1 },
    });
  });

  it('committed + sync failure returns success with deferred (not ordinary failure)', async () => {
    const admin = {
      syncUserAppMetadata: jest.fn(async () => {
        throw new Error('Supabase metadata sync failed: HTTP 503');
      }),
      syncUserAppMetadataReliable: jest.fn(async () => ({
        status: 'deferred' as const,
        attempts: 3,
        code: 'METADATA_SYNC_DEFERRED' as const,
        lastError: 'Supabase metadata sync failed: HTTP 503',
      })),
    };
    const { svc } = buildSignup(admin);
    await expect(svc.completeOnboarding(user, { workspace: 'vendor' })).resolves.toMatchObject({
      userId: USER_ID,
      metadataSync: expect.objectContaining({ status: 'deferred', code: 'METADATA_SYNC_DEFERRED' }),
    });
  });

  it('process-restart recovery via idempotent business retry (new service instance)', async () => {
    // Simulates crash after commit+deferred: a fresh AuthSignupService instance retries and syncs.
    const failingAdmin = {
      syncUserAppMetadata: jest.fn(),
      syncUserAppMetadataReliable: jest.fn(async () => ({
        status: 'deferred' as const,
        attempts: 3,
        code: 'METADATA_SYNC_DEFERRED' as const,
      })),
    };
    const first = buildSignup(failingAdmin);
    await first.svc.completeOnboarding(user, { workspace: 'vendor' });

    const recoveredAdmin = {
      syncUserAppMetadata: jest.fn(async () => undefined),
      syncUserAppMetadataReliable: jest.fn(async () => ({ status: 'synced' as const, attempts: 1 })),
    };
    const second = buildSignup(recoveredAdmin);
    await expect(second.svc.completeOnboarding(user, { workspace: 'vendor' })).resolves.toMatchObject(
      {
        userId: USER_ID,
        metadataSync: { status: 'synced', attempts: 1 },
      },
    );
  });

  it('idempotent business operation retry after deferred does not require client to treat first call as failure', async () => {
    const admin = {
      syncUserAppMetadata: jest.fn(),
      syncUserAppMetadataReliable: jest
        .fn()
        .mockResolvedValueOnce({
          status: 'deferred',
          attempts: 3,
          code: 'METADATA_SYNC_DEFERRED',
        })
        .mockResolvedValueOnce({ status: 'synced', attempts: 1 }),
    };
    const { svc } = buildSignup(admin);
    const first = await svc.completeOnboarding(user, { workspace: 'vendor' });
    const second = await svc.completeOnboarding(user, { workspace: 'vendor' });
    expect(first.metadataSync?.status).toBe('deferred');
    expect(second.metadataSync?.status).toBe('synced');
  });
});
