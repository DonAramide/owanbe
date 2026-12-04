import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import jwksRsa from 'jwks-rsa';
import type { Request } from 'express';
import type { JwtUser } from '../common/types/jwt-user';
import type { EnvVars } from '../config/env.schema';
import { extractJwtRoleHints, extractTenantId } from './jwt-payload.util';

type JwtPayload = Record<string, unknown> & { sub?: string; email?: string };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function decodeJwtHeader(token: string): { alg?: string; kid?: string } {
  const [headerB64] = token.split('.');
  if (!headerB64) return {};
  const json = Buffer.from(headerB64, 'base64url').toString('utf8');
  return JSON.parse(json) as { alg?: string; kid?: string };
}

const jwtStrategyLogger = new Logger('SupabaseJwtStrategy');

@Injectable()
export class SupabaseJwtStrategy extends PassportStrategy(Strategy, 'supabase-jwt') {
  constructor(private readonly config: ConfigService<EnvVars, true>) {
    const secret = config.getOrThrow<string>('SUPABASE_JWT_SECRET');
    const supabaseUrl = config.get('SUPABASE_URL', { infer: true })?.trim() ?? '';

    const jwksUri =
      supabaseUrl.length > 0
        ? `${supabaseUrl.replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`
        : null;

    const jwksProvider = jwksUri
      ? jwksRsa.passportJwtSecret({
          cache: true,
          cacheMaxAge: 600_000,
          rateLimit: true,
          jwksRequestsPerMinute: 60,
          jwksUri,
          handleSigningKeyError: (err, cb) => {
            const message = err instanceof Error ? err.message : String(err);
            // Do not log tokens or secrets — only the JWKS fetch/key failure reason.
            jwtStrategyLogger.error(`JWKS signing key error (uri configured): ${message}`);
            return cb(err);
          },
        })
      : null;

    if (!jwksUri) {
      jwtStrategyLogger.warn(
        'SUPABASE_URL is empty — ES256 Supabase access tokens cannot be verified via JWKS',
      );
    }

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      passReqToCallback: true,
      ignoreExpiration: false,
      secretOrKeyProvider: (
        _request: unknown,
        rawJwtToken: string,
        done: (err: Error | null, secretOrKey?: string | Buffer) => void,
      ) => {
        try {
          const header = decodeJwtHeader(rawJwtToken);
          if (header.alg === 'HS256' || !header.kid) {
            return done(null, secret);
          }
          if (jwksProvider && (header.alg === 'ES256' || header.kid)) {
            return jwksProvider(
              _request as never,
              rawJwtToken,
              (err: Error | null, key?: string | Buffer) => {
                if (err) {
                  jwtStrategyLogger.error(
                    `ES256 JWT verification key lookup failed: ${err.message}`,
                  );
                }
                return done(err, key);
              },
            );
          }
          return done(null, secret);
        } catch (err) {
          return done(err instanceof Error ? err : new Error(String(err)));
        }
      },
      algorithms: ['HS256', 'ES256'],
    });
  }

  validate(req: Request, payload: JwtPayload): JwtUser {
    const sub = payload.sub;
    if (!sub || typeof sub !== 'string') {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Missing sub' });
    }
    const tenantPath = this.config.get('JWT_TENANT_CLAIM_PATH', { infer: true });
    const rolesPath = this.config.get('JWT_ROLES_CLAIM_PATH', { infer: true });
    let tenantId = extractTenantId(payload, tenantPath);
    if (!tenantId) {
      const headerRaw = req.headers['x-tenant-id'];
      const header =
        typeof headerRaw === 'string' && headerRaw.trim() ? headerRaw.trim() : undefined;
      if (header && UUID_RE.test(header)) {
        tenantId = header;
      }
    }
    if (!tenantId) {
      throw new UnauthorizedException({
        code: 'INVALID_TOKEN',
        message: 'Missing tenant_id in JWT (configure app_metadata.tenant_id or X-Tenant-Id)',
      });
    }
    const jwtRoleHints = extractJwtRoleHints(payload, rolesPath);
    return {
      userId: sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      tenantId,
      jwtRoleHints,
      roles: [],
    };
  }
}
