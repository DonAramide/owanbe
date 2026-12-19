/**
 * OEFA G1-R1 — Organizer Finance / CommerceAuth authorization matrix (unit).
 * Proves resolveActor denies anonymous / tenant-mismatched callers before
 * any finance service method runs. Does not move money.
 */
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { CommerceAuthService } from '../src/modules/commerce/commerce-auth.service';
import type { JwtUser } from '../src/common/types/jwt-user';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function req(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

describe('OEFA G1-R1 CommerceAuth matrix (Organizer Finance gate)', () => {
  const auth = new CommerceAuthService();

  it('1 anonymous / no JWT → AUTH_REQUIRED when tenant present', async () => {
    await expect(auth.resolveActor(req({ 'x-tenant-id': TENANT_A }), undefined)).rejects.toMatchObject({
      response: { code: 'AUTH_REQUIRED' },
    });
    await expect(auth.resolveActor(req({ 'x-tenant-id': TENANT_A }), undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('2 missing JWT userId → AUTH_REQUIRED', async () => {
    const jwt = { tenantId: TENANT_A } as JwtUser;
    await expect(auth.resolveActor(req({ 'x-tenant-id': TENANT_A }), jwt)).rejects.toMatchObject({
      response: { code: 'AUTH_REQUIRED' },
    });
  });

  it('3 missing header falls back to JWT tenant; malformed header → TENANT_REQUIRED', async () => {
    const jwt = { userId: USER_A, tenantId: TENANT_A } as JwtUser;
    // No X-Tenant-Id: resolveActor uses jwtUser.tenantId (documented fallback).
    const actor = await auth.resolveActor(req({}), jwt);
    expect(actor.tenantId).toBe(TENANT_A);
    await expect(auth.resolveActor(req({ 'x-tenant-id': 'not-a-uuid' }), jwt)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(auth.resolveActor(req({ 'x-tenant-id': 'not-a-uuid' }), jwt)).rejects.toMatchObject({
      response: { code: 'TENANT_REQUIRED' },
    });
    // No header and no JWT tenant → TENANT_REQUIRED
    const jwtNoTenant = { userId: USER_A } as JwtUser;
    await expect(auth.resolveActor(req({}), jwtNoTenant)).rejects.toMatchObject({
      response: { code: 'TENANT_REQUIRED' },
    });
  });

  it('4 tenant header vs JWT tenant mismatch → TENANT_MISMATCH', async () => {
    const jwt = { userId: USER_A, tenantId: TENANT_A } as JwtUser;
    await expect(auth.resolveActor(req({ 'x-tenant-id': TENANT_B }), jwt)).rejects.toMatchObject({
      response: { code: 'TENANT_MISMATCH' },
    });
  });

  it('5 authorized matching tenant+user resolves actor (no finance call)', async () => {
    const jwt = { userId: USER_A, email: 'org@example.test', tenantId: TENANT_A } as JwtUser;
    const actor = await auth.resolveActor(req({ 'x-tenant-id': TENANT_A }), jwt);
    expect(actor).toEqual({ userId: USER_A, email: 'org@example.test', tenantId: TENANT_A });
  });

  it('6 empty string userId treated as missing → AUTH_REQUIRED', async () => {
    const jwt = { userId: '', tenantId: TENANT_A } as JwtUser;
    await expect(auth.resolveActor(req({ 'x-tenant-id': TENANT_A }), jwt)).rejects.toMatchObject({
      response: { code: 'AUTH_REQUIRED' },
    });
  });
});
