# Server files

Copies of what is installed on the droplet for sg-timeline. Changing a file here does not change the
server: copy it over by hand (deploys only update the app in `/srv/sg-timeline`).

| file | on the server | what it is |
|---|---|---|
| `deploy-sg-timeline` | `/usr/local/bin/` (root, 755) | the deploy GitHub Actions runs (see the main README) |
| `sg-timeline-job` | `/usr/local/bin/` (root, 755) | runs a job by hand: `sudo sg-timeline-job sync [steamid64]` |
| `sg-timeline-web.service`, `sg-timeline-worker.service` | `/etc/systemd/system/` | the web app and the worker, as user `sgtimeline` |
| `sg-timeline.conf` | `/etc/nginx/conf.d/` | `https://sg-timeline.meniz.io` -> `127.0.0.1:8082` |
| `sudoers-sg-timeline-deploy` | `/etc/sudoers.d/sg-timeline-deploy` (440) | lets the deploy restart the two services, nothing else |

Set up once, not in this folder:

- user `sgtimeline` (system user, home `/home/sgtimeline`), code in `/srv/sg-timeline` (a clone of
  this repository), backups in `/var/backups/sg-timeline` (700)
- PostgreSQL role `sgtimeline` and database `sg_timeline`, peer authentication over the socket
- `/etc/sg-timeline.env` (root:sgtimeline, 640): `NODE_ENV=production`,
  `DATABASE_URL=postgresql://sgtimeline@/sg_timeline?host=/var/run/postgresql`, `HOST=127.0.0.1`,
  `PORT=8082`, `PUBLIC_URL=https://sg-timeline.meniz.io`, `STEAM_API_KEY`, `ADMIN_STEAM_IDS`,
  optionally `STEAMLIB_DATABASE_URL`
- `/home/sgtimeline/.ssh/authorized_keys`: the deploy key, restricted to the deploy script:
  `restrict,command="/usr/local/bin/deploy-sg-timeline" ssh-ed25519 AAAA... sg-timeline deploy`
- `sgtimeline` in `AllowUsers` of the SSH server
- certificate: `certbot certonly --webroot -w /var/www/acme -d sg-timeline.meniz.io`
