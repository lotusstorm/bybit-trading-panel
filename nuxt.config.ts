import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from "@tailwindcss/vite";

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
    exchangeProvider: (process.env.EXCHANGE_PROVIDER || 'bybit').trim().toLowerCase(),
    // Private keys (server-only)
    bybitApiKey: process.env.BYBIT_API_KEY,
    bybitApiSecret: process.env.BYBIT_API_SECRET,
    bybitTestnet: process.env.EXCHANGE_TESTNET === 'true' || process.env.BYBIT_TESTNET === 'true',
    jwtSecret: process.env.JWT_SECRET,
    masterPassword: process.env.MASTER_PASSWORD,
    corsOrigins: process.env.CORS_ORIGINS || '',
    // Public keys (client & server)
    public: {
      apiBase: process.env.API_BASE || '',
      exchange: (process.env.EXCHANGE_PROVIDER || 'bybit').trim().toLowerCase(),
      exchangeName: process.env.EXCHANGE_NAME || '',
      exchangeTestnet: process.env.EXCHANGE_TESTNET === 'true' || process.env.BYBIT_TESTNET === 'true',
      bybitTestnet: process.env.EXCHANGE_TESTNET === 'true' || process.env.BYBIT_TESTNET === 'true'
    }
  },

  experimental: {
    payloadExtraction: false,
    // Chrome MV3 extension CSP blocks inline <script type="importmap">
    entryImportMap: false
  },

  nitro: {
    prerender: {
      failOnError: false
    }
  },

  hooks: {
    'nitro:init': (nitro) => {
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
