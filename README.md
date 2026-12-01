# Loupe

Live product numbers on your design flows.

## Architecture

Modular monolith in a pnpm + Turborepo monorepo. Background jobs live in `packages/jobs` and run either
inside the API process (free tier, `RUN_WORKER_IN_PROCESS=true`) or in the dedicated `apps/worker` process.

```
apps/
  web/          Next.js app                      → Vercel
  api/          Fastify HTTP API (+ in-process jobs) → Render free web service
  worker/       Dedicated job process            → (later, when on a paid host)
packages/
  core/         Canonical domain model (zod) — features build ONLY on these types
  db/           Drizzle schema, client, migrations (Postgres on Neon)
  connectors/   Adapter contracts + registry + adapters (figma, amplitude, …)
  jobs/         BullMQ queues + workers (Redis = Render Key Value)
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
main ──push──▶ CI ──pass──▶ Render deploys the API (migrates on boot, health-checks /health)
                       └──▶ Vercel deploys web to production
```

- **CI** – `.github/workflows/ci.yml`. Runs against a real Postgres (pgvector) and fails if the schema changed without a migration.
- **API** – `render.yaml` (Render Blueprint). Deploys only after CI passes (`autoDeployTrigger: checksPass`) and only when API/shared files change. Free plan sleeps after ~15 min idle (first request then takes ~30–60s).
- **Web** – `apps/web/vercel.json`. Skips builds when nothing affecting the web app changed.

### Environment variables

| Service | Variable | Value |
|---|---|---|
| api (Render) | `DATABASE_URL` | Neon connection string (set in Render dashboard) |
| api (Render) | `CORS_ORIGINS` | the Vercel URL(s), comma-separated |
| api (Render) | `REDIS_URL`, `MIGRATE_ON_START`, `RUN_WORKER_IN_PROCESS` | set by `render.yaml` |
| web (Vercel) | `NEXT_PUBLIC_API_URL` | the API's Render URL |
