# Deploying Wthme

Wthme is one Node.js process. The database has two modes:

- **Local/desktop (default):** a SQLite file in `DATA_DIR`. No account or
  network needed; this is how the desktop app and local development run.
- **Hosted (shared):** Postgres, selected by setting `DATABASE_URL`. This is
  how the public server runs so every install shares one database. Neon is
  the recommended provider (see below).

A static host or a serverless function without a long-lived process is not
enough either way: rooms, presence and voice signalling need the server
process running.

## Before the first public invite

1. Choose the public domain and enable HTTPS.
2. Set `APP_URL` to that exact address, without a trailing slash. This is
   required outside local development: the server refuses to start without
   it, so reset/verification/OAuth links can never be steered by request
   headers.
3. Set `NODE_ENV=production`, `HOST=0.0.0.0`, `TRUST_PROXY=1` and
   `COOKIE_SECURE=1`.
4. Set `DATABASE_URL` to the Neon pooled connection string (below). Without
   it the server falls back to a SQLite file in `DATA_DIR`, which then needs
   a persistent disk mounted there.
5. Configure email with Resend or SMTP so verification and password reset work.
6. Configure TURN so voice calls work on mobile data and strict networks.
7. Set `ADMIN_USERNAMES` to your Wthme username after creating your account, or
   bootstrap one admin with `ADMIN_USERNAME` and `ADMIN_PASSWORD`, then remove
   the password variable.
8. Optionally set `SENTRY_DSN` for error reporting.
9. Take a backup and test restoring it into a staging copy.

## Database: Neon Postgres

1. Create a free account at neon.tech and a project named `wthme`.
2. Choose the region closest to your users. For India that is
   **Asia Pacific (Singapore) / ap-southeast-1**.
3. On the project dashboard, copy the **pooled** connection string (the host
   contains `-pooler`). It looks like
   `postgresql://user:password@ep-xxxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`.
4. Set it as `DATABASE_URL` in the host's environment settings — never in
   chat, never committed to the repo. The server creates the schema itself
   on first start.
5. Optional: `DATABASE_POOL_MAX` caps the connection pool (default 10).

The free compute scales to zero when idle and wakes on the next query; the
server retries brief connection failures while it wakes. Neon's own backups
and branches cover recovery on the hosted database; `npm run backup` below
is for the local SQLite mode.

### Moving an existing SQLite database to Neon

```bash
DATABASE_URL='postgresql://...' node scripts/migrate-to-postgres.mjs --dry-run
DATABASE_URL='postgresql://...' node scripts/migrate-to-postgres.mjs
```

The script copies every table with ids preserved, resets the identity
sequences, and verifies per-table counts. Re-running it is safe: rows that
already exist are skipped. Run it once, then start the server with the same
`DATABASE_URL`.

## Render

`render.yaml` is a ready blueprint. Create the service from the blueprint, add
the secret values (including `DATABASE_URL`) in the Render dashboard, then
deploy. The attached disk only holds local files such as logs; the database
lives in Neon when `DATABASE_URL` is set.

After the first deploy:

```bash
curl https://your-domain.example/api/health
curl https://your-domain.example/api/ready
```

`/api/ready` checks the database and writable storage and reports whether mail
and TURN are configured. It does not expose secrets.

## Docker on a VPS

```bash
docker build -t wthme .
docker run -d \
  --name wthme \
  --restart unless-stopped \
  -p 8787:8787 \
  -v wthme-data:/data \
  --env-file .env \
  wthme
```

Put Nginx, Caddy or another reverse proxy in front of port 8787 for HTTPS and
WebSocket upgrade headers. The browser uses `wss://` automatically on HTTPS.

## OAuth callbacks

Add these redirect addresses in the provider consoles:

```text
https://your-domain.example/api/auth/google/callback
https://your-domain.example/api/auth/github/callback
```

## Backups

With `DATABASE_URL` set, backups are Neon's job (point-in-time restore and
branches in the Neon console). The scripts below are for local SQLite mode.

Create a checked local backup:

```bash
npm run backup
```

The script writes to `$DATA_DIR/backups`, runs SQLite `integrity_check`, and
keeps the newest `BACKUP_KEEP` copies. For offsite storage, install and sign in
to the AWS CLI on the server, then set:

```bash
BACKUP_S3_URI=s3://your-private-bucket/wthme/
```

Run the backup from cron, a host scheduled job or a systemd timer. A backup on
the same disk as the live database does not protect against losing that disk.

Restore into a stopped server:

```bash
node scripts/restore-db.mjs /path/to/study-backup.db
```

The restore script checks the backup first and keeps a copy of the current
database beside it.

## Staging and rollback

Use a second service or a local Docker copy with a restored backup for staging.
Before a release:

1. Back up production.
2. Deploy the new image to staging.
3. Sign in with two test users.
4. Create a private room, accept an invite, send room chat, start the shared
   timer and join a call.
5. Check password recovery mail and `/api/ready`.
6. Deploy production during a quiet period.

Database migrations run automatically at start-up and are forward-only. If a
release must be rolled back, stop the app, restore the pre-release backup, then
start the previous image. Do not run an old image against a newer database
unless you have tested that exact rollback.

## Smoke test after deploy

- Sign up with email and verify the address.
- Sign out, request a password reset and sign in with the new password.
- Create public and private rooms.
- Join the private room from a second account through an invite.
- Send room chat and a private message.
- Start, pause, resume and finish the shared timer.
- Join a voice call from two networks.
- Add a learning entry and confirm recorded time cannot be edited.
- Open the public stats link in a private browser window.
- Download account data from profile settings.
