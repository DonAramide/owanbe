import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IdentityService } from '../src/modules/identity/identity.service';
import { IdentityController } from '../src/modules/identity/identity.controller';
import { SupabaseJwtStrategy } from '../src/auth/supabase-jwt.strategy';
import { TenantHeaderGuard } from '../src/common/guards/tenant-header.guard';
import { CATALOG_TENANT_UUID_RE, extractTenantId } from '../src/auth/jwt-payload.util';
import { Reflector } from '@nestjs/core';
import type { JwtUser } from '../src/common/types/jwt-user';
import type { EnvVars } from '../src/config/env.schema';
import type { Request } from 'express';
import type { ExecutionContext } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * UO-08 Phase S — approved R1-A (authenticated lookup) and R2 (UUID tenant claim).
 */

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const SERVICE_SUB = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const EVENT_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const TICKET_CODE = 'TKT-SECRET-LOOKUP-S';
const ENTITLEMENT_ID = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d';

const jwtUser: JwtUser = {
  userId: USER_ID,
  email: 'self@example.test',
  tenantId: TENANT_A,
  jwtRoleHints: [],
  roles: [],
};

describe('Phase S R1-A - authenticated ticket invitation lookup', () => {
  const startsAt = new Date('2026-06-01T18:00:00Z');

  function lookupPool(opts: {
    userEmail?: string | null;
    userPhone?: string | null;
    userMissing?: boolean;
    rows?: Array<Record<string, unknown>>;
    captured?: { sql: string; params: unknown[] }[];
  }) {
    const captured = opts.captured ?? [];
    const pool = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        if (/SELECT email, phone_e164 FROM users/i.test(sql)) {
          if (opts.userMissing) return { rows: [] };
          return {
            rows: [
              {
                email: opts.userEmail === undefined ? 'self@example.test' : opts.userEmail,
                phone_e164: opts.userPhone === undefined ? '+2348011111111' : opts.userPhone,
              },
            ],
          };
        }
        return { rows: opts.rows ?? [] };
      }),
    };
    return { pool, captured, svc: new IdentityService(pool as never) };
  }

  it('matching authenticated identity returns redacted event cards', async () => {
    const { svc, captured } = lookupPool({
      rows: [
        {
          metadata: { tier_name: 'VIP' },
          event_id: EVENT_ID,
          status: 'issued',
          title: 'Owambe Night',
          city: 'Lagos',
          venue: 'Eko Hotel',
          starts_at: startsAt,
        },
      ],
    });
    const items = await svc.lookupTicketInvitations(TENANT_A, USER_ID);
    expect(items).toHaveLength(1);
    expect(items[0].eventId).toBe(EVENT_ID);
    expect(items[0]).not.toHaveProperty('ticketCode');
    expect(items[0]).not.toHaveProperty('id');
    expect(JSON.stringify(items)).not.toContain(TICKET_CODE);
    expect(JSON.stringify(items)).not.toContain(ENTITLEMENT_ID);
    const select = captured.find((c) => /FROM ticket_entitlements/i.test(c.sql))!;
    expect(select.sql).not.toMatch(/\bte\.id\b/);
    expect(select.sql).not.toMatch(/ticket_code/i);
    expect(select.params[0]).toBe(TENANT_A);
    expect(select.params[1]).toBe(USER_ID);
    expect(select.params[2]).toBe('self@example.test');
    expect(select.params[3]).toBe('+2348011111111');
    expect(select.sql).toMatch(/te\.holder_user_id = \$2/);
  });

  it('body victim email is 403 and never reaches entitlement SELECT', async () => {
    const { svc, captured, pool } = lookupPool({});
    await expect(
      svc.lookupTicketInvitations(TENANT_A, USER_ID, 'victim@example.test'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ENTITLEMENT_CONTACT_MISMATCH' }),
    });
    expect(captured.some((c) => /FROM ticket_entitlements/i.test(c.sql))).toBe(false);
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it('body victim phone is 403 ENTITLEMENT_CONTACT_MISMATCH', async () => {
    const { svc, captured } = lookupPool({});
    await expect(
      svc.lookupTicketInvitations(TENANT_A, USER_ID, undefined, '+2348099999999'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(captured.some((c) => /FROM ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('matching body email still binds SQL to trusted contacts only', async () => {
    const { svc, captured } = lookupPool({});
    await svc.lookupTicketInvitations(TENANT_A, USER_ID, 'self@example.test');
    const select = captured.find((c) => /FROM ticket_entitlements/i.test(c.sql))!;
    expect(select.params[2]).toBe('self@example.test');
    expect(select.params).not.toContain('victim@example.test');
  });

  it('missing user row returns empty without entitlement query', async () => {
    const { svc, captured } = lookupPool({ userMissing: true });
    await expect(svc.lookupTicketInvitations(TENANT_A, USER_ID)).resolves.toEqual([]);
    expect(captured.some((c) => /FROM ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('user with no trusted contacts returns empty', async () => {
    const { svc, captured } = lookupPool({ userEmail: '', userPhone: null });
    await expect(svc.lookupTicketInvitations(TENANT_A, USER_ID)).resolves.toEqual([]);
    expect(captured.some((c) => /FROM ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('route is no longer @Public and keeps 20/min throttle', () => {
    const src = readFileSync(
      join(__dirname, '../src/modules/identity/identity.controller.ts'),
      'utf8',
    );
    expect(src).not.toMatch(/@Public\(\)/);
    expect(src).toMatch(
      /@Throttle\(\{\s*strict:\s*\{\s*limit:\s*20,\s*ttl:\s*60_000\s*\}\s*\}\)\s*\n\s*@Post\('public\/ticket-invitations\/lookup'\)/,
    );
    expect(src).toMatch(/@CurrentUser\(\)\s+user:\s*JwtUser/);
  });

  it('controller passes JWT tenant and userId, not body-only contacts', async () => {
    const identity = {
      lookupTicketInvitations: jest.fn(async () => []),
    };
    const ctrl = new IdentityController(identity as never, {} as never, {} as never, {} as never);
    await ctrl.lookupInvitations(jwtUser, { email: 'self@example.test' });
    expect(identity.lookupTicketInvitations).toHaveBeenCalledWith(
      TENANT_A,
      USER_ID,
      'self@example.test',
      undefined,
    );
  });
});

describe('Phase S R2 - authenticated tenant UUID validation', () => {
  function mockConfig(overrides: Record<string, string> = {}) {
    const map: Record<string, string> = {
      SUPABASE_JWT_SECRET: 'phase-s-remediation-secret-32chars!!',
      SUPABASE_URL: '',
      JWT_TENANT_CLAIM_PATH: 'app_metadata.tenant_id',
      JWT_ROLES_CLAIM_PATH: 'app_metadata.roles',
      ...overrides,
    };
    return {
      getOrThrow: (key: string) => {
        const v = map[key];
        if (v === undefined) throw new Error(`missing ${key}`);
        return v;
      },
      get: (key: string) => map[key],
    } as unknown as ConfigService<EnvVars, true>;
  }

  function guardCtx(req: Record<string, unknown>): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as ExecutionContext;
  }

  function expectInvalidToken(run: () => unknown) {
    try {
      run();
      throw new Error('expected UnauthorizedException');
    } catch (err) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).getResponse()).toEqual(
        expect.objectContaining({ code: 'INVALID_TOKEN' }),
      );
    }
  }

  it('valid catalog UUID continues to authenticate', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const user = strategy.validate({ headers: {} } as Request, {
      sub: USER_ID,
      app_metadata: { tenant_id: TENANT_A },
    });
    expect(user.tenantId).toBe(TENANT_A);
    expect(extractTenantId({ app_metadata: { tenant_id: TENANT_A } }, 'app_metadata.tenant_id')).toBe(
      TENANT_A,
    );
    expect(CATALOG_TENANT_UUID_RE.test(TENANT_A)).toBe(true);
  });

  it('malformed tenant string is 401 INVALID_TOKEN and does not become JwtUser.tenantId', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expectInvalidToken(() =>
      strategy.validate({ headers: {} } as Request, {
        sub: USER_ID,
        app_metadata: { tenant_id: 'not-a-uuid' },
      }),
    );
    expect(
      extractTenantId({ app_metadata: { tenant_id: 'not-a-uuid' } }, 'app_metadata.tenant_id'),
    ).toBeUndefined();
  });

  it('empty tenant claim is 401 INVALID_TOKEN', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expectInvalidToken(() =>
      strategy.validate({ headers: {} } as Request, {
        sub: USER_ID,
        app_metadata: { tenant_id: '' },
      }),
    );
    expect(extractTenantId({ tenant_id: '' }, 'app_metadata.tenant_id')).toBeUndefined();
  });

  it('missing tenant claim remains fail-closed 401 INVALID_TOKEN', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expectInvalidToken(() =>
      strategy.validate({ headers: {} } as Request, {
        sub: USER_ID,
        app_metadata: {},
      }),
    );
  });

  it('valid service identity UUID tenant authenticates without header bootstrap', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const user = strategy.validate({ headers: {} } as Request, {
      sub: SERVICE_SUB,
      app_metadata: { tenant_id: TENANT_A, roles: ['platform_admin'] },
    });
    expect(user.tenantId).toBe(TENANT_A);
    expect(user.userId).toBe(SERVICE_SUB);
  });

  it('invalid service identity tenant claim is 401 INVALID_TOKEN', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expectInvalidToken(() =>
      strategy.validate({ headers: {} } as Request, {
        sub: SERVICE_SUB,
        app_metadata: { tenant_id: 'service-tenant', roles: ['platform_admin'] },
      }),
    );
  });

  it('header spoofing cannot mint tenant when JWT claim is invalid', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expectInvalidToken(() =>
      strategy.validate({ headers: { 'x-tenant-id': TENANT_A } } as unknown as Request, {
        sub: USER_ID,
        app_metadata: { tenant_id: 'not-a-uuid' },
      }),
    );
  });

  it('header spoofing cannot mint tenant when JWT claim is absent', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expectInvalidToken(() =>
      strategy.validate({ headers: { 'x-tenant-id': TENANT_A } } as unknown as Request, {
        sub: USER_ID,
        app_metadata: {},
      }),
    );
  });

  it('malformed values never reach UUID-backed queries (strategy rejects before user object)', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    let user: JwtUser | undefined;
    try {
      user = strategy.validate({ headers: { 'x-tenant-id': TENANT_B } } as unknown as Request, {
        sub: USER_ID,
        app_metadata: { tenant_id: "'; DROP TABLE users; --" },
      });
    } catch (err) {
      expect(err).toBeInstanceOf(UnauthorizedException);
    }
    expect(user).toBeUndefined();
  });

  it('matching header still allowed when JWT tenant is a valid UUID', () => {
    const guard = new TenantHeaderGuard(new Reflector());
    const req = { user: jwtUser, headers: { 'x-tenant-id': TENANT_A } };
    expect(guard.canActivate(guardCtx(req))).toBe(true);
    expect((req as { tenantId?: string }).tenantId).toBe(TENANT_A);
  });
});
