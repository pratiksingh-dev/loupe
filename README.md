# Loupe

Live product numbers on your design flows.

## Architecture

Modular monolith in a pnpm + Turborepo monorepo. Two backend processes (API + worker) built from the same code.

```
apps/
  web/          Next.js app                      → Vercel
  api/          Fastify HTTP API                 → Railway (runs DB migrations pre-deploy)
  worker/       BullMQ background jobs           → Railway
packages/
  core/         Canonical domain model (zod) — features build ONLY on these types
  db/           Drizzle schema, client, migrations (Postgres)
  connectors/   Adapter contracts + registry + adapters (figma, amplitude, …)
```

Adding an integration = write one adapter in `packages/connectors/src/adapters/` and register it in `createRegistry()`.

## Local development

Requires Node 22 and pnpm.

```bash
pnpm install
cp .env.example .env        # point DATABASE_URL / REDIS_URL at local or Railway dev services
pnpm db:migrate
pnpm dev                    # web on :3000, api on :4000, worker
```

Useful commands:

| Command | What it does |
|---|---|
| `pnpm typecheck` | Type-check every package |
| `pnpm test` | Run all tests (Vitest) |
| `pnpm build` | Build everything |
| `pnpm db:generate` | Create a migration after editing `packages/db/src/schema.ts` |
| `pnpm db:migrate` | Apply migrations to `DATABASE_URL` |

## Delivery pipeline

```
feature branch ──PR──▶ GitHub Actions CI ──▶ Vercel preview URL for the PR
                       (migrations, typecheck,
                        tests, build)
main ──push──▶ CI ──pass──▶ Railway deploys api + worker (waits for CI, migrates, health-checks)
                       └──▶ Vercel deploys web to production
```

- **CI** – `.github/workflows/ci.yml`. Runs against a real Postgres (pgvector) and fails if the schema changed without a migration.
- **API / worker** – `apps/api/railway.json`, `apps/worker/railway.json`. Only rebuild when their files or shared packages change. API runs `pnpm db:migrate` before each deploy and must pass `/health` before traffic switches.
- **Web** – `apps/web/vercel.json`. Skips builds when nothing affecting the web app changed.

### Environment variables

| Service | Variable | Value |
|---|---|---|
| api | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (Railway reference) |
| api | `CORS_ORIGINS` | your Vercel URL(s), comma-separated |
| worker | `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| worker | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| web | `NEXT_PUBLIC_API_URL` | the API's public Railway URL |
