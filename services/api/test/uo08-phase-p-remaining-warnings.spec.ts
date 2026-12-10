import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { IdentityService } from '../src/modules/identity/identity.service';
import { IdentityController } from '../src/modules/identity/identity.controller';
import { WorkspaceService } from '../src/modules/users/workspace.service';
import { EventOperationsService } from '../src/modules/events/event-operations.service';
import type { JwtUser } from '../src/common/types/jwt-user';

/**
 * UO-08 Phase P — approved remaining-warning remediations (O1, O2, O5).
 * O3 (reset UI) and O6 (durable outbox) are intentionally not implemented.
 */

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_ID = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b';
const VICTIM_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const EVENT_ID = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const ENTITLEMENT_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const TICKET_CODE = 'TKT-SECRET-LOOKUP';
const WRITE_RE = /^\s*(INSERT|UPDATE|DELETE)\b/i;

const user: JwtUser = {
  userId: USER_ID,
  email: 'phase-p@example.test',
  tenantId: TENANT_A,
  jwtRoleHints: [],
  roles: [],
};

describe('Phase P O1 - public ticket lookup redaction', () => {
  const startsAt = new Date('2026-06-01T18:00:00Z');

  function lookupPool(opts: { rows?: Array<Record<string, unknown>>; captured?: { sql: string; params: unknown[] }[] }) {
    const captured = opts.captured ?? [];
    const pool = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        if (/SELECT email, phone_e164 FROM users/i.test(sql)) {
          return { rows: [{ email: 'guest@example.test', phone_e164: null }] };
        }
        return { rows: opts.rows ?? [] };
      }),
    };
    return { pool, captured, svc: new IdentityService(pool as never) };
  }

  it('successful lookup returns event cards without ticketCode or entitlement id', async () => {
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
    const items = await svc.lookupTicketInvitations(TENANT_A, USER_ID, 'guest@example.test');
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      tierName: 'VIP',
      eventId: EVENT_ID,
      eventTitle: 'Owambe Night',
      eventCity: 'Lagos',
      eventVenue: 'Eko Hotel',
      startsAt: startsAt.toISOString(),
      status: 'issued',
    });
    expect(items[0]).not.toHaveProperty('ticketCode');
    expect(items[0]).not.toHaveProperty('id');
    expect(JSON.stringify(items)).not.toContain(TICKET_CODE);
    expect(JSON.stringify(items)).not.toContain(ENTITLEMENT_ID);
    const select = captured.find((c) => /FROM ticket_entitlements/i.test(c.sql))!.sql;
    expect(select).not.toMatch(/\bte\.id\b/);
    expect(select).not.toMatch(/ticket_code/i);
    expect(select).not.toMatch(/ticketCode/);
  });

  it('nonmatching contact returns an empty list (same as miss)', async () => {
    const { svc } = lookupPool({ rows: [] });
    const items = await svc.lookupTicketInvitations(TENANT_A, USER_ID, 'guest@example.test');
    expect(items).toEqual([]);
  });

  it('tenant isolation: query is scoped to caller catalog tenant ($1)', async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const { svc } = lookupPool({ captured });
    await svc.lookupTicketInvitations(TENANT_B, USER_ID, 'guest@example.test');
    const select = captured.find((c) => /FROM ticket_entitlements/i.test(c.sql))!;
    expect(select.params[0]).toBe(TENANT_B);
    expect(select.params[0]).not.toBe(TENANT_A);
    expect(select.sql).toMatch(/te\.tenant_id = \$1/);
  });

  it('authenticated lookup throttle remains 20 requests / 60s', () => {
    const src = readFileSync(
      join(__dirname, '../src/modules/identity/identity.controller.ts'),
      'utf8',
    );
    expect(src).toMatch(
      /@Throttle\(\{\s*strict:\s*\{\s*limit:\s*20,\s*ttl:\s*60_000\s*\}\s*\}\)\s*\n\s*@Post\('public\/ticket-invitations\/lookup'\)/,
    );
    expect(src).not.toMatch(/@Public\(\)/);
    expect(IdentityController.prototype.lookupInvitations).toBeDefined();
  });

  it('controller returns service items without adding credential aliases', async () => {
    const identity = {
      lookupTicketInvitations: jest.fn(async () => [
        {
          tierName: 'GA',
          eventId: EVENT_ID,
          eventTitle: 'Event',
          eventCity: 'Abuja',
          eventVenue: 'Venue',
          startsAt: startsAt.toISOString(),
          status: 'issued',
        },
      ]),
    };
    const ctrl = new IdentityController(identity as never, {} as never, {} as never, {} as never);
    const out = await ctrl.lookupInvitations(user, { email: 'guest@example.test' });
    expect(identity.lookupTicketInvitations).toHaveBeenCalledWith(
      TENANT_A,
      USER_ID,
      'guest@example.test',
      undefined,
    );
    expect(out).toEqual({
      items: [
        expect.not.objectContaining({ ticketCode: expect.anything(), id: expect.anything() }),
      ],
    });
    expect(JSON.stringify(out)).not.toMatch(/ticketCode|entitlementId/);
  });
});

describe('Phase P O1 - organizer check-in still requires ownership', () => {
  it('checkIn does not query entitlements when organizer ownership is denied', async () => {
    const pool = { query: jest.fn() };
    const access = {
      assertOrganizerOwnsEvent: jest.fn(async () => {
        throw new ForbiddenException({ code: 'ACCESS_DENIED', message: 'Not event organizer' });
      }),
    };
    const svc = new EventOperationsService(pool as never, access as never, {} as never);
    await expect(
      svc.checkIn(
        { userId: USER_ID, tenantId: TENANT_A, email: user.email },
        EVENT_ID,
        { ticketCode: TICKET_CODE, entitlementId: ENTITLEMENT_ID },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.assertOrganizerOwnsEvent).toHaveBeenCalledWith(TENANT_A, USER_ID, EVENT_ID);
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe('Phase P O2 - completed onboarding_draft is frozen unless resetProgress', () => {
  it.each(['client', 'organizer', 'vendor'] as const)(
    '%s: completed SQL preserves onboarding_draft unless resetProgress',
    async (workspace) => {
      const captured: { sql: string; params: unknown[] }[] = [];
      const table =
        workspace === 'client'
          ? 'attendee_profiles'
          : workspace === 'organizer'
            ? 'organizer_profiles'
            : 'vendor_profiles';
      const role = workspace === 'client' ? 'client' : workspace;
      const respond = jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        if (/FROM users WHERE id/i.test(sql)) {
          return {
            rows: [
              {
                id: USER_ID,
                tenant_id: TENANT_A,
                email: user.email,
                display_name: 'P',
                status: 'active',
                onboarding_complete: true,
              },
            ],
          };
        }
        if (/FROM user_roles/i.test(sql)) return { rows: [{ code: role }] };
        if (/FROM (attendee|organizer|vendor)_profiles/i.test(sql)) {
          return {
            rows: [
              {
                onboarding_step: 'complete',
                profile_completion_pct: 100,
                activated_at: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      });
      const client = { query: respond, release: jest.fn() };
      const pool = { query: respond, connect: jest.fn(async () => client) };
      const svc = new WorkspaceService(pool as never, {} as never, {} as never);
      await svc.saveOnboardingDraft(user, workspace, { poison: true });
      const upsert = captured.find((c) => new RegExp(`INSERT INTO ${table}`, 'i').test(c.sql))!;
      expect(upsert.sql).toMatch(new RegExp(`WHEN ${table}\\.activated_at IS NOT NULL`));
      expect(upsert.sql).toMatch(new RegExp(`THEN ${table}\\.onboarding_draft`));
      expect(upsert.sql).toMatch(/WHEN \$\d::boolean THEN COALESCE\(\$3::jsonb/);
    },
  );
});

describe('Phase P O5 - saveOnboardingDraft requires workspace role', () => {
  function scriptedPool(roles: string[]) {
    const log: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        log.push({ sql, params });
        return { rows: [] };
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
        if (/FROM users WHERE id/i.test(sql)) {
          return {
            rows: [
              {
                id: USER_ID,
                tenant_id: TENANT_A,
                email: user.email,
                display_name: 'P',
                status: 'active',
                onboarding_complete: false,
              },
            ],
          };
        }
        if (/FROM (attendee|organizer|vendor)_profiles/i.test(sql)) {
          return {
            rows: [{ onboarding_step: 'profile', profile_completion_pct: 10, activated_at: null }],
          };
        }
        return { rows: [] };
      }),
    };
    return pool;
  }

  it.each([
    ['client', 'ATTENDEE_WORKSPACE_REQUIRED', ['organizer', 'vendor']],
    ['organizer', 'ORGANIZER_WORKSPACE_REQUIRED', ['client', 'vendor']],
    ['vendor', 'VENDOR_WORKSPACE_REQUIRED', ['client', 'organizer']],
  ] as const)('%s: missing role → 403 %s and zero writes', async (workspace, code, otherRoles) => {
    const pool = scriptedPool([...otherRoles]);
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    await expect(
      svc.saveOnboardingDraft(user, workspace, { n: 1 }, 'step', 10),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code }),
    });
    expect(pool.writes()).toEqual([]);
    expect(pool.connect).not.toHaveBeenCalled();
    expect(pool.log.some((l) => /INSERT INTO users/i.test(l.sql))).toBe(false);
    expect(pool.log.some((l) => /INSERT INTO (attendee|organizer|vendor)_profiles/i.test(l.sql))).toBe(
      false,
    );
  });

  it.each([
    ['client', ['client']],
    ['organizer', ['organizer']],
    ['vendor', ['vendor']],
    ['vendor', ['vendor_pending']],
  ] as const)('%s with roles %j: authorized draft save opens a transaction', async (workspace, roles) => {
    const pool = scriptedPool([...roles]);
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    await svc.saveOnboardingDraft(user, workspace, { n: 1 }, 'step', 10).catch(() => undefined);
    expect(pool.connect).toHaveBeenCalled();
    expect(pool.log.some((l) => /INSERT INTO (attendee|organizer|vendor)_profiles/i.test(l.sql))).toBe(
      true,
    );
  });

  it('no profile row + no role: 403, no profile INSERT', async () => {
    const pool = scriptedPool([]);
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    await expect(svc.saveOnboardingDraft(user, 'vendor', { n: 1 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(pool.connect).not.toHaveBeenCalled();
    expect(pool.writes()).toEqual([]);
  });

  it('existing profile + role: upsert proceeds for the JWT user only', async () => {
    const pool = scriptedPool(['vendor']);
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    await svc.saveOnboardingDraft(user, 'vendor', { n: 1 }, 'services', 40);
    const upsert = pool.log.find((l) => /INSERT INTO vendor_profiles/i.test(l.sql))!;
    expect(upsert.params[0]).toBe(TENANT_A);
    expect(upsert.params[1]).toBe(USER_ID);
    expect(upsert.params[1]).not.toBe(VICTIM_ID);
  });

  it('cross-user: JWT userId is the only profile key; victim id is never a parameter', async () => {
    const pool = scriptedPool(['organizer']);
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    await svc.saveOnboardingDraft(user, 'organizer', { n: 1 });
    const allParams = pool.log.flatMap((l) => l.params);
    expect(allParams).toContain(USER_ID);
    expect(allParams).not.toContain(VICTIM_ID);
  });
});

describe('Phase P - O3 and O6 were not implemented', () => {
  it('does not introduce a durable metadata outbox table or worker in this phase', () => {
    const admin = readFileSync(
      join(__dirname, '../src/integrations/supabase/supabase-admin.service.ts'),
      'utf8',
    );
    expect(admin).toMatch(/syncUserAppMetadataReliable/);
    expect(admin).toMatch(/no durable outbox is introduced/);
    expect(admin).not.toMatch(/CREATE TABLE[\s\S]*outbox/i);
    expect(admin).not.toMatch(/user_metadata_sync_pending/);
    const workspace = readFileSync(
      join(__dirname, '../src/modules/users/workspace.service.ts'),
      'utf8',
    );
    expect(workspace).not.toMatch(/user_metadata_sync_pending/);
    expect(workspace).not.toMatch(/resetProgress.*button/i);
    const assertCalls = workspace.match(/assertWorkspaceRole\(/g) ?? [];
    expect(assertCalls).toHaveLength(1);
    expect(workspace).toMatch(/async saveOnboardingDraft\([\s\S]*?assertWorkspaceRole\(/);
    expect(workspace).toMatch(/async activateWorkspace\(/);
  });
});
