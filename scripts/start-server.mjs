import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(scriptDir, '..')
const serverEntry = path.join(projectRoot, '.output-server', 'server', 'index.mjs')

if (!existsSync(serverEntry)) {
  console.error('[server:start] Missing production Bun server build. Run `bun run build:server` first.')
  process.exit(1)
}

const setIfMissing = (key, value) => {
  if (process.env[key] === undefined && value !== undefined) {
    process.env[key] = value
  }
}

// Bridge existing .env names to Nuxt Nitro runtimeConfig env overrides so secrets stay out of build artifacts.
const exchangeProvider = (process.env.EXCHANGE_PROVIDER || 'bybit').trim().toLowerCase()
const testnetFlag = process.env.EXCHANGE_TESTNET === 'true' || process.env.BYBIT_TESTNET === 'true' ? 'true' : 'false'

setIfMissing('HOST', '127.0.0.1')
setIfMissing('PORT', '3000')
setIfMissing('NUXT_EXCHANGE_PROVIDER', exchangeProvider)
setIfMissing('NUXT_BYBIT_API_KEY', process.env.BYBIT_API_KEY ?? '')
setIfMissing('NUXT_BYBIT_API_SECRET', process.env.BYBIT_API_SECRET ?? '')
setIfMissing('NUXT_BYBIT_TESTNET', testnetFlag)
setIfMissing('NUXT_JWT_SECRET', process.env.JWT_SECRET ?? '')
setIfMissing('NUXT_MASTER_PASSWORD', process.env.MASTER_PASSWORD ?? '')
setIfMissing('NUXT_CORS_ORIGINS', process.env.CORS_ORIGINS ?? '')
// Keep public.apiBase empty on the standalone web server so browser tabs use same-origin relative /api/* on any host/port.
setIfMissing('NUXT_PUBLIC_API_BASE', '')
setIfMissing('NUXT_PUBLIC_EXCHANGE', exchangeProvider)
setIfMissing('NUXT_PUBLIC_EXCHANGE_NAME', process.env.EXCHANGE_NAME ?? '')
setIfMissing('NUXT_PUBLIC_EXCHANGE_TESTNET', testnetFlag)

await import(pathToFileURL(serverEntry).href)
