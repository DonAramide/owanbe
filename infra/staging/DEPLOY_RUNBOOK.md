# Phase 41 ? Staging Deployment Runbook

**Targets:**
- `api.staging.owanbe.com` ? NestJS API
- `app.staging.owanbe.com` ? Flutter web (customer)
- `vendors.staging.owanbe.com` ? Flutter web (vendor portal)
- `admin.staging.owanbe.com` ? Flutter web (admin)

**No product feature changes** ? infrastructure and verification only.

---

## Prerequisites

| Item | Value |
|------|-------|
| Managed Postgres | Connection string in secret manager |
| Supabase project | JWT secret, anon key, service role |
| Quaser sandbox | Router URL, API key, webhook secret |
| DNS | `api`, `app`, `vendors`, `admin` under `staging.owanbe.com` |
| TLS | Let's Encrypt or CDN (Cloudflare) |

---

## 1. API deployment

```bash
# Build
cd services/api && npm ci && npm run build

# Environment (secret manager)
NODE_ENV=production
PORT=8080
DATABASE_URL=postgres://...
SUPABASE_JWT_SECRET=...
INTEGRATIONS_MODE=production
QUASER_ROUTER_BASE_URL=https://sandbox.quaser.example
QUASER_ROUTER_API_KEY=...
QUASER_WEBHOOK_SECRET=...
PUBLIC_API_BASE_URL=https://api.staging.owanbe.com
PUBLIC_APP_BASE_URL=https://app.staging.owanbe.com
CORS_ORIGINS=https://app.staging.owanbe.com,https://vendors.staging.owanbe.com,https://admin.staging.owanbe.com
NODE_ENV=production
ALERT_WEBHOOK_URL=https://hooks.slack.com/services/...
```

**Health check:** `GET https://api.staging.owanbe.com/health` ? `status: ok`

**Quaser webhook URL:** `https://api.staging.owanbe.com/webhooks/quaser`

---

## 2. Flutter web deployment

```bash
cd mobile
# Inject staging env
cp assets/env/supabase.env.staging.example assets/env/supabase.env
# OWANBE_API_BASE=https://api.staging.owanbe.com/v1
# ALLOW_MOCK_PERSISTENCE_FALLBACK=false

flutter build web --release
# Deploy build/web/ to each host (same artifact; role routing via ?role= or path prefix)
```

**Phase 41 verify:**

```bash
node scripts/phase41-staging-verify.js
node scripts/phase41-certification.js
```

---

## 3. Database migrations

```bash
node scripts/phase40-2-apply-migrations.js
# Validates tables 034?038 + schema_migrations history
```

---

## 4. TLS + CORS verification

```bash
curl -I https://api.staging.owanbe.com/health
curl -I -H "Origin: https://app.staging.owanbe.com" \
  -X OPTIONS https://api.staging.owanbe.com/v1/events
# Expect Access-Control-Allow-Origin: https://app.staging.owanbe.com
```

---

## 5. Full readiness execution

```bash
# Local (Windows ? requires Docker Desktop)
powershell -File scripts/phase40-2-bootstrap.ps1

# Staging
API_BASE=https://api.staging.owanbe.com/v1 \
HEALTH_BASE=https://api.staging.owanbe.com \
STAGING_API_BASE=https://api.staging.owanbe.com \
node scripts/phase40-2-staging-readiness.js

node scripts/phase40-2-generate-reports.js
```

Results: `docs/phase40/results/phase40-2-*.json`  
Reports: `MIGRATION_VALIDATION_REPORT.md`, `PAYMENT_VERIFICATION_REPORT.md`, `BETA_EXECUTION_LOG.md`, `FINAL_GO_NO_GO.md`

---

## Local staging simulation (dev)

```bash
docker compose up -d postgres
node scripts/phase40-2-apply-migrations.js

# Terminal 1 ? mock Quaser
MOCK_QUASER_PORT=9090 QUASER_WEBHOOK_SECRET=phase9-test-webhook-secret node scripts/mock-quaser-server.js

# Terminal 2 ? API
cd services/api
$env:SUPABASE_JWT_SECRET="dev-jwt-secret-16chars"
$env:INTEGRATIONS_MODE="production"
$env:QUASER_ROUTER_BASE_URL="http://localhost:9090"
$env:PUBLIC_API_BASE_URL="http://localhost:8080"
$env:QUASER_WEBHOOK_SECRET="phase9-test-webhook-secret"
npm run start

# Terminal 3 ? readiness
node scripts/phase40-2-staging-readiness.js
```

---

## VPS staging ? docker-compose.staging.yml (current path)

Stack: `postgres` ? one-shot `migrate` ? `api` (Nest, :8080 internal) +
`web` (Flutter web via nginx) behind `caddy` (automatic Let's Encrypt TLS
on `app.staging.owanbe.com` / `api.staging.owanbe.com`).

1. **DNS first:** A/AAAA records for `app.staging.owanbe.com` and
   `api.staging.owanbe.com` ? VPS public IP. Caddy cannot issue certs
   until DNS resolves (first boot fails TLS otherwise ? retry after DNS).
2. **Host prep:** Ubuntu 22.04+, Docker Engine + Compose v2, ports 80/443 open.
3. **Clone + secrets:**
   ```bash
   git clone -b feature/oefa-phase1 https://github.com/DonAramide/owanbe.git /opt/owanbe
   cd /opt/owanbe
   cp infra/staging/.env.staging.example infra/staging/.env.staging
   chmod 600 infra/staging/.env.staging
   # fill every REQUIRED_ value (Supabase staging project, Quaser sandbox,
   # EMAIL_SECRETS_ENCRYPTION_KEY=$(openssl rand -hex 32), POSTGRES_PASSWORD)
   ```
4. **Migrate (once, empty DB):**
   ```bash
   docker compose --env-file infra/staging/.env.staging -f infra/staging/docker-compose.staging.yml --profile migrate run --rm migrate
   ```
5. **Up:**
   ```bash
   docker compose --env-file infra/staging/.env.staging -f infra/staging/docker-compose.staging.yml up -d --build
   docker compose --env-file infra/staging/.env.staging -f infra/staging/docker-compose.staging.yml ps
   curl -fsS https://api.staging.owanbe.com/health
   curl -fsSI https://app.staging.owanbe.com/ | head -1
   ```
6. **Verify:** `node scripts/phase41-staging-verify.js`

Notes:
- IP-only testing (no DNS): set `APP_DOMAIN`/`API_DOMAIN` to the VPS IP in
  Caddyfile form `:80` is not valid for two hosts ? use
  `http://<ip>` site blocks instead, or just test over
  `docker compose ... port` on the host. Real subdomains are the supported path.
- Supabase Auth redirects: add `https://app.staging.owanbe.com/**` to the
  Supabase project's redirect allow-list.
- Update: `git pull && docker compose --env-file infra/staging/.env.staging -f infra/staging/docker-compose.staging.yml up -d --build`

## Rollback

1. Revert API deployment to previous image/tag.
2. Do **not** roll back migrations without DBA review.
3. Point DNS back if TLS misconfigured.

