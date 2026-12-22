# Changelog

## 1.3.3 — 2026-12-22

- A security and reliability release. Sensitive account actions now ask for
  your current password in the app, sign-in and account recovery are harder
  to abuse, and share links are stored more safely with an expiry.
- Focus time is credited more accurately: overlapping timers no longer
  double-count, room rounds credit only the time you were actually there,
  and exports now include your complete data.
- Chat history can load older messages, blocked people stay blocked in
  voice calls too, the Study Hall shared timer works, and the app's fonts
  now load properly in the desktop build.
- Lighter and steadier under load: profile photos are no longer resent
  with every message, and busy rooms put less strain on the server.

## 1.3.2 — 2026-12-20

- Friends & unique `@username` handles: add study partners by handle, accept or
  decline requests, see live status, and jump straight into a DM.
- Discord OAuth login alongside fixed Google and GitHub sign-in.
- Full horizontal `| WTHme` brand lockup across the app and website, plus a
  transparent circular icon for the desktop app and taskbar.
- Polished animations in both the app and website, modular stylesheets, and
  dark-theme README screenshots.

## 1.3.1 — 2026-12-20

- One download per platform now: the Windows setup, a single universal
  Mac app that runs on both Apple Silicon and Intel MacBooks, and the
  Linux AppImage. The portable and deb builds are gone, so there is
  nothing to pick between — just download and open.
- Special Focus Mode: choose which features stay on (calls, chat,
  notifications, leaderboard, friends' activity, sounds, tracking display,
  minimal timer view) and the rest hides until you switch it off.
- New logo across the app, desktop icon, favicon and tracker extension.
- Fixes: closing the tab mid-watch now correctly shows you as "away" in
  the room with your timer still ticking; voice calls and screen sharing
  no longer leave the mic or screen running when a call is rejected,
  blocked or kicked; timer chimes no longer burst out stacked after the
  first click; the tray-hidden window comes back properly on macOS; app
  logos match the right app more often; and the PC tracker and browser
  extension now say when tracking permission is off instead of silently
  dropping time.

## 1.3.0 — 2026-12-20

- Smoother interface throughout: the timer ring now moves every frame,
  pages and dialogs fade in, and the app re-renders far less while a
  timer runs, so it stays light on the CPU and GPU.
- A count-up stopwatch on the Focus page. Type what you are doing, start
  it, and stop to log the time against that activity or task.
- Rooms now show what each person is running, with a live clock — for
  example "Tracking GTA 5 · 24:31" — with the app or game logo next to
  it. Tracked entries in the learning log and on the public page get
  logos too, instead of plain text.
- Starting or stopping a watch plays a short chime and pulses the timer,
  including when someone else in the room starts or stops theirs.
- Timers keep running in the background: close the tab and the stopwatch
  resumes with the right elapsed time when you come back, room members
  see you as "away" with your watch still ticking, and the desktop app
  hides to the system tray instead of quitting.
- Chat shows who is typing, with their photo and animated dots, in room
  chat and private chat.
- Permission first: auto-tracking and sharing your activity with rooms
  stay off until you allow them. The app explains exactly what is
  collected or shown, and the server enforces the choice — without
  permission, tracker entries are not saved and other members only see
  that you are online. Timer sounds can be switched off too.
- Tidier settings, grouped into Appearance, Privacy and Account with
  proper toggle switches.
- You can set your own background picture; the whole app turns into
  translucent glass over it. The picture stays on your device.

## 1.2.1 — 2026-12-19

- Let each user choose screen-share quality, from 480p/15 FPS to
  1080p/60 FPS. The choice is remembered and can change during a share.

## 1.2.0 — 2026-12-19

- Add low-impact screen sharing in room and private calls, with user-selectable
  480p/15, 720p/15, 720p/30, 1080p/30 and 1080p/60 quality, plus lighter glass/GPU rendering.
- Add desktop auto-update from GitHub releases, with a manual
  **Check for updates** menu item. Updates download in the background and
  install on restart or when the app quits.

## 1.1.3 — 2026-12-19

- Trim unused mockups and screenshots, compress the README images, lazy-load
  secondary pages, drop an unused font, cache built assets properly and
  lighten the glass blur so the app stays easy on low-end laptops.

## 1.1.2 — 2026-12-19

- Refresh the interface with translucent glass surfaces, softer controls
  and cleaner system typography in light and dark mode.

## 1.1.1 — 2026-12-19

- Give the Windows installer and portable app separate filenames so both are
  included in desktop releases.

## 1.1.0 — 2026-12-19

- Private and public study rooms with membership, roles and invite links.
- Room chat, shared room Pomodoro timer and room voice calls.
- Email verification, password recovery, session management, data export and
  account deletion.
- Per-user timezone, blocking, reporting and admin report review.
- Privacy and Terms pages.
- Desktop app for Windows, macOS and Linux.
- Safer tracker packaging, extension icons and deployment/backup docs.

## 1.0.0

- Focus timer, tasks, study rooms, chat, voice calls, Compare board, learning
  log, public stats, Windows PC tracker and browser extension.
