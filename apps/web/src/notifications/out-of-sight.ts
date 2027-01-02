/**
 * A browser opens six connections to a server that speaks HTTP/1.1, for all its tabs together, and a stream holds one for as long as it is open.
 * Six tabs with one each would leave none for a seventh, nor for a press in the other six. So what holds a stream for its page gives it back while
 * nobody sees the page, and opens it again as soon as somebody looks.
 *
 * A computer that has slept wakes up with the same page, and with streams that are dead without a word: those are closed and opened again too.
 */
import { onWake } from '@nexgile/ui/steady-clock'

/** Whether the page is the one in front, and when that changes. */
export interface Sight {
  isSeen(): boolean
  onChange(then: () => void): () => void
}
/** The tab of the browser. Where there is no page (a test), somebody always looks. */
export const SIGHT_OF_TAB: Sight = {
  isSeen: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  onChange: (then) => {
    const page = typeof document === 'undefined' ? null : document
    page?.addEventListener('visibilitychange', then)
    return () => page?.removeEventListener('visibilitychange', then)
  },
}

/** Somebody who only goes past a tab on the way to another one finds its stream as it was. */
export const UNSEEN_MS = 3_000

export interface RestOptions {
  sight?: Sight
  setTimer?(fn: () => void, ms: number): unknown
  clearTimer?(timer: unknown): void
}
export interface Rest {
  /** Nobody sees the page: nothing is opened now. */
  isAsleep(): boolean
  stop(): void
}

/** `sleep`: the page has been out of sight for a moment. `wake`: somebody looks at it again. A page that was opened behind another one sleeps from the start. */
export function restUnseen(
  { sleep, wake }: { sleep(): void; wake(): void },
  { sight = SIGHT_OF_TAB, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) }: RestOptions = {},
): Rest {
  let isAsleep = !sight.isSeen()
  let timer: unknown = null
  const stay = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const off = sight.onChange(() => {
    stay()
    if (!sight.isSeen()) {
      if (isAsleep) return
      timer = setTimer(() => {
        timer = null
        isAsleep = true
        sleep()
      }, UNSEEN_MS)
    } else if (isAsleep) {
      isAsleep = false
      wake()
    }
  })
  const offWake = onWake(() => {
    if (isAsleep || !sight.isSeen()) return
    sleep()
    wake()
  })
  return {
    isAsleep: () => isAsleep,
    stop: () => {
      off()
      offWake()
      stay()
    },
  }
}
