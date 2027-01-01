/**
 * An error screen that stands because the service did not answer goes away by itself once it does: a moment without a network (a train, a
 * laptop that wakes up, another Wi-Fi) is over before anybody presses Retry. `session.ts` does this for the person, this for the rest.
 */
import { retryWaitMs } from './session'

/**
 * Asks again until `ask` says that it worked: after the waits of `session.ts`, and at once when the network is back or the page is looked at
 * again. A page that nobody looks at does not ask. What it gives back stops it; an answer that comes after that changes nothing.
 */
export function askUntilItWorks(ask: () => Promise<boolean>, worked: () => void): () => void {
  let times = 0
  let isOver = false
  let isAsking = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const once = async (): Promise<void> => {
    if (isOver || isAsking || document.visibilityState === 'hidden') return
    clearTimeout(timer)
    isAsking = true
    const isAnswered = await ask().catch(() => false)
    isAsking = false
    if (isOver) return
    if (!isAnswered) {
      wait()
      return
    }
    stop()
    worked()
  }
  const now = () => void once()
  const wait = () => {
    timer = setTimeout(now, retryWaitMs(times++))
  }
  const stop = () => {
    isOver = true
    clearTimeout(timer)
    window.removeEventListener('online', now)
    document.removeEventListener('visibilitychange', now)
  }

  window.addEventListener('online', now)
  document.addEventListener('visibilitychange', now)
  wait()
  return stop
}
