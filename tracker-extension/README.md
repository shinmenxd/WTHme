# Wthme Tracker (browser helper)

Wthme cannot see your other browser tabs by itself. This small helper for Chrome
or Edge counts how long you stay on each website in your active tab, and sends
that time to your Wthme learning log. It does not read page content, form data,
or passwords.

## Privacy

- **Only the domain is sent by default** (for example `youtube.com`). URLs,
  paths, query strings, fragments, and login details are never stored or sent.
- **Page titles are optional.** Turn on "Include page titles" in the popup only
  if you want titles as topics. It is off by default.
- Time counts only when the browser window is focused, the tab is active, and
  you are not idle.
- Wthme's own site is skipped. Only `http` and `https` pages count.

## Load it in Chrome or Edge

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this `tracker-extension` folder.
4. Open Wthme, go to **Learning**, and click **Allow auto-tracking** when
   Wthme asks. The tracker token is only given after you allow
   auto-tracking; turning on your public link alone does not give a token.
5. In the card **Track time by itself**, click **Copy token** (the token is
   shown once) and click **New token** if you lost it.
6. Click the Wthme Tracker icon in your browser toolbar, paste the token, and
   click **Save**. Keep the address as `http://127.0.0.1:8787` for local use, or
   set your deployed site address (for example `https://wthme.example.com`).

## How it works

- Every 30 seconds the helper sends the time you spent on the active website to
  `POST /api/tracker/activity`.
- Each website becomes an entry in your learning log with type **Website**, the
  site domain, the topic (domain by default, or page title if enabled), and an
  **Auto** tag.
- Active-tab changes, losing window focus, and idle/locked state pause or split
  the time correctly.
- If the server is off or offline, pending time is saved in browser storage and
  retried later with the same entry ids, so nothing is lost and nothing is
  counted twice.
- When the PC tracker and this extension run together, extension website time
  has priority; the server trims overlapping PC-tracker browser time.
- If you turn auto-tracking off in Wthme, recording stops: the helper shows
  that in its popup status and time while it is off is dropped, not saved.
  Turn auto-tracking back on to record again.
- The token only allows adding website entries to your log. You can make a new
  token or turn it off on the Learning page at any time; the old one stops
  working immediately.

## Package for other Chrome/Edge users

From the repository root:

```bash
npm run package:extension
```

That writes the store-ready zip to `release/`. For public distribution,
publish it to the Chrome Web Store and/or Microsoft Edge Add-ons (each needs a
developer account). Listing text, permission reasons and privacy answers are
in `docs/EXTENSION-STORE.md`. Update `"version"` in `manifest.json` for each
release.

## Automated tests

`npm test` loads `background.js` in a sandbox with mocked `chrome` APIs and
checks domain extraction, sensitive URL removal, active-tab changes, idle and
unfocused pauses, offline retry with the same id, and duplicate prevention.
