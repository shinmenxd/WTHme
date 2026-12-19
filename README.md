# Wthme — focus together

Wthme is a shared Pomodoro study site for students and friends. Focus together,
join study rooms, chat and call, and keep a log of what you learn.

## Features

- **Focus timer:** focus rounds (default 25 min), short breaks, and long breaks.
  Change all three times on the Focus page, or use one of 3 presets (Classic
  25/5/15, Deep 50/10/20, Quick 15/3/10). Start, pause, resume, reset, skip, and
  **Finish & log** (saves the exact elapsed seconds, minimum 1 minute).
- **Tasks:** add, rename, mark done, and delete tasks. Focus rounds (finished or
  ended early) add their time to the selected task.
- **Rooms:** study rooms with live presence. Members see who is focusing, what
  task they are on, and who is in the call. Joining mid-way shows the current state.
- **Chat and calls:** group chat, private chat, group voice calls, and private
  voice calls (WebRTC). Mute, deafen, speaking indicators, reconnect handling,
  duplicate-tab protection, and server-side call authorization.
- **Compare:** leaderboard for focus time and completed tasks (today, this week,
  all time). Focus time is timer-logged; tasks are self-marked. Users can hide
  themselves from the board in their profile.
- **Learning log:** log time on tools, websites, courses, books, games, or other
  things, and write what you learned. Edit the type, name, and topic at any time.
  **Recorded time and day cannot be changed after creation** (enforced in the UI,
  the API, and a database trigger). Delete and recreate an entry to fix a time.
  Bar graphs by day, tool/website, and topic. Entries show an **Auto** tag when a
  tracker added them. You can delete one auto entry or all auto entries.
- **Public stats and CV:** one public link shows only numbers: focus numbers,
  learning totals split into auto-tracked and self-logged time, top tools,
  topics, and recent learning entries. It never shows chats, tasks, email,
  passwords, or tokens. Turn the link off or make a new one at any time. Copy
  or download a CV summary (auto vs self-logged time is stated).
- **Light and dark mode:** one click in the header; saved in the browser.
- **Automatic tracking:** Windows PC tracker and Chrome/Edge browser helper.
  They add time to your log with your personal tracker token.

## Architecture

- **Front end:** React 19 + TypeScript + Vite (`src/`), built to `dist/`.
- **Back end:** Node.js (tested on Node 26) + Express 5 + `ws` WebSocket server
  (`server/index.js`). The same process serves the API, the realtime WebSocket at
  `/ws`, and the built front end.
- **Database:** built-in `node:sqlite` (`DatabaseSync`) in `server/db.js`, file
  `data/study.db` (or `DATA_DIR`). Schema and migrations run automatically at
  start-up; no separate migration or seed step is needed.
- **Auth:** username + password (scrypt) with an httpOnly session cookie, plus
  optional Google/GitHub OAuth. Session tokens are stored hashed.
- **Realtime:** WebSocket presence, lobby, rooms, group/private chat, WebRTC
  signalling, and voice call state. STUN/TURN settings come from `/api/voice/config`.
- **Voice:** peer-to-peer WebRTC mesh. STUN defaults are public Google servers.
  A TURN server (coturn or a hosted service) is recommended for production.

## Quick start (local)

Needs Node.js 22.5 or newer (tested on Node 26).

```bash
npm install
npm run build
npm start
```

Open http://127.0.0.1:8787. Set `WTHME_PORT` to use another port. Use
`npm run dev` while working on the code (Vite on http://127.0.0.1:5173).

Or with Docker:

```bash
docker build -t wthme .
docker run -e COOKIE_SECURE=0 -p 8787:8787 -v wthme-data:/data wthme
```

## Environment variables

Copy `.env.example` to `.env` and edit it. All variables are documented there.
Summary:

| Variable | Purpose |
| --- | --- |
| `WTHME_PORT`, `HOST` | Server port and bind address (`0.0.0.0` in containers) |
| `DATA_DIR` | Folder for `study.db` (default `./data`) |
| `APP_URL` | Public URL, used for OAuth callback links |
| `COOKIE_SECURE` | `1` for HTTPS-only cookies; defaults on when `NODE_ENV=production` |
| `TRUST_PROXY` | `1` behind a reverse proxy (correct client IPs for rate limits) |
| `ALLOWED_ORIGINS` | Comma-separated extra allowed origins for API/WebSocket requests |
| `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET` | Enable OAuth sign-in |
| `STUN_URLS` | Comma-separated STUN servers |
| `TURN_URL`, `TURN_SECRET`, `TURN_TTL_SECONDS` | TURN relay with short-lived HMAC credentials |
| `TURN_USERNAME`, `TURN_CREDENTIAL` | Or fixed TURN credentials |
| `VITE_SERVER_URL` | Dev proxy target for `npm run dev` |

Never commit a real `.env`.

## Deployment

Wthme is a single Node server with a SQLite file. Use a host with a **persistent
disk**, not a serverless/static host.

1. **Build the image** (or let the host build from `Dockerfile`).
2. **Set variables:** `NODE_ENV=production`, `HOST=0.0.0.0`, `DATA_DIR=/data`
   (mount a persistent disk there), `TRUST_PROXY=1`, `COOKIE_SECURE=1`,
   `APP_URL=https://<your-domain>`. Optionally `ALLOWED_ORIGINS`, OAuth keys,
   and TURN settings.
3. **HTTPS:** terminate TLS at the host or reverse proxy. Session cookies are
   `Secure` in production, and the browser will open `wss://` automatically.
4. **OAuth callbacks:** add `<APP_URL>/api/auth/google/callback` and/or
   `<APP_URL>/api/auth/github/callback` in the provider consoles.
5. **Health check:** `GET /api/health` returns `200 {"ok":true,...}`.
6. **Trackers:** users set the Wthme address in the PC tracker (`serverUrl` in
   `pc-tracker/config.json`) or in the extension popup to `https://<your-domain>`.

`render.yaml` is a ready Render blueprint (Docker web service + 1 GB disk at
`/data`). Any host that runs Docker or Node with a persistent volume works
(Fly.io, Railway, a VPS, etc.).

### Database migrations, backups, rollback

- **Migrations:** automatic at start-up (`CREATE TABLE IF NOT EXISTS` plus
  `ALTER TABLE` column adds and triggers in `server/db.js`). Back up before
  deploying a new version.
- **Backup:** `npm run backup` (or `node scripts/backup-db.mjs [folder]`) writes
  a consistent copy with `VACUUM INTO` to `$DATA_DIR/backups/study-<time>.db`.
  In Docker: `docker exec <container> node scripts/backup-db.mjs /data/backups`.
- **Rollback:** stop the app, restore the previous `study.db` file (remove
  `study.db-wal` / `study.db-shm` next to it), and start the previous image.
- **Seed:** no seed data is needed. Sign up in the browser to create the first user.

## Trackers

### PC tracker (Windows)

See `pc-tracker/README.md`. Start with `pc-tracker/start-tracker.cmd`.
Package for other PCs by copying the `pc-tracker` folder (or zipping it). The
script needs only Windows PowerShell 5.1, which ships with Windows 10/11.

### Browser extension (Chrome / Edge)

See `tracker-extension/README.md`. Load the `tracker-extension` folder unpacked
via `chrome://extensions` or `edge://extensions` with Developer mode on. To
distribute, zip the folder — or publish it to the Chrome Web Store / Edge Add-ons
(a developer account is required).

### Tracker token and privacy

- The token is created on the Learning page and **shown once**. The server
  stores only a SHA-256 hash.
- The token only allows `POST /api/tracker/activity` for that user. It cannot
  read account data, tasks, chats, or stats.
- Make a new token (old one stops at once) or turn the token off at any time.
- Uploads are rate limited, size limited, validated, and deduplicated:
  - every entry carries an idempotency key (`id`);
  - entries starting more than 24 hours ago are ignored; sessions are capped
    at 6 hours; at most 100 entries and 24 hours per request;
  - overlapping time for the same user is dropped; browser-extension time has
    priority and trims overlapping PC-tracker browser time;
  - only the last 10 minutes of uploads are kept by rate limit (180 requests/min per user).
- Public stats and logs never include the token.

## Testing

```bash
npm run lint       # ESLint
npm run check      # TypeScript type check
npm test           # unit, DB, API, security, realtime (2+ users), tracker tests
npm run build      # type check + production build
npm run test:e2e   # Playwright end-to-end (run `npm run build` first)
```

- `tests/unit.test.mjs` — timer logic, presets, early-finish maths.
- `tests/db.test.mjs` — day boundaries, stats, leaderboard, task totals, tokens.
- `tests/api.test.mjs` — auth, isolation, immutability, tracker ingestion,
  overlap/dedupe, token rotation/revocation, public-stats privacy, voice config.
- `tests/realtime.test.mjs` — presence, rooms, late joiners, group/private chat,
  call authorization, speaking relay, disconnect/reconnect, duplicate tabs.
- `tests/tracker.test.mjs` — PC tracker in PowerShell simulation mode (skipped
  on non-Windows) and the extension with mocked Chrome APIs.
- `tests/e2e/` — Playwright flows with two users (Edge by default; CI uses
  Chromium via `PW_CHANNEL=chromium`).

The Playwright config starts its own server on port 8791 with a temp database.

## Manual smoke-test checklist

- **Desktop/laptop:** sign up, run a 1-minute round early finish, check task
  time, theme toggle.
- **Mobile width:** check header, timer card, tasks, rooms, chat, learning, public page.
- **Rooms/calls (two browsers):** create/join a room, see presence and focus
  status, start a room call, allow the microphone, mute/unmute, deafen/undeafen,
  check speaking indicators, deny microphone once to see the error message,
  refresh one tab mid-call and confirm it reconnects, open a second tab for the
  same user and confirm the first tab is disconnected.
- **Private call:** call a friend from Chat, accept/decline, check private chat
  thread, leave call, confirm the call bar buttons.
- **PC tracker (Windows):** run `start-tracker.cmd`, play GTA 5 for a few
  minutes, check the entry `GTA 5 / Gaming`, sit idle 2 minutes and confirm no
  time is added, create `pause.flag` and confirm tracking stops, add a private
  app to `exclude.txt`, disconnect the network and confirm the queue retries.
- **Extension (Chrome/Edge):** load unpacked, save token, browse two sites,
  confirm only domains are logged, blur the window and confirm time stops, turn
  on "Include page titles" and confirm titles appear.
- **Voice in production:** test a call between two networks (for example Wi-Fi
  and mobile data) with TURN configured.

## Troubleshooting

- **Sign-in says not connected / cookie missing in production:** check
  `COOKIE_SECURE=1` is only used behind HTTPS; for plain HTTP testing set `0`.
- **Rate limits show the wrong IP:** set `TRUST_PROXY=1` behind a proxy.
- **Calls connect on Wi-Fi but not on mobile data:** add TURN settings.
- **WebSocket closes immediately with 4000:** the same account opened Wthme in
  another tab; the newest tab wins.
- **Tracker gets 401:** the token was rotated or revoked; copy the new token
  into the tracker.
- **E2E cannot find Edge:** set `PW_CHANNEL=chromium` and run
  `npx playwright install chromium`.

## Project layout

- `src/` — React front end (`pages/`, `components/`, `context/`, `lib/`).
- `server/` — Express API, WebSocket layer, SQLite data functions.
- `tests/` — automated tests; `tests/e2e/` — Playwright tests.
- `scripts/backup-db.mjs` — SQLite backup.
- `pc-tracker/`, `tracker-extension/` — time tracking helpers.
- `mockups/` — standalone HTML UI mockups.
- `.github/workflows/ci.yml` — CI: install, lint, typecheck, tests, build, E2E.
- `Dockerfile`, `render.yaml`, `.env.example` — deployment files.

## Known limitations

- Focus timer state is per user in the browser (localStorage); there is no
  shared room-wide synchronized timer. Room members see each other's live timer
  status and remaining time.
- Auto-tracked time comes from the user's own tracker helper and is not
  independently verified; the UI labels it as auto-tracked.
- Voice calls use a peer-to-peer mesh, which suits small groups (a handful of
  people). Larger calls would need an SFU.
- The PC tracker reads foreground window titles only when explicitly enabled.
- OAuth, TURN, a domain, and hosted deployment require your own accounts/keys.
