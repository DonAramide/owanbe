import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IdentityService } from '../src/modules/identity/identity.service';
import { SupabaseJwtStrategy } from '../src/auth/supabase-jwt.strategy';
import { TenantHeaderGuard } from '../src/common/guards/tenant-header.guard';
import { extractTenantId } from '../src/auth/jwt-payload.util';
import { Reflector } from '@nestjs/core';
import type { JwtUser } from '../src/common/types/jwt-user';
import type { EnvVars } from '../src/config/env.schema';
import type { Request } from 'express';
import type { ExecutionContext } from '@nestjs/common';

/**
 * UO-08 Phase K — J1/J2 security remediation regressions.
 * Asserts post-fix ownership + tenant isolation behavior.
 * J3 (draft progress) and J4 (metadata sync) are intentionally untouched.
 */

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ATTACKER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const VICTIM_ID = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b';
const ENTITLEMENT_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const ENTITLEMENT_ID_2 = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d';

describe('Phase K1 - ticket entitlement ownership remediation', () => {
  function linkPool(opts: {
    userEmail?: string | null;
    userPhone?: string | null;
    userMissing?: boolean;
    captured?: { sql: string; params: unknown[] }[];
    updatedIds?: string[];
    /** Simulate second concurrent UPDATE seeing holder already set → 0 rows */
    secondUpdateIds?: string[];
  }) {
    const captured = opts.captured ?? [];
    let updateCalls = 0;
    const pool = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        if (/SELECT email, phone_e164 FROM users/i.test(sql)) {
          if (opts.userMissing) return { rows: [] };
          return {
            rows: [
              {
                email: opts.userEmail ?? 'self@example.test',
                phone_e164: opts.userPhone === undefined ? '+2348011111111' : opts.userPhone,
              },
            ],
          };
        }
        if (/UPDATE ticket_entitlements/i.test(sql)) {
          updateCalls += 1;
          const ids =
            updateCalls === 1
              ? (opts.updatedIds ?? [ENTITLEMENT_ID])
              : (opts.secondUpdateIds ?? []);
          return { rows: ids.map((id) => ({ id })) };
        }
        return { rows: [] };
      }),
    };
    return { pool, captured, svc: new IdentityService(pool as never) };
  }

  it('matching authenticated identity: body email equal to trusted account email uses trusted contacts only', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'self@example.test',
      userPhone: '+2348011111111',
    });
    const out = await svc.linkTicketEntitlements(
      TENANT_A,
      ATTACKER_ID,
      'self@example.test',
      '+2348011111111',
    );
    expect(out.linkedCount).toBe(1);
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.params[0]).toBe(TENANT_A);
    expect(update.params[1]).toBe(ATTACKER_ID);
    expect(update.params[2]).toBe('self@example.test');
    expect(update.params[3]).toBe('+2348011111111');
    expect(update.sql).toMatch(/te\.tenant_id = \$1/);
    expect(update.sql).toMatch(/te\.holder_user_id IS NULL OR te\.holder_user_id = \$2/);
    expect(update.sql).not.toMatch(/EXISTS \(\s*SELECT 1 FROM users u/i);
  });

  it('body email impersonation: victim email rejected when it differs from authenticated account', async () => {
    const { svc, captured } = linkPool({ userEmail: 'attacker@example.test' });
    await expect(
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, 'victim@example.test', undefined),
    ).rejects.toThrow(ForbiddenException);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('body phone impersonation: victim phone rejected when it differs from authenticated account', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'attacker@example.test',
      userPhone: '+2348011111111',
    });
    await expect(
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, undefined, '+2348099999999'),
    ).rejects.toThrow(ForbiddenException);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('missing authenticated contacts: empty/invalid account email+phone → no UPDATE match (linkedCount 0)', async () => {
    const { svc, captured } = linkPool({ userEmail: '', userPhone: null });
    const out = await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    expect(out.linkedCount).toBe(0);
    expect(out.entitlementIds).toEqual([]);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('missing user row in tenant: returns empty without claiming', async () => {
    const { svc, captured } = linkPool({ userMissing: true });
    const out = await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, 'self@example.test');
    expect(out.linkedCount).toBe(0);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('cross-user claims: UPDATE binds holder to authenticated userId only; victim contact cannot be injected', async () => {
    const { svc, captured } = linkPool({ userEmail: 'attacker@example.test' });
    await expect(
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, 'victim@example.test'),
    ).rejects.toThrow(ForbiddenException);
    // Legitimate same-user path still stamps attacker as holder, never victim id from body
    const { svc: svc2, captured: cap2 } = linkPool({ userEmail: 'attacker@example.test' });
    await svc2.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    const update = cap2.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.params[1]).toBe(ATTACKER_ID);
    expect(update.params[1]).not.toBe(VICTIM_ID);
    expect(update.params[2]).toBe('attacker@example.test');
  });

  it('cross-tenant claims: UPDATE is always scoped to caller tenantId ($1)', async () => {
    const { svc, captured } = linkPool({ userEmail: 'self@example.test' });
    await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.params[0]).toBe(TENANT_A);
    expect(update.sql).toMatch(/te\.tenant_id = \$1/);
    // Selecting users also tenant-scoped
    const select = captured.find((c) => /SELECT email, phone_e164 FROM users/i.test(c.sql))!;
    expect(select.params[1]).toBe(TENANT_A);
  });

  it('duplicate claims: already-linked-to-self remains safe (holder IS NULL OR = self)', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'self@example.test',
      updatedIds: [ENTITLEMENT_ID],
    });
    const first = await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    expect(first.linkedCount).toBe(1);
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.sql).toMatch(/te\.holder_user_id IS NULL OR te\.holder_user_id = \$2/);
  });

  it('concurrent claims: second UPDATE seeing holder already taken returns 0 rows', async () => {
    const { svc } = linkPool({
      userEmail: 'self@example.test',
      updatedIds: [ENTITLEMENT_ID],
      secondUpdateIds: [],
    });
    const [a, b] = await Promise.all([
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID),
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID),
    ]);
    expect(a.linkedCount + b.linkedCount).toBe(1);
  });

  it('replay attempts: omitted body reuses trusted contacts only (no attacker-supplied expansion)', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'self@example.test',
      userPhone: '+2348011111111',
      updatedIds: [],
    });
    const out = await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    expect(out.linkedCount).toBe(0);
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.params[2]).toBe('self@example.test');
    expect(update.params[3]).toBe('+2348011111111');
  });

  it('guest-compatible: matching account email still claims guest_email rows', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'guest.owner@example.test',
      userPhone: null,
      updatedIds: [ENTITLEMENT_ID, ENTITLEMENT_ID_2],
    });
    const out = await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    expect(out.linkedCount).toBe(2);
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.params[2]).toBe('guest.owner@example.test');
    expect(update.sql).toMatch(/lower\(te\.guest_email\) = \$3/);
  });
});

describe('Phase K2 - tenant isolation remediation', () => {
  function mockConfig(overrides?: Partial<Record<string, string>>): ConfigService<EnvVars, true> {
    const map: Record<string, string> = {
      SUPABASE_JWT_SECRET: 'phase-k-remediation-secret-32chars!!',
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

  it('valid tenant claim: strategy uses app_metadata.tenant_id', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const user = strategy.validate({ headers: {} } as Request, {
      sub: ATTACKER_ID,
      app_metadata: { tenant_id: TENANT_A },
    });
    expect(user.tenantId).toBe(TENANT_A);
    expect(extractTenantId({ app_metadata: { tenant_id: TENANT_A } }, 'app_metadata.tenant_id')).toBe(
      TENANT_A,
    );
  });

  it('missing tenant claim: fails closed even when X-Tenant-Id is a valid UUID', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const req = { headers: { 'x-tenant-id': TENANT_B } } as unknown as Request;
    expect(() =>
      strategy.validate(req, { sub: ATTACKER_ID, email: 'a@test', app_metadata: {} }),
    ).toThrow(UnauthorizedException);
  });

  it('conflicting header and token: strategy keeps JWT tenant; TenantHeaderGuard rejects mismatch', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const user = strategy.validate({ headers: { 'x-tenant-id': TENANT_B } } as unknown as Request, {
      sub: ATTACKER_ID,
      app_metadata: { tenant_id: TENANT_A },
    });
    expect(user.tenantId).toBe(TENANT_A);

    const guard = new TenantHeaderGuard(new Reflector());
    const jwtUser: JwtUser = {
      userId: ATTACKER_ID,
      tenantId: TENANT_A,
      jwtRoleHints: [],
      roles: [],
    };
    expect(() =>
      guard.canActivate(
        guardCtx({ user: jwtUser, headers: { 'x-tenant-id': TENANT_B } }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('forged header: cannot mint authenticated tenant without JWT claim', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expect(() =>
      strategy.validate(
        { headers: { 'x-tenant-id': TENANT_B } } as unknown as Request,
        { sub: ATTACKER_ID, app_metadata: {} },
      ),
    ).toThrow(UnauthorizedException);
  });

  it('invalid JWT subject: missing sub fails closed', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    expect(() =>
      strategy.validate({ headers: {} } as Request, {
        app_metadata: { tenant_id: TENANT_A },
      }),
    ).toThrow(UnauthorizedException);
  });

  it('cross-tenant resource ID: authenticated tenant remains JWT claim (header cannot switch)', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const user = strategy.validate(
      { headers: { 'x-tenant-id': TENANT_A } } as unknown as Request,
      { sub: ATTACKER_ID, app_metadata: { tenant_id: TENANT_A } },
    );
    expect(user.tenantId).toBe(TENANT_A);
    // Attempt to operate as TENANT_B via header alone is rejected by guard
    const guard = new TenantHeaderGuard(new Reflector());
    expect(() =>
      guard.canActivate(
        guardCtx({
          user,
          headers: { 'x-tenant-id': TENANT_B },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('trusted system/service account: only JWT tenant claim authenticates (no header bootstrap)', () => {
    // No separate service-account provider exists; system callers must carry tenant in JWT.
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const serviceSub = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
    const user = strategy.validate({ headers: {} } as Request, {
      sub: serviceSub,
      app_metadata: { tenant_id: TENANT_A, roles: ['platform_admin'] },
    });
    expect(user.tenantId).toBe(TENANT_A);
    expect(user.userId).toBe(serviceSub);
    expect(() =>
      strategy.validate(
        { headers: { 'x-tenant-id': TENANT_A } } as unknown as Request,
        { sub: serviceSub, app_metadata: { roles: ['platform_admin'] } },
      ),
    ).toThrow(UnauthorizedException);
  });

  it('existing tenant-scoped API behavior: matching header allowed; omitted header uses JWT tenant', () => {
    const guard = new TenantHeaderGuard(new Reflector());
    const jwtUser: JwtUser = {
      userId: ATTACKER_ID,
      tenantId: TENANT_A,
      jwtRoleHints: [],
      roles: [],
    };
    const withHeader = { user: jwtUser, headers: { 'x-tenant-id': TENANT_A } };
    expect(guard.canActivate(guardCtx(withHeader))).toBe(true);
    expect((withHeader as { tenantId?: string }).tenantId).toBe(TENANT_A);

    const noHeader = { user: jwtUser, headers: {} };
    expect(guard.canActivate(guardCtx(noHeader))).toBe(true);
    expect((noHeader as { tenantId?: string }).tenantId).toBe(TENANT_A);
  });
});
