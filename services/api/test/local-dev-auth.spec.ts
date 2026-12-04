import { ConfigService } from '@nestjs/config';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as jwt from 'jsonwebtoken';
import {
  LOCAL_DEV_AUTH_ACK,
  LOCAL_DEV_AUTH_AUDIENCE,
  LOCAL_DEV_AUTH_ISSUER,
  LocalDevAuthService,
  evaluateLocalDevAuth,
  type LocalDevEnv,
} from '../src/auth/local-dev-auth';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';

const SECRET = 'x'.repeat(48);
const USER_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_ID = '99999999-2222-4333-8444-555555555555';
const TENANT = '11111111-1111-4111-8111-111111111111';

function goodEnv(over: LocalDevEnv = {}): LocalDevEnv {
  return {
    NODE_ENV: 'development',
    INTEGRATIONS_MODE: 'development',
    DATABASE_URL: 'postgres://u:p@localhost:5436/uo08_scratch',
    SUPABASE_URL: 'http://127.0.0.1:9',
    SUPABASE_JWT_SECRET: 'y'.repeat(48),
    PUBLIC_API_BASE_URL: 'http://localhost:8080',
    LOCAL_DEV_AUTH_ENABLED: 'true',
    LOCAL_DEV_AUTH_ACK,
    LOCAL_DEV_AUTH_SECRET: SECRET,
    LOCAL_DEV_AUTH_ALLOWED_USER_IDS: USER_ID,
    LOCAL_DEV_AUTH_ALLOWED_DATABASES: 'uo08_scratch',
    ...over,
  };
}

/** Builds the service from an env map (keys the service reads via ConfigService/process.env). */
function buildService(env: LocalDevEnv): LocalDevAuthService {
  const keys = [
    'LOCAL_DEV_AUTH_ENABLED',
    'LOCAL_DEV_AUTH_ACK',
    'LOCAL_DEV_AUTH_SECRET',
    'LOCAL_DEV_AUTH_ALLOWED_USER_IDS',
    'LOCAL_DEV_AUTH_ALLOWED_DATABASES',
  ];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    const config = {
      get: (k: string) => env[k] ?? (k === 'JWT_TENANT_CLAIM_PATH' ? 'app_metadata.tenant_id' : undefined),
    } as unknown as ConfigService;
    return new LocalDevAuthService(config);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

function mint(over: Record<string, unknown> = {}, opts: jwt.SignOptions = {}, secret = SECRET): string {
  return jwt.sign(
    { sub: USER_ID, email: 'uo08@example.test', app_metadata: { tenant_id: TENANT }, ...over },
    secret,
    {
      algorithm: 'HS256',
      issuer: LOCAL_DEV_AUTH_ISSUER,
      audience: LOCAL_DEV_AUTH_AUDIENCE,
      expiresIn: 300,
      ...opts,
    },
  );
}

describe('LOCAL DEV AUTH — environment gate (evaluateLocalDevAuth)', () => {
  it('is simply off (and not an error) when not requested', () => {
    expect(evaluateLocalDevAuth({ NODE_ENV: 'production' })).toEqual({ requested: false, enabled: false, violations: [] });
    expect(evaluateLocalDevAuth({ ...goodEnv(), LOCAL_DEV_AUTH_ENABLED: 'false' }).enabled).toBe(false);
  });

  it('enables only for a fully valid local scratch environment', () => {
    const r = evaluateLocalDevAuth(goodEnv());
    expect(r).toEqual({ requested: true, enabled: true, violations: [] });
  });

  const rejected: Array<[string, LocalDevEnv]> = [
    ['production NODE_ENV', { NODE_ENV: 'production' }],
    ['test NODE_ENV', { NODE_ENV: 'test' }],
    ['missing NODE_ENV', { NODE_ENV: undefined }],
    ['non-development INTEGRATIONS_MODE', { INTEGRATIONS_MODE: 'production' }],
    ['missing acknowledgement', { LOCAL_DEV_AUTH_ACK: undefined }],
    ['wrong acknowledgement', { LOCAL_DEV_AUTH_ACK: 'yes' }],
    ['staging database host', { DATABASE_URL: 'postgres://u:p@db.staging.owanbe.com:5432/uo08_scratch' }],
    ['Supabase-hosted database host', { DATABASE_URL: 'postgres://u:p@db.iozdkiwcwblydsomxhxa.supabase.co:5432/uo08_scratch' }],
    ['the existing owanbe database (not allowlisted)', { DATABASE_URL: 'postgres://u:p@localhost:5436/owanbe' }],
    ['allowlisting the real owanbe database', { LOCAL_DEV_AUTH_ALLOWED_DATABASES: 'owanbe', DATABASE_URL: 'postgres://u:p@localhost:5436/owanbe' }],
    ['empty database allowlist', { LOCAL_DEV_AUTH_ALLOWED_DATABASES: '' }],
    ['protected Supabase URL', { SUPABASE_URL: 'https://iozdkiwcwblydsomxhxa.supabase.co' }],
    ['any non-loopback Supabase URL', { SUPABASE_URL: 'https://staging.supabase.co' }],
    ['non-loopback public API base', { PUBLIC_API_BASE_URL: 'https://api.staging.owanbe.com' }],
    ['short secret', { LOCAL_DEV_AUTH_SECRET: 'short' }],
    ['secret equal to the Supabase JWT secret', { LOCAL_DEV_AUTH_SECRET: 'y'.repeat(48) }],
    ['empty identity allowlist', { LOCAL_DEV_AUTH_ALLOWED_USER_IDS: '' }],
    ['non-UUID identity', { LOCAL_DEV_AUTH_ALLOWED_USER_IDS: 'admin@example.com' }],
  ];
  it.each(rejected)('is rejected: %s', (_name, over) => {
    const r = evaluateLocalDevAuth(goodEnv(over));
    expect(r.requested).toBe(true);
    expect(r.enabled).toBe(false);
    expect(r.violations.length).toBeGreaterThan(0);
    // never leaks secret values
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
});

describe('LOCAL DEV AUTH — service fails closed outside its permitted environment', () => {
  it('refuses to construct (API would not boot) when requested in a production-like env', () => {
    expect(() => buildService(goodEnv({ NODE_ENV: 'production' }))).toThrow(/not an allowed local test environment/);
    expect(() => buildService(goodEnv({ DATABASE_URL: 'postgres://u:p@db.example.com:5432/uo08_scratch' }))).toThrow(
      /DATABASE_URL host must be loopback/,
    );
    expect(() => buildService(goodEnv({ SUPABASE_URL: 'https://iozdkiwcwblydsomxhxa.supabase.co' }))).toThrow(
      /SUPABASE_URL/,
    );
  });

  it('error text never contains the secret', () => {
    try {
      buildService(goodEnv({ NODE_ENV: 'production' }));
      fail('expected throw');
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(SECRET);
    }
  });

  it('is disabled and inert when not requested; never authenticates', () => {
    const svc = buildService(goodEnv({ LOCAL_DEV_AUTH_ENABLED: undefined }));
    expect(svc.isEnabled()).toBe(false);
    expect(svc.looksLikeLocalDevToken(mint())).toBe(false);
    expect(() => svc.authenticate(mint())).toThrow();
  });
});

describe('LOCAL DEV AUTH — token verification (enabled)', () => {
  const svc = buildService(goodEnv());

  it('accepts a valid allowlisted token and returns a controlled identity', () => {
    const u = svc.authenticate(mint());
    expect(u).toMatchObject({ userId: USER_ID, tenantId: TENANT, email: 'uo08@example.test', jwtRoleHints: [], roles: [] });
  });

  it('routes only tokens with the local-dev issuer', () => {
    expect(svc.looksLikeLocalDevToken(mint())).toBe(true);
    expect(svc.looksLikeLocalDevToken(jwt.sign({ sub: USER_ID }, SECRET))).toBe(false);
    expect(svc.looksLikeLocalDevToken('not.a.jwt')).toBe(false);
  });

  const bad: Array<[string, () => string]> = [
    ['expired', () => mint({}, { expiresIn: -10 })],
    ['wrong secret', () => mint({}, {}, 'z'.repeat(48))],
    ['wrong issuer', () => mint({}, { issuer: 'supabase' })],
    ['wrong audience', () => mint({}, { audience: 'authenticated' })],
    ['subject not allowlisted', () => mint({ sub: OTHER_ID })],
    ['non-UUID subject', () => mint({ sub: 'someone@example.com' })],
    ['no expiry', () => jwt.sign({ sub: USER_ID, app_metadata: { tenant_id: TENANT } }, SECRET, { algorithm: 'HS256', issuer: LOCAL_DEV_AUTH_ISSUER, audience: LOCAL_DEV_AUTH_AUDIENCE })],
    ['missing tenant claim', () => mint({ app_metadata: {} })],
    ['HS512 algorithm', () => mint({}, { algorithm: 'HS512' })],
    ['alg=none', () => {
      const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
      return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: USER_ID, iss: LOCAL_DEV_AUTH_ISSUER, aud: LOCAL_DEV_AUTH_AUDIENCE, exp: Math.floor(Date.now() / 1000) + 300, app_metadata: { tenant_id: TENANT } })}.`;
    }],
  ];
  it.each(bad)('rejects: %s', (_n, make) => {
    expect(() => svc.authenticate(make())).toThrow();
  });
});

describe('LOCAL DEV AUTH — JwtAuthGuard integration', () => {
  function ctx(headers: Record<string, string>) {
    const req: { headers: Record<string, string>; url: string; user?: unknown } = { headers, url: '/v1/me/workspaces' };
    const context = {
      getHandler: () => function handler() {},
      getClass: () => class Controller {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { req, context };
  }
  const events = { record: jest.fn().mockResolvedValue(undefined) };
  const reflector = new Reflector();

  beforeEach(() => events.record.mockClear());

  it('enabled: authenticates a valid local-dev token and sets req.user', async () => {
    const guard = new JwtAuthGuard(reflector, events as never, buildService(goodEnv()));
    const { req, context } = ctx({ authorization: `Bearer ${mint()}` });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.user).toMatchObject({ userId: USER_ID, tenantId: TENANT });
  });

  it('enabled: rejects bad local-dev tokens with 401 and audits the failure', async () => {
    const guard = new JwtAuthGuard(reflector, events as never, buildService(goodEnv()));
    const { context } = ctx({ authorization: `Bearer ${mint({ sub: OTHER_ID })}` });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(events.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'failed_login' }));
  });

  it('enabled: no bearer → 401, identity is never taken from headers/params', async () => {
    const guard = new JwtAuthGuard(reflector, events as never, buildService(goodEnv()));
    const { req, context } = ctx({ 'x-user-id': USER_ID, 'x-tenant-id': TENANT });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(req.user).toBeUndefined();
  });

  it('DISABLED: a well-formed local-dev token is NOT accepted (falls to Supabase path and is rejected)', async () => {
    const disabled = buildService(goodEnv({ LOCAL_DEV_AUTH_ENABLED: undefined }));
    const spy = jest.spyOn(disabled, 'authenticate');
    const guard = new JwtAuthGuard(reflector, events as never, disabled);
    const { req, context } = ctx({ authorization: `Bearer ${mint()}` });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(spy).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
  });
});
