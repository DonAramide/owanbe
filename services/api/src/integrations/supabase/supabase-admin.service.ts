import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvVars } from '../../config/env.schema';
import type { OwanbeRole } from '../../common/types/jwt-user';
import type { SignupPortal } from '../../modules/users/portal.util';
import type { MetadataSyncOutcome } from './supabase-metadata-sync.types';

export interface SupabaseMetadataSyncInput {
  userId: string;
  tenantId: string;
  roles: OwanbeRole[];
  signupPortal?: SignupPortal | null;
  onboardingComplete?: boolean;
}

export type SupabaseMfaFactor = {
  id: string;
  factorType: string;
  status: string;
  friendlyName?: string | null;
  createdAt?: string | null;
};

export interface MetadataSyncReliableOptions {
  /** Immediate attempts before returning deferred (default 3). */
  maxAttempts?: number;
  /** Backoff between immediate attempts in ms (default [25, 75, 150]). */
  backoffMs?: number[];
  /** Schedule same-process deferred retries after exhaustion (default true). */
  scheduleDeferred?: boolean;
}

type DeferredEntry = {
  input: SupabaseMetadataSyncInput;
  generation: number;
  attempts: number;
  timer?: ReturnType<typeof setTimeout>;
};

const DEFAULT_IMMEDIATE_BACKOFF_MS = [25, 75, 150];
const DEFAULT_MAX_IMMEDIATE_ATTEMPTS = 3;
const DEFAULT_MAX_DEFERRED_ATTEMPTS = 5;
const DEFAULT_DEFERRED_BACKOFF_MS = [200, 400, 800, 1600, 3200];

@Injectable()
export class SupabaseAdminService implements OnModuleDestroy {
  private readonly logger = new Logger(SupabaseAdminService.name);

  /** Latest sync generation per user — supersedes stale deferred work. */
  private readonly syncGeneration = new Map<string, number>();
  private readonly deferredByUser = new Map<string, DeferredEntry>();

  /** Test seam: replace to avoid real waits. */
  sleepFn: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  maxDeferredAttempts = DEFAULT_MAX_DEFERRED_ATTEMPTS;
  deferredBackoffMs = [...DEFAULT_DEFERRED_BACKOFF_MS];

  constructor(private readonly config: ConfigService<EnvVars, true>) {}

  onModuleDestroy(): void {
    for (const entry of this.deferredByUser.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.deferredByUser.clear();
  }

  private userKey(input: Pick<SupabaseMetadataSyncInput, 'tenantId' | 'userId'>): string {
    return `${input.tenantId}:${input.userId}`;
  }

  isConfigured(): boolean {
    return Boolean(
      this.config.get('SUPABASE_URL', { infer: true }).trim() &&
        this.config.get('SUPABASE_SERVICE_ROLE_KEY', { infer: true }).trim(),
    );
  }

  private baseUrl(): string {
    return this.config.get('SUPABASE_URL', { infer: true }).replace(/\/$/, '');
  }

  private serviceKey(): string {
    return this.config.get('SUPABASE_SERVICE_ROLE_KEY', { infer: true }).trim();
  }

  private adminHeaders(): Record<string, string> {
    const key = this.serviceKey();
    return {
      Authorization: `Bearer ${key}`,
      apikey: key,
      'Content-Type': 'application/json',
    };
  }

  async syncUserAppMetadata(input: SupabaseMetadataSyncInput): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn(
        'Supabase service role not configured — skipping app_metadata sync (DB remains authoritative)',
      );
      return;
    }

    const url = `${this.baseUrl()}/auth/v1/admin/users/${encodeURIComponent(input.userId)}`;

    const appMetadata: Record<string, unknown> = {
      tenant_id: input.tenantId,
      roles: input.roles,
    };
    if (input.signupPortal != null) {
      appMetadata.signup_portal = input.signupPortal;
    }
    if (input.onboardingComplete != null) {
      appMetadata.onboarding_complete = input.onboardingComplete;
    }

    const res = await fetch(url, {
      method: 'PUT',
      headers: this.adminHeaders(),
      body: JSON.stringify({ app_metadata: appMetadata }),
    });

    if (!res.ok) {
      const body = await res.text();
      this.logger.error(`Supabase app_metadata sync failed (${res.status}): ${body}`);
      throw new Error(`Supabase metadata sync failed: HTTP ${res.status}`);
    }
  }

  /**
   * Post-commit metadata mirror with bounded immediate retries.
   *
   * Never throws for transport/API failures: primary DB work has already committed.
   * On exhaustion returns `deferred` and optionally schedules same-process background retries.
   * Crash recovery across process restart relies on idempotent re-invocation of the business
   * operation (completeOnboarding / activateWorkspace / completeSignup), which re-reads DB
   * and syncs the latest snapshot — no durable outbox is introduced.
   */
  async syncUserAppMetadataReliable(
    input: SupabaseMetadataSyncInput,
    options?: MetadataSyncReliableOptions,
  ): Promise<MetadataSyncOutcome> {
    if (!this.isConfigured()) {
      this.logger.warn(
        'Supabase service role not configured — skipping app_metadata sync (DB remains authoritative)',
      );
      return { status: 'skipped', attempts: 0 };
    }

    const maxAttempts = options?.maxAttempts ?? DEFAULT_MAX_IMMEDIATE_ATTEMPTS;
    const backoffMs = options?.backoffMs ?? DEFAULT_IMMEDIATE_BACKOFF_MS;
    let lastError: string | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.syncUserAppMetadata(input);
        this.cancelDeferred(input);
        return { status: 'synced', attempts: attempt };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (attempt < maxAttempts) {
          const delay = backoffMs[Math.min(attempt - 1, backoffMs.length - 1)] ?? 0;
          if (delay > 0) await this.sleepFn(delay);
        }
      }
    }

    this.logger.error(
      `Supabase app_metadata sync deferred after ${maxAttempts} attempt(s) for user ${input.userId}: ${lastError}`,
    );

    if (options?.scheduleDeferred !== false) {
      this.enqueueDeferred(input);
    }

    return {
      status: 'deferred',
      attempts: maxAttempts,
      code: 'METADATA_SYNC_DEFERRED',
      lastError,
    };
  }

  /** Test/ops: pending deferred retries for a user (same process only). */
  getDeferredSyncStateForTests(tenantId: string, userId: string): DeferredEntry | undefined {
    return this.deferredByUser.get(this.userKey({ tenantId, userId }));
  }

  /** Test seam: run deferred attempt immediately (clears timer). */
  async flushDeferredSyncForTests(tenantId: string, userId: string): Promise<MetadataSyncOutcome | null> {
    const key = this.userKey({ tenantId, userId });
    const entry = this.deferredByUser.get(key);
    if (!entry) return null;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    return this.runDeferred(key);
  }

  private cancelDeferred(input: SupabaseMetadataSyncInput): void {
    const key = this.userKey(input);
    const existing = this.deferredByUser.get(key);
    if (existing?.timer) clearTimeout(existing.timer);
    this.deferredByUser.delete(key);
    this.syncGeneration.set(key, (this.syncGeneration.get(key) ?? 0) + 1);
  }

  private enqueueDeferred(input: SupabaseMetadataSyncInput): void {
    const key = this.userKey(input);
    const generation = (this.syncGeneration.get(key) ?? 0) + 1;
    this.syncGeneration.set(key, generation);

    const existing = this.deferredByUser.get(key);
    if (existing?.timer) clearTimeout(existing.timer);

    const entry: DeferredEntry = {
      input: { ...input, roles: [...input.roles] },
      generation,
      attempts: 0,
    };
    this.deferredByUser.set(key, entry);
    const delay = this.deferredBackoffMs[0] ?? 200;
    entry.timer = setTimeout(() => {
      void this.runDeferred(key);
    }, delay);
    // Do not keep the event loop alive solely for deferred metadata sync.
    if (typeof entry.timer === 'object' && entry.timer && 'unref' in entry.timer) {
      (entry.timer as NodeJS.Timeout).unref?.();
    }
  }

  private async runDeferred(key: string): Promise<MetadataSyncOutcome | null> {
    const entry = this.deferredByUser.get(key);
    if (!entry) return null;
    if (entry.generation !== this.syncGeneration.get(key)) {
      this.deferredByUser.delete(key);
      return null;
    }

    entry.timer = undefined;
    entry.attempts += 1;

    try {
      await this.syncUserAppMetadata(entry.input);
      this.deferredByUser.delete(key);
      this.syncGeneration.set(key, (this.syncGeneration.get(key) ?? 0) + 1);
      this.logger.log(`Supabase app_metadata deferred sync succeeded for ${entry.input.userId}`);
      return { status: 'synced', attempts: entry.attempts };
    } catch (err) {
      const lastError = err instanceof Error ? err.message : String(err);
      if (entry.attempts >= this.maxDeferredAttempts) {
        this.logger.error(
          `Supabase app_metadata deferred sync exhausted for ${entry.input.userId}: ${lastError}`,
        );
        this.deferredByUser.delete(key);
        return {
          status: 'exhausted',
          attempts: entry.attempts,
          code: 'METADATA_SYNC_EXHAUSTED',
          lastError,
        };
      }
      const delay =
        this.deferredBackoffMs[Math.min(entry.attempts, this.deferredBackoffMs.length - 1)] ?? 1000;
      entry.timer = setTimeout(() => {
        void this.runDeferred(key);
      }, delay);
      if (typeof entry.timer === 'object' && entry.timer && 'unref' in entry.timer) {
        (entry.timer as NodeJS.Timeout).unref?.();
      }
      return {
        status: 'deferred',
        attempts: entry.attempts,
        code: 'METADATA_SYNC_DEFERRED',
        lastError,
      };
    }
  }

  /** Phase 29 — Auth Admin user fetch (factors / ban state). */
  async getAuthUser(userId: string): Promise<{
    available: boolean;
    reason?: string;
    user?: Record<string, unknown>;
  }> {
    if (!this.isConfigured()) {
      return { available: false, reason: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured' };
    }
    const res = await fetch(
      `${this.baseUrl()}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
      { headers: this.adminHeaders() },
    );
    if (!res.ok) {
      const body = await res.text();
      this.logger.warn(`Supabase getAuthUser failed (${res.status}): ${body}`);
      return { available: false, reason: `Supabase Auth Admin HTTP ${res.status}` };
    }
    const user = (await res.json()) as Record<string, unknown>;
    return { available: true, user };
  }

  async listMfaFactors(userId: string): Promise<{
    available: boolean;
    reason?: string;
    factors: SupabaseMfaFactor[];
  }> {
    const got = await this.getAuthUser(userId);
    if (!got.available || !got.user) {
      return { available: false, reason: got.reason, factors: [] };
    }
    const raw = (got.user.factors as unknown[]) ?? [];
    const factors: SupabaseMfaFactor[] = raw.map((f) => {
      const row = f as Record<string, unknown>;
      return {
        id: String(row.id ?? ''),
        factorType: String(row.factor_type ?? row.factorType ?? 'totp'),
        status: String(row.status ?? 'unverified'),
        friendlyName: (row.friendly_name ?? row.friendlyName ?? null) as string | null,
        createdAt: (row.created_at ?? row.createdAt ?? null) as string | null,
      };
    });
    return { available: true, factors };
  }

  async deleteMfaFactor(userId: string, factorId: string): Promise<{
    available: boolean;
    reason?: string;
    ok?: boolean;
  }> {
    if (!this.isConfigured()) {
      return { available: false, reason: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured' };
    }
    const res = await fetch(
      `${this.baseUrl()}/auth/v1/admin/users/${encodeURIComponent(userId)}/factors/${encodeURIComponent(factorId)}`,
      { method: 'DELETE', headers: this.adminHeaders() },
    );
    if (!res.ok) {
      const body = await res.text();
      this.logger.warn(`Supabase deleteMfaFactor failed (${res.status}): ${body}`);
      return { available: false, reason: `Supabase Auth Admin HTTP ${res.status}` };
    }
    return { available: true, ok: true };
  }

  /**
   * Force global sign-out when Auth Admin supports it.
   * Returns Unavailable rather than inventing session rows.
   */
  async signOutUser(userId: string): Promise<{
    available: boolean;
    reason?: string;
    ok?: boolean;
  }> {
    if (!this.isConfigured()) {
      return { available: false, reason: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured' };
    }
    const logoutUrl = `${this.baseUrl()}/auth/v1/admin/users/${encodeURIComponent(userId)}/logout`;
    const res = await fetch(logoutUrl, {
      method: 'POST',
      headers: this.adminHeaders(),
      body: JSON.stringify({ scope: 'global' }),
    });
    if (res.ok) {
      return { available: true, ok: true };
    }
    const banRes = await fetch(
      `${this.baseUrl()}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
      {
        method: 'PUT',
        headers: this.adminHeaders(),
        body: JSON.stringify({ ban_duration: '1s' }),
      },
    );
    if (!banRes.ok) {
      const body = await banRes.text();
      this.logger.warn(`Supabase signOutUser failed (${res.status}/${banRes.status}): ${body}`);
      return {
        available: false,
        reason: `Session revoke Unavailable (Auth Admin HTTP ${res.status}/${banRes.status})`,
      };
    }
    await fetch(`${this.baseUrl()}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      headers: this.adminHeaders(),
      body: JSON.stringify({ ban_duration: 'none' }),
    }).catch(() => undefined);
    return { available: true, ok: true };
  }
}
