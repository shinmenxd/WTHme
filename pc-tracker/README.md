# Wthme PC tracker

This small Windows helper notes which app or browser tab is in front of you.
It adds that time to your Wthme Learning log.

It reads only the title of the active window. It does not read files, keys,
or page content. It does not record the screen.

## Start it

1. Open Wthme and go to **Learning**.
2. Turn on your public link or click **Get my tracker token**.
3. Click **Copy token**.
4. Double-click `start-tracker.cmd` in this folder.
5. Paste the token when it asks. Press Enter.
6. Keep the window open while you study. Close it or press Ctrl+C to stop.

The tracker saves the server address and token in `pc-tracker/config.json`.
That file is ignored by git.

## What it sees

- The app in front of you (for example VS Code, Word, File Explorer).
- The browser tab in front of you (Chrome, Edge, Firefox, Brave, Opera).
- Time is paused after 2 minutes without keyboard or mouse input.
- Wthme itself is skipped.

It cannot see background apps or hidden tabs. Only the active window counts.

## Delete time

Open **Learning** on Wthme. Each auto entry has a delete button.
Use **Remove all auto entries** to clear every auto-tracked entry at once.
You can also edit any entry.
