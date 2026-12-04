import { ForbiddenException } from '@nestjs/common';
import { AttendeeProfileService } from '../src/modules/identity/attendee-profile.service';
import { OrganizerProfileService } from '../src/modules/identity/organizer-profile.service';
import { VendorProfileService } from '../src/modules/identity/vendor-profile.service';
import { WorkspaceService, draftParam } from '../src/modules/users/workspace.service';
import type { JwtUser } from '../src/common/types/jwt-user';

/**
 * UO-08 Phase E regression tests (mocked pools only; no database, no network).
 *   D3 - profile GETs are strictly read-only; defaults when no row; no phantom/regressed workspace;
 *        attendee PUT/PATCH only for users that already hold the client role.
 *   D4 - vendor reactivation preserves the stored business name and contact details.
 *   D2 (extension) - omitted / NULL / {} drafts never replace; non-empty drafts may.
 * End-to-end behaviour is also verified against uo08_scratch by .uo08-local/phase-e/driver.cjs.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0b012085-1753-495b-8a8a-2ba7ba9e9bbf';
const user: JwtUser = { userId: USER_ID, email: 'phase-e@example.test', tenantId: TENANT, jwtRoleHints: [], roles: [] };

const WRITE_RE = /^\s*(INSERT|UPDATE|DELETE)\b/i;

interface State {
  roles: string[];
  attendee: { onboarding_step: string; activated_at: Date | null } | null;
  organizer: Record<string, unknown> | null;
  vendor: Record<string, unknown> | null;
}

/** Tiny stateful fake covering exactly the statements used by the services under test. */
function fakePool(state: State) {
  const log: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    log,
    writes: () => log.filter((l) => WRITE_RE.test(l.sql)),
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      if (/INSERT INTO attendee_profiles/i.test(sql)) {
        if (!state.attendee) {
          state.attendee = /'complete'/.test(sql)
            ? { onboarding_step: 'complete', activated_at: new Date() }
            : { onboarding_step: 'in_progress', activated_at: null };
        }
        return { rows: [] };
      }
      if (/SELECT 1 AS ok FROM user_roles/i.test(sql)) {
        return { rows: state.roles.includes('client') ? [{ ok: 1 }] : [] };
      }
      if (/FROM users WHERE/i.test(sql)) {
        return {
          rows: [{ id: USER_ID, email: user.email, display_name: 'Phase E', signup_portal_deprecated: null, onboarding_complete: true, status: 'active', last_active_workspace: null }],
        };
      }
      if (/FROM user_roles/i.test(sql)) return { rows: state.roles.map((code) => ({ code })) };
      if (/0 AS profile_completion_pct, activated_at\s+FROM attendee_profiles/i.test(sql)) return { rows: state.attendee ? [state.attendee] : [] };
      if (/preferred_display_name/i.test(sql) && /FROM attendee_profiles/i.test(sql)) {
        return { rows: state.attendee ? [{ user_id: USER_ID, preferred_event_categories: [], interests: [], notify_email: true, notify_sms: false, notify_push: true, privacy_show_to_organizers: true, privacy_show_to_attendees: false, ...state.attendee }] : [] };
      }
      if (/FROM organizer_profiles/i.test(sql)) return { rows: state.organizer ? [state.organizer] : [] };
      if (/FROM vendor_profiles/i.test(sql)) return { rows: state.vendor ? [state.vendor] : [] };
      return { rows: [] };
    }),
  };
  return pool;
}

const workspaceStatuses = async (pool: ReturnType<typeof fakePool>) => {
  const ws = new WorkspaceService(pool as never, {} as never, {} as never);
  const list = await ws.listWorkspaces(TENANT, USER_ID);
  return Object.fromEntries(list.map((s) => [s.workspace, s.status]));
};

describe('D3 - GET attendee profile is strictly read-only', () => {
  it('returns the established default representation when no profile exists, with zero writes', async () => {
    const state: State = { roles: [], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    const view = await new AttendeeProfileService(pool as never).getProfile(TENANT, USER_ID);
    expect(view).toMatchObject({
      userId: USER_ID,
      preferredEventCategories: [],
      interests: [],
      notifyEmail: true,
      notifySms: false,
      notifyPush: true,
      privacyShowToOrganizers: true,
      privacyShowToAttendees: false,
      onboardingStep: 'not_started',
      activatedAt: null,
    });
    expect(pool.writes()).toEqual([]);
    expect(state.attendee).toBeNull();
  });

  it('phantom workspace prevention: a user without the client role keeps client = not_activated after GET', async () => {
    const state: State = { roles: ['organizer'], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    const before = await workspaceStatuses(pool);
    await new AttendeeProfileService(pool as never).getProfile(TENANT, USER_ID);
    const after = await workspaceStatuses(pool);
    expect(before.client).toBe('not_activated');
    expect(after).toEqual(before);
    expect(pool.writes()).toEqual([]);
  });

  it('legacy active workspace: a legacy client (role, no row) stays active after GET', async () => {
    const state: State = { roles: ['client'], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    const before = await workspaceStatuses(pool);
    await new AttendeeProfileService(pool as never).getProfile(TENANT, USER_ID);
    const after = await workspaceStatuses(pool);
    expect(before.client).toBe('active');
    expect(after.client).toBe('active');
    expect(pool.writes()).toEqual([]);
  });

  it('GET never grants a role', async () => {
    const state: State = { roles: [], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    await new AttendeeProfileService(pool as never).getProfile(TENANT, USER_ID);
    expect(pool.log.some((l) => /INTO\s+user_roles/i.test(l.sql))).toBe(false);
    expect(state.roles).toEqual([]);
  });
});

describe('D3 - attendee PUT/PATCH requires the client role', () => {
  it('rejects a user without the client role with 403 and ZERO side effects', async () => {
    const state: State = { roles: ['organizer'], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    await expect(
      new AttendeeProfileService(pool as never).upsertProfile(TENANT, USER_ID, { interests: ['music'] } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(pool.writes()).toEqual([]);
    expect(state.attendee).toBeNull();
    expect(state.roles).toEqual(['organizer']);
  });

  it('rejects a user with no roles at all, with the stable error code', async () => {
    const state: State = { roles: [], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    await expect(
      new AttendeeProfileService(pool as never).upsertProfile(TENANT, USER_ID, {} as never),
    ).rejects.toMatchObject({ response: { code: 'ATTENDEE_WORKSPACE_REQUIRED' } });
    expect(pool.writes()).toEqual([]);
  });

  it('permits a user that already holds the client role (lazy row for a legacy attendee)', async () => {
    const state: State = { roles: ['client'], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    const view = await new AttendeeProfileService(pool as never).upsertProfile(TENANT, USER_ID, { interests: ['music'] } as never);
    expect(view.userId).toBe(USER_ID);
    expect(state.attendee).not.toBeNull();
    expect(pool.log.some((l) => /UPDATE attendee_profiles/i.test(l.sql))).toBe(true);
  });

  it('legacy active workspace stays active after a permitted PUT (lazy row is created complete, not in_progress)', async () => {
    const state: State = { roles: ['client'], attendee: null, organizer: null, vendor: null };
    const pool = fakePool(state);
    expect((await workspaceStatuses(pool)).client).toBe('active');
    await new AttendeeProfileService(pool as never).upsertProfile(TENANT, USER_ID, { interests: ['music'] } as never);
    expect(state.attendee?.onboarding_step).toBe('complete');
    expect((await workspaceStatuses(pool)).client).toBe('active');
  });

  it('does not touch an existing in-progress row (ON CONFLICT DO NOTHING)', async () => {
    const state: State = { roles: ['client'], attendee: { onboarding_step: 'in_progress', activated_at: null }, organizer: null, vendor: null };
    const pool = fakePool(state);
    await new AttendeeProfileService(pool as never).upsertProfile(TENANT, USER_ID, { interests: ['music'] } as never);
    expect(state.attendee?.onboarding_step).toBe('in_progress');
    const ensure = pool.log.find((l) => /INSERT INTO attendee_profiles/i.test(l.sql))!;
    expect(ensure.sql).toMatch(/ON CONFLICT \(tenant_id, user_id\) DO NOTHING/);
  });
});

describe('D3 - organizer and vendor profile GETs are strictly read-only', () => {
  it('organizer: no row -> default view, zero writes, no phantom organizer workspace', async () => {
    const state: State = { roles: ['client'], attendee: { onboarding_step: 'complete', activated_at: new Date() }, organizer: null, vendor: null };
    const pool = fakePool(state);
    const before = await workspaceStatuses(pool);
    const view = await new OrganizerProfileService(pool as never).getProfile(TENANT, USER_ID);
    const after = await workspaceStatuses(pool);
    expect(view.onboardingStep).toBe('profile'); // organizer's established default (unchanged)
    expect(view.organizerName).toBe('');
    expect(pool.writes()).toEqual([]);
    expect(after).toEqual(before);
    expect(after.organizer).toBe('not_activated');
  });

  it('vendor: no row -> default view, zero writes, no phantom vendor workspace', async () => {
    const state: State = { roles: ['client'], attendee: { onboarding_step: 'complete', activated_at: new Date() }, organizer: null, vendor: null };
    const pool = fakePool(state);
    const before = await workspaceStatuses(pool);
    const view = await new VendorProfileService(pool as never).getProfile(TENANT, USER_ID);
    const after = await workspaceStatuses(pool);
    expect(view.onboardingStep).toBe('not_started');
    expect(view.businessName).toBe('');
    expect(pool.writes()).toEqual([]);
    expect(after).toEqual(before);
    expect(after.vendor).toBe('not_activated');
  });

  it('vendor GET never backfills vendor_services (read-only), while the write path still does', async () => {
    const vendorRow = {
      vendor_id: 'vendor-1', business_name: 'Real Co', category: 'catering', services_offered: ['Jollof'],
      onboarding_step: 'complete', available_for_bookings: true,
    };
    const state: State = { roles: ['vendor'], attendee: null, organizer: null, vendor: vendorRow };
    const pool = fakePool(state);
    const vendorServices = {
      listForVendor: jest.fn(async () => []),
      syncFromOfferedLabels: jest.fn(async () => undefined),
      applyServicePrices: jest.fn(async () => undefined),
    };
    const svc = new VendorProfileService(pool as never, vendorServices as never);

    await svc.getProfile(TENANT, USER_ID);
    expect(pool.writes()).toEqual([]);
    expect(vendorServices.syncFromOfferedLabels).not.toHaveBeenCalled();

    await svc.upsertProfile(TENANT, USER_ID, { city: 'Lagos' } as never);
    expect(vendorServices.syncFromOfferedLabels).toHaveBeenCalledTimes(1);
  });
});

describe('D4 - vendor reactivation preserves business name and contact details', () => {
  async function startSql() {
    const captured: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        return { rows: [{ id: 'vendor-1' }] };
      }),
    };
    const svc = new WorkspaceService({} as never, {} as never, {} as never) as unknown as {
      upsertVendorProfileStart(c: unknown, u: JwtUser, d?: Record<string, unknown>): Promise<void>;
    };
    await svc.upsertVendorProfileStart(client, user);
    return captured.find((c) => /INSERT INTO vendor_profiles/.test(c.sql))!;
  }

  it('keeps the stored business_name; the e-mail local part is only a first-time default', async () => {
    const upsert = await startSql();
    expect(upsert.sql).toMatch(/business_name = COALESCE\(NULLIF\(vendor_profiles\.business_name, ''\), EXCLUDED\.business_name\)/);
    expect(upsert.sql).not.toMatch(/COALESCE\(NULLIF\(EXCLUDED\.business_name/);
  });

  it('never assigns contact_phone / contact_email / category / city on reactivation', async () => {
    const upsert = await startSql();
    const updatePart = upsert.sql.slice(upsert.sql.indexOf('DO UPDATE SET'));
    for (const col of ['contact_phone', 'contact_email', 'category', 'city', 'business_address', 'services_offered']) {
      expect(updatePart).not.toContain(col);
    }
  });
});

describe('D2 extension - omitted / NULL / {} drafts never replace; non-empty drafts may', () => {
  it.each<[string, unknown]>([['omitted', undefined], ['NULL', null], ['empty {}', {}]])(
    '%s draft -> NULL parameter (no replacement)',
    (_label, input) => {
      expect(draftParam(input as never)).toBeNull();
    },
  );

  it('non-empty draft -> serialised (replacement allowed)', () => {
    expect(draftParam({ step: 'x' })).toBe('{"step":"x"}');
  });

  it('reactivation of all three workspaces with NULL/omitted/{} drafts sends a NULL param each time', async () => {
    const svc = new WorkspaceService({} as never, {} as never, {} as never) as unknown as Record<
      'upsertAttendeeProfile' | 'upsertOrganizerProfileStart' | 'upsertVendorProfileStart',
      (c: unknown, u: JwtUser, d?: Record<string, unknown> | null) => Promise<void>
    >;
    for (const method of ['upsertAttendeeProfile', 'upsertOrganizerProfileStart', 'upsertVendorProfileStart'] as const) {
      for (const draft of [undefined, null, {}]) {
        const seen: unknown[][] = [];
        const client = { query: jest.fn(async (sql: string, params: unknown[] = []) => { if (/INSERT INTO \w+_profiles/.test(sql)) seen.push(params); return { rows: [{ id: 'x' }] }; }) };
        await svc[method](client, user, draft as never);
        expect(seen).toHaveLength(1);
        expect(seen[0]).not.toContain('{}');
        expect(seen[0].filter((p) => p === null)).toHaveLength(1);
      }
    }
  });
});
