/**
 * Answers whose bytes are made while they leave: a list as a file, the evidence of a month, a file that somebody has handed in. When the database or the
 * object store goes away in the middle, the connection breaks, so that nobody takes the beginning for the whole. Whoever waits sees only that, and for the
 * log the request was answered long ago. So the reason gets a line of its own, with the number of the request.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

type Told = (err: unknown) => void
const telling = new AsyncLocalStorage<Told>()

/** `told` hears why an answer that `work` begins breaks off later. */
export const hearsBreaks = <T>(told: Told, work: () => T): T => telling.run(told, work)
/** To be called where an answer begins: what still makes it later does not know any more for which request it works. */
export const whoHears = (): Told => telling.getStore() ?? (() => {})

/** Each piece is made when somebody takes it. */
export function download(pieces: AsyncIterator<Uint8Array | string>): ReadableStream<Uint8Array> {
  const told = whoHears()
  const encoder = new TextEncoder()
  return new ReadableStream({
    async pull(stream) {
      try {
        const next = await pieces.next()
        if (next.done) stream.close()
        else stream.enqueue(typeof next.value === 'string' ? encoder.encode(next.value) : next.value)
      } catch (err) {
        told(err)
        throw err
      }
    },
    cancel: async () => void (await pieces.return?.(undefined)),
  })
}
