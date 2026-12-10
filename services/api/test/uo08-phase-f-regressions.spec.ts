import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthSignupService } from '../src/modules/users/auth-signup.service';
import { WorkspaceService } from '../src/modules/users/workspace.service';
import { IdentityService } from '../src/modules/identity/identity.service';
import { OrganizerProfileService } from '../src/modules/identity/organizer-profile.service';
import { VendorProfileService } from '../src/modules/identity/vendor-profile.service';
import { assertWorkspaceRole } from '../src/modules/identity/workspace-role-gate';
import type { JwtUser } from '../src/common/types/jwt-user';

/**
 * UO-08 Phase F regression tests (mocked pools only; no database, no network).
 *   D5  - PATCH /me/vendor-services/:id authorizes before any write.
 *   LG5 - completeOnboarding is one transaction (fault injection at every write stage).
 *   Organizer / vendor PUT / PATCH are role-gated with zero writes on rejection.
 * End-to-end behaviour is additionally verified against uo08_scratch by
 * services/api/.uo08-local/phase-f/driver.cjs.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0b012085-1753-495b-8a8a-2ba7ba9e9bbf';
const user: JwtUser = { userId: USER_ID, email: 'phase-f@example.test', tenantId: TENANT, jwtRoleHints: [], roles: [] };
const WRITE_RE = /^\s*(INSERT|UPDATE|DELETE)\b/i;

/** Pool whose reads are scripted and whose writes are recorded (and must be absent on rejection). */
function scriptedPool(roles: string[], extra?: (sql: string, params: unknown[]) => { rows: unknown[] } | undefined) {
  const log: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      return extra?.(sql, params) ?? { rows: [] };
    }),
    release: jest.fn(),
  };
  const pool = {
    log,
    client,
    writes: () => log.filter((l) => WRITE_RE.test(l.sql)),
    connect: jest.fn(async () => client),
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      if (/FROM user_roles/i.test(sql)) return { rows: roles.map((code) => ({ code })) };
      return extra?.(sql, params) ?? { rows: [] };
    }),
  };
  return pool;
}

describe('workspace role gate', () => {
  it.each([
    ['client', ['client'], true],
    ['client', ['organizer', 'vendor'], false],
    ['organizer', ['organizer'], true],
    ['organizer', ['client', 'vendor'], false],
    ['vendor', ['vendor'], true],
    ['vendor', ['vendor_pending'], true],
    ['vendor', ['client', 'organizer'], false],
    ['vendor', [], false],
  ] as const)('%s workspace with roles %j => allowed=%s', async (ws, roles, allowed) => {
    const pool = scriptedPool([...roles]);
    const p = assertWorkspaceRole(pool as never, USER_ID, ws);
    if (allowed) await expect(p).resolves.toBeUndefined();
    else await expect(p).rejects.toBeInstanceOf(ForbiddenException);
    expect(pool.writes()).toEqual([]); // the gate itself never writes / never grants a role
  });

  it.each([
    ['client', 'ATTENDEE_WORKSPACE_REQUIRED'],
    ['organizer', 'ORGANIZER_WORKSPACE_REQUIRED'],
    ['vendor', 'VENDOR_WORKSPACE_REQUIRED'],
  ] as const)('%s rejection carries the consistent code %s', async (ws, code) => {
    const pool = scriptedPool([]);
    await expect(assertWorkspaceRole(pool as never, USER_ID, ws)).rejects.toMatchObject({
      response: expect.objectContaining({ code }),
    });
  });
});

describe('organizer / vendor profile writes are role-gated (zero writes when rejected)', () => {
  it('OrganizerProfileService.upsertProfile: no organizer role => 403, no write', async () => {
    const pool = scriptedPool(['client', 'vendor']);
    const svc = new OrganizerProfileService(pool as never);
    await expect(svc.upsertProfile(TENANT, USER_ID, { displayName: 'X' } as never)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ORGANIZER_WORKSPACE_REQUIRED' }),
    });
    expect(pool.writes()).toEqual([]);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('OrganizerProfileService.upsertProfile: organizer role => write proceeds', async () => {
    const pool = scriptedPool(['organizer']);
    const svc = new OrganizerProfileService(pool as never);
    await svc.upsertProfile(TENANT, USER_ID, { displayName: 'X' } as never).catch(() => undefined);
    expect(pool.writes().length).toBeGreaterThan(0);
  });

  it('IdentityService.upsertOrganizerProfile: no organizer role => 403 before a transaction is opened', async () => {
    const pool = scriptedPool(['client']);
    const svc = new IdentityService(pool as never);
    await expect(
      svc.upsertOrganizerProfile(TENANT, USER_ID, { displayName: 'X', organizationName: 'Y' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(pool.connect).not.toHaveBeenCalled();
    expect(pool.writes()).toEqual([]);
  });

  it('IdentityService.upsertOrganizerProfile: organizer role => transaction opens', async () => {
    const pool = scriptedPool(['organizer']);
    const svc = new IdentityService(pool as never);
    await svc.upsertOrganizerProfile(TENANT, USER_ID, { displayName: 'X' }).catch(() => undefined);
    expect(pool.connect).toHaveBeenCalled();
  });

  it('VendorProfileService.upsertProfile: no vendor role => 403, no write', async () => {
    const pool = scriptedPool(['client', 'organizer']);
    const svc = new VendorProfileService(pool as never);
    await expect(svc.upsertProfile(TENANT, USER_ID, { businessName: 'B' } as never)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'VENDOR_WORKSPACE_REQUIRED' }),
    });
    expect(pool.writes()).toEqual([]);
  });

  it.each([['vendor'], ['vendor_pending']])('VendorProfileService.upsertProfile: %s role => write proceeds', async (role) => {
    const pool = scriptedPool([role]);
    const svc = new VendorProfileService(pool as never);
    await svc.upsertProfile(TENANT, USER_ID, { businessName: 'B' } as never).catch(() => undefined);
    expect(pool.writes().length).toBeGreaterThan(0);
  });
});

describe('D5 - VendorProfileService.patchOwnService authorizes before any write', () => {
  const vendorLookup = (sql: string) =>
    /FROM vendors WHERE/i.test(sql) ? { rows: [{ id: 'vendor-1' }] } : undefined;

  it('non-vendor: 403, no vendor profile / role / row is created, service layer never reached', async () => {
    const pool = scriptedPool(['client'], vendorLookup);
    const vendorServices = { patchOwnedService: jest.fn() };
    const svc = new VendorProfileService(pool as never, vendorServices as never);
    await expect(svc.patchOwnService(TENANT, USER_ID, 'svc-1', { status: 'inactive' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(pool.writes()).toEqual([]);
    expect(vendorServices.patchOwnedService).not.toHaveBeenCalled();
  });

  it('no roles at all: 403 and zero writes', async () => {
    const pool = scriptedPool([], vendorLookup);
    const svc = new VendorProfileService(pool as never, { patchOwnedService: jest.fn() } as never);
    await expect(svc.patchOwnService(TENANT, USER_ID, 'svc-1', {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(pool.writes()).toEqual([]);
  });

  it('authorized vendor: update proceeds with the caller OWN vendor id and issues no profile write', async () => {
    const pool = scriptedPool(['vendor'], vendorLookup);
    const patchOwnedService = jest.fn(async () => ({ id: 'svc-1', status: 'inactive' }));
    const svc = new VendorProfileService(pool as never, { patchOwnedService } as never);
    const out = await svc.patchOwnService(TENANT, USER_ID, 'svc-1', { status: 'inactive' });
    expect(out).toMatchObject({ id: 'svc-1' });
    expect(patchOwnedService).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, vendorId: 'vendor-1', serviceId: 'svc-1' }),
    );
    expect(pool.writes()).toEqual([]); // ensureRow side effect is gone
  });

  it('vendor role but no vendor record: 404 and still zero writes', async () => {
    const pool = scriptedPool(['vendor']);
    const svc = new VendorProfileService(pool as never, { patchOwnedService: jest.fn() } as never);
    await expect(svc.patchOwnService(TENANT, USER_ID, 'svc-1', {})).rejects.toBeInstanceOf(NotFoundException);
    expect(pool.writes()).toEqual([]);
  });
});

describe('LG5 - completeOnboarding is a single transaction', () => {
  type Ws = 'client' | 'organizer' | 'vendor';

  /** Transactional fake: writes are pending until COMMIT, discarded on ROLLBACK. */
  function txFixture(failOn?: RegExp) {
    const committed: string[] = [];
    let pending: string[] = [];
    let rolledBack = 0;
    let commits = 0;
    const order: string[] = [];
    const poolWrites: string[] = [];
    const client = {
      query: jest.fn(async (sql: string) => {
        if (/^\s*BEGIN/i.test(sql)) {
          pending = [];
          order.push('BEGIN');
          return { rows: [] };
        }
        if (/^\s*COMMIT/i.test(sql)) {
          committed.push(...pending);
          pending = [];
          commits += 1;
          order.push('COMMIT');
          return { rows: [] };
        }
        if (/^\s*ROLLBACK/i.test(sql)) {
          pending = [];
          rolledBack += 1;
          order.push('ROLLBACK');
          return { rows: [] };
        }
        if (/pg_advisory_xact_lock/i.test(sql)) {
          order.push('LOCK');
          return { rows: [] };
        }
        if (/FROM roles WHERE code/i.test(sql)) {
          return { rows: [{ id: 1 }] };
        }
        if (WRITE_RE.test(sql)) {
          if (failOn?.test(sql)) throw new Error('injected failure');
          pending.push(sql.replace(/\s+/g, ' ').trim());
          order.push('WRITE');
          if (/INSERT INTO (organizers|vendors)/i.test(sql)) return { rows: [{ id: 'biz-1' }] };
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn(async () => client),
      query: jest.fn(async (sql: string) => {
        if (WRITE_RE.test(sql)) poolWrites.push(sql);
        if (/FROM users WHERE/i.test(sql)) {
          return {
            rows: [{ id: USER_ID, email: user.email, display_name: 'Ada', signup_portal_deprecated: null, onboarding_complete: false }],
          };
        }
        if (/FROM user_roles/i.test(sql)) return { rows: [] };
        return { rows: [] };
      }),
    };
    const roles = { invalidate: jest.fn() };
    const admin = {
      syncUserAppMetadata: jest.fn(async (_input?: unknown) => undefined),
      syncUserAppMetadataReliable: jest.fn(async (input?: unknown) => {
        await admin.syncUserAppMetadata(input);
        return { status: 'synced' as const, attempts: 1 };
      }),
    };
    const workspaces = new WorkspaceService(pool as never, roles as never, admin as never);
    jest.spyOn(workspaces, 'ensureUser').mockResolvedValue(undefined as never);
    const svc = new AuthSignupService(pool as never, roles as never, admin as never, workspaces);
    return { svc, client, pool, committed, poolWrites, order, admin, roles, getRolledBack: () => rolledBack, getCommits: () => commits };
  }

  const stages: Array<[string, RegExp, Array<Ws | 'legacy'>]> = [
    ['role assignment', /INSERT INTO user_roles/i, ['client', 'organizer', 'vendor']],
    ['business / workspace creation', /INSERT INTO (organizers|vendors)/i, ['organizer', 'vendor']],
    ['profile creation', /INSERT INTO (attendee|organizer|vendor)_profiles/i, ['client', 'organizer', 'vendor']],
    ['final completion update', /SET onboarding_complete = true/i, ['legacy']],
  ];

  const cases: Array<[string, RegExp, Ws | 'legacy']> = [];
  for (const [stage, re, wss] of stages) for (const ws of wss) cases.push([`${stage} (${ws})`, re, ws]);

  const call = (svc: AuthSignupService, ws: Ws | 'legacy') =>
    svc.completeOnboarding(user, ws === 'legacy' ? { displayName: 'Ada' } : { workspace: ws, displayName: 'Ada Biz' });

  it.each(cases)('failure at %s rolls back everything, then retry succeeds cleanly', async (_name, re, ws) => {
    const f = txFixture(re);
    await expect(call(f.svc, ws)).rejects.toThrow('injected failure');
    expect(f.getRolledBack()).toBe(1);
    expect(f.getCommits()).toBe(0);
    expect(f.committed).toEqual([]); // nothing from ANY stage survived
    expect(f.poolWrites).toEqual([]); // no write escaped the transaction onto the pool
    expect(f.client.release).toHaveBeenCalledTimes(1);
    expect(f.admin.syncUserAppMetadata).not.toHaveBeenCalled(); // external side effect only after COMMIT

    // retry on a healthy database (same service wiring, fault removed)
    const g = txFixture();
    await expect(call(g.svc, ws)).resolves.toMatchObject({ userId: USER_ID });
    expect(g.getCommits()).toBe(1);
    expect(g.getRolledBack()).toBe(0);
    expect(g.committed.length).toBeGreaterThan(0);
    expect(g.poolWrites).toEqual([]);
    expect(g.admin.syncUserAppMetadata).toHaveBeenCalledTimes(1);
  });

  it.each<Ws>(['client', 'organizer', 'vendor'])(
    '%s: lock first, then role -> business -> profile, then COMMIT, all on one client',
    async (ws) => {
      const f = txFixture();
      await call(f.svc, ws);
      expect(f.order[0]).toBe('BEGIN');
      expect(f.order[1]).toBe('LOCK');
      expect(f.order[f.order.length - 1]).toBe('COMMIT');
      expect(f.committed[0]).toMatch(/INSERT INTO user_roles/);
      const idx = (re: RegExp) => f.committed.findIndex((s) => re.test(s));
      if (ws !== 'client') {
        expect(idx(/INSERT INTO (organizers|vendors)/)).toBeGreaterThan(0);
        expect(idx(/INSERT INTO (organizers|vendors)/)).toBeLessThan(idx(/INSERT INTO (organizer|vendor)_profiles/));
      }
      expect(f.committed.some((s) => /INSERT INTO (attendee|organizer|vendor)_profiles/.test(s))).toBe(true);
      expect(f.poolWrites).toEqual([]);
      expect(f.client.release).toHaveBeenCalledTimes(1);
    },
  );

  it('roles cache is invalidated and app_metadata synced only after COMMIT', async () => {
    const f = txFixture();
    await call(f.svc, 'vendor');
    const commitAt = (f.client.query as jest.Mock).mock.invocationCallOrder[
      (f.client.query as jest.Mock).mock.calls.findIndex((c) => /^\s*COMMIT/i.test(String(c[0])))
    ];
    expect(f.admin.syncUserAppMetadata.mock.invocationCallOrder[0]).toBeGreaterThan(commitAt);
    expect(f.roles.invalidate.mock.invocationCallOrder[0]).toBeGreaterThan(commitAt);
  });

  it('a failed ROLLBACK does not mask the original error and the client is still released', async () => {
    const f = txFixture(/INSERT INTO user_roles/i);
    const original = f.client.query.getMockImplementation()!;
    f.client.query.mockImplementation(async (sql: string) => {
      if (/^\s*ROLLBACK/i.test(sql)) throw new Error('connection lost');
      return original(sql);
    });
    await expect(call(f.svc, 'vendor')).rejects.toThrow('injected failure');
    expect(f.client.release).toHaveBeenCalledTimes(1);
  });
});
