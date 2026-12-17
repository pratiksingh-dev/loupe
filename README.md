# Loupe

Live product numbers on your design flows.

## What it does

- **Design import** – connect Figma; each file's prototype flows become journeys of screens. Re-syncing keeps flow ids, so numbers stay attached.
- **Figma plugin ("Send to Loupe")** – the other way in, with no Figma connection, Figma API limits or published OAuth app needed. Files → *Download plugin* serves `apps/web/figma-plugin` as a zip with the API URL filled in; in the Figma desktop app, Plugins → Development → Import plugin from manifest. The plugin pairs like a TV login (`/figma/connect?code=…`, signed in, picks a workspace), then sends the selected section's screens, left to right, as a new flow or onto an existing flow's steps (matched by name), and opens Loupe on that flow. Connections show up and can be removed under Integrations → Claude & other apps.
- **Flow builder** – build a flow in Loupe step by step (name, area, one step per line) or by picking any imported Figma screens in order (no prototype links needed; screens inside sections and groups are imported too), attach a Figma frame to each step, add side steps (errors, retries, branches) and reorder them. A Figma prototype flow can be copied into an editable flow that keeps its numbers.
- **Funnel numbers** – per flow, sync a **Google Sheet** (every tab is read; tabs named like months, e.g. "Nov 2026", become monthly data; auto-sync every 6 hours), upload a CSV (long or wide, any separator, with optional platform/segment/variant columns; platforms may also be columns) or pick a **Tableau** view. Sheets of step-to-step rates also work: a starting count plus columns like `Reg Done / Signups` (0.68 or 68%) are turned into counts per step, month by month. Loupe guesses the columns, matches labels to screens (also short forms such as "Reg Done" ≈ "Registration done"), or adds them as new steps, and stores counts per screen, platform and segment. Other columns (amounts like ATS, percents like PF %, side ratios such as `Experian / Reg Done`) become **flow metrics**, shown as cards with the change against the month before and a trend line, and attached to the step they belong to. Monthly data is shown by month: the latest full month by default, a month picker, and the current month marked as still filling up. Sample data keeps its own numbers, even when a real step has the same name; a step with more people than the one before is flagged instead of showing a negative drop-off.
- **Prototype player** – on each flow page, click through the flow screen by screen as on a phone (buttons, arrow keys, or click the screen). Anyone viewing can configure what they walk through: the path or persona, other routes at a step (for example Aadhaar eKYC or DigiLocker), A/B test variants, and whether error states are shown. Next to the phone: every step with its pass-through and drop-off, and the selected screen's numbers and metrics. The step-by-step funnel strip stays below.
- **A/B tests** – on any step, list the variants (control first); a variant column in the data gives each variant's conversion, lift over control and whether the difference is significant.
- **Flow analytics** – conversion, change vs the previous period, the step people leave most, a daily trend by platform, and platforms that lose clearly more people than average at a step.
- **Paths** – named routes through a flow (e.g. one per persona), each with an optional segment.
- **Steps** – each screen's states (error, empty, …) and per-platform versions, its numbers, ideas, research and discussion.
- **Ideas** – a hypothesis on a step; once shipped, Loupe compares conversion to the next step 14 days before vs after.
- **Research** – paste or upload notes (CSV); each is matched to the step it is most likely about.
- **Team** – roles (owner, admin, editor, viewer), invite links, several workspaces per person, comments with @mentions, notifications, an activity feed, and live updates with presence.
- **Loupe in Claude (MCP)** – people add Loupe to their own Claude as a custom connector (Settings → Connectors → Add custom connector, URL `<API URL>/mcp`) and chat about their flows. Read-only tools: `list_flows`, `get_flow`, `get_funnel`, `get_step`, `list_experiments`, `search_research`, `recent_activity`. Sign-in is OAuth 2.1 with dynamic client registration and PKCE; the person picks a workspace on Loupe's consent page (`/oauth/authorize`) and can disconnect from Integrations. Tokens are stored hashed (access 1 hour, refresh 30 days, rotated on use). Needs `PUBLIC_API_URL` (or Render's `RENDER_EXTERNAL_URL`) and `WEB_URL` to be the public addresses.
- **Sample data** – "Add sample data" on Home (or `LOUPE_DEV_SEED=true` locally) creates a lending app with 60 days of numbers.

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
  connectors/   Adapter contracts + registry + adapters (figma, amplitude, tableau, …)
  jobs/         BullMQ queues + workers (Redis = Render Key Value)
  services/     Use-cases: credential vault, OAuth state, workspaces & roles, design-file sync,
                funnel numbers (CSV/Tableau), analytics, ideas, research, comments, sample data
```

Adding an integration = write one adapter in `packages/connectors/src/adapters/` and register it in `createRegistry()`.

## Local development

Requires Node 22 and pnpm.

```bash
pnpm install
pnpm --filter @loupe/api dev    # API on :4000 with an embedded Postgres (.data/pglite) — no Docker needed
pnpm --filter @loupe/web dev    # web on :3000 (set API_URL if the API isn't on :4000)
```

Set `LOUPE_DEV_SEED=true` for the API to create a local account **dev@loupe.local / loupe-dev-password** with a sample connected Figma file (useful for UI work).
Locally, verification codes are printed in the API terminal instead of emailed. Set `DATABASE_URL` to use a real Postgres instead. In VS Code / Claude, `.claude/launch.json` starts both (web on :3100).

Useful commands:

| Command | What it does |
|---|---|
| `pnpm typecheck` | Type-check every package |
| `pnpm test` | Run all tests (Vitest) |
| `pnpm build` | Build everything |
| `pnpm db:generate` | Create a migration after editing `packages/db/src/schema.ts` |
| `pnpm db:migrate` | Apply migrations to `DATABASE_URL` |

## Accounts

Sign-in (email + password, Google, Figma) uses [Better Auth](https://better-auth.com) inside the API, with users stored in our Postgres. The web app proxies `/api/auth/*` (and `/api/live`) to the API so session cookies are first-party. Every user gets a personal workspace; all data is scoped to the current workspace. Owners and admins invite people by link (Settings → Team) as admin, editor or viewer; viewers can read and comment but not change anything.

Notes:
- Live updates and presence are kept in the API's memory, so they assume a single API instance.
- CSV uploads through the web app are capped at 4 MB (Vercel's request limit). Tableau needs a personal access token and an https server URL; it is connected on the Integrations page.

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
| api (Render) | `BETTER_AUTH_SECRET` | generated by Render; signs user sessions — never change it |
| api (Render) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional; Google sign-in (redirect: `<web-url>/api/auth/callback/google`) |
| api (Render) | `BREVO_API_KEY`, `EMAIL_FROM` | ⚠️ Brevo keys expire after **1 year** or **90 days unused** — if codes stop arriving, generate a new restricted key (Transactional email: All) and replace it here. |
| api (Render) | `BREVO_API_KEY`, `EMAIL_FROM` (cont.) | email codes (verification + password reset). Setting a key turns verification on. `RESEND_API_KEY` also works (needs a domain) |
| api (Render) | `FIGMA_SIGNIN` | optional; `false` hides "Continue with Figma" |
| api (Render) | `SIGNUP_ALLOWLIST` | optional; comma-separated emails / `@domain`s allowed to sign up |
| api (Render) | `FIGMA_CLIENT_ID`, `FIGMA_CLIENT_SECRET` | Figma OAuth app. Redirect URLs: `<api-url>/v1/oauth/figma/callback` (import) and `<web-url>/api/auth/callback/figma` (sign-in) |
| api (Render) | `GOOGLE_SHEETS_CLIENT_ID`, `GOOGLE_SHEETS_CLIENT_SECRET` | optional; read **private** Google Sheets (scope `spreadsheets.readonly`). Redirect URL: `<api-url>/v1/oauth/google-sheets/callback`. Or set `GOOGLE_SHEETS_OAUTH=true` to reuse `GOOGLE_CLIENT_ID`/`SECRET` (add the redirect to that client). Sheets shared as "Anyone with the link" need none of this |
| api (Render) | `ENCRYPTION_KEY` | generated by Render; encrypts stored tokens — never change it |
| api (Render) | `REDIS_URL`, `MIGRATE_ON_START`, `RUN_WORKER_IN_PROCESS`, `WEB_URL` | set by `render.yaml` |
| web (Vercel) | `NEXT_PUBLIC_API_URL` | the API's Render URL |
