<div align="center">

# Wthme — focus together

**A shared Pomodoro study app for students and friends: focus together, join study rooms, chat and call, and keep a log of what you learn.**

[![CI](https://github.com/shinmenxd/wthme/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shinmenxd/wthme/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22.5%2B-339933?logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black)
![SQLite](https://img.shields.io/badge/Database-node%3Asqlite-003b57?logo=sqlite&logoColor=white)
![WebRTC](https://img.shields.io/badge/Voice-WebRTC-333333?logo=webrtc&logoColor=white)

</div>

![Wthme Focus page: a running focus timer, a task list with tracked time, rooms and a 7-day focus chart](docs/screenshots/focus-light.png)

## Why Wthme

Studying alone is easy to start and hard to keep going. Wthme puts a Pomodoro
timer next to the people you study with. Study rooms show what each person is
working on right now, group and private chats keep the group close, and voice
calls make it feel like the same table. A learning log records what you
actually learned, and a public profile turns it into a clean summary you can
share or use in a CV.

The app is one small Node.js server with a SQLite file. It runs locally in a
minute, or on any host with a persistent disk.

> All screenshots show demo data from a local test server.

## Features

### Focus timer and tasks

- Focus rounds (25 min by default), short breaks, and long breaks. Use a preset
  (Classic 25/5/15, Deep 50/10/20, Quick 15/3/10) or set your own three times.
- Start, pause, resume, reset, skip, and **Finish & log**. Finish & log saves
  the exact elapsed seconds (minimum 1 minute).
- Tasks: add, rename, mark done, delete. Timer time goes to the selected task.
  Finished rounds and early-finished rounds both add time to the task.

### Study rooms with live presence

Rooms are shared study sessions. Every member sees who is in the room, which
task each person is focusing on, and the time left on their timer. Someone who
joins later sees the current state right away. Copy the invite link to bring a
friend in.

![Room page: two members focusing with 24:56 and 24:54 left, and a voice call panel](docs/screenshots/room.png)

### Chat and voice calls

- Group chat for everyone and private chat with any person.
- Group voice calls and private voice calls over WebRTC.
- Mute, deafen, speaking indicators, reconnect handling, one tab per account,
  and server-side call authorization.

![Chat page: group conversation with Maya, with the online person list on the left](docs/screenshots/chat.png)

### Compare board

A leaderboard by focus time and completed tasks for today, this week, and all
time. Focus time comes from the timer; completed tasks are marked by hand.
Anyone can hide themselves from the board in their profile.

![Compare page: study leaderboard of five friends with focus-time bars](docs/screenshots/compare.png)

### Learning log

- Log time on tools, websites, courses, books, games, or other things, with a
  short note on what you learned. Edit the type, name, and topic at any time.
- **Recorded time and day cannot be changed after creation.** This is enforced
  in the UI, the API, and a database trigger. To fix a wrong time, delete the
  entry and add it again.
- Charts by day, by tool or site, and by topic.
- Entries added by a tracker get an **Auto** tag. Delete one auto entry or all
  auto entries, and keep your self-logged entries.

![Learning page: summary cards, add form, charts by day, tool and topic, auto vs self-logged time, and recent entries with Auto tags](docs/screenshots/learning-full.png)

### Public stats and CV

One public link per user shows numbers only: focus totals, learning time
split into auto-tracked and self-logged, top tools, topics, and recent
learning entries. It never shows chats, tasks, email, passwords, or tokens.
Turn the link off or make a new one at any time. You can copy or download a CV
summary, and it states how much time was auto-tracked.

![Public learning profile page: learning time, focus time, rounds, tools and topics](docs/screenshots/public-share.png)

### Light and dark mode

One click in the header, saved in the browser.

![Focus page in dark mode](docs/screenshots/focus-dark.png)

### Automatic tracking

- **Windows PC tracker** (`pc-tracker/`): adds time for the active app. A game
  map keeps titles clear (GTA 5 becomes `GTA 5 — Gaming`). It pauses after 2
  minutes idle, handles app switching and sleep/wake, works offline with a
  retry queue, uses stable IDs, and drops duplicate reports. Window titles are
  not collected unless `-CollectTitles` is on. Apps in `exclude.txt` are never
  tracked, and `pause.flag` pauses tracking.
- **Browser extension** (`tracker-extension/`, Chrome / Edge): logs domains
  only by default, with optional page titles. It stops when the window is
  unfocused or the machine is idle, queues when offline, and deduplicates.
  Extension time has priority over PC-tracker browser time.
- Both helpers use a personal tracker token that is **shown once**. The server
  stores only its SHA-256 hash. Make a new token or turn it off at any time.
  The token can only add tracker time; it cannot read account data.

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
CI runs lint, type check, all tests, the build, and the E2E suite on every push
to `main` and on every pull request.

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
- `docs/screenshots/` — screenshots used in this README.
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
