import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class EnsureUserDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;
}

export class ActivateWorkspaceDto {
  @IsIn(['client', 'organizer', 'vendor'])
  workspace!: 'client' | 'organizer' | 'vendor';

  @IsOptional()
  @IsObject()
  draft?: Record<string, unknown>;
}

export class SaveWorkspaceOnboardingDto {
  @IsOptional()
  @IsObject()
  draft?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  step?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  completionPct?: number;

  /**
   * Explicit authorized restart/reset of workspace onboarding progress.
   * When true, clears activated_at and allows step/pct overwrite after completion.
   * Omitted/false: completed workspaces ignore regressive step/pct (stale-safe).
   */
  @IsOptional()
  @IsBoolean()
  resetProgress?: boolean;
}

export class SetActiveWorkspaceDto {
  @IsIn(['client', 'organizer', 'vendor'])
  workspace!: 'client' | 'organizer' | 'vendor';
}
