/** Whether somebody still sits before the page, for what it asks again and again by itself (`packages/ui/src/lib/last-use.ts`, which the Console has too). */
import { LEFT_EVERY_MS, watchUse } from '@nexgile/ui/last-use'

const lastUse = watchUse()

/**
 * Calls `look` every `ms`. Once nobody has touched the page for ten minutes, a page that asks more often than every 30 seconds asks that often, and with the first sign of
 * somebody at once. Gives what ends it.
 */
export function lookEvery(ms: number, look: () => void, { isLeft, onReturn } = lastUse, now: () => number = () => performance.now()): () => void {
  let last = now()
  const go = (): void => {
    last = now()
    look()
  }
  const timer = setInterval(() => {
    // a timer that comes a little early still asks
    if (!isLeft() || now() - last >= 0.9 * LEFT_EVERY_MS) go()
  }, ms)
  const off = onReturn(go)
  return () => {
    clearInterval(timer)
    off()
  }
}
