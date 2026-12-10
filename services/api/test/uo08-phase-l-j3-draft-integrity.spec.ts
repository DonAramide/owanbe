import { WorkspaceService } from '../src/modules/users/workspace.service';
import type { JwtUser } from '../src/common/types/jwt-user';

/**
 * UO-08 Phase L — J3 onboarding draft progress integrity remediation.
 * Stateful mock profile store verifies both SQL guards and returned WorkspaceStateDto.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER_ID = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b';

type ProfileRow = {
  onboarding_step: string;
  profile_completion_pct: number;
  activated_at: Date | null;
  onboarding_draft: Record<string, unknown>;
};

describe('Phase L - J3 draft progress integrity remediation', () => {
  const user: JwtUser = {
    userId: USER_ID,
    email: 'phase-l@example.test',
    tenantId: TENANT,
    jwtRoleHints: [],
    roles: [],
  };

  function harness(initial: Partial<ProfileRow> & { role?: string } = {}) {
    const profile: ProfileRow = {
      onboarding_step: initial.onboarding_step ?? 'services',
      profile_completion_pct: initial.profile_completion_pct ?? 40,
      activated_at: initial.activated_at ?? null,
      onboarding_draft: initial.onboarding_draft ?? { keep: true },
    };
    const role = initial.role ?? 'vendor';
    const captured: { sql: string; params: unknown[] }[] = [];

    const applyVendorUpsert = (params: unknown[]) => {
      const draftJson = params[2] as string | null;
      const step = params[3] as string | null;
      const pct = params[4] as number | null;
      const reset = params[5] === true;

      const completed =
        profile.activated_at !== null || profile.onboarding_step === 'complete';
      if (reset) {
        if (draftJson !== null) {
          profile.onboarding_draft = JSON.parse(draftJson) as Record<string, unknown>;
        }
        profile.activated_at = null;
        if (step !== null) profile.onboarding_step = step;
        if (pct !== null) profile.profile_completion_pct = pct;
      } else if (!completed) {
        if (draftJson !== null) {
          profile.onboarding_draft = JSON.parse(draftJson) as Record<string, unknown>;
        }
        if (step !== null) profile.onboarding_step = step;
        if (pct !== null) profile.profile_completion_pct = pct;
      }
      // completed && !reset → preserve step/pct/activated_at/onboarding_draft
    };

    const respond = jest.fn(async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params });
      if (/^\s*BEGIN/i.test(sql) || /^\s*COMMIT/i.test(sql) || /^\s*ROLLBACK/i.test(sql)) {
        return { rows: [] };
      }
      if (/pg_advisory_xact_lock/i.test(sql)) return { rows: [{}] };
      if (/FROM users WHERE id/i.test(sql)) {
        return {
          rows: [
            {
              id: USER_ID,
              tenant_id: TENANT,
              email: user.email,
              display_name: 'Phase L',
              status: 'active',
              onboarding_complete: true,
              last_active_workspace: 'vendor',
            },
          ],
        };
      }
      if (/FROM user_roles/i.test(sql)) return { rows: [{ code: role }] };
      if (/INSERT INTO vendor_profiles/i.test(sql)) {
        applyVendorUpsert(params);
        return { rows: [] };
      }
      if (/INSERT INTO organizer_profiles/i.test(sql)) {
        // Same completion semantics as vendor for organizer tests
        applyVendorUpsert(params);
        return { rows: [] };
      }
      if (/FROM vendor_profiles/i.test(sql) || /FROM organizer_profiles/i.test(sql)) {
        return {
          rows: [
            {
              onboarding_step: profile.onboarding_step,
              profile_completion_pct: profile.profile_completion_pct,
              activated_at: profile.activated_at,
            },
          ],
        };
      }
      if (/FROM attendee_profiles/i.test(sql)) return { rows: [] };
      return { rows: [] };
    });

    const client = { query: respond, release: jest.fn() };
    const pool = {
      query: respond,
      connect: jest.fn(async () => client),
    };
    const svc = new WorkspaceService(pool as never, {} as never, {} as never);
    return { svc, profile, captured, pool, client };
  }

  it('1. completed onboarding + lower-step draft request does not regress step', async () => {
    const activated = new Date('2026-01-01T00:00:00Z');
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: activated,
    });
    const state = await svc.saveOnboardingDraft(user, 'vendor', undefined, 'personal', undefined);
    expect(profile.onboarding_step).toBe('complete');
    expect(profile.activated_at).toEqual(activated);
    expect(state.status).toBe('active');
    expect(state.onboardingStep).toBe('complete');
  });

  it('2. completed onboarding + zero-percent update does not regress pct', async () => {
    const activated = new Date('2026-01-01T00:00:00Z');
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: activated,
    });
    const state = await svc.saveOnboardingDraft(user, 'vendor', undefined, undefined, 0);
    expect(profile.profile_completion_pct).toBe(100);
    expect(profile.onboarding_step).toBe('complete');
    expect(state.profileCompletionPct).toBe(100);
    expect(state.status).toBe('active');
  });

  it('3. legitimate backward navigation before completion is allowed', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'services',
      profile_completion_pct: 60,
      activated_at: null,
    });
    const state = await svc.saveOnboardingDraft(user, 'vendor', { note: 'back' }, 'personal', 20);
    expect(profile.onboarding_step).toBe('personal');
    expect(profile.profile_completion_pct).toBe(20);
    expect(profile.onboarding_draft).toEqual({ note: 'back' });
    expect(state.status).toBe('in_progress');
    expect(state.onboardingStep).toBe('personal');
  });

  it('4. explicit authorized restart/reset clears activation and applies new progress', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: new Date('2026-01-01T00:00:00Z'),
    });
    const state = await svc.saveOnboardingDraft(
      user,
      'vendor',
      { restart: true },
      'personal',
      0,
      true,
    );
    expect(profile.activated_at).toBeNull();
    expect(profile.onboarding_step).toBe('personal');
    expect(profile.profile_completion_pct).toBe(0);
    expect(profile.onboarding_draft).toEqual({ restart: true });
    expect(state.status).toBe('in_progress');
    expect(state.onboardingStep).toBe('personal');
  });

  it('5. delayed stale request after completion is ignored for step/pct', async () => {
    const activated = new Date('2026-02-01T00:00:00Z');
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: activated,
      onboarding_draft: { v: 1 },
    });
    // Stale payload from mid-wizard arrives late
    const state = await svc.saveOnboardingDraft(
      user,
      'vendor',
      { v: 'stale' },
      'contact',
      35,
      false,
    );
    expect(profile.onboarding_step).toBe('complete');
    expect(profile.profile_completion_pct).toBe(100);
    expect(profile.activated_at).toEqual(activated);
    // Phase P / O2: post-complete draft JSON is frozen unless resetProgress
    expect(profile.onboarding_draft).toEqual({ v: 1 });
    expect(state.status).toBe('active');
  });

  it('6. concurrent updates serialize via advisory lock + BEGIN/COMMIT', async () => {
    const { svc, captured, pool } = harness({
      onboarding_step: 'business',
      profile_completion_pct: 30,
      activated_at: null,
    });
    await Promise.all([
      svc.saveOnboardingDraft(user, 'vendor', { a: 1 }, 'contact', 50),
      svc.saveOnboardingDraft(user, 'vendor', { b: 2 }, 'services', 70),
    ]);
    expect(pool.connect).toHaveBeenCalled();
    const begins = captured.filter((c) => /^\s*BEGIN/i.test(c.sql));
    const locks = captured.filter((c) => /pg_advisory_xact_lock/i.test(c.sql));
    const commits = captured.filter((c) => /^\s*COMMIT/i.test(c.sql));
    expect(begins.length).toBeGreaterThanOrEqual(2);
    expect(locks.length).toBeGreaterThanOrEqual(2);
    expect(commits.length).toBeGreaterThanOrEqual(2);
  });

  it('7. omitted draft preserves stored onboarding_draft', async () => {
    const { svc, profile, captured } = harness({
      onboarding_draft: { keep: true },
      onboarding_step: 'business',
      profile_completion_pct: 40,
    });
    await svc.saveOnboardingDraft(user, 'vendor', undefined, 'contact', 55);
    expect(profile.onboarding_draft).toEqual({ keep: true });
    expect(profile.onboarding_step).toBe('contact');
    expect(profile.profile_completion_pct).toBe(55);
    const upsert = captured.find((c) => /INSERT INTO vendor_profiles/i.test(c.sql))!;
    expect(upsert.params[2]).toBeNull();
  });

  it('8. null draft preserves stored onboarding_draft', async () => {
    const { svc, profile } = harness({
      onboarding_draft: { keep: true },
      onboarding_step: 'business',
      profile_completion_pct: 40,
    });
    await svc.saveOnboardingDraft(user, 'vendor', null, 'contact', 55);
    expect(profile.onboarding_draft).toEqual({ keep: true });
    expect(profile.onboarding_step).toBe('contact');
  });

  it('9. empty draft {} replaces stored onboarding_draft', async () => {
    const { svc, profile } = harness({
      onboarding_draft: { keep: true },
      onboarding_step: 'business',
      profile_completion_pct: 40,
    });
    await svc.saveOnboardingDraft(user, 'vendor', {}, 'contact', 55);
    expect(profile.onboarding_draft).toEqual({});
    expect(profile.onboarding_step).toBe('contact');
  });

  it('10. existing completion behavior: complete step + activated_at remains active after draft save', async () => {
    const activated = new Date('2026-03-01T00:00:00Z');
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: activated,
      onboarding_draft: { done: true },
      role: 'vendor',
    });
    // Post-complete draft-only update (no step/pct) — still active
    const state = await svc.saveOnboardingDraft(user, 'vendor', { note: 'post' });
    expect(profile.onboarding_step).toBe('complete');
    expect(profile.profile_completion_pct).toBe(100);
    expect(profile.activated_at).toEqual(activated);
    expect(profile.onboarding_draft).toEqual({ done: true });
    expect(state.status).toBe('active');
    expect(state.onboardingStep).toBe('complete');
    expect(state.profileCompletionPct).toBe(100);
    expect(state.activatedAt).toBe(activated.toISOString());
  });

  it('completion without activated_at still protected via onboarding_step=complete', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: null,
    });
    await svc.saveOnboardingDraft(user, 'vendor', undefined, 'personal', 0);
    expect(profile.onboarding_step).toBe('complete');
    expect(profile.profile_completion_pct).toBe(100);
  });

  it('completed + omitted draft preserves stored onboarding_draft', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: new Date('2026-01-01T00:00:00Z'),
      onboarding_draft: { keep: true },
    });
    await svc.saveOnboardingDraft(user, 'vendor', undefined, 'personal', 0);
    expect(profile.onboarding_draft).toEqual({ keep: true });
  });

  it('completed + null draft preserves stored onboarding_draft', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: new Date('2026-01-01T00:00:00Z'),
      onboarding_draft: { keep: true },
    });
    await svc.saveOnboardingDraft(user, 'vendor', null, 'personal', 0);
    expect(profile.onboarding_draft).toEqual({ keep: true });
  });

  it('completed + nonempty draft does not replace stored onboarding_draft', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: new Date('2026-01-01T00:00:00Z'),
      onboarding_draft: { keep: true },
    });
    await svc.saveOnboardingDraft(user, 'vendor', { poison: true }, 'personal', 0);
    expect(profile.onboarding_draft).toEqual({ keep: true });
  });

  it('completed + empty object does not replace stored onboarding_draft', async () => {
    const { svc, profile } = harness({
      onboarding_step: 'complete',
      profile_completion_pct: 100,
      activated_at: new Date('2026-01-01T00:00:00Z'),
      onboarding_draft: { keep: true },
    });
    await svc.saveOnboardingDraft(user, 'vendor', {}, 'personal', 0);
    expect(profile.onboarding_draft).toEqual({ keep: true });
  });
});
