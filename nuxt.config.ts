import tailwindcss from "@tailwindcss/vite";

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  devtools: { enabled: true },

  modules: [
    '@pinia/nuxt',
    'nuxt-lucide-icons',
    '@nuxt/eslint',
    '@nuxt/image',
    '@vueuse/nuxt'
  ],

  css: ['~/assets/css/main.css'],

  vite: {
    plugins: [
      // @ts-expect-error vite plugin mismatch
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
      title: 'Bybit Trading Panel'
    },
    // Required for Chrome Extensions to avoid _nuxt/ prefix issues
    buildAssetsDir: 'assets'
  },

  runtimeConfig: {
    // Private keys (server-only)
    bybitApiKey: process.env.BYBIT_API_KEY,
    bybitApiSecret: process.env.BYBIT_API_SECRET,
    bybitTestnet: process.env.BYBIT_TESTNET === 'true',
    jwtSecret: process.env.JWT_SECRET,
    masterPassword: process.env.MASTER_PASSWORD,
    // Public keys (client & server)
    public: {
      apiBase: process.env.API_BASE || ''
    }
  },

  // CORS for remote API calls if needed when running as a server
  routeRules: {
    '/api/**': { cors: true }
  },

  experimental: {
    payloadExtraction: false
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
            const fs = require('node:fs')
            const path = require('node:path')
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
