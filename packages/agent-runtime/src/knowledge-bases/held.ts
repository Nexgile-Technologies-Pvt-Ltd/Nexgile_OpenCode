/** Work that one of several programs does at a time: a document that is read, or a site. */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'

const LAST_WORDS_MS = 5_000

export interface Holding {
  /** Says once more that this program has it, until then. False: another one has it by now. */
  hold(until: Date): Promise<boolean>
  letGo(): Promise<unknown>
}

/** Does the work while this program holds it, and ends it as soon as another one has it. What goes wrong is given back, for the next one to go on at once. */
export async function whileHeld({ clock, heldMs }: { clock: Clock; heldMs: number }, outer: AbortSignal, { hold, letGo }: Holding, work: (signal: AbortSignal, until: () => Date) => Promise<void>): Promise<void> {
  const over = new AbortController()
  const signal = AbortSignal.any([outer, over.signal])
  const until = () => new Date(clock.now().getTime() + heldMs)
  let isOurs = true
  const holding = (async () => {
    for (;;) {
      await pause(clock, heldMs / 4, signal)
      isOurs = await hold(until())
      if (!isOurs) over.abort()
    }
  })().catch(() => {})
  try {
    await work(signal, until)
  } catch (err) {
    // another one goes on with it at once, unless somebody else has it already
    if (isOurs) await letGoInTime(letGo())
    if (isOurs || outer.aborted) throw err
  } finally {
    over.abort()
    await holding
  }
}

/** The program ends soon, and a database that does not answer must not hold it up. */
const letGoInTime = (work: Promise<unknown>): Promise<unknown> => Promise.race([work.catch(() => {}), Bun.sleep(LAST_WORDS_MS)])
