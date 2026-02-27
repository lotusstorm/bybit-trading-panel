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

  runtimeConfig: {
    // Private keys (server-only)
    bybitApiKey: process.env.BYBIT_API_KEY,
    bybitApiSecret: process.env.BYBIT_API_SECRET,
    bybitTestnet: process.env.BYBIT_TESTNET === 'true',
    jwtSecret: process.env.JWT_SECRET || 'super-secret-master-key-change-it',
    masterPassword: process.env.MASTER_PASSWORD || 'trading-panel-admin-2026',
    // Public keys (client & server)
    public: {
      // Add any public config here if needed
    }
  },

  app: {
    head: {
      title: 'Bybit Trading Panel'
    }
  }
})
