<div align="center">

# WTHme

### Your quiet desk, built for real focus.

One-tap **Special Focus Mode** to silence distractions, live study rooms with voice &amp; screen sharing, a **Smoked Dusk Glass** workspace with a Lightroom-style **Background Studio**, unique `@username` study friends, and an immutable learning log that proves where every hour went.

[![Latest release](https://img.shields.io/github/v/release/shinmenxd/WTHme?label=download)](https://github.com/shinmenxd/WTHme/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Node.js 22.5+](https://img.shields.io/badge/Node.js-22.5%2B-339933?logo=nodedotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black)

**[Download the desktop app](https://github.com/shinmenxd/WTHme/releases/latest)**
· [Website](https://shinmenxd.github.io/WTHme/)
· [Run it yourself](#run-it-yourself)
· [Deploy a shared server](#deploy-a-shared-server)
· [Report a bug](https://github.com/shinmenxd/WTHme/issues)

</div>

## Why I built this

Studying alone is easy to start and hard to keep going. I wanted one place
where a focus timer sits next to the people I study with — not another chat
app, and not a timer that forgets everything when the round ends.

Wthme is that place. You pick a task, start a round, and your friends can see
that you are focusing and what you are working on. Rooms have their own chat,
voice call, screen sharing and shared timer. When you finish, the time goes into your tasks
and your learning log, so the day adds up to something you can look back on.

## Download

Desktop builds are available for Windows, macOS, and Linux from the
[latest release](https://github.com/shinmenxd/WTHme/releases/latest).
One file per platform:

| System | Download |
| --- | --- |
| Windows | `Wthme-*-win-x64-setup.exe` |
| macOS | `Wthme-*-mac-universal.dmg` (Apple Silicon and Intel) |
| Linux | `Wthme-*-linux-x86_64.AppImage` |

The desktop app contains the whole program — interface, server and database —
so you do not need Node.js or a separate setup. Your account and study data
stay in your computer's app-data folder.

The installed app checks GitHub for updates when it starts and every six
hours. New versions download in the background; Wthme asks before restarting
to install, and you can also use **Wthme → Check for updates** at any time.

> The builds are not code-signed yet, so Windows SmartScreen or macOS
> Gatekeeper may show a warning the first time you open the app.

### Local app or shared server?

The desktop app starts in **local mode**: everything runs on your computer.
That is fine for personal use, but friends who install the app will each
have their own separate Wthme.

To study in the same rooms, one person (or a small server) needs to host
Wthme for the group. Everyone then opens that server address in the browser,
or connects the desktop app to it from **Server settings**. See
[Deploy a shared server](#deploy-a-shared-server).

## What is inside

<p align="center">
  <img src="docs/images/focus.png?v=1.3.5" alt="Wthme focus page in dark theme: Pomodoro timer, Special Focus Mode, today's stats, and study rooms" width="100%" />
</p>

### Focus timer, stopwatch and tasks

- 25-minute focus rounds with short and long breaks, three presets
  (Classic 25/5/15, Deep 50/10/20, Quick 15/3/10), or your own times.
- Start, pause, resume, reset and skip. **Finish & log** saves the exact time
  you focused, down to the second, with a one-minute minimum.
- A count-up **stopwatch** for everything that is not a Pomodoro round: type
  what you are doing, start it, and the time keeps counting up until you stop
  and log it against that activity.
- Tasks with tracked time. The round you are running goes to the task you
  selected, including rounds you finish early.
- A soft chime and a small pulse animation when a watch starts or stops —
  yours, or a room member's. Sounds can be switched off in settings.
- **Special Focus Mode** for when even the app is a distraction: pick
  which features stay on (calls, chat, notifications, leaderboard,
  sounds, a minimal timer-only view) and everything else hides until
  you switch it off. Your choices are remembered.
- Timers keep running in the background. Close the tab and reopen it, and
  the stopwatch resumes with the right elapsed time. In a room, friends keep
  seeing your watch as "away" while you are gone. The desktop app minimises
  to the system tray instead of quitting, so timers and presence stay live.

### Study rooms

<p align="center">
  <img src="docs/images/room.png?v=1.3.5" alt="Wthme study room in dark theme: live voice call stage, shared room timer, and room controls" width="100%" />
</p>

- Public rooms anyone can join, and private rooms that need an invite link.
- Live presence: who is in the room and what each person is running right
  now — "Focusing on Maths · 12:04 left" or "Tracking GTA 5 · 24:31" — with
  the app or game logo next to it, ticking live. Sharing your activity is
  opt-in; until you allow it, members only see that you are online.
- A shared room Pomodoro timer controlled by the owner or a moderator.
  Everyone sees the same phase, even if they join late.
- Member roles, invite links with expiry and use limits, remove/ban controls,
  and ownership transfer.

<p align="center">
  <img src="docs/images/friends.png?v=1.3.5" alt="Wthme Friends page in dark theme: unique @username handle, Add Friend form, and Friend List" width="100%" />
</p>

### Friends, chat, voice calls and screen sharing

- **Friends & unique handles:** Every account has a unique `@username` handle. Add friends by handle, accept or decline requests, see live online/focusing status, and jump straight into a DM.
- **Special Focus Mode:** Choose which distractions stay on (calls, chat, notifications, leaderboard, friends' activity, sounds, minimal timer) and hide the rest until you switch it off.
- **Chat & calls:** Member-only room chat and private messages with live typing indicators, plus WebRTC voice calls with mute, deafen, speaking indicators, and screen sharing (480p/15 FPS up to 1080p/60 FPS, defaulting to 720p/15 FPS).
- **Safety:** Block and report controls for users, messages, and rooms. Admins review reports inside the app.

### Learning log

<p align="center">
  <img src="docs/images/learning.png?v=1.3.5" alt="Wthme learning log in dark theme: weekly totals, log form, public stats link, and CV summary" width="100%" />
</p>

- Log time against tools, websites, courses, books, games and topics, with a
  short note on what you learned. Entries carry the app, game or website
  logo, so a day reads at a glance instead of being a wall of text.
- Charts by day, tool and topic, plus a public stats page and a CV summary
  you can copy or download.
- **Recorded time cannot be edited later.** You can change the name, type or
  topic, or delete the entry, but the minutes and day stay as recorded. This
  is enforced in the interface, the API and the database itself.

### Automatic time tracking

Two optional helpers can fill the learning log for you:

- **Windows PC tracker** (`pc-tracker/`) records the app you are using. Play
  GTA 5 for five hours and it logs `GTA 5 — Gaming` for five hours. It pauses
  after two minutes without keyboard or mouse use, queues entries while
  offline, and keeps its token protected with Windows DPAPI.
- **Browser extension** (`tracker-extension/`) records the website in your
  active tab. It logs domains only by default and stops when the window is
  unfocused or you are idle.

Both use a personal tracker token from the Learning page. The token is shown
once, stored only as a hash, and can be rotated or switched off at any time.
Auto-tracked entries are labelled **Auto** and can be deleted individually or
all at once.

Auto-tracking is **off until you allow it**. The first time it comes up,
Wthme explains exactly what is collected — app or site name and duration,
no window titles by default — and nothing is recorded until you tap Allow.
Turn it off again any time in settings and the server stops saving tracker
entries, even if a helper is still running.

### Appearance &amp; Background Studio

- **Smoked Dusk Glass** across every page, with one-click light/dark mode saved in your browser.
- **Background &amp; Lightroom Studio:** Pick from 5 curated presets (`Smoked Dusk`, `Amber Nebula`, `Twilight`, `Rose Ember`, `Copper`) or upload your own wallpaper — stored on your device only and never uploaded. Tune **Blur**, **Brightness**, **Contrast**, **Saturation**, **Warmth**, and **Dim overlay** in real time behind translucent glass.

<p align="center">
  <img src="docs/images/settings.png?v=1.3.5" alt="WTHme Background & Lightroom Studio in Smoked Dusk Glass" width="100%" />
</p>

<p align="center">
  <img src="docs/images/glass.png?v=1.3.5" alt="WTHme Smoked Dusk Glass over a custom backdrop" width="100%" />
</p>

### Private chat &amp; Compare leaderboard

- **Direct messages &amp; private voice calls** with live typing indicators and one-click calling.
- **Compare leaderboard** to track daily/weekly focus hours and streaks alongside friends (with opt-in privacy).

<p align="center">
  <img src="docs/images/chat.png?v=1.3.5" alt="WTHme private chat and direct voice call view in Smoked Dusk Glass" width="100%" />
</p>

<p align="center">
  <img src="docs/images/compare.png?v=1.3.5" alt="WTHme Compare leaderboard in Smoked Dusk Glass" width="100%" />
</p>

### Accounts and privacy

- Username/password accounts, plus optional **Google**, **GitHub**, and **Discord** sign-in on a hosted server.
- Optional recovery email, verification, password reset, active-session
  management, account data export and account deletion.
- Passwords are stored as scrypt hashes, never as plain text.
- Sensitive account changes — email, tokens, data export and signing out
  other sessions — ask for the current password again.
- Per-user timezone, so your study day follows your clock, not the server's.
- Public stats show numbers only — never chats, tasks, email or tokens.
- Permission-first by design: auto-tracking and sharing your activity in
  rooms both stay off until you turn them on, and the choice is enforced on
  the server, not just hidden in the interface.

## Run it yourself

You need Node.js 22.5 or newer.

```bash
git clone https://github.com/shinmenxd/WTHme.git
cd WTHme
npm install
npm run build
npm start
```

Open <http://127.0.0.1:8787> and create the first account. Set `WTHME_PORT`
if you want a different port.

For development, with the Vite front end and the API server together:

```bash
npm run dev
```

Or run the production build in Docker:

```bash
docker build -t wthme .
docker run -e COOKIE_SECURE=0 -p 8787:8787 -v wthme-data:/data wthme
```

## Deploy a shared server

Wthme is one Node.js server with a SQLite database file, so it needs a host
with a **persistent disk**. A static or serverless host will lose the data.

1. Build the Docker image, or use the included `render.yaml` blueprint.
2. Mount a persistent disk and set `DATA_DIR` to that folder.
3. Set `NODE_ENV=production`, `HOST=0.0.0.0`, `TRUST_PROXY=1`,
   `COOKIE_SECURE=1` and `APP_URL=https://your-domain`.
4. Put the server behind HTTPS. Session cookies are secure in production and
   the browser will use `wss://` for realtime updates automatically.
5. Configure email for verification and password reset, a TURN server for
   reliable voice calls on strict networks, and an admin username before
   inviting people.
6. For Google, GitHub, or Discord sign-in, create OAuth apps with these callback URLs:
   - `https://your-domain/api/auth/google/callback`
   - `https://your-domain/api/auth/github/callback`
   - `https://your-domain/api/auth/discord/callback`

All settings are documented in [`.env.example`](.env.example). The longer
deployment, backup, restore and rollback notes are in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

Health checks:

- `GET /api/health` — the server is up.
- `GET /api/ready` — database, storage, mail and TURN configuration check.

Backups are one command:

```bash
npm run backup
```

## How it works

| Part | Technology |
| --- | --- |
| Interface | React 19, TypeScript, Vite |
| Server | Node.js, Express 5, WebSocket (`ws`) |
| Database | SQLite through Node's built-in `node:sqlite` |
| Voice and screen share | Peer-to-peer WebRTC with STUN/TURN |
| Desktop | Electron, packaging the same server and interface |
| Trackers | PowerShell helper for Windows, Manifest V3 browser extension |

The server is a single process. It serves the built interface, the API and
the realtime WebSocket, and stores everything in `study.db` inside
`DATA_DIR`. Schema changes run automatically at start-up.

```text
src/                 React interface (modular styles in src/styles/)
server/              API, realtime WebSocket layer, SQLite database
desktop/             Electron desktop app
website/             Static download & landing site (GitHub Pages)
pc-tracker/          Windows automatic time tracker
tracker-extension/   Chrome/Edge automatic time tracker
tests/               Unit, API, realtime, security and Playwright tests
docs/                Deployment notes and screenshots
```

## Development

```bash
npm run lint        # ESLint
npm run check       # TypeScript
npm test            # unit, API, realtime, security and tracker tests
npm run build       # production build
npm run test:e2e    # Playwright, two-user flows
npm run desktop:dist
```

The Playwright suite starts its own server on port 8791 with a temporary
database. Desktop release builds for Windows, macOS and Linux are produced by
the GitHub Actions workflow when a `v*` tag is pushed.

## Current limitations

- Voice calls use a peer-to-peer mesh, which suits small study groups. A large
  call would need an SFU.
- Auto-tracked time comes from the user's own tracker helper. It is labelled
  as auto-tracked, but it is not independently verified.
- The "away" watch friends see after you close the tab is held in server
  memory, so a server restart forgets it. Your own stopwatch still resumes
  correctly when you reopen Wthme.
- A custom background picture lives on the device where you set it; it does
  not sync to your other devices.
- Google, GitHub, and Discord sign-in, email delivery, and TURN need your own accounts and keys on a hosted server.
- Desktop builds are unsigned until code-signing certificates are added.

## Contributing

Bug reports and small, focused pull requests are welcome. If you are changing
behaviour, please add or update a test with it. See
[`CONTRIBUTING.md`](CONTRIBUTING.md) for the basics and
[`SECURITY.md`](SECURITY.md) for reporting security issues privately.

## License

MIT — see [`LICENSE`](LICENSE).

---

Published by **[Alok Choudhary](https://github.com/shinmenxd)** (IISER Bhopal).  
Connect: [LinkedIn](https://www.linkedin.com/in/alok-choudhary-6a4296387/) · [alok25@iiserb.ac.in](mailto:alok25@iiserb.ac.in) · [GitHub](https://github.com/shinmenxd)
