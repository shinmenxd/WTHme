# Security

Please do not open a public issue for a security problem.

Report it privately to the repository owner through GitHub. Include the page or
API route, what happened, and the smallest steps needed to reproduce it. Do not
include real passwords, tracker tokens, session cookies or another student's
private data.

## Supported version

Security fixes are made on the latest `main` branch. Older desktop builds and
tracker zips should be replaced with the newest release.

## Deployment notes

- Run production behind HTTPS and set `COOKIE_SECURE=1`.
- Keep `.env`, database backups and tracker tokens out of git.
- Set a mail provider before inviting users who may need password recovery.
- Configure TURN for reliable voice calls on strict networks.
- Back up the SQLite database off the server and test a restore before launch.
