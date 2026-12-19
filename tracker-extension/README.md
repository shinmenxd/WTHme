# Wthme Tracker (browser helper)

Wthme cannot see your other browser tabs by itself. This small helper for Chrome or Edge counts how long you stay on each website in your active tab, and sends that time to your Wthme learning log. It does not read page content. It only sends the site name, the page title, and the time.

## Load it in Chrome or Edge

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this `tracker-extension` folder.
4. Open Wthme, go to **Learning**, and find the card **Track websites by itself**.
5. Copy the tracker token.
6. Click the Wthme Tracker icon in your browser toolbar, paste the token, and click **Save**. Keep the address as `http://127.0.0.1:8787` for local use.

## How it works

- Every 30 seconds the helper sends the time you spent on the active website to `POST /api/tracker/activity`.
- Each website becomes an entry in your learning log with type **Website**, the site name, the page title as the topic, and an **Auto** tag.
- Wthme pages are skipped. Only `http` and `https` pages are counted.
- The popup shows the last send status. If the server is off, the helper keeps the time and tries again.
- The token only allows adding website entries to your log. You can make a new token on the Learning page at any time; the old one stops working.
