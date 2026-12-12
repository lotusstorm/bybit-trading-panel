const MAX_QUEUE_SIZE = 20
const MAX_TEXT_LENGTH = 4_000
const REQUEST_TIMEOUT_MS = 5_000

const pendingMessages: string[] = []
let activeFlush: Promise<void> | null = null

const readTelegramConfig = () => {
  const token = (process.env.TELEGRAM_BOT_TOKEN || process.env.GUARD_TELEGRAM_TOKEN || '').trim()
  const chatId = (process.env.TELEGRAM_CHAT_ID || process.env.GUARD_TELEGRAM_CHAT || '').trim()
  return token && chatId ? { token, chatId } : null
}

export const isTelegramNotifyConfigured = (): boolean => Boolean(readTelegramConfig())

const flushQueue = (): Promise<void> => {
  if (activeFlush) return activeFlush
  activeFlush = (async () => {
    try {
      while (pendingMessages.length > 0) {
        const cfg = readTelegramConfig()
        if (!cfg) {
          pendingMessages.length = 0
          return
        }
        const batch = pendingMessages.splice(0, pendingMessages.length).join('\n').slice(0, MAX_TEXT_LENGTH)
        try {
          const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: cfg.chatId, text: batch }),
          })
          if (!res.ok) {
            console.warn(`[telegram] Notification delivery failed (HTTP ${res.status})`)
          }
        } catch {
          console.warn('[telegram] Notification delivery failed')
        }
      }
    } finally {
      activeFlush = null
    }
  })()
  return activeFlush
}

/**
 * Fire-and-forget Telegram alert for 24/7 trigger executions and failures.
 * Never throws, never blocks order execution, and batches burst messages.
 */
export const notifyTelegram = (message: string): Promise<void> => {
  const text = message.trim()
  if (!text || !readTelegramConfig()) return Promise.resolve()
  if (pendingMessages.length < MAX_QUEUE_SIZE) {
    pendingMessages.push(text)
  }
  return flushQueue()
}
