# Wthme download website

This folder contains the public download page for Wthme — the dark dusk
design with live presence chips, hand-drawn doodles and smooth animations.
It is plain HTML, CSS and JavaScript, with no build step and no analytics.

- `index.html` — page markup
- `styles.css` / `script.js` — main design, OS detection, platform
  selector and GitHub latest-release link updating
- `live-presence.css` / `live-presence.js` — hero presence chips
  (live timer, typing indicator) and doodle animations

## Hosting

The site is live at <https://wthme.vercel.app/>, deployed by Vercel from
this `website/` folder on the `main` branch. Pushing changes here to
`main` publishes them automatically. It can also be served by any static
host pointed at this folder; no server code or build command is needed.

## Downloads

The page links to one normal build per platform (Windows setup, macOS
universal, Linux AppImage). Its script checks the latest GitHub release
and updates the version, file sizes and download URLs if a newer release
is available; if GitHub cannot be reached, the links already in
`index.html` remain in place.

Future desktop releases should keep the current asset naming pattern, for
example `Wthme-<version>-win-x64-setup.exe`, so the page can find them.
