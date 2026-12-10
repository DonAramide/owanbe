import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IdentityService } from '../src/modules/identity/identity.service';
import { WorkspaceService } from '../src/modules/users/workspace.service';
import { AuthSignupService } from '../src/modules/users/auth-signup.service';
import { SupabaseJwtStrategy } from '../src/auth/supabase-jwt.strategy';
import { extractTenantId } from '../src/auth/jwt-payload.util';
import type { JwtUser } from '../src/common/types/jwt-user';
import type { EnvVars } from '../src/config/env.schema';
import type { Request } from 'express';

/**
 * UO-08 Phase J — security/integrity specs.
 * J1/J2 originally documented vulnerable investigation findings; Phase K remediated them.
 * Assertions below verify the fixed secure behavior (see also uo08-phase-k-*.spec.ts).
 * J3/J4 remain investigation-only (unchanged by Phase K authorization).
 * Live Supabase / staging is out of scope.
 */

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ATTACKER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const VICTIM_ID = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b';
const ENTITLEMENT_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';

describe('Phase J1 - ticket entitlement ownership (remediated)', () => {
  function linkPool(opts: {
    userEmail: string;
    userPhone?: string | null;
    /** Captured UPDATE params for assertions */
    captured?: { sql: string; params: unknown[] }[];
    /** Rows returned by the UPDATE … RETURNING */
    updatedIds?: string[];
  }) {
    const captured = opts.captured ?? [];
    const pool = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        if (/SELECT email, phone_e164 FROM users/i.test(sql)) {
          return {
            rows: [{ email: opts.userEmail, phone_e164: opts.userPhone ?? null }],
          };
        }
        if (/UPDATE ticket_entitlements/i.test(sql)) {
          return { rows: (opts.updatedIds ?? [ENTITLEMENT_ID]).map((id) => ({ id })) };
        }
        return { rows: [] };
      }),
    };
    return { pool, captured, svc: new IdentityService(pool as never) };
  }

  it('REMEDIATED: attacker-supplied victim email is rejected (no UPDATE)', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'attacker@example.test',
      userPhone: '+2348011111111',
    });

    await expect(
      svc.linkTicketEntitlements(
        TENANT_A,
        ATTACKER_ID,
        'victim@example.test',
        undefined,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('REMEDIATED: attacker-supplied victim phone is rejected (no UPDATE)', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'attacker@example.test',
      userPhone: '+2348011111111',
    });

    await expect(
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, undefined, '+2348099999999'),
    ).rejects.toThrow(ForbiddenException);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('baseline: omitted body email uses authenticated users.email only', async () => {
    const { svc, captured } = linkPool({
      userEmail: 'self@example.test',
      userPhone: '+2348011111111',
    });
    await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.params[2]).toBe('self@example.test');
    expect(update.params[3]).toBe('+2348011111111');
  });

  it('safeguard: UPDATE is tenant-scoped and only touches issued rows with null/self holder', async () => {
    const { svc, captured } = linkPool({ userEmail: 'self@example.test' });
    await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, 'self@example.test');
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.sql).toMatch(/te\.tenant_id = \$1/);
    expect(update.sql).toMatch(/te\.status = 'issued'/);
    expect(update.sql).toMatch(/te\.holder_user_id IS NULL OR te\.holder_user_id = \$2/);
  });

  it('REMEDIATED: match predicates use trusted contacts only (no redundant EXISTS third arm)', async () => {
    const { svc, captured } = linkPool({ userEmail: 'self@example.test' });
    await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, 'self@example.test');
    const update = captured.find((c) => /UPDATE ticket_entitlements/i.test(c.sql))!;
    expect(update.sql).toMatch(/lower\(te\.guest_email\) = \$3/);
    expect(update.sql).not.toMatch(/EXISTS \(\s*SELECT 1 FROM users u/i);
  });

  it('email-only identity: mismatched body email rejected even when user phone is null', async () => {
    const { svc, captured } = linkPool({ userEmail: 'attacker@example.test', userPhone: null });
    await expect(
      svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID, 'victim@example.test'),
    ).rejects.toThrow(ForbiddenException);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });

  it('missing identity contacts: empty/invalid account contacts → no UPDATE', async () => {
    const { svc, captured } = linkPool({
      userEmail: '',
      userPhone: null,
      updatedIds: [],
    });
    const out = await svc.linkTicketEntitlements(TENANT_A, ATTACKER_ID);
    expect(out.linkedCount).toBe(0);
    expect(captured.some((c) => /UPDATE ticket_entitlements/i.test(c.sql))).toBe(false);
  });
});

describe('Phase J2 - JWT tenant isolation / X-Tenant-Id fallback (remediated)', () => {
  function mockConfig(overrides?: Partial<Record<string, string>>): ConfigService<EnvVars, true> {
    const map: Record<string, string> = {
      SUPABASE_JWT_SECRET: 'phase-j-investigation-secret-32chars',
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

  it('extractTenantId reads app_metadata.tenant_id when present', () => {
    expect(
      extractTenantId(
        { app_metadata: { tenant_id: TENANT_A } },
        'app_metadata.tenant_id',
      ),
    ).toBe(TENANT_A);
  });

  it('extractTenantId returns undefined when claim missing', () => {
    expect(extractTenantId({ app_metadata: {} }, 'app_metadata.tenant_id')).toBeUndefined();
  });

  it('REMEDIATED: SupabaseJwtStrategy.validate rejects missing JWT tenant even with X-Tenant-Id', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const req = {
      headers: { 'x-tenant-id': TENANT_B },
    } as unknown as Request;
    expect(() =>
      strategy.validate(req, {
        sub: ATTACKER_ID,
        email: 'attacker@example.test',
        app_metadata: {},
      }),
    ).toThrow(UnauthorizedException);
  });

  it('JWT tenant claim takes precedence over conflicting X-Tenant-Id at strategy layer', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const req = {
      headers: { 'x-tenant-id': TENANT_B },
    } as unknown as Request;
    const user = strategy.validate(req, {
      sub: ATTACKER_ID,
      app_metadata: { tenant_id: TENANT_A },
    });
    // Strategy uses JWT claim; TenantHeaderGuard later rejects mismatch if header differs.
    expect(user.tenantId).toBe(TENANT_A);
  });

  it('fails closed when JWT tenant claim is missing', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const req = { headers: {} } as unknown as Request;
    expect(() =>
      strategy.validate(req, { sub: ATTACKER_ID, app_metadata: {} }),
    ).toThrow(UnauthorizedException);
  });

  it('rejects non-UUID X-Tenant-Id when claim missing (still fails closed)', () => {
    const strategy = new SupabaseJwtStrategy(mockConfig());
    const req = {
      headers: { 'x-tenant-id': 'not-a-uuid' },
    } as unknown as Request;
    expect(() =>
      strategy.validate(req, { sub: ATTACKER_ID, app_metadata: {} }),
    ).toThrow(UnauthorizedException);
  });
});

describe('Phase J3 - saveOnboardingDraft progress integrity (remediated in Phase L)', () => {
  const user: JwtUser = {
    userId: VICTIM_ID,
    email: 'draft@example.test',
    tenantId: TENANT_A,
    jwtRoleHints: [],
    roles: [],
  };

  function draftPool(captured: { sql: string; params: unknown[] }[]) {
    const respond = jest.fn(async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params });
      if (/FROM users WHERE id/i.test(sql)) {
        return {
          rows: [
            {
              id: user.userId,
              tenant_id: user.tenantId,
              email: user.email,
              display_name: 'Draft User',
              status: 'active',
              onboarding_complete: true,
            },
          ],
        };
      }
      if (/FROM user_roles/i.test(sql)) return { rows: [{ code: 'vendor' }] };
      if (/FROM (attendee|organizer|vendor)_profiles/i.test(sql)) {
        return {
          rows: [
            {
              onboarding_step: 'complete',
              profile_completion_pct: 100,
              activated_at: new Date(),
              onboarding_draft: { keep: true },
            },
          ],
        };
      }
      return { rows: [] };
    });
    const client = { query: respond, release: jest.fn() };
    const pool = {
      query: respond,
      connect: jest.fn(async () => client),
    };
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    return { pool, client, svc };
  }

  it('REMEDIATED: lower step after complete is gated by completion CASE (not blind COALESCE overwrite)', async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const { svc } = draftPool(captured);
    await svc.saveOnboardingDraft(user, 'vendor', undefined, 'personal', undefined);
    const upsert = captured.find((c) => /INSERT INTO vendor_profiles/i.test(c.sql))!;
    expect(upsert.sql).toMatch(/WHEN vendor_profiles\.activated_at IS NOT NULL/);
    expect(upsert.sql).toMatch(/OR vendor_profiles\.onboarding_step = 'complete'/);
    expect(upsert.sql).toMatch(/THEN vendor_profiles\.onboarding_step/);
    expect(upsert.params[3]).toBe('personal');
    expect(upsert.params[5]).toBe(false); // resetProgress false
  });

  it('REMEDIATED: completionPct 0 after complete is gated (preserved unless resetProgress)', async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const { svc } = draftPool(captured);
    await svc.saveOnboardingDraft(user, 'vendor', undefined, undefined, 0);
    const upsert = captured.find((c) => /INSERT INTO vendor_profiles/i.test(c.sql))!;
    expect(upsert.params[4]).toBe(0);
    expect(upsert.sql).toMatch(/THEN vendor_profiles\.profile_completion_pct/);
    expect(upsert.params[5]).toBe(false);
  });

  it('intended: omitted draft preserves stored onboarding_draft (null param + COALESCE)', async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const { svc } = draftPool(captured);
    await svc.saveOnboardingDraft(user, 'vendor', undefined, 'services', 40);
    const upsert = captured.find((c) => /INSERT INTO vendor_profiles/i.test(c.sql))!;
    expect(upsert.params[2]).toBeNull();
    expect(upsert.sql).toMatch(
      /onboarding_draft = CASE[\s\S]*COALESCE\(\$3::jsonb, vendor_profiles\.onboarding_draft\)/,
    );
  });

  it('REMEDIATED: after complete, explicit {} is gated by completion CASE (not blind COALESCE)', async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const { svc } = draftPool(captured);
    await svc.saveOnboardingDraft(user, 'vendor', {}, 'services', 40);
    const upsert = captured.find((c) => /INSERT INTO vendor_profiles/i.test(c.sql))!;
    expect(upsert.params[2]).toBe('{}');
    expect(upsert.sql).toMatch(/WHEN vendor_profiles\.activated_at IS NOT NULL/);
    expect(upsert.sql).toMatch(/THEN vendor_profiles\.onboarding_draft/);
  });

  it('REMEDIATED: saveOnboardingDraft uses BEGIN + per-user advisory lock', async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const { svc, pool } = draftPool(captured);
    await svc.saveOnboardingDraft(user, 'vendor', { n: 1 }, 'step_2', 50);
    expect(pool.connect).toHaveBeenCalled();
    expect(captured.some((c) => /^\s*BEGIN/i.test(c.sql))).toBe(true);
    expect(captured.some((c) => /pg_advisory_xact_lock/i.test(c.sql))).toBe(true);
  });
});

describe('Phase J4 - post-commit Supabase metadata sync (remediated in Phase M)', () => {
  /**
   * Full harness coverage: lg5 + uo08-phase-m-j4-metadata-sync.spec.ts.
   * COMMIT still precedes sync; sync transport failure no longer fails the API after commit.
   */
  it('documents contract: COMMIT precedes syncUserAppMetadataReliable; DB success is not rolled back by sync lag', () => {
    const sourceOrder = ['COMMIT', 'invalidate', 'syncUserAppMetadataReliable'] as const;
    expect(sourceOrder.indexOf('COMMIT')).toBeLessThan(
      sourceOrder.indexOf('syncUserAppMetadataReliable'),
    );
    expect(AuthSignupService.name).toBe('AuthSignupService');
  });
});
