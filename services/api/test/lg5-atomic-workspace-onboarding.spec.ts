import { UnprocessableEntityException } from '@nestjs/common';
import { AuthSignupService } from '../src/modules/users/auth-signup.service';
import { WorkspaceService } from '../src/modules/users/workspace.service';
import type { WorkspaceCode } from '../src/modules/users/workspace.util';
import type { JwtUser } from '../src/common/types/jwt-user';

/**
 * LG5 — Atomic workspace onboarding completion: targeted regression suite.
 *
 * Uses an in-memory transactional PostgreSQL harness (copy-on-write BEGIN/COMMIT/ROLLBACK,
 * async FIFO `pg_advisory_xact_lock` per lock key, and real unique constraints on
 * `user_roles(user_id, role_id)`, `organizers(tenant_id, slug)`, `vendors(tenant_id, slug)`,
 * and `*_profiles(tenant_id, user_id)`) wired to real `AuthSignupService` + `WorkspaceService`.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';

interface UserRec {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string | null;
  phone_e164: string | null;
  signup_portal_deprecated: string | null;
  onboarding_complete: boolean;
  status: string;
  last_active_workspace: string | null;
}

interface BizRec {
  id: string;
  tenant_id: string;
  owner_user_id: string;
  name: string;
  slug: string;
  status: string;
}

interface ProfileRec {
  tenant_id: string;
  user_id: string;
  biz_id: string | null;
  name: string;
  onboarding_step: string;
  onboarding_draft: Record<string, unknown>;
  profile_completion_pct: number;
  activated_at: Date | null;
}

interface DbState {
  roles: Map<string, number>;
  users: Map<string, UserRec>;
  userRoles: Set<string>; // `${userId}:${roleId}`
  organizers: BizRec[];
  vendors: BizRec[];
  attendeeProfiles: Map<string, ProfileRec>; // `${tenantId}:${userId}`
  organizerProfiles: Map<string, ProfileRec>;
  vendorProfiles: Map<string, ProfileRec>;
}

function cloneState(s: DbState): DbState {
  const cloneProfiles = (m: Map<string, ProfileRec>) =>
    new Map(
      Array.from(m.entries()).map(([k, v]) => [
        k,
        {
          ...v,
          onboarding_draft: JSON.parse(JSON.stringify(v.onboarding_draft)),
          activated_at: v.activated_at ? new Date(v.activated_at.getTime()) : null,
        },
      ]),
    );
  return {
    roles: new Map(s.roles),
    users: new Map(Array.from(s.users.entries()).map(([k, v]) => [k, { ...v }])),
    userRoles: new Set(s.userRoles),
    organizers: s.organizers.map((o) => ({ ...o })),
    vendors: s.vendors.map((v) => ({ ...v })),
    attendeeProfiles: cloneProfiles(s.attendeeProfiles),
    organizerProfiles: cloneProfiles(s.organizerProfiles),
    vendorProfiles: cloneProfiles(s.vendorProfiles),
  };
}

class InMemoryTransactionalPg {
  committed: DbState = {
    roles: new Map([
      ['client', 1],
      ['organizer', 2],
      ['vendor', 3],
      ['vendor_pending', 4],
    ]),
    users: new Map(),
    userRoles: new Set(),
    organizers: [],
    vendors: [],
    attendeeProfiles: new Map(),
    organizerProfiles: new Map(),
    vendorProfiles: new Map(),
  };

  private seq = 0;
  private clockMs = Date.UTC(2026, 11, 3, 12, 0, 0);
  private lockQueues = new Map<string, Promise<void>>();
  readonly activeLocks = new Set<string>();
  activeTransactions = 0;
  readonly poolStatements: string[] = [];
  readonly clientStatements: Array<{ clientId: number; sql: string }> = [];
  faultOnce?: { match: RegExp; error?: Error };

  private nextTime(): Date {
    this.clockMs += 1000;
    return new Date(this.clockMs);
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  seedUser(u: { userId: string; tenantId?: string; email: string; displayName?: string | null }) {
    this.committed.users.set(u.userId, {
      id: u.userId,
      tenant_id: u.tenantId ?? TENANT,
      email: u.email,
      display_name: u.displayName === undefined ? u.email.split('@')[0]! : u.displayName,
      phone_e164: null,
      signup_portal_deprecated: null,
      onboarding_complete: false,
      status: 'active',
      last_active_workspace: null,
    });
  }

  private async acquireLock(key: string): Promise<() => void> {
    const prev = this.lockQueues.get(key) ?? Promise.resolve();
    let releaseFn!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFn = resolve;
    });
    const next = prev.then(() => gate);
    this.lockQueues.set(key, next);
    await prev;
    this.activeLocks.add(key);
    return () => {
      this.activeLocks.delete(key);
      releaseFn();
    };
  }

  private maybeInjectFault(sql: string) {
    if (this.faultOnce && this.faultOnce.match.test(sql)) {
      const err = this.faultOnce.error ?? new Error(`injected fault on: ${sql.slice(0, 48)}`);
      this.faultOnce = undefined;
      throw err;
    }
  }

  private execAgainst(state: DbState, sql: string, params: unknown[]): { rows: unknown[] } {
    const norm = sql.replace(/\s+/g, ' ').trim();
    this.maybeInjectFault(norm);

    if (/^SELECT id FROM roles WHERE code = \$1$/i.test(norm)) {
      const id = state.roles.get(String(params[0]));
      return { rows: id ? [{ id }] : [] };
    }

    if (/^SELECT r\.code FROM user_roles ur/i.test(norm)) {
      const userId = String(params[0]);
      const codes: Array<{ code: string }> = [];
      for (const [code, roleId] of state.roles.entries()) {
        if (state.userRoles.has(`${userId}:${roleId}`)) codes.push({ code });
      }
      return { rows: codes };
    }

    if (/^INSERT INTO user_roles \(user_id, role_id\) VALUES \(\$1, \$2\)/i.test(norm)) {
      state.userRoles.add(`${String(params[0])}:${Number(params[1])}`);
      return { rows: [] };
    }

    if (/^SELECT .* FROM users WHERE id = \$1 AND tenant_id = \$2$/i.test(norm)) {
      const u = state.users.get(String(params[0]));
      if (!u || u.tenant_id !== String(params[1])) return { rows: [] };
      return { rows: [{ ...u }] };
    }

    if (/^INSERT INTO users \(id, tenant_id, email, display_name, status, onboarding_complete\)/i.test(norm)) {
      const id = String(params[0]);
      if (!state.users.has(id)) {
        state.users.set(id, {
          id,
          tenant_id: String(params[1]),
          email: String(params[2]),
          display_name: (params[3] as string | null) ?? null,
          phone_e164: null,
          signup_portal_deprecated: null,
          onboarding_complete: false,
          status: 'active',
          last_active_workspace: null,
        });
      }
      return { rows: [] };
    }

    if (/^UPDATE users SET display_name = \$4/i.test(norm)) {
      const u = state.users.get(String(params[0]));
      if (u && u.tenant_id === String(params[1])) {
        const emailLocal = String(params[2]);
        if (!u.display_name || !u.display_name.trim() || u.display_name === emailLocal) {
          u.display_name = String(params[3]);
        }
      }
      return { rows: [] };
    }

    if (/^UPDATE users SET last_active_workspace = \$3/i.test(norm)) {
      const u = state.users.get(String(params[0]));
      if (u && u.tenant_id === String(params[1])) u.last_active_workspace = String(params[2]);
      return { rows: [] };
    }

    if (/^UPDATE users SET display_name = COALESCE\(NULLIF\(\$3, ''\), display_name\)/i.test(norm)) {
      const u = state.users.get(String(params[0]));
      if (u && u.tenant_id === String(params[1])) {
        const dn = String(params[2] ?? '');
        const ph = String(params[3] ?? '');
        if (dn) u.display_name = dn;
        if (ph) u.phone_e164 = ph;
      }
      return { rows: [] };
    }

    if (/^UPDATE users SET onboarding_complete = true/i.test(norm)) {
      const u = state.users.get(String(params[0]));
      if (u && u.tenant_id === String(params[1])) u.onboarding_complete = true;
      return { rows: [] };
    }

    if (/^SELECT id FROM organizers WHERE tenant_id = \$1 AND owner_user_id = \$2 LIMIT 1$/i.test(norm)) {
      const hit = state.organizers.find(
        (o) => o.tenant_id === String(params[0]) && o.owner_user_id === String(params[1]),
      );
      return { rows: hit ? [{ id: hit.id }] : [] };
    }

    if (/^INSERT INTO organizers/i.test(norm)) {
      const [tenantId, ownerUserId, name, slug] = params.map(String);
      const conflict = state.organizers.some((o) => o.tenant_id === tenantId && o.slug === slug);
      if (conflict) {
        if (/ON CONFLICT \(tenant_id, slug\) DO NOTHING/i.test(norm)) return { rows: [] };
        const err = Object.assign(new Error('duplicate key value violates unique constraint "organizers_slug_unique"'), {
          code: '23505',
        });
        throw err;
      }
      const id = this.nextId('org');
      state.organizers.push({ id, tenant_id: tenantId, owner_user_id: ownerUserId, name, slug, status: 'active' });
      return { rows: [{ id }] };
    }

    if (/^SELECT id FROM vendors WHERE tenant_id = \$1 AND owner_user_id = \$2 LIMIT 1$/i.test(norm)) {
      const hit = state.vendors.find(
        (v) => v.tenant_id === String(params[0]) && v.owner_user_id === String(params[1]),
      );
      return { rows: hit ? [{ id: hit.id }] : [] };
    }

    if (/^INSERT INTO vendors/i.test(norm)) {
      const [tenantId, ownerUserId, name, slug] = params.map(String);
      const conflict = state.vendors.some((v) => v.tenant_id === tenantId && v.slug === slug);
      if (conflict) {
        if (/ON CONFLICT \(tenant_id, slug\) DO NOTHING/i.test(norm)) return { rows: [] };
        const err = Object.assign(
          new Error('duplicate key value violates unique constraint "vendors_slug_unique_per_tenant"'),
          { code: '23505' },
        );
        throw err;
      }
      const id = this.nextId('ven');
      state.vendors.push({ id, tenant_id: tenantId, owner_user_id: ownerUserId, name, slug, status: 'active' });
      return { rows: [{ id }] };
    }

    if (/^INSERT INTO attendee_profiles/i.test(norm)) {
      const tenantId = String(params[0]);
      const userId = String(params[1]);
      const key = `${tenantId}:${userId}`;
      const existing = state.attendeeProfiles.get(key);
      if (/VALUES \(\$1, \$2, 'complete'/i.test(norm)) {
        const now = this.nextTime();
        state.attendeeProfiles.set(key, {
          tenant_id: tenantId,
          user_id: userId,
          biz_id: null,
          name: existing?.name ?? '',
          onboarding_step: 'complete',
          onboarding_draft: existing?.onboarding_draft ?? {},
          profile_completion_pct: existing?.profile_completion_pct ?? 0,
          activated_at: existing?.activated_at ?? now,
        });
      } else {
        const draftRaw = params[2] as string | null;
        const parsedDraft = draftRaw ? (JSON.parse(draftRaw) as Record<string, unknown>) : null;
        state.attendeeProfiles.set(key, {
          tenant_id: tenantId,
          user_id: userId,
          biz_id: null,
          name: existing?.name ?? '',
          onboarding_step: existing?.onboarding_step === 'complete' ? 'complete' : 'in_progress',
          onboarding_draft: parsedDraft ?? existing?.onboarding_draft ?? {},
          profile_completion_pct: existing?.profile_completion_pct ?? 0,
          activated_at: existing?.activated_at ?? null,
        });
      }
      return { rows: [] };
    }

    if (/^INSERT INTO organizer_profiles/i.test(norm)) {
      const tenantId = String(params[0]);
      const userId = String(params[1]);
      const key = `${tenantId}:${userId}`;
      const existing = state.organizerProfiles.get(key);
      if (/VALUES \(\$1, \$2, \$3, \$4, 'complete', 100/i.test(norm)) {
        const orgId = String(params[2]);
        const insertName = String(params[3]);
        const explicitName = String(params[4] ?? '');
        const now = this.nextTime();
        state.organizerProfiles.set(key, {
          tenant_id: tenantId,
          user_id: userId,
          biz_id: existing ? existing.biz_id ?? orgId : orgId,
          name: existing ? (explicitName !== '' ? explicitName : existing.name) : insertName,
          onboarding_step: 'complete',
          onboarding_draft: existing?.onboarding_draft ?? {},
          profile_completion_pct: 100,
          activated_at: existing?.activated_at ?? now,
        });
      } else {
        const orgId = String(params[2]);
        const insertName = String(params[3]);
        const draftRaw = params[4] as string | null;
        const parsedDraft = draftRaw ? (JSON.parse(draftRaw) as Record<string, unknown>) : null;
        state.organizerProfiles.set(key, {
          tenant_id: tenantId,
          user_id: userId,
          biz_id: existing ? existing.biz_id ?? orgId : orgId,
          name: existing ? existing.name : insertName,
          onboarding_step: existing ? existing.onboarding_step : 'profile',
          onboarding_draft: parsedDraft ?? existing?.onboarding_draft ?? {},
          profile_completion_pct: existing?.profile_completion_pct ?? 0,
          activated_at: existing?.activated_at ?? null,
        });
      }
      return { rows: [] };
    }

    if (/^INSERT INTO vendor_profiles/i.test(norm)) {
      const tenantId = String(params[0]);
      const userId = String(params[1]);
      const key = `${tenantId}:${userId}`;
      const existing = state.vendorProfiles.get(key);
      if (/VALUES \(\$1, \$2, \$3, \$4, 'complete', 100/i.test(norm)) {
        const venId = String(params[2]);
        const insertName = String(params[3]);
        const explicitName = String(params[4] ?? '');
        const now = this.nextTime();
        state.vendorProfiles.set(key, {
          tenant_id: tenantId,
          user_id: userId,
          biz_id: existing ? existing.biz_id ?? venId : venId,
          name: existing ? (explicitName !== '' ? explicitName : existing.name) : insertName,
          onboarding_step: 'complete',
          onboarding_draft: existing?.onboarding_draft ?? {},
          profile_completion_pct: 100,
          activated_at: existing?.activated_at ?? now,
        });
      } else {
        const venId = String(params[2]);
        const insertName = String(params[3]);
        const draftRaw = params[4] as string | null;
        const parsedDraft = draftRaw ? (JSON.parse(draftRaw) as Record<string, unknown>) : null;
        state.vendorProfiles.set(key, {
          tenant_id: tenantId,
          user_id: userId,
          biz_id: existing ? existing.biz_id ?? venId : venId,
          name: existing ? (existing.name !== '' ? existing.name : insertName) : insertName,
          onboarding_step: existing ? existing.onboarding_step : 'personal',
          onboarding_draft: parsedDraft ?? existing?.onboarding_draft ?? {},
          profile_completion_pct: existing?.profile_completion_pct ?? 0,
          activated_at: existing?.activated_at ?? null,
        });
      }
      return { rows: [] };
    }

    if (/^SELECT onboarding_step, 0 AS profile_completion_pct, activated_at FROM attendee_profiles/i.test(norm)) {
      const p = state.attendeeProfiles.get(`${String(params[0])}:${String(params[1])}`);
      return {
        rows: p
          ? [{ onboarding_step: p.onboarding_step, profile_completion_pct: 0, activated_at: p.activated_at }]
          : [],
      };
    }

    if (/^SELECT onboarding_step, profile_completion_pct, activated_at FROM organizer_profiles/i.test(norm)) {
      const p = state.organizerProfiles.get(`${String(params[0])}:${String(params[1])}`);
      return {
        rows: p
          ? [
              {
                onboarding_step: p.onboarding_step,
                profile_completion_pct: p.profile_completion_pct,
                activated_at: p.activated_at,
              },
            ]
          : [],
      };
    }

    if (/^SELECT onboarding_step, profile_completion_pct, activated_at FROM vendor_profiles/i.test(norm)) {
      const p = state.vendorProfiles.get(`${String(params[0])}:${String(params[1])}`);
      return {
        rows: p
          ? [
              {
                onboarding_step: p.onboarding_step,
                profile_completion_pct: p.profile_completion_pct,
                activated_at: p.activated_at,
              },
            ]
          : [],
      };
    }

    throw new Error(`Unhandled SQL in InMemoryTransactionalPg: ${norm}`);
  }

  readonly query = jest.fn(async (sql: string, params: unknown[] = []) => {
    await Promise.resolve();
    this.poolStatements.push(sql.replace(/\s+/g, ' ').trim());
    return this.execAgainst(this.committed, sql, params);
  });

  readonly connect = jest.fn(async () => {
    const clientId = ++this.seq;
    let inTx = false;
    let aborted = false;
    let baseAtBegin: DbState | null = null;
    const heldLockReleases: Array<() => void> = [];
    const txMutations: Array<(s: DbState) => void> = [];

    const releaseLocks = () => {
      while (heldLockReleases.length > 0) {
        const rel = heldLockReleases.pop()!;
        rel();
      }
    };

    const buildReadCommittedView = (): DbState => {
      const view = cloneState(this.committed);
      for (const apply of txMutations) apply(view);
      return view;
    };

    const diffSnapshotToMutation = (before: DbState, after: DbState): ((s: DbState) => void) => {
      const addedRoles = Array.from(after.userRoles).filter((r) => !before.userRoles.has(r));
      const addedOrgs = after.organizers.slice(before.organizers.length).map((o) => ({ ...o }));
      const addedVens = after.vendors.slice(before.vendors.length).map((v) => ({ ...v }));
      const changedUsers: Array<[string, UserRec]> = [];
      for (const [k, v] of after.users.entries()) {
        if (JSON.stringify(before.users.get(k)) !== JSON.stringify(v)) changedUsers.push([k, { ...v }]);
      }
      const changedAtt: Array<[string, ProfileRec]> = [];
      for (const [k, v] of after.attendeeProfiles.entries()) {
        if (JSON.stringify(before.attendeeProfiles.get(k)) !== JSON.stringify(v)) {
          changedAtt.push([
            k,
            {
              ...v,
              onboarding_draft: JSON.parse(JSON.stringify(v.onboarding_draft)),
              activated_at: v.activated_at ? new Date(v.activated_at.getTime()) : null,
            },
          ]);
        }
      }
      const changedOrgP: Array<[string, ProfileRec]> = [];
      for (const [k, v] of after.organizerProfiles.entries()) {
        if (JSON.stringify(before.organizerProfiles.get(k)) !== JSON.stringify(v)) {
          changedOrgP.push([
            k,
            {
              ...v,
              onboarding_draft: JSON.parse(JSON.stringify(v.onboarding_draft)),
              activated_at: v.activated_at ? new Date(v.activated_at.getTime()) : null,
            },
          ]);
        }
      }
      const changedVenP: Array<[string, ProfileRec]> = [];
      for (const [k, v] of after.vendorProfiles.entries()) {
        if (JSON.stringify(before.vendorProfiles.get(k)) !== JSON.stringify(v)) {
          changedVenP.push([
            k,
            {
              ...v,
              onboarding_draft: JSON.parse(JSON.stringify(v.onboarding_draft)),
              activated_at: v.activated_at ? new Date(v.activated_at.getTime()) : null,
            },
          ]);
        }
      }
      return (s: DbState) => {
        for (const r of addedRoles) s.userRoles.add(r);
        for (const o of addedOrgs) s.organizers.push({ ...o });
        for (const v of addedVens) s.vendors.push({ ...v });
        for (const [k, u] of changedUsers) s.users.set(k, { ...u });
        for (const [k, p] of changedAtt) s.attendeeProfiles.set(k, { ...p });
        for (const [k, p] of changedOrgP) s.organizerProfiles.set(k, { ...p });
        for (const [k, p] of changedVenP) s.vendorProfiles.set(k, { ...p });
      };
    };

    const client = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        await Promise.resolve();
        const norm = sql.replace(/\s+/g, ' ').trim();
        this.clientStatements.push({ clientId, sql: norm });

        if (/^BEGIN$/i.test(norm)) {
          inTx = true;
          aborted = false;
          baseAtBegin = cloneState(this.committed);
          txMutations.length = 0;
          this.activeTransactions += 1;
          return { rows: [] };
        }

        if (/^ROLLBACK$/i.test(norm)) {
          this.maybeInjectFault(norm);
          if (inTx) this.activeTransactions -= 1;
          inTx = false;
          aborted = false;
          baseAtBegin = null;
          txMutations.length = 0;
          releaseLocks();
          return { rows: [] };
        }

        if (/^COMMIT$/i.test(norm)) {
          try {
            this.maybeInjectFault(norm);
          } catch (err) {
            if (inTx) this.activeTransactions -= 1;
            inTx = false;
            txMutations.length = 0;
            releaseLocks();
            throw err;
          }
          if (aborted) {
            if (inTx) this.activeTransactions -= 1;
            inTx = false;
            txMutations.length = 0;
            releaseLocks();
            throw Object.assign(new Error('current transaction is aborted'), { code: '25P02' });
          }
          if (inTx) {
            for (const apply of txMutations) apply(this.committed);
            this.activeTransactions -= 1;
          }
          inTx = false;
          baseAtBegin = null;
          txMutations.length = 0;
          releaseLocks();
          return { rows: [] };
        }

        if (!inTx || !baseAtBegin) {
          return this.execAgainst(this.committed, sql, params);
        }

        if (aborted) {
          throw Object.assign(
            new Error('current transaction is aborted, commands ignored until end of transaction block'),
            { code: '25P02' },
          );
        }

        if (/^SELECT pg_advisory_xact_lock\(hashtext\(\$1\)\)$/i.test(norm)) {
          const release = await this.acquireLock(`adv:${String(params[0])}`);
          heldLockReleases.push(release);
          return { rows: [] };
        }

        // Emulate PostgreSQL B-tree unique index tuple lock on (tenant_id, slug):
        let tupleRelease: (() => void) | null = null;
        if (/^INSERT INTO organizers/i.test(norm)) {
          tupleRelease = await this.acquireLock(`uniq:org:${String(params[0])}:${String(params[3])}`);
        } else if (/^INSERT INTO vendors/i.test(norm)) {
          tupleRelease = await this.acquireLock(`uniq:ven:${String(params[0])}:${String(params[3])}`);
        }

        try {
          const before = buildReadCommittedView();
          const after = cloneState(before);
          const res = this.execAgainst(after, sql, params);
          txMutations.push(diffSnapshotToMutation(before, after));
          if (tupleRelease) {
            if (res.rows.length > 0) {
              heldLockReleases.push(tupleRelease);
            } else {
              tupleRelease();
            }
          }
          return res;
        } catch (err) {
          if (tupleRelease) tupleRelease();
          aborted = true;
          throw err;
        }
      }),
      release: jest.fn(() => {
        releaseLocks();
      }),
    };
    return client;
  });
}

function makeUser(id: string, email: string, tenantId = TENANT): JwtUser & { email: string } {
  return {
    userId: id,
    email,
    tenantId,
    jwtRoleHints: [],
    roles: [],
  };
}

function createHarness() {
  const pg = new InMemoryTransactionalPg();
  const rolesService = { invalidate: jest.fn() };
  const syncSnapshots: Array<{ activeTx: number; activeLocks: number; input: unknown }> = [];
  const supabaseAdmin = {
    syncUserAppMetadata: jest.fn(async (input: unknown) => {
      syncSnapshots.push({
        activeTx: pg.activeTransactions,
        activeLocks: pg.activeLocks.size,
        input,
      });
    }),
    // Mirrors production syncUserAppMetadataReliable (bounded retries → deferred, never throws).
    syncUserAppMetadataReliable: jest.fn(async (input: unknown, options?: { maxAttempts?: number }) => {
      const maxAttempts = options?.maxAttempts ?? 3;
      let lastError: string | undefined;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          await supabaseAdmin.syncUserAppMetadata(input);
          return { status: 'synced' as const, attempts: attempt };
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
      return {
        status: 'deferred' as const,
        attempts: maxAttempts,
        code: 'METADATA_SYNC_DEFERRED' as const,
        lastError,
      };
    }),
  };
  const workspaces = new WorkspaceService(pg as never, rolesService as never, supabaseAdmin as never);
  const signup = new AuthSignupService(
    pg as never,
    rolesService as never,
    supabaseAdmin as never,
    workspaces,
  );
  return { pg, rolesService, supabaseAdmin, syncSnapshots, workspaces, signup };
}

describe('LG5 — Atomic workspace onboarding completion (completeOnboarding <-> markWorkspaceOnboardingComplete)', () => {
  describe('1. Method responsibilities & boundary contract', () => {
    it.each<WorkspaceCode>(['client', 'organizer', 'vendor'])(
      'completeOnboarding(%s) owns BEGIN/LOCK/COMMIT on one PoolClient; zero writes execute on PG_POOL; Supabase sync runs strictly outside the transaction after COMMIT',
      async (ws) => {
        const h = createHarness();
        const u = makeUser('11111111-2222-4333-8444-555555555555', 'ada@example.test');
        h.pg.seedUser({ userId: u.userId, email: u.email, displayName: 'Ada Personal' });

        await h.signup.completeOnboarding(u, { workspace: ws, displayName: 'Ada Workspace Biz' });

        // Zero pool-level writes (pool is used only for pre/post reads).
        expect(h.pg.poolStatements.filter((s) => /^(INSERT|UPDATE|DELETE)\b/i.test(s))).toEqual([]);

        // Exactly one client checked out, with exactly one BEGIN, one advisory lock, and one COMMIT.
        expect(h.pg.connect).toHaveBeenCalledTimes(1);
        const clientSqls = h.pg.clientStatements.map((c) => c.sql);
        expect(clientSqls.filter((s) => s === 'BEGIN')).toHaveLength(1);
        expect(clientSqls.filter((s) => s === 'COMMIT')).toHaveLength(1);
        expect(clientSqls.filter((s) => s === 'ROLLBACK')).toHaveLength(0);
        expect(clientSqls[0]).toBe('BEGIN');
        expect(clientSqls[1]).toMatch(/^SELECT pg_advisory_xact_lock/);
        expect(clientSqls[clientSqls.length - 1]).toBe('COMMIT');

        // Canonical personal fields & universal flag on `users` remain untouched.
        const storedUser = h.pg.committed.users.get(u.userId)!;
        expect(storedUser.display_name).toBe('Ada Personal');
        expect(storedUser.onboarding_complete).toBe(false);

        // External Supabase metadata sync ran strictly AFTER commit with zero open transactions or locks.
        expect(h.syncSnapshots).toHaveLength(1);
        expect(h.syncSnapshots[0]).toMatchObject({
          activeTx: 0,
          activeLocks: 0,
          input: expect.objectContaining({
            userId: u.userId,
            tenantId: TENANT,
            roles: [ws],
            onboardingComplete: false,
          }),
        });
      },
    );

    it('when users row does not yet exist, workspace completeOnboarding does not leak business displayName into canonical users.display_name', async () => {
      const h = createHarness();
      const ensureSpy = jest.spyOn(h.workspaces, 'ensureUser');
      const u = makeUser('22222222-3333-4444-8555-666666666666', 'founder@brand.test');

      await h.signup.completeOnboarding(u, {
        workspace: 'vendor',
        displayName: 'Royal Canopy Rentals Ltd',
      });

      expect(ensureSpy).toHaveBeenCalledWith(u, undefined);
      expect(h.pg.committed.users.get(u.userId)?.display_name).toBe('founder');
      expect(h.pg.committed.vendorProfiles.get(`${TENANT}:${u.userId}`)?.name).toBe(
        'Royal Canopy Rentals Ltd',
      );
    });

    it('markWorkspaceOnboardingComplete invoked on a caller transaction client issues zero BEGIN/COMMIT/ROLLBACK and zero external side effects', async () => {
      const h = createHarness();
      const u = makeUser('33333333-4444-4555-8666-777777777777', 'worker@brand.test');
      h.pg.seedUser({ userId: u.userId, email: u.email });

      const client = await h.pg.connect();
      await client.query('BEGIN');
      await h.workspaces.lockUserWorkspaceWrites(client as never, u.userId);
      h.pg.clientStatements.length = 0;

      await (
        h.signup as unknown as {
          markWorkspaceOnboardingComplete: (
            c: unknown,
            usr: JwtUser,
            w: WorkspaceCode,
            dn?: string,
          ) => Promise<void>;
        }
      ).markWorkspaceOnboardingComplete(client, u, 'organizer', 'Studio Eko');

      const workerSqls = h.pg.clientStatements.map((c) => c.sql);
      expect(workerSqls.some((s) => /^(BEGIN|COMMIT|ROLLBACK)$/i.test(s))).toBe(false);
      expect(h.pg.poolStatements).toEqual([]);
      expect(h.rolesService.invalidate).not.toHaveBeenCalled();
      expect(h.supabaseAdmin.syncUserAppMetadata).not.toHaveBeenCalled();

      // Uncommitted until caller commits:
      expect(h.pg.committed.organizers).toHaveLength(0);
      await client.query('COMMIT');
      client.release();
      expect(h.pg.committed.organizers).toHaveLength(1);
    });
  });

  describe('2. Transactional consistency & fault rollback (zero partial state)', () => {
    it.each<WorkspaceCode>(['client', 'organizer', 'vendor'])(
      'missing role seed (%s) throws 422 ROLE_NOT_CONFIGURED inside the transaction and leaves zero business/profile rows',
      async (ws) => {
        const h = createHarness();
        const u = makeUser('44444444-5555-4666-8777-888888888888', 'norole@brand.test');
        h.pg.seedUser({ userId: u.userId, email: u.email });
        h.pg.committed.roles.delete(ws);

        await expect(
          h.signup.completeOnboarding(u, { workspace: ws, displayName: 'Should Not Persist' }),
        ).rejects.toBeInstanceOf(UnprocessableEntityException);

        expect(h.pg.committed.userRoles.size).toBe(0);
        expect(h.pg.committed.organizers).toHaveLength(0);
        expect(h.pg.committed.vendors).toHaveLength(0);
        expect(h.pg.committed.attendeeProfiles.size).toBe(0);
        expect(h.pg.committed.organizerProfiles.size).toBe(0);
        expect(h.pg.committed.vendorProfiles.size).toBe(0);
        expect(h.supabaseAdmin.syncUserAppMetadata).not.toHaveBeenCalled();
      },
    );

    it.each<
      [string, WorkspaceCode, RegExp]
    >([
      ['role insert (client)', 'client', /^INSERT INTO user_roles/i],
      ['role insert (organizer)', 'organizer', /^INSERT INTO user_roles/i],
      ['role insert (vendor)', 'vendor', /^INSERT INTO user_roles/i],
      ['business insert (organizer)', 'organizer', /^INSERT INTO organizers/i],
      ['business insert (vendor)', 'vendor', /^INSERT INTO vendors/i],
      ['profile upsert (client)', 'client', /^INSERT INTO attendee_profiles/i],
      ['profile upsert (organizer)', 'organizer', /^INSERT INTO organizer_profiles/i],
      ['profile upsert (vendor)', 'vendor', /^INSERT INTO vendor_profiles/i],
      ['COMMIT itself (vendor)', 'vendor', /^COMMIT$/i],
    ])(
      'fault at %s leaves zero partial onboarding state, suppresses Supabase sync, and subsequent retry succeeds cleanly',
      async (_label, ws, faultPattern) => {
        const h = createHarness();
        const u = makeUser('55555555-6666-4777-8888-999999999999', 'fault@brand.test');
        h.pg.seedUser({ userId: u.userId, email: u.email });
        h.pg.faultOnce = { match: faultPattern };

        await expect(
          h.signup.completeOnboarding(u, { workspace: ws, displayName: 'Atomic Co' }),
        ).rejects.toThrow(/injected fault/);

        // Zero partial state in committed DB:
        expect(h.pg.committed.userRoles.size).toBe(0);
        expect(h.pg.committed.organizers).toHaveLength(0);
        expect(h.pg.committed.vendors).toHaveLength(0);
        expect(h.pg.committed.attendeeProfiles.size).toBe(0);
        expect(h.pg.committed.organizerProfiles.size).toBe(0);
        expect(h.pg.committed.vendorProfiles.size).toBe(0);
        expect(h.pg.activeTransactions).toBe(0);
        expect(h.pg.activeLocks.size).toBe(0);
        expect(h.rolesService.invalidate).not.toHaveBeenCalled();
        expect(h.supabaseAdmin.syncUserAppMetadata).not.toHaveBeenCalled();

        const beforeRetryStates = await h.workspaces.listWorkspaces(TENANT, u.userId);
        expect(beforeRetryStates.find((s) => s.workspace === ws)?.status).toBe('not_activated');

        // Retry succeeds cleanly and reaches `active`:
        await h.signup.completeOnboarding(u, { workspace: ws, displayName: 'Atomic Co' });
        const afterRetryStates = await h.workspaces.listWorkspaces(TENANT, u.userId);
        expect(afterRetryStates.find((s) => s.workspace === ws)).toMatchObject({
          workspace: ws,
          status: 'active',
          profileCompletionPct: 100,
          onboardingStep: 'complete',
        });
        expect(h.supabaseAdmin.syncUserAppMetadata).toHaveBeenCalledTimes(1);
      },
    );

    it.each<WorkspaceCode>(['client', 'organizer', 'vendor'])(
      'already-activated (%s) in_progress workspace with saved draft: fault at completion rolls back to exact in_progress state; retry completes while preserving draft',
      async (ws) => {
        const h = createHarness();
        const u = makeUser('66666666-7777-4888-8999-000000000000', 'inprog@brand.test');
        h.pg.seedUser({ userId: u.userId, email: u.email });

        await h.workspaces.activateWorkspace(u, ws, { stepData: 'saved-draft-v1' });
        const midState = (await h.workspaces.listWorkspaces(TENANT, u.userId)).find(
          (s) => s.workspace === ws,
        )!;
        expect(midState.status).toBe('in_progress');
        h.supabaseAdmin.syncUserAppMetadata.mockClear();

        h.pg.faultOnce = { match: /^INSERT INTO (attendee|organizer|vendor)_profiles/i };
        await expect(h.signup.completeOnboarding(u, { workspace: ws })).rejects.toThrow(
          /injected fault/,
        );

        const rolledBackState = (await h.workspaces.listWorkspaces(TENANT, u.userId)).find(
          (s) => s.workspace === ws,
        )!;
        expect(rolledBackState).toEqual(midState);
        expect(h.supabaseAdmin.syncUserAppMetadata).not.toHaveBeenCalled();

        await h.signup.completeOnboarding(u, { workspace: ws });
        const finalState = (await h.workspaces.listWorkspaces(TENANT, u.userId)).find(
          (s) => s.workspace === ws,
        )!;
        expect(finalState.status).toBe('active');

        const profileMap =
          ws === 'client'
            ? h.pg.committed.attendeeProfiles
            : ws === 'organizer'
              ? h.pg.committed.organizerProfiles
              : h.pg.committed.vendorProfiles;
        expect(profileMap.get(`${TENANT}:${u.userId}`)?.onboarding_draft).toEqual({
          stepData: 'saved-draft-v1',
        });
      },
    );
  });

  describe('3. Idempotent retries & post-commit external failure recovery', () => {
    it.each<WorkspaceCode>(['client', 'organizer', 'vendor'])(
      '3 sequential retries for %s keep counts at 1 and preserve activated_at, business FK, and saved workspace name when retry omits displayName',
      async (ws) => {
        const h = createHarness();
        const u = makeUser('77777777-8888-4999-8000-111111111111', 'idem@brand.test');
        h.pg.seedUser({ userId: u.userId, email: u.email });

        await h.signup.completeOnboarding(u, { workspace: ws, displayName: 'Saved Brand Name' });
        const profileMap =
          ws === 'client'
            ? h.pg.committed.attendeeProfiles
            : ws === 'organizer'
              ? h.pg.committed.organizerProfiles
              : h.pg.committed.vendorProfiles;
        const first = { ...profileMap.get(`${TENANT}:${u.userId}`)! };

        // Retry with omitted displayName and blank displayName:
        await h.signup.completeOnboarding(u, { workspace: ws });
        await h.signup.completeOnboarding(u, { workspace: ws, displayName: '   ' });

        const third = profileMap.get(`${TENANT}:${u.userId}`)!;
        expect(third.activated_at?.toISOString()).toBe(first.activated_at?.toISOString());
        expect(third.biz_id).toBe(first.biz_id);
        if (ws !== 'client') {
          expect(third.name).toBe('Saved Brand Name');
        }
        expect(h.pg.committed.userRoles.size).toBe(1);
        if (ws === 'organizer') expect(h.pg.committed.organizers).toHaveLength(1);
        if (ws === 'vendor') expect(h.pg.committed.vendors).toHaveLength(1);
      },
    );

    it('if Supabase app_metadata sync fails AFTER commit, DB remains consistent; API succeeds with metadataSync.deferred; retry syncs idempotently', async () => {
      const h = createHarness();
      const u = makeUser('88888888-9999-4000-8111-222222222222', 'supafail@brand.test');
      h.pg.seedUser({ userId: u.userId, email: u.email });

      // Exhaust immediate retries (default 3) then defer — must NOT fail the API after COMMIT.
      h.supabaseAdmin.syncUserAppMetadata.mockRejectedValue(
        new Error('Supabase metadata sync failed: HTTP 503'),
      );

      await expect(
        h.signup.completeOnboarding(u, { workspace: 'vendor', displayName: 'Resilient Vendor' }),
      ).resolves.toMatchObject({
        userId: u.userId,
        metadataSync: expect.objectContaining({
          status: 'deferred',
          code: 'METADATA_SYNC_DEFERRED',
        }),
      });

      // DB committed atomically (no partial state):
      expect(h.pg.committed.vendors).toHaveLength(1);
      expect(h.pg.committed.vendorProfiles.size).toBe(1);
      expect(h.pg.committed.userRoles.size).toBe(1);
      expect(
        (await h.workspaces.listWorkspaces(TENANT, u.userId)).find((s) => s.workspace === 'vendor')
          ?.status,
      ).toBe('active');
      expect(h.supabaseAdmin.syncUserAppMetadata).toHaveBeenCalledTimes(3);

      // Idempotent business retry after Supabase recovers:
      h.supabaseAdmin.syncUserAppMetadata.mockReset();
      h.supabaseAdmin.syncUserAppMetadata.mockResolvedValue(undefined);
      await expect(
        h.signup.completeOnboarding(u, { workspace: 'vendor' }),
      ).resolves.toMatchObject({
        userId: u.userId,
        metadataSync: expect.objectContaining({ status: 'synced' }),
      });
      expect(h.pg.committed.vendors).toHaveLength(1);
      expect(h.pg.committed.vendorProfiles.size).toBe(1);
      expect(h.pg.committed.userRoles.size).toBe(1);
      expect(h.supabaseAdmin.syncUserAppMetadata).toHaveBeenCalledTimes(1);
    });
  });

  describe('4. Concurrency & duplicate prevention (same-user & cross-user)', () => {
    it.each<WorkspaceCode>(['client', 'organizer', 'vendor'])(
      '10 concurrent completeOnboarding(%s) calls for the SAME user (even with distinct displayNames) serialize via advisory lock and create zero duplicates',
      async (ws) => {
        const h = createHarness();
        const u = makeUser('99999999-0000-4111-8222-333333333333', 'burst@brand.test');
        h.pg.seedUser({ userId: u.userId, email: u.email });

        const results = await Promise.all(
          Array.from({ length: 10 }, (_, i) =>
            h.signup.completeOnboarding(u, {
              workspace: ws,
              displayName: `Distinct Slug Candidate ${i}`,
            }),
          ),
        );

        expect(results).toHaveLength(10);
        expect(h.pg.committed.userRoles.size).toBe(1);
        if (ws === 'organizer') expect(h.pg.committed.organizers).toHaveLength(1);
        if (ws === 'vendor') expect(h.pg.committed.vendors).toHaveLength(1);
      },
    );

    it.each<WorkspaceCode>(['organizer', 'vendor'])(
      'mixed concurrency for SAME user: 5x activateWorkspace(%s) + 5x completeOnboarding(%s) produce 1 role, 1 business, 1 profile',
      async (ws) => {
        const h = createHarness();
        const u = makeUser('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'mixed@brand.test');
        h.pg.seedUser({ userId: u.userId, email: u.email });

        await Promise.all([
          ...Array.from({ length: 5 }, () => h.workspaces.activateWorkspace(u, ws)),
          ...Array.from({ length: 5 }, () =>
            h.signup.completeOnboarding(u, { workspace: ws, displayName: 'Mixed Co' }),
          ),
        ]);

        expect(h.pg.committed.userRoles.size).toBe(1);
        if (ws === 'organizer') {
          expect(h.pg.committed.organizers).toHaveLength(1);
          expect(h.pg.committed.organizerProfiles.size).toBe(1);
        } else {
          expect(h.pg.committed.vendors).toHaveLength(1);
          expect(h.pg.committed.vendorProfiles.size).toBe(1);
        }
      },
    );

    it.each<WorkspaceCode>(['organizer', 'vendor'])(
      'cross-user slug collision (%s): concurrent + sequential users sharing the same displayName or email local-part never fail with 23505 and allocate distinct slugs',
      async (ws) => {
        const h = createHarness();
        const users = [
          makeUser('10000001-0000-4000-8000-000000000001', 'info@alpha.test'),
          makeUser('20000002-0000-4000-8000-000000000002', 'info@beta.test'),
          makeUser('30000003-0000-4000-8000-000000000003', 'info@gamma.test'),
          // Shares first 8 hex chars with user[0] to exercise 3rd fallback slug candidate!
          makeUser('10000001-9999-4000-8000-000000000004', 'info@delta.test'),
        ];
        for (const u of users) h.pg.seedUser({ userId: u.userId, email: u.email });

        // Concurrent onboarding with omitted displayName (all derive `name = 'info'` -> base slug `'info'`):
        await Promise.all(users.map((u) => h.signup.completeOnboarding(u, { workspace: ws })));

        const bizRows = ws === 'organizer' ? h.pg.committed.organizers : h.pg.committed.vendors;
        expect(bizRows).toHaveLength(4);
        expect(new Set(bizRows.map((b) => b.slug)).size).toBe(4);
        expect(new Set(bizRows.map((b) => b.owner_user_id)).size).toBe(4);

        // Retrying a collided user remains idempotent (reuses their own business row):
        await h.signup.completeOnboarding(users[3]!, { workspace: ws });
        expect(bizRows).toHaveLength(4);
      },
    );
  });
});
