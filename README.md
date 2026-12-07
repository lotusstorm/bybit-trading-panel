# Bybit Trading Panel

Nuxt 4 + Bun Bybit spot trading panel (Price Ladder + Trading Statistics + 24/7 Server Auto/Trailing Triggers) running as a local web app or Chrome Side Panel extension.

## Setup

Install dependencies with [Bun](https://bun.sh):

```bash
bun install
```

Copy the env example and fill local secrets:

```bash
cp .env.example .env
```

## Development Server

Start the development server on `http://localhost:3000`:

```bash
bun run dev
```

## Checks & Tests

```bash
bun run lint
bun run typecheck
bun run test:logic
```

## Chrome Extension Build

Set an absolute API URL before building the extension:

```env
API_BASE=http://localhost:3000
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,chrome-extension://your-extension-id
```

Build the unpacked extension:

```bash
bun run build:extension
```

Load `.output/public` in Chrome via `chrome://extensions` with Developer mode enabled.
After Chrome assigns the extension ID, replace `chrome-extension://your-extension-id` in `.env`, restart `bun run dev`, and rebuild the extension.

Create a zip archive for distribution:

```bash
bun run package:extension
```

The archive is written to `.output/bybit-trading-panel-extension.zip`.

## Production

Build and preview:

```bash
bun run build
bun run preview
```
