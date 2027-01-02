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

/** So much is made before the answer begins. */
const AHEAD_BYTES = 256 * 1024

/**
 * As `download`, for what is read from the object store while it leaves. What goes wrong at the beginning is answered with a status and a sentence, and a file that is
 * not larger than this comes whole or not at all: a download that breaks off says to nobody why.
 */
export async function downloadAhead(source: AsyncIterable<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  const pieces = source[Symbol.asyncIterator]()
  const ahead: Uint8Array[] = []
  let isWhole = false
  for (let bytes = 0; bytes < AHEAD_BYTES; ) {
    const next = await pieces.next()
    if (next.done) {
      isWhole = true
      break
    }
    ahead.push(next.value)
    bytes += next.value.byteLength
  }
  return download({
    async next() {
      // each is let go as soon as it has left
      const piece = ahead.shift()
      if (piece) return { done: false, value: piece }
      return isWhole ? { done: true, value: undefined } : await pieces.next()
    },
    async return() {
      await pieces.return?.()
      return { done: true, value: undefined }
    },
  })
}
