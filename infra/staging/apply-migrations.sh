#!/bin/sh
# Apply infra/db/*.sql in filename order to an EMPTY staging database, once.
# Re-running against an already-migrated DB will fail on CREATE TABLE —
# that is intentional. Drop/recreate the volume for a clean slate.
set -eu
export PGPASSWORD="${POSTGRES_PASSWORD:-postgres}"
for f in /migrations/[0-9]*.sql; do
  echo "==> $f"
  psql -h postgres -U "${POSTGRES_USER:-owanbe}" -d "${POSTGRES_DB:-owanbe}" \
    -v ON_ERROR_STOP=1 -q -f "$f"
done
echo "Migrations complete."
