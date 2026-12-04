import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import type { JwtUser } from '../common/types/jwt-user';
import { extractTenantId } from './jwt-payload.util';

/**
 * LOCAL DEVELOPMENT AUTHENTICATION PROVIDER (UO-08 Phase C) — TEST ONLY.
 *
 * This provider exists solely so automated local tests can exercise the HTTP layer against a
 * disposable scratch database without a Supabase session. It is OFF unless an operator sets every
 * explicit local-test condition below. If `LOCAL_DEV_AUTH_ENABLED=true` is present in ANY environment
 * that does not satisfy ALL conditions, the API REFUSES TO START (fail closed) — it never silently
 * falls back and never weakens the Supabase JWT strategy.
 *
 * Boundaries:
 *  - Identities are never taken from request parameters, headers or bodies. A caller must present a
 *    bearer token signed (HS256) with `LOCAL_DEV_AUTH_SECRET`, with issuer/audience `owanbe-local-dev`,
 *    a mandatory `exp`, and a `sub` that appears in the explicit allowlist
 *    `LOCAL_DEV_AUTH_ALLOWED_USER_IDS`.
 *  - There is NO HTTP endpoint that mints tokens; tokens are minted by the local test driver only.
 *  - The secret is never logged. It is not read from, and cannot equal, any Supabase secret by policy
 *    (must be provided separately and be ≥ 32 chars).
 *  - It never contacts Supabase (the Supabase URL must be empty or loopback while enabled).
 *  - The existing `supabase-jwt` strategy is untouched and remains the only provider whenever this
 *    one is disabled.
 */
export const LOCAL_DEV_AUTH_ISSUER = 'owanbe-local-dev';
export const LOCAL_DEV_AUTH_AUDIENCE = 'owanbe-local-dev';
export const LOCAL_DEV_AUTH_ACK = 'I_UNDERSTAND_THIS_IS_LOCAL_ONLY';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type LocalDevEnv = Record<string, string | undefined>;

export interface LocalDevAuthEvaluation {
  /** Operator asked for the provider (`LOCAL_DEV_AUTH_ENABLED=true`). */
  requested: boolean;
  /** Requested AND every safety condition holds. */
  enabled: boolean;
  /** Human-readable violations (never contains secret values). */
  violations: string[];
}

function hostOf(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function databaseNameOf(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const name = new URL(raw).pathname.replace(/^\//, '');
    return name || null;
  } catch {
    return null;
  }
}

function csv(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Pure function: decides whether the local dev provider may run in this environment. */
export function evaluateLocalDevAuth(env: LocalDevEnv): LocalDevAuthEvaluation {
  const requested = (env.LOCAL_DEV_AUTH_ENABLED ?? '').trim().toLowerCase() === 'true';
  if (!requested) return { requested: false, enabled: false, violations: [] };

  const v: string[] = [];

  if ((env.NODE_ENV ?? '').trim() !== 'development') v.push('NODE_ENV must be exactly "development"');
  if ((env.INTEGRATIONS_MODE ?? '').trim() !== 'development') {
    v.push('INTEGRATIONS_MODE must be exactly "development"');
  }
  if ((env.LOCAL_DEV_AUTH_ACK ?? '').trim() !== LOCAL_DEV_AUTH_ACK) {
    v.push('LOCAL_DEV_AUTH_ACK acknowledgement is missing or wrong');
  }

  const dbHost = hostOf(env.DATABASE_URL);
  if (!dbHost || !LOOPBACK_HOSTS.has(dbHost)) v.push('DATABASE_URL host must be loopback');
  const dbName = databaseNameOf(env.DATABASE_URL);
  const allowedDbs = csv(env.LOCAL_DEV_AUTH_ALLOWED_DATABASES);
  if (allowedDbs.length === 0) v.push('LOCAL_DEV_AUTH_ALLOWED_DATABASES must list the scratch database(s)');
  if (!dbName || !allowedDbs.includes(dbName)) v.push('DATABASE_URL database is not in LOCAL_DEV_AUTH_ALLOWED_DATABASES');
  if (allowedDbs.some((d) => !/^uo08_scratch[a-z0-9_]*$/.test(d))) {
    v.push('only disposable "uo08_scratch*" databases may be allowlisted');
  }

  const supaUrl = (env.SUPABASE_URL ?? '').trim();
  if (supaUrl) {
    const supaHost = hostOf(supaUrl);
    if (!supaHost || !LOOPBACK_HOSTS.has(supaHost)) v.push('SUPABASE_URL must be empty or loopback while local dev auth is on');
  }
  const apiHost = hostOf(env.PUBLIC_API_BASE_URL);
  if (apiHost && !LOOPBACK_HOSTS.has(apiHost)) v.push('PUBLIC_API_BASE_URL must be loopback');

  if ((env.LOCAL_DEV_AUTH_SECRET ?? '').length < 32) v.push('LOCAL_DEV_AUTH_SECRET must be at least 32 characters');
  if (env.LOCAL_DEV_AUTH_SECRET && env.SUPABASE_JWT_SECRET && env.LOCAL_DEV_AUTH_SECRET === env.SUPABASE_JWT_SECRET) {
    v.push('LOCAL_DEV_AUTH_SECRET must differ from SUPABASE_JWT_SECRET');
  }

  const ids = csv(env.LOCAL_DEV_AUTH_ALLOWED_USER_IDS);
  if (ids.length === 0) v.push('LOCAL_DEV_AUTH_ALLOWED_USER_IDS must list the controlled test identities');
  if (ids.some((id) => !UUID_RE.test(id))) v.push('LOCAL_DEV_AUTH_ALLOWED_USER_IDS must contain UUIDs only');

  return { requested: true, enabled: v.length === 0, violations: v };
}

@Injectable()
export class LocalDevAuthService {
  private readonly logger = new Logger(LocalDevAuthService.name);
  private readonly evaluation: LocalDevAuthEvaluation;
  private readonly secret: string = '';
  private readonly allowedUserIds: Set<string>;
  private readonly tenantClaimPath: string | undefined;

  constructor(config: ConfigService) {
    const env: LocalDevEnv = {
      NODE_ENV: config.get<string>('NODE_ENV'),
      INTEGRATIONS_MODE: config.get<string>('INTEGRATIONS_MODE'),
      DATABASE_URL: config.get<string>('DATABASE_URL'),
      SUPABASE_URL: config.get<string>('SUPABASE_URL'),
      SUPABASE_JWT_SECRET: config.get<string>('SUPABASE_JWT_SECRET'),
      PUBLIC_API_BASE_URL: config.get<string>('PUBLIC_API_BASE_URL'),
      JWT_TENANT_CLAIM_PATH: config.get<string>('JWT_TENANT_CLAIM_PATH'),
      // These dedicated variables are read from the process environment only.
      LOCAL_DEV_AUTH_ENABLED: process.env.LOCAL_DEV_AUTH_ENABLED,
      LOCAL_DEV_AUTH_ACK: process.env.LOCAL_DEV_AUTH_ACK,
      LOCAL_DEV_AUTH_SECRET: process.env.LOCAL_DEV_AUTH_SECRET,
      LOCAL_DEV_AUTH_ALLOWED_USER_IDS: process.env.LOCAL_DEV_AUTH_ALLOWED_USER_IDS,
      LOCAL_DEV_AUTH_ALLOWED_DATABASES: process.env.LOCAL_DEV_AUTH_ALLOWED_DATABASES,
    };
    this.evaluation = evaluateLocalDevAuth(env);
    this.allowedUserIds = new Set(csv(env.LOCAL_DEV_AUTH_ALLOWED_USER_IDS).map((s) => s.toLowerCase()));
    this.tenantClaimPath = env.JWT_TENANT_CLAIM_PATH;

    if (this.evaluation.requested && !this.evaluation.enabled) {
      // Fail closed: refuse to boot rather than run with a half-valid dev-auth configuration.
      throw new Error(
        `LOCAL_DEV_AUTH_ENABLED is set but this environment is not an allowed local test environment: ${this.evaluation.violations.join('; ')}`,
      );
    }
    if (this.evaluation.enabled) {
      this.secret = env.LOCAL_DEV_AUTH_SECRET as string;
      this.logger.warn(
        `LOCAL DEV AUTH ENABLED (test identities: ${this.allowedUserIds.size}). Never enable outside a disposable local scratch environment.`,
      );
    }
  }

  isEnabled(): boolean {
    return this.evaluation.enabled;
  }

  /** Unverified peek at `iss` — only used to route a token to this provider when it is enabled. */
  looksLikeLocalDevToken(token: string): boolean {
    if (!this.evaluation.enabled) return false;
    try {
      const decoded = jwt.decode(token, { json: true });
      return decoded?.iss === LOCAL_DEV_AUTH_ISSUER;
    } catch {
      return false;
    }
  }

  /** Verifies the token strictly; throws on any problem. Never accepts identities from elsewhere. */
  authenticate(token: string): JwtUser {
    if (!this.evaluation.enabled) throw new Error('local dev auth disabled');
    const payload = jwt.verify(token, this.secret, {
      algorithms: ['HS256'],
      issuer: LOCAL_DEV_AUTH_ISSUER,
      audience: LOCAL_DEV_AUTH_AUDIENCE,
      clockTolerance: 0,
    }) as jwt.JwtPayload;
    if (typeof payload.exp !== 'number') throw new Error('exp required');
    const sub = payload.sub;
    if (typeof sub !== 'string' || !UUID_RE.test(sub) || !this.allowedUserIds.has(sub.toLowerCase())) {
      throw new Error('subject is not an allowlisted local test identity');
    }
    const tenantId = extractTenantId(
      payload as Record<string, unknown>,
      this.tenantClaimPath ?? 'app_metadata.tenant_id',
    );
    if (!tenantId) throw new Error('tenant claim required');
    return {
      userId: sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      tenantId,
      jwtRoleHints: [],
      roles: [],
    };
  }
}
