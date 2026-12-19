# Browser extension release notes

Build the upload zip:

```bash
npm run package:extension
```

The zip is written to `release/wthme-tracker-extension-<version>.zip`.

## Store listing draft

**Name:** Wthme Tracker

**Short description:** Add the websites you study on to your Wthme learning log.

**Long description:**

Wthme Tracker counts time on the active website in your focused browser tab and
sends it to your own Wthme learning log. By default it sends only the website
domain, such as `youtube.com`. It does not send full URLs, paths, query strings,
page content, form data or passwords. Page titles are optional and off by
default.

You need a Wthme account and a tracker token from the Learning page. The token
can only add activity to your account. You can rotate or revoke it at any time,
and automatic entries can be deleted from Wthme.

## Permission reasons

- `tabs`: read the active tab domain and optional title.
- `storage`: save the Wthme address, tracker token, title preference and offline
  queue.
- `alarms`: send queued activity regularly.
- `idle`: pause counting when the computer is idle or locked.
- Host access for `http://*/*` and `https://*/*`: identify the active website
  domain and send activity to the Wthme server address chosen by the user.

## Privacy answers

- Data collected: website domain, optional page title if the user enables it,
  active time and the tracker token needed to send it to the user's Wthme
  server.
- Data is not sold.
- Data is not used for advertising.
- Page content, form data, passwords, full URLs and query strings are not
  collected.
- The user can revoke the token and delete automatic entries in Wthme.

Before submitting, add screenshots from the popup and Learning page, a support
email, and the public Privacy Policy URL from the deployed Wthme site
(`/privacy`).
