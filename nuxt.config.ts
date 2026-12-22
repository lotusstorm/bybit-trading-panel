import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from "@tailwindcss/vite";

const isBunServerBuild = process.env.NITRO_PRESET === 'bun';

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  devtools: { enabled: false },

  modules: [
    '@pinia/nuxt',
    'nuxt-lucide-icons',
    '@nuxt/eslint'
  ],

  css: ['~/assets/css/main.css'],

  vite: {
    plugins: [
      tailwindcss()
    ]
  },

  compatibilityDate: '2024-04-03',
  ssr: false,

  router: {
    options: {
      hashMode: true
    }
  },

  app: {
    head: {
      htmlAttrs: {
        lang: 'ru'
      },
      title: 'Bybit Trading Panel',
      meta: [
        { name: 'color-scheme', content: 'dark' }
      ]
    },
    // Required for Chrome Extensions to avoid _nuxt/ prefix issues
    buildAssetsDir: 'assets'
  },

  runtimeConfig: {
    // Active exchange adapter id ('bybit', or any registered adapter such as 'binance', 'coinbase')
    exchangeProvider: isBunServerBuild ? 'bybit' : (process.env.EXCHANGE_PROVIDER || 'bybit').trim().toLowerCase(),
    // Never bake secrets into production Bun server bundle; start:server bridges .env -> NUXT_* at runtime
    bybitApiKey: isBunServerBuild ? '' : process.env.BYBIT_API_KEY,
    bybitApiSecret: isBunServerBuild ? '' : process.env.BYBIT_API_SECRET,
    bybitTestnet: isBunServerBuild ? false : (process.env.EXCHANGE_TESTNET === 'true' || process.env.BYBIT_TESTNET === 'true'),
    jwtSecret: isBunServerBuild ? '' : process.env.JWT_SECRET,
    masterPassword: isBunServerBuild ? '' : process.env.MASTER_PASSWORD,
    corsOrigins: isBunServerBuild ? '' : (process.env.CORS_ORIGINS || ''),
    // Public keys (client & server)
    public: {
      apiBase: isBunServerBuild ? '' : (process.env.API_BASE || ''),
      exchange: isBunServerBuild ? 'bybit' : (process.env.EXCHANGE_PROVIDER || 'bybit').trim().toLowerCase(),
      exchangeName: isBunServerBuild ? '' : (process.env.EXCHANGE_NAME || ''),
      exchangeTestnet: isBunServerBuild ? false : (process.env.EXCHANGE_TESTNET === 'true' || process.env.BYBIT_TESTNET === 'true')
    }
  },

  experimental: {
    payloadExtraction: false,
    // Chrome MV3 extension CSP blocks inline <script type="importmap">
    entryImportMap: false
  },

  nitro: {
    ...(isBunServerBuild ? { output: { dir: '.output-server' } } : {}),
    prerender: {
      failOnError: false
    }
  },

  hooks: {
    'nitro:init': (nitro) => {
      if (isBunServerBuild) return
      nitro.hooks.hook('prerender:generate', (route) => {
        if (!route.fileName?.endsWith('.html') || !route.contents) return

        let i = 0
        route.contents = route.contents.replace(/<script>([\s\S]+?)<\/script>/g, (match, content) => {
          // Skip scripts that are already external
          if (match.includes('src=')) return match

          const filename = `assets/inline-script-${i++}.js`
          // Note: This assumes we are running nuxi generate which outputs to .output/public
          // During development this might not be needed or could behave differently
          try {
            const publicDir = path.join(process.cwd(), '.output/public')
            const filePath = path.join(publicDir, filename)
            const dir = path.dirname(filePath)

            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
            fs.writeFileSync(filePath, content)
            return `<script src="/${filename}"></script>`
          } catch (e) {
            console.warn('[Extension Hook] Failed to extract inline script:', e)
            return match
          }
        })
      })
    }
  }
})
