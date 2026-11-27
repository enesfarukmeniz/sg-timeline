# sg-timeline

Timeline and weekly/monthly/yearly statistics of won SteamGifts giveaways, per Steam user
(`/u/<steamid64>`).

TypeScript on Node 26, Express, Kysely on PostgreSQL, Graphile Worker. Frontend in Vue 3 with Vite.
How it works: [`docs/design.md`](docs/design.md).

```
src/
  server.ts, worker.ts   entry points: the web app, the background worker
  http/                  Express app, sessions, routes (auth, me, users, admin)
  clients/               steamgifts, Steam, BLAEO, steamlib
  sync/                  steamgifts sync, status sync, stored statistics
  worker/                Graphile tasks, schedules and their dependencies
  jobs/                  the worker's work by hand (npm run sync, ...)
  db/                    database, migrations, generated types
  shared/api.ts          API types, shared with the frontend
web/                     Vue frontend
test/                    vitest, against the compose database
deploy/                  server files (systemd, nginx, deploy script)
```

## Local development

```sh
docker compose up -d        # PostgreSQL 18 on port 5434 (+ sg_timeline_test for the tests)
cp .env.example .env
npm install
npm run db:migrate
npm run dev                 # http://localhost:8082, frontend with hot reload
npm run dev:worker          # background jobs (second terminal)
```

Development runs the TypeScript in `src/` directly (Node strips the types); neither restarts on
backend changes, so restart them after editing `src/`.
Data: restore a dump with `psql`, then run `npm run db:migrate`. A dump of the old single-user
schema is migrated into the multi-user schema (it becomes user #1).

| command | |
|---|---|
| `npm test` | tests (needs the compose database) |
| `npm run typecheck` | server and frontend |
| `npm run build` | production build into `dist/`: the server (tsc) and the frontend (`dist/web/`) |
| `npm start` / `npm run worker` | run the build: web app, worker |
| `npm run db:migrate` | apply migrations in `src/db/migrations/` |
| `npm run db:codegen` | regenerate `src/db/types.generated.ts` from the database |

## Admin

`/admin` (for the steamid64s in `ADMIN_STEAM_IDS`, a "page does not exist" for everyone else) shows
users, steamgifts accounts and requests per day, the data and the worker queue. It is read-only.

## Worker

The worker (Graphile Worker, queue in the `graphile_worker` schema) runs:

- **sync-user**, right after a user's first login and for everyone at night: finds the steamgifts
  account, reads the won giveaways (only new pages after the first time), then copies statuses from
  the source the user picked in the settings (steamlib, BLAEO or none). These jobs share one queue,
  so steamgifts sees one request at a time (`STEAMGIFTS_DELAY_MS` apart). When the worker stops
  during a sync, the sync ends before the next page and the next worker continues from there.
- **check-dlcs**, after a sync that found new wins and at 01:05: asks the Steam store whether the
  new apps are DLCs, 1.5 s apart. When the store refuses (HTTP 429), the rest is tried again 15
  minutes later.
- **nightly-sync** at 01:00 UTC: queues sync-user for every user (users without a steamgifts
  account are looked up again weekly).
- **fix-wins** at 01:10: every finished period of every user, with its wins counted from the
  giveaway dates; **store-statistics** at 01:15: the status snapshot of the period that just ended
  (weekly on Mondays, monthly on the 1st, yearly on January 1st).

Steamgifts only answers the whitelisted server IP: run the worker there, or locally through its VPN.
Invite-only giveaways show no link to visitors who aren't signed in; those wins are stored without one.

The same work by hand: `npm run sync [-- <steamid64>]`, `npm run statuses [-- <steamid64>] [-- --dry-run]`,
`npm run statistics:weekly|monthly|yearly`, `npm run win-fixer:weekly|monthly|yearly`.
Don't run `sync` while the worker is syncing.

## Deploy

A push to `master` runs `.github/workflows/ci.yml`: typecheck, tests and build, then the deploy job
connects to the droplet as `sgtimeline` with a key that may only run
`/usr/local/bin/deploy-sg-timeline <commit>`. That script checks the commit is on `origin/master`,
checks it out in `/srv/sg-timeline`, runs `npm ci` and the build, dumps the database to
`/var/backups/sg-timeline/before-deploy.sql` (the last one only), runs the built migrations, restarts
`sg-timeline-web` (and `sg-timeline-worker` if it runs) and waits for `/api/health`.

Settings on the server: `/etc/sg-timeline.env`. Jobs by hand on the server:
`sudo sg-timeline-job sync|statuses|statistics|win-fixer ...`. Repository secrets: `DEPLOY_HOST`, `DEPLOY_PORT`,
`DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`.
