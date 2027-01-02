/**
 * Whether the page knows already what came of a change that was made in a window (END-5). After "Save" most pages ask the service what holds now, and until the answer is there they
 * show what was there before. Who presses a button in that moment gets a window with the old values: `opens-later.ts` waits for it.
 *
 * It imports nothing but types, since `platform.ts` is loaded before the router and the pages.
 */
import type { PlatformClient } from '@nexgile/platform-client'

/** What the page asks for because of a change, it asks for within this time. What it asks for later is about something else. */
const AFTER_MS = 1_000
/** In this time after a change the page may not have asked yet: it does so with its next drawing. */
const SOON_MS = 100
/** Nobody waits longer than that, on a slow line too. */
const KNOWS_MS = 3_000

/** When the last change that was made in a window was done, and what was asked for since then and has no answer yet. */
let changedAt = -Infinity
const asked = new Set<Promise<unknown>>()

type Call = (id: string, input: unknown, opts?: { timeoutMs?: number }) => Promise<unknown>

/** A client that remembers what was asked for after a change. A request with a time of its own takes longer than others, and nobody waits for it. */
export function rememberingClient(client: PlatformClient): PlatformClient {
  const call = client.call as unknown as Call
  const remembering: Call = (id, input, opts) => {
    const answer = call(id, input, opts)
    if (performance.now() - changedAt > AFTER_MS || opts?.timeoutMs !== undefined) return answer
    const over = answer.then(() => {}, () => {}).finally(() => asked.delete(over))
    asked.add(over)
    return answer
  }
  return { ...client, call: remembering as unknown as PlatformClient['call'] }
}

export function noteChange(): void {
  changedAt = performance.now()
  asked.clear()
}

export const isCatchingUp = (): boolean => asked.size > 0 || performance.now() - changedAt < SOON_MS

/** React draws in tasks of its own, and what it draws may ask for more. A timer would be later than needed, and stands still in a browser test that holds the clock. */
const drawn = async (): Promise<void> => {
  for (let task = 0; task < 5; task++)
    await new Promise<void>((done) => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => {
        port1.close()
        done()
      }
      port2.postMessage(null)
    })
}

/** Ends when the page shows what holds since the last change, and after three seconds in any case. */
export async function whatHolds(): Promise<void> {
  let isLate = false
  const late = new Promise<void>((done) => void setTimeout(() => { isLate = true; done() }, KNOWS_MS))
  await drawn()
  while (asked.size > 0 && !isLate) {
    await Promise.race([Promise.all(asked), late])
    await drawn()
  }
}
