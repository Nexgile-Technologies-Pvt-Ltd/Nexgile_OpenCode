/** A stream that is held back on the way, one that is dead, and when the page asks instead. What the pages do with it: assistant-store.test.ts. */
import { describe, expect, test } from 'bun:test'
import { StreamWay } from '../stream-way'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** A body that the test fills. */
function stream() {
  let to!: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({ start: (controller) => { to = controller } })
  return { body, send: (text: string) => to.enqueue(new TextEncoder().encode(text)), end: () => to.close() }
}
const NEVER = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))

describe('the way of a stream', () => {
  test('nothing came, with or without the head of the answer: streams are held back, and after a while that is tried again', async () => {
    for (const open of [NEVER, async () => ({ body: stream().body })]) {
      const way = new StreamWay({ greetedMs: 10, againMs: 40 })
      await way.read(open, { onEvent: () => {} }, new AbortController().signal)
      expect(way.isHeld()).toBe(true)
      await pause(50)
      expect(way.isHeld()).toBe(false)
    }
  })
  test('a sign of life is enough; then silence ends the stream, and streams are not held back', async () => {
    const way = new StreamWay({ greetedMs: 30, silentMs: 60 })
    way.held()
    const { body, send } = stream()
    const events: string[] = []
    send(': connected\n\n')
    const from = performance.now()
    setTimeout(() => send('data: one\n\n'), 40)
    await way.read(async () => ({ body }), { onEvent: ({ data }) => events.push(data) }, new AbortController().signal)
    expect([events, way.isHeld()]).toEqual([['one'], false])
    expect(performance.now() - from).toBeGreaterThan(90)
  })
  test('what the platform says no to, and a page that is left, are not held back', async () => {
    const way = new StreamWay({ greetedMs: 20 })
    await expect(way.read(() => Promise.reject(new Error('not_found')), { onEvent: () => {} }, new AbortController().signal)).rejects.toThrow('not_found')
    const left = new AbortController()
    setTimeout(() => left.abort(new Error('left')), 5)
    await expect(way.read(NEVER, { onEvent: () => {} }, left.signal)).rejects.toThrow('left')
    await expect(way.read(NEVER, { onEvent: () => {} }, left.signal)).rejects.toThrow('left')
    await pause(30)
    expect(way.isHeld()).toBe(false)
  })
})
