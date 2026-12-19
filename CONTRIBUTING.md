# Contributing

Thanks for helping improve Wthme.

## Local setup

```bash
npm install
npm run dev
```

The web app runs on Vite during development and the API/WebSocket server runs
beside it. Production uses one Node process:

```bash
npm run build
npm start
```

## Before opening a pull request

Run the checks that match your change:

```bash
npm run lint
npm run check
npm test
npm run build
npm run test:e2e
```

For room, chat, call or account changes, test with two users. For tracker
changes, check the privacy notes in `pc-tracker/README.md` and
`tracker-extension/README.md` before adding any new data collection.

Keep commits focused and explain the user-visible change in the pull request.
Do not commit `.env`, databases, tracker tokens, local tracker config or build
output.
