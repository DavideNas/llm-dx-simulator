// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  ssr: false,
  modules: [
    '@nuxt/devtools', 
    '@nuxtjs/tailwindcss'
    // '@pinia/nuxt' // Unlock only when a shared store is needed for the simulator and the playground
  ],
  app: {
    baseURL: process.env.NUXT_APP_BASE_URL || '/'
  },
  devtools: { enabled: true }
})
