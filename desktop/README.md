# Wthme desktop app

The desktop app is an Electron shell around the same Wthme web app and Node
server. It is not a separate implementation.

## Local mode

Local mode is the default. The app:

1. picks a free `127.0.0.1` port;
2. starts `server/index.js` with Electron's Node runtime;
3. stores SQLite data in the operating system's Wthme user-data folder;
4. opens the local Wthme address in a desktop window.

This runs the whole program on one computer without installing Node.js.

## Hosted mode

Use **Wthme -> Server settings** to connect the desktop window to a shared
hosted Wthme server. Hosted mode is the right choice when friends in different
places need the same rooms, chat and calls. Local mode data is kept when you
switch modes.

## Build

```bash
npm install
npm run desktop:dist
```

Targets:

- Windows: NSIS installer and portable `.exe` (x64)
- macOS: `.dmg` and `.zip` (Intel and Apple Silicon)
- Linux: `.AppImage` and `.deb` (x64)

The GitHub Actions desktop workflow builds all three systems and attaches the
files to a GitHub release when a `v*` tag is pushed.

## Signing

No signing certificate is included in the repository. Unsigned Windows builds
may show SmartScreen warnings and unsigned macOS builds may be blocked by
Gatekeeper until the maintainer adds code signing and notarization secrets.
Do not claim a build is signed unless the release workflow actually signed it.

## Tracker helpers

Packaged builds include the Windows PC tracker and browser extension under the
app resources `trackers/` folder. Use **Wthme -> Open tracker helpers** to find
them. The desktop app itself does not collect other apps, keystrokes,
screenshots or files.
