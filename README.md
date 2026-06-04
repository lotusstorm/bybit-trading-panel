# Bybit Trading Panel

Nuxt-based Bybit trading panel that can run as a local web app or as a Chrome side panel extension.

## Setup

Make sure to install dependencies:

```bash
# npm
npm install

# pnpm
pnpm install

# yarn
yarn install

# bun
bun install
```

Copy the env example and fill local secrets:

```bash
cp .env.example .env
```

## AI Advisor

By default the AI routes use local Ollama. To use OpenAI API instead, set these server-only values in `.env`:

```env
AI_PROVIDER=openai
OPENAI_API_KEY=sk-your-key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

The key is read only by Nuxt server routes and is not exposed to the browser or Chrome extension bundle. You can also point `OPENAI_BASE_URL` at an OpenAI-compatible gateway if needed.

## Development Server

Start the development server on `http://localhost:3000`:

```bash
# npm
npm run dev

# pnpm
pnpm dev

# yarn
yarn dev

# bun
bun run dev
```

## Chrome Extension Build

Set an absolute API URL before building the extension:

```env
API_BASE=http://localhost:3000
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,chrome-extension://your-extension-id
```

Build the unpacked extension:

```bash
pnpm run build:extension
```

Load `.output/public` in Chrome via `chrome://extensions` with Developer mode enabled.
After Chrome assigns the extension ID, replace `chrome-extension://your-extension-id` in `.env`, restart `pnpm dev`, and rebuild the extension.

Create a zip archive for distribution:

```bash
pnpm run package:extension
```

The archive is written to `.output/bybit-trading-panel-extension.zip`.

## Production

Build the application for production:

```bash
# npm
npm run build

# pnpm
pnpm build

# yarn
yarn build

# bun
bun run build
```

Locally preview production build:

```bash
# npm
npm run preview

# pnpm
pnpm preview

# yarn
yarn preview

# bun
bun run preview
```

Check out the [deployment documentation](https://nuxt.com/docs/getting-started/deployment) for more information.
