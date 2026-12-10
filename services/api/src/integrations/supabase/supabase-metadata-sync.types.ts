/**
 * Post-commit Supabase app_metadata synchronization outcome.
 * Primary DB work is authoritative; this reports only the denormalized Auth mirror.
 */
export type MetadataSyncStatus = 'synced' | 'deferred' | 'skipped' | 'exhausted';

export interface MetadataSyncOutcome {
  status: MetadataSyncStatus;
  attempts: number;
  /** Present when status is deferred or exhausted */
  code?: 'METADATA_SYNC_DEFERRED' | 'METADATA_SYNC_EXHAUSTED';
  lastError?: string;
}
