# Data retention

Wthme stores its data in one SQLite database. In desktop/local mode that
database lives on the user's own computer; on a hosted server it lives in
the server's data directory. There is no separate analytics database.

## What is kept while an account exists

- Account details: username, display name, email (if given), timezone,
  avatar, and a scrypt password hash. Passwords are never stored in plain
  text.
- Study data the user creates: tasks, focus sessions, learning-log
  entries, and auto-tracked activity entries (only when the user turns
  tracking on; it is off by default).
- Messages: direct messages and room messages, kept until the account or
  room is deleted so chat history can be read back.
- Room memberships, friendships, blocks, and moderation records (bans,
  reports, moderation log) needed to keep rooms safe.

## Short-lived data that is cleaned up automatically

A cleanup runs at server start and then every six hours. It removes:

- expired login sessions,
- expired email-verification and password-reset tokens,
- expired public share links (a share link works for 180 days from when
  it is made, and only a hash of it is stored),
- expired room invites.

Tracker tokens and share links are stored only as hashes. Resetting a
password, suspending an account, or turning a link off revokes them.

## Export

A signed-in user can download a full export of their data (profile,
tasks, focus sessions, learning entries, tracker events, messages they
sent and received, room memberships, reports they filed, and blocked
users) from the app after confirming their current password. The export
is generated on request and is not stored on the server.

## Account deletion

Deleting an account (current password required) deletes the user row and,
through database cascades, their sessions, tasks, focus sessions,
learning entries, tracker events, messages, friendships, blocks, and
room memberships. Rooms they owned are handed to the earliest remaining
active member (moderators first); if nobody is left, the room and its
messages are deleted. Messages other people received from the deleted
account are removed with it.

## Backups

`npm run backup` writes a checked copy of the database to
`$DATA_DIR/backups`. Backups contain everything above, so treat them
like the live database: keep them private, and delete old backups on
whatever schedule the host chooses — Wthme does not prune them itself.
Restoring a backup brings back the data as it was at backup time,
including accounts deleted since, so a restore should be followed by
re-checking any deletions that happened in between.
