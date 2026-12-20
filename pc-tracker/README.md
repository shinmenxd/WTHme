# Wthme PC tracker

This small Windows helper notes which app, game, or browser window is in front
of you. It adds that time to your Wthme Learning log.

## Privacy

- It sends only the mapped app/game name (for example `GTA 5`, `VS Code`,
  `Google Chrome`) and a category. Games are classified as **game** (shown as
  "Gaming" in Wthme): active time on GTA 5 becomes `GTA 5 — Gaming — 5h`.
- Window titles are **not** collected by default. To include titles as topics,
  start with `-CollectTitles` or add `"collectTitles": true` to `config.json`.
- It never reads files, keystrokes, passwords, screenshots, page content,
  camera, or microphone.
- Wthme pages, the Start menu, and the lock screen are skipped.
- Time stops after 2 minutes without keyboard or mouse use (idle pause). A
  mapped game in front is the exception: gamepads do not reset the Windows
  idle timer, so game time keeps counting while the game is in front.
- Sleep/hibernate gaps are never counted; after wake the gap is ignored.

## Start it

1. Open Wthme and go to **Learning**.
2. Click **Allow auto-tracking** when Wthme asks (on the Learning page or in
   profile settings). The tracker token is only given after you allow
   auto-tracking; turning on your public link alone does not give a token.
3. In the **Track time by itself** card, click **Copy token**. The token is
   shown once; the server keeps only a hash.
4. Double-click `start-tracker-gui.cmd` for the setup window, or
   `start-tracker.cmd` for the plain console version.
5. Paste the Wthme address and token, save, then start tracking.
6. Keep the tracker window open while you study. Close it or press Ctrl+C to
   stop.

If you later turn auto-tracking off in Wthme, recording stops: the tracker
prints a warning and time while it is off is dropped, not saved or queued.
Turn auto-tracking back on to record again.

The tracker saves the server address in `pc-tracker/config.json` (ignored by
git). The token is stored as `tokenProtected`, encrypted with Windows DPAPI for
your Windows user. Older plain-token config files are rewritten in protected
form the next time the tracker starts. For a deployed site, enter the site
address (for example `https://wthme.example.com`) in the setup window.

## Pause and private apps

- **Pause tracking:** create a file named `pause.flag` in this folder (or pass
  `-PauseFile <path>`). Delete it to resume. Anything you do while paused is not
  recorded.
- **Exclude private apps:** list process names (one per line, with or
  without `.exe`) in `exclude.txt`
  in this folder, for example:
  ```
  # private apps
  discord
  whatsapp
  ```
  Or pass `-ExcludedApps "discord,whatsapp"`, or add `"excludeApps": ["discord"]`
  to `config.json`. Excluded apps are never recorded.
- Other flags: `-FlushSeconds 30`, `-PollSeconds 2`, `-IdleSeconds 120`,
  `-RunSeconds 0`, `-NoPrompt`.

## Offline queue and duplicates

- If Wthme cannot be reached, unsent time is saved in `queue.json` and retried
  every flush.
- Every entry has a stable idempotency key (`id`). Retries reuse the same id,
  so the server never saves the same session twice.
- Browser-extension website time has priority. If you use the PC tracker and
  the browser helper together, overlapping PC-tracker browser time is trimmed
  by the server.
- Sessions are accepted only from the last 24 hours, capped at 6 hours each.

## Classification

- **Apps/tools:** VS Code, Word, Excel, browsers, Notepad, Figma, Blender,
  IntelliJ, PyCharm, and more. Unknown apps use their process name.
- **Games (`game` kind):** GTA 5 (`GTA5.exe`, `PlayGTAV.exe`), Minecraft,
  Counter-Strike 2, Valorant, Fortnite, Elden Ring, Dota 2, League of Legends,
  Overwatch, The Witcher 3, Cyberpunk 2077, Stardew Valley, Roblox, Rocket
  League, FIFA/EA FC, Forza Horizon 5, Skyrim, Skyrim/FromSoftware titles,
  Genshin Impact, Apex Legends, PUBG, and others. Edit `$GameMap` in
  `tracker.ps1` to add more.
- **Browsers:** with titles off, Chrome time is logged as `Google Chrome`
  (Browsing) and overlapping website time from the extension wins. With
  `-CollectTitles`, the page title becomes the topic and the kind is `website`.

## Delete or fix time

Open **Learning** on Wthme. Each auto entry has a delete button. Use **Remove
all auto entries** to clear every auto-tracked entry at once. You can edit an
entry's type, name, and topic, but recorded time and day cannot be changed;
delete the entry and add it again to fix a time.

## Package for other Windows PCs

From the repository root:

```bash
npm run package:tracker
```

That writes a clean zip to `release/` without local config, queues or pause
files. `start-tracker-gui.cmd` opens the setup window;
`start-tracker.cmd` runs the console tracker. Windows PowerShell 5.1 is built
into Windows 10/11.

`installer.iss` is an Inno Setup script for a normal Windows installer. Build
it with Inno Setup 6. The installer is unsigned unless the maintainer signs it
with a code-signing certificate, so Windows may show a SmartScreen warning for
unsigned builds.

## Test without Windows APIs

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File pc-tracker/tracker.ps1 `
  -SimulateFile events.json -DryRun -ConfigPath no-config.json
```

`events.json` is a JSON array such as
`[{ "at": 0, "process": "GTA5" }, { "at": 2, "process": "GTA5" }]`.
The output is JSON with the entries that would be sent. `npm test` runs these
simulations (skipped on non-Windows systems).
