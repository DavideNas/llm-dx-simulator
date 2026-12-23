export function useTokenStreamer() {
  const output = ref('')
  const isStreaming = ref(false)
  const isWaitingTtft = ref(false)
  const elapsedSeconds = ref(0)
  const tokensEmitted = ref(0)

  let ttftTimer: ReturnType<typeof setTimeout> | null = null
  let rafId: number | null = null
  let startTimeMs = 0
  let streamStartMs = 0
  let lastEmittedIndex = 0
  let activeText = ''
  let activeTps = 20

  function clearTimers() {
    if (ttftTimer !== null) {
      clearTimeout(ttftTimer)
      ttftTimer = null
    }
    if (rafId !== null && import.meta.client) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  function stop() {
    clearTimers()
    isStreaming.value = false
    isWaitingTtft.value = false
  }

  function reset() {
    stop()
    output.value = ''
    elapsedSeconds.value = 0
    tokensEmitted.value = 0
    lastEmittedIndex = 0
    activeText = ''
  }

  function start(text: string, tps: number, ttftSeconds = 0.2) {
    reset()

    if (!text) return

    activeText = text
    activeTps = Math.max(0.5, tps)
    const safeTtftMs = Math.max(0, ttftSeconds * 1000)

    isStreaming.value = true
    isWaitingTtft.value = safeTtftMs > 0
    startTimeMs = performance.now()

    const beginStream = () => {
      if (!isStreaming.value) return
      isWaitingTtft.value = false
      streamStartMs = performance.now()

      // Approssimazione pratica: ~4 caratteri per token per rendere leggibile il ritmo TPS
      const charsPerSecond = activeTps * 4

      const tick = (now: number) => {
        if (!isStreaming.value) return

        elapsedSeconds.value = Number(((now - startTimeMs) / 1000).toFixed(2))
        const streamElapsedSec = Math.max(0, (now - streamStartMs) / 1000)
        const targetIndex = Math.min(
          activeText.length,
          Math.floor(streamElapsedSec * charsPerSecond)
        )

        if (targetIndex > lastEmittedIndex) {
          output.value = activeText.slice(0, targetIndex)
          tokensEmitted.value = Math.floor(targetIndex / 4)
          lastEmittedIndex = targetIndex
        }

        if (targetIndex < activeText.length) {
          rafId = requestAnimationFrame(tick)
        } else {
          output.value = activeText
          tokensEmitted.value = Math.ceil(activeText.length / 4)
          isStreaming.value = false
          rafId = null
        }
      }

      rafId = requestAnimationFrame(tick)
    }

    if (safeTtftMs > 0) {
      ttftTimer = setTimeout(beginStream, safeTtftMs)
    } else {
      beginStream()
    }
  }

  onBeforeUnmount(() => {
    clearTimers()
  })

  return {
    output,
    isStreaming,
    isWaitingTtft,
    elapsedSeconds,
    tokensEmitted,
    start,
    stop,
    reset
  }
}