import { onBeforeUnmount } from 'vue'

const SWIPE_BLOCKED_SELECTOR = 'input, textarea, select, .buy-block-grip, .buy-block-drawer, .quick-buy-bar, .ladder-merge-bar, .ladder-order-chip, .ladder-auto-badge, .ladder-trigger-group-popover, .ladder-layers-popover, .ladder-axis-zoom-zone'
const SWIPE_WHEEL_THRESHOLD_PX = 55
const SWIPE_TOUCH_THRESHOLD_PX = 55
const SWIPE_COOLDOWN_MS = 500

export const usePairSwipe = ({
  getPinnedPairs,
  getActivePair,
  setActivePair,
}: {
  getPinnedPairs: () => string[]
  getActivePair: () => string
  setActivePair: (pair: string) => void
}) => {
  let swipeAccumX = 0
  let swipeResetTimer: ReturnType<typeof setTimeout> | undefined
  let lastSwipeSwitchAt = 0
  let touchStartState: { x: number; y: number; at: number } | null = null

  const switchPinnedPair = (direction: 1 | -1) => {
    const pinned = getPinnedPairs()
    if (pinned.length < 2) return
    const currentPair = getActivePair()
    const currentIdx = pinned.indexOf(currentPair)
    const nextIdx = currentIdx === -1
      ? (direction > 0 ? 0 : pinned.length - 1)
      : (currentIdx + direction + pinned.length) % pinned.length
    const nextPair = pinned[nextIdx]
    if (nextPair && nextPair !== currentPair) {
      setActivePair(nextPair)
    }
  }

  const isBlockedTarget = (target: EventTarget | null): boolean => {
    return target instanceof Element && Boolean(target.closest(SWIPE_BLOCKED_SELECTOR))
  }

  const onStageWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || getPinnedPairs().length < 2) return
    if (isBlockedTarget(event.target)) return

    const pixelDeltaX = event.deltaMode === 1
      ? event.deltaX * 24
      : event.deltaMode === 2
        ? event.deltaX * 320
        : event.deltaX
    const pixelDeltaY = event.deltaMode === 1
      ? event.deltaY * 18
      : event.deltaMode === 2
        ? event.deltaY * 320
        : event.deltaY

    const absX = Math.abs(pixelDeltaX)
    const absY = Math.abs(pixelDeltaY)
    if (absX <= absY * 1.5 || absX < 4) return

    event.preventDefault()

    const now = performance.now()
    if (now - lastSwipeSwitchAt < SWIPE_COOLDOWN_MS) {
      swipeAccumX = 0
      return
    }

    swipeAccumX += pixelDeltaX
    if (swipeResetTimer) clearTimeout(swipeResetTimer)
    swipeResetTimer = setTimeout(() => {
      swipeAccumX = 0
      swipeResetTimer = undefined
    }, 160)

    if (Math.abs(swipeAccumX) >= SWIPE_WHEEL_THRESHOLD_PX) {
      const dir: 1 | -1 = swipeAccumX > 0 ? 1 : -1
      swipeAccumX = 0
      lastSwipeSwitchAt = now
      switchPinnedPair(dir)
    }
  }

  const onStageTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1 || getPinnedPairs().length < 2 || isBlockedTarget(event.target)) {
      touchStartState = null
      return
    }
    const touch = event.touches[0]
    if (!touch) return
    touchStartState = { x: touch.clientX, y: touch.clientY, at: performance.now() }
  }

  const onStageTouchEnd = (event: TouchEvent) => {
    if (!touchStartState) return
    const start = touchStartState
    touchStartState = null
    const touch = event.changedTouches[0]
    if (!touch) return

    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    const elapsed = performance.now() - start.at
    if (elapsed > 600) return
    if (Math.abs(dx) >= SWIPE_TOUCH_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
      switchPinnedPair(dx < 0 ? 1 : -1)
    }
  }

  const onStageTouchCancel = () => {
    touchStartState = null
  }

  onBeforeUnmount(() => {
    if (swipeResetTimer) {
      clearTimeout(swipeResetTimer)
      swipeResetTimer = undefined
    }
  })

  return {
    onStageWheel,
    onStageTouchStart,
    onStageTouchEnd,
    onStageTouchCancel,
  }
}
