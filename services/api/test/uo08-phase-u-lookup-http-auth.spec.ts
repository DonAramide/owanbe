import { UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { IdentityController } from '../src/modules/identity/identity.controller';
import { IdentityService } from '../src/modules/identity/identity.service';
import type { JwtUser } from '../src/common/types/jwt-user';
import { IS_PUBLIC_KEY } from '../src/common/decorators/public.decorator';

/**
 * UO-08 Phase U — HTTP authentication evidence for ticket lookup.
 * Uses the real JwtAuthGuard + IdentityController handler metadata
 * (existing Jest + Reflector convention; no AppModule bootstrap).
 */

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const EVENT_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const LOOKUP_URL = '/v1/public/ticket-invitations/lookup';

const jwtUser: JwtUser = {
  userId: USER_ID,
  email: 'self@example.test',
  tenantId: TENANT_A,
  jwtRoleHints: [],
  roles: [],
};

describe('Phase U - unauthenticated HTTP lookup is rejected', () => {
  const startsAt = new Date('2026-06-01T18:00:00Z');

  function lookupPool() {
    const captured: { sql: string; params: unknown[] }[] = [];
    const pool = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        if (/SELECT email, phone_e164 FROM users/i.test(sql)) {
          return { rows: [{ email: 'self@example.test', phone_e164: '+2348011111111' }] };
        }
        return {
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
        };
      }),
    };
    return { pool, captured, svc: new IdentityService(pool as never) };
  }

  function lookupContext(headers: Record<string, string>) {
    const req: {
      headers: Record<string, string>;
      url: string;
      method: string;
      user?: unknown;
    } = {
      headers,
      url: LOOKUP_URL,
      method: 'POST',
    };
    const context = {
      getHandler: () => IdentityController.prototype.lookupInvitations,
      getClass: () => IdentityController,
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { req, context };
  }

  function disabledLocalDev() {
    return {
      isEnabled: () => false,
      looksLikeLocalDevToken: jest.fn(() => false),
      authenticate: jest.fn(),
    };
  }

  it('global JwtAuthGuard remains registered; lookup handler is not @Public', () => {
    const appModule = readFileSync(join(__dirname, '../src/app.module.ts'), 'utf8');
    expect(appModule).toMatch(/provide:\s*APP_GUARD,\s*useClass:\s*JwtAuthGuard/);
    const reflector = new Reflector();
    expect(
      reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        IdentityController.prototype.lookupInvitations,
        IdentityController,
      ]),
    ).toBeUndefined();
  });

  it('POST lookup without Authorization returns 401 AUTH_REQUIRED and never calls lookup or SQL', async () => {
    const { pool, captured, svc } = lookupPool();
    const lookupSpy = jest.spyOn(svc, 'lookupTicketInvitations');
    const ctrl = new IdentityController(svc, {} as never, {} as never, {} as never);
    const localDev = disabledLocalDev();
    const guard = new JwtAuthGuard(new Reflector(), { record: jest.fn() } as never, localDev as never);
    const { req, context } = lookupContext({
      'content-type': 'application/json',
      'x-tenant-id': TENANT_A,
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 401,
      response: expect.objectContaining({ code: 'AUTH_REQUIRED' }),
    });
    expect(req.user).toBeUndefined();
    expect(localDev.authenticate).not.toHaveBeenCalled();

    // Pipeline stops at the guard — controller/service/repository are not reached.
    expect(lookupSpy).not.toHaveBeenCalled();
    expect(pool.query).not.toHaveBeenCalled();
    expect(captured).toEqual([]);
    expect(ctrl).toBeDefined();
  });

  it('missing bearer is UnauthorizedException (not a successful empty items payload)', async () => {
    const guard = new JwtAuthGuard(
      new Reflector(),
      { record: jest.fn() } as never,
      disabledLocalDev() as never,
    );
    const { context } = lookupContext({});
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('authenticated JwtUser still reaches lookup and returns redacted cards', async () => {
    const { pool, captured, svc } = lookupPool();
    const ctrl = new IdentityController(svc, {} as never, {} as never, {} as never);
    const out = await ctrl.lookupInvitations(jwtUser, {});
    expect(out.items).toHaveLength(1);
    expect(out.items[0].eventId).toBe(EVENT_ID);
    expect(out.items[0]).not.toHaveProperty('ticketCode');
    expect(out.items[0]).not.toHaveProperty('id');
    expect(captured.some((c) => /FROM ticket_entitlements/i.test(c.sql))).toBe(true);
    expect(captured.find((c) => /FROM ticket_entitlements/i.test(c.sql))!.params[0]).toBe(TENANT_A);
    expect(captured.find((c) => /FROM ticket_entitlements/i.test(c.sql))!.params[1]).toBe(USER_ID);
    expect(pool.query).toHaveBeenCalled();
  });

  it('authenticated contact mismatch remains 403 ENTITLEMENT_CONTACT_MISMATCH with no entitlement query', async () => {
    const { pool, captured, svc } = lookupPool();
    const ctrl = new IdentityController(svc, {} as never, {} as never, {} as never);
    await expect(
      ctrl.lookupInvitations(jwtUser, { email: 'victim@example.test' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ENTITLEMENT_CONTACT_MISMATCH' }),
    });
    await expect(
      ctrl.lookupInvitations(jwtUser, { email: 'victim@example.test' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(captured.some((c) => /FROM ticket_entitlements/i.test(c.sql))).toBe(false);
    expect(pool.query.mock.calls.every((c) => /SELECT email, phone_e164 FROM users/i.test(c[0]))).toBe(
      true,
    );
  });
});
