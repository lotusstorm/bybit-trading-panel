import tailwindcss from "@tailwindcss/vite";

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  devtools: { enabled: true },

  modules: [
    '@pinia/nuxt',
    'nuxt-lucide-icons',
    '@nuxt/eslint',
    '@nuxt/image'
  ],

  css: ['~/assets/css/main.css'],

  vite: {
    plugins: [
      // @ts-expect-error vite plugin mismatch
      tailwindcss()
    ]
  },

  compatibilityDate: '2024-04-03',

  nitro: {
    preset: 'static'
  },

  ssr: false,

  app: {
    head: {
      title: 'Bybit Trading Panel'
    }
  }
})
