# Wthme — focus together

Wthme is a shared Pomodoro study site for you and your friends. Focus together,
join study rooms, chat and call, and keep a log of what you learn.

## Features

- **Focus timer:** focus rounds, short breaks, and long breaks. Change the times
  on the Focus page, or pick a preset.
- **Tasks:** add tasks, mark them done, and see the time you spent on each one.
- **Rooms:** study rooms with live presence.
- **Chat and calls:** group chat, private chat, group voice calls, and private
  voice calls.
- **Compare:** a leaderboard for focus time and task progress.
- **Learning log:** log time on tools and websites, write what you learned, then
  edit or delete any entry. See bar graphs by day, tool, and topic.
- **Public stats and CV:** share one public link with your learning numbers.
  Export a short CV summary.
- **Light and dark mode:** switch in the header.

## Automatic time tracking

Two helpers can add time to your learning log. Both use the tracker token from
the Learning page.

- `pc-tracker/`: a Windows helper that notes the app or browser window in front
  of you. See `pc-tracker/README.md`.
- `tracker-extension/`: a Chrome or Edge add-on that notes the website in your
  active tab. See `tracker-extension/README.md`.

## Run it locally

Needs Node.js 22.5 or newer (tested on Node 26).

```bash
npm install
npm run build
npm start
```

Open http://127.0.0.1:8787. Set `WTHME_PORT` to use another port.

Use `npm run dev` while working on the code.

## Configuration

Copy `.env.example` to `.env` and fill in keys to turn on Google and GitHub
sign-in. You can run the site without them. Name and password sign-up always
works.

## Project layout

- `src/`: React + TypeScript front end (pages, components, styles).
- `server/`: Express API, WebSocket layer, and SQLite data functions.
- `mockups/`: standalone HTML UI mockups.
- `pc-tracker/`, `tracker-extension/`: time tracking helpers.

## Notes

- The local database in `data/`, `.env`, and `pc-tracker/config.json` are not in
  git. They hold your local data and secrets.
- Wthme is a server app (Node.js, WebSocket, SQLite). GitHub Pages can only host
  static pages, so it cannot run Wthme. To use Wthme online, deploy it to a host
  that runs Node.js.
