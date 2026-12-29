/**
 * One reading at a time, for what several parts of a page ask for at the same moment: each hears that a colleague approved, and each asks
 * who it was. Who asks before a reading has begun shares it. Who asks while one is under way shares the one after it, so nobody gets an
 * answer that is older than their question, and every answer can be shown when it comes instead of only the last of many.
 */

/** How long the next reading waits for one that does not come back, such as one from before the computer slept. */
export const PATIENCE_MS = 3_000

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** `read` says itself what became of it; what it throws goes to those who asked. */
export function inTurn(read: () => Promise<void>, patience = PATIENCE_MS): () => Promise<void> {
  let next: Promise<void> | null = null
  let underWay: Promise<void> | null = null
  const begin = async () => {
    // the parts of a page do not ask in one breath: each has a timer of its own, and these come right after each other
    await (underWay ? Promise.race([underWay.catch(() => undefined), wait(patience)]) : wait(0))
    next = null
    const mine = read()
    underWay = mine
    try {
      await mine
    } finally {
      if (underWay === mine) underWay = null
    }
  }
  return () => (next ??= begin())
}
