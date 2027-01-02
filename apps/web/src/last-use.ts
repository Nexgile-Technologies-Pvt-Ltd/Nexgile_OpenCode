/** Whether somebody still sits before the page, for what it asks again and again by itself (`packages/ui/src/lib/last-use.ts`, which the Console has too). */
import { LEFT_EVERY_MS, watchUse, type LastUse } from '@nexgile/ui/last-use'
import { steadyNow } from '@nexgile/ui/steady-clock'

const lastUse = watchUse()

/** Calls `listener` with the first sign of somebody on a page that nobody had touched for ten minutes, and when the computer wakes up. Gives what ends it. */
export const { onReturn } = lastUse

/** What was read so recently is not read again for somebody who comes back. */
export const OLD_MS = 30_000

/** Calls `listener` when somebody comes back to the page: from another tab, from another window, to a screen that was left, or with a computer that wakes up. Gives what ends it. */
export function onBack(listener: () => void): () => void {
  const back = (): void => { if (document.visibilityState === 'visible') listener() }
  window.addEventListener('focus', back)
  document.addEventListener('visibilitychange', back)
  const off = onReturn(back)
  return () => {
    window.removeEventListener('focus', back)
    document.removeEventListener('visibilitychange', back)
    off()
  }
}

/**
 * Calls `look` every `ms`. Once nobody has touched the page for ten minutes, a page that asks more often than every 30 seconds asks that often, and with the first sign of
 * somebody at once. Gives what ends it.
 */
export function lookEvery(ms: number, look: () => void, { isLeft, onReturn: whenBack }: Pick<LastUse, 'isLeft' | 'onReturn'> = lastUse, now: () => number = steadyNow): () => void {
  let last = now()
  const go = (): void => {
    last = now()
    look()
  }
  const timer = setInterval(() => {
    // a timer that comes a little early still asks
    if (!isLeft() || now() - last >= 0.9 * LEFT_EVERY_MS) go()
  }, ms)
  const off = whenBack(go)
  return () => {
    clearInterval(timer)
    off()
  }
}
