import { useLocalStorage } from '@vueuse/core'

let sharedAudioCtx: AudioContext | null = null

const getAudioContext = (): AudioContext | null => {
  if (!import.meta.client) return null
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') return sharedAudioCtx
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return null
  sharedAudioCtx = new AudioCtx()
  return sharedAudioCtx
}

export const useTradeAlerts = () => {
  const soundEnabled = useLocalStorage<boolean>('trading_alerts_sound_enabled', true)

  const playTone = async (tone: 'success' | 'error' = 'success') => {
    if (!import.meta.client || !soundEnabled.value) return
    try {
      const ctx = getAudioContext()
      if (!ctx) return
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined)
      }
      if (ctx.state !== 'running') return
      const now = ctx.currentTime

      const freqs = tone === 'success' ? [587.33, 880] : [330, 220]
      freqs.forEach((freq, index) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, now + index * 0.09)
        gain.gain.setValueAtTime(0.001, now + index * 0.09)
        gain.gain.exponentialRampToValueAtTime(0.08, now + index * 0.09 + 0.015)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.09 + 0.16)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.onended = () => {
          osc.disconnect()
          gain.disconnect()
        }
        osc.start(now + index * 0.09)
        osc.stop(now + index * 0.09 + 0.18)
      })
    } catch {
      // Ignore autoplay restriction errors before user gesture
    }
  }

  const sendSystemNotification = async (title: string, body: string) => {
    if (!import.meta.client) return
    try {
      const chromeApi = (globalThis as unknown as {
        chrome?: {
          runtime?: { getURL?: (path: string) => string }
          notifications?: {
            create: (opts: { type: string; iconUrl: string; title: string; message: string }) => Promise<string> | undefined
          }
        }
      }).chrome

      if (chromeApi?.notifications?.create) {
        const iconUrl = chromeApi.runtime?.getURL?.('icons/icon-128.png') ?? 'icons/icon-128.png'
        await chromeApi.notifications.create({
          type: 'basic',
          iconUrl,
          title,
          message: body,
        })
        return
      }

      if ('Notification' in window) {
        if (Notification.permission === 'granted') {
          new Notification(title, { body })
        } else if (Notification.permission === 'default') {
          const perm = await Notification.requestPermission()
          if (perm === 'granted') new Notification(title, { body })
        }
      }
    } catch {
      // Ignore notification permission errors
    }
  }

  const notifyTradeEvent = (title: string, body: string, tone: 'success' | 'error' = 'success') => {
    void playTone(tone)
    void sendSystemNotification(title, body)
  }

  const toggleSound = () => {
    soundEnabled.value = !soundEnabled.value
    if (soundEnabled.value) void playTone('success')
  }

  return {
    soundEnabled,
    toggleSound,
    playTone,
    notifyTradeEvent,
  }
}
