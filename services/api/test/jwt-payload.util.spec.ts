import {
  CATALOG_TENANT_UUID_RE,
  extractJwtRoleHints,
  extractTenantId,
  normalizeJwtRoleCode,
} from '../src/auth/jwt-payload.util';
import { readFileSync } from 'fs';
import { join } from 'path';

const VALID = '11111111-1111-4111-8111-111111111111';

describe('jwt-payload.util', () => {
  it('maps legacy admin JWT hint to admin_super', () => {
    expect(normalizeJwtRoleCode('admin')).toBe('admin_super');
  });

  it('extracts hints from nested app_metadata.roles', () => {
    const payload = {
      app_metadata: {
        roles: ['admin', 'client'],
      },
    };
    const hints = extractJwtRoleHints(payload, 'app_metadata.roles');
    expect(hints).toEqual(['admin_super', 'client']);
  });

  it('extractTenantId accepts a valid catalog UUID', () => {
    expect(
      extractTenantId({ app_metadata: { tenant_id: VALID } }, 'app_metadata.tenant_id'),
    ).toBe(VALID);
  });

  it('extractTenantId rejects malformed, empty, and missing tenant claims', () => {
    expect(
      extractTenantId({ app_metadata: { tenant_id: 'not-a-uuid' } }, 'app_metadata.tenant_id'),
    ).toBeUndefined();
    expect(
      extractTenantId({ app_metadata: { tenant_id: '' } }, 'app_metadata.tenant_id'),
    ).toBeUndefined();
    expect(extractTenantId({ app_metadata: {} }, 'app_metadata.tenant_id')).toBeUndefined();
    expect(extractTenantId({ tenant_id: 'DROP TABLE tenants' }, 'app_metadata.tenant_id')).toBeUndefined();
  });

  it('catalog UUID regex matches TenantHeaderGuard', () => {
    const guard = readFileSync(
      join(__dirname, '../src/common/guards/tenant-header.guard.ts'),
      'utf8',
    );
    expect(guard).toContain(CATALOG_TENANT_UUID_RE.source);
  });
});
