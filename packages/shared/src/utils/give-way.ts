/**
 * Long work of the app itself, such as the index of a repository's code, gives way to whoever waits for an answer. In a cloud workspace both are in one program on one
 * processor: in a repository of 100,000 files the first message after waking waited 9 seconds, 6 of them for an index that nobody had asked for anything (#2305).
 *
 * Whoever begins what a person waits for says so (`someoneWaits`) and says when it is over. Long work asks between two pieces (`giveWay`). Neither can hold the other for
 * good: nobody is waited for longer than `MOST_MS`, and work that rested goes on for at least as long as it rested, whoever waits then.
 */

const MOST_MS = 15_000

const waiting = new Set<object>()
const resting = new Set<() => void>()
/** Until when nobody is given way to, by `performance.now()`. */
let worksUntil = 0

/** From now on somebody waits for an answer, until the function that comes back is called, or for `MOST_MS`. */
export function someoneWaits(mostMs: number = MOST_MS): () => void {
  const one = {}
  const end = (): void => {
    clearTimeout(timer)
    if (!waiting.delete(one) || waiting.size > 0) return
    for (const goOn of [...resting]) goOn()
  }
  const timer = setTimeout(end, mostMs)
  timer.unref?.()
  waiting.add(one)
  return end
}

/** Lets everything else have its turn, and rests while somebody waits for an answer. */
export async function giveWay(mostMs: number = MOST_MS): Promise<void> {
  await new Promise<void>(resolve => setImmediate(resolve))
  const from = performance.now()
  if (waiting.size === 0 || from < worksUntil) return
  await new Promise<void>((resolve) => {
    const goOn = (): void => {
      clearTimeout(timer)
      resting.delete(goOn)
      resolve()
    }
    const timer = setTimeout(goOn, mostMs)
    resting.add(goOn)
  })
  const now = performance.now()
  worksUntil = Math.max(worksUntil, now + (now - from))
}

/** Tests only: nobody waits, and no work has rested. Other tests of the process leave messages behind that no agent ever reads. */
export function forgetWhoWaits(): void {
  waiting.clear()
  for (const goOn of [...resting]) goOn()
  worksUntil = 0
}
