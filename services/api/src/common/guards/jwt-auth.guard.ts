import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SecurityEventService } from '../../security/security-event.service';
import { LocalDevAuthService } from '../../auth/local-dev-auth';

@Injectable()
export class JwtAuthGuard extends AuthGuard('supabase-jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly securityEvents: SecurityEventService,
    private readonly localDevAuth: LocalDevAuthService,
  ) {
    super();
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<{
      headers?: { authorization?: string; 'x-tenant-id'?: string };
      user?: unknown;
    }>();
    const auth = req.headers?.authorization;
    const hasBearer = typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ');

    if (isPublic && !hasBearer) {
      return true;
    }

    if (!hasBearer) {
      throw new UnauthorizedException({ code: 'AUTH_REQUIRED', message: 'Bearer token required' });
    }

    // LOCAL TEST ONLY: when (and only when) the explicit local-dev provider is enabled, tokens whose
    // issuer is `owanbe-local-dev` are verified by it. When disabled this branch is never taken and
    // such tokens fall through to the Supabase strategy, which rejects them.
    const bearerToken = (auth as string).slice(7).trim();
    if (this.localDevAuth.isEnabled() && this.localDevAuth.looksLikeLocalDevToken(bearerToken)) {
      try {
        req.user = this.localDevAuth.authenticate(bearerToken);
        return true;
      } catch (err) {
        await this.securityEvents.record({
          eventType: 'failed_login',
          severity: 'warning',
          details: {
            reason: err instanceof Error ? err.message : 'invalid_token',
            provider: 'local_dev',
            path: context.switchToHttp().getRequest<{ url?: string }>().url,
          },
        });
        throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Invalid or expired token' });
      }
    }

    try {
      return (await super.canActivate(context)) as boolean;
    } catch (err) {
      await this.securityEvents.record({
        eventType: 'failed_login',
        severity: 'warning',
        details: {
          reason: err instanceof Error ? err.message : 'invalid_token',
          path: context.switchToHttp().getRequest<{ url?: string }>().url,
        },
      });
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Invalid or expired token' });
    }
  }
}
