/** How long a page waits before it asks again: soon at first, and then no more often than somebody would look. */
export const AGAIN_AFTER_MS: readonly number[] = [1_000, 3_000, 10_000]

/**
 * Reads something for a page that has no place for "Try again": a setting that is there only when the answer says so. One lost answer (another
 * network, a runner that restarts, a minute with too much to do) left such a setting away for as long as the page was open, and nothing said that
 * anything was missing. It is asked again until an answer comes or the page is left.
 *
 * Returns what ends it.
 */
export function readUntilAnswered<T>(read: () => Promise<T>, take: (answer: T) => void, failed: (error: unknown) => void = () => {}): () => void {
  let isOver = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = (failures: number) => {
    read().then(
      (answer) => { if (!isOver) take(answer) },
      (error: unknown) => {
        if (isOver) return
        // once: the same line every ten seconds says no more
        if (failures === 0) failed(error)
        timer = setTimeout(ask, AGAIN_AFTER_MS[Math.min(failures, AGAIN_AFTER_MS.length - 1)], failures + 1)
      },
    )
  }
  ask(0)
  return () => {
    isOver = true
    clearTimeout(timer)
  }
}
