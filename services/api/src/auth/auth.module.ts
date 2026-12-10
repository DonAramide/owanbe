import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { SupabaseJwtStrategy } from './supabase-jwt.strategy';
import { LocalDevAuthService } from './local-dev-auth';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'supabase-jwt' })],
  // LocalDevAuthService is inert unless every explicit local-test condition holds (see local-dev-auth.ts).
  providers: [SupabaseJwtStrategy, LocalDevAuthService],
  exports: [PassportModule, LocalDevAuthService],
})
export class AuthModule {}
