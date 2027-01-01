import { describe, expect, test } from 'bun:test'
import { CLOSED, FRAME, MAX_STREAMS, MESSAGE_BYTES, Mux, PART_BYTES, splice, WINDOW_BYTES, type Header, type Message, type MuxStream, type Wire } from '../mux.ts'

/** Two ends of a connection; `rate`: bytes that leave in a millisecond (all at once without it). */
function pair(o: { rate?: number; onOpen?: (stream: MuxStream, header: Header) => void } = {}) {
  const sent: { a: number[]; b: number[] } = { a: [], b: [] }
  const closed: string[] = []
  const wire = (to: () => Mux, kinds: number[]): Wire & { flush(): void } => {
    let waiting: Uint8Array[] = []
    let bytes = 0
    const flush = () => {
      let left = o.rate ?? Infinity
      while (waiting.length > 0 && left > 0) {
        const next = waiting.shift()!
        left -= next.byteLength
        bytes -= next.byteLength
        to().receive(next)
      }
      if (waiting.length > 0) setTimeout(flush, 1)
    }
    return {
      send(frame) {
        kinds.push(frame[0]!)
        waiting.push(frame)
        bytes += frame.byteLength
        if (waiting.length === 1) queueMicrotask(flush)
      },
      get bufferedAmount() {
        return bytes
      },
      close: (_code, reason) => void closed.push(reason),
      flush,
    }
  }
  const opened: MuxStream[] = []
  const downs: string[] = []
  const a: Mux = new Mux(wire(() => b, sent.a), { isOpener: true, onOpen: (s) => s.close(CLOSED.unknown), onDown: (r) => void downs.push(`a:${r}`) })
  const b: Mux = new Mux(wire(() => a, sent.b), {
    isOpener: false,
    onOpen(stream, header) {
      opened.push(stream)
      o.onOpen?.(stream, header)
    },
    onDown: (r) => void downs.push(`b:${r}`),
  })
  return { a, b, opened, sent, closed, downs }
}

/** What came out of a stream, until it closed. */
function all(stream: MuxStream): Promise<{ messages: Message[]; code: number; reason: string; ended: boolean }> {
  const messages: Message[] = []
  let ended = false
  return new Promise((resolve) => {
    stream.handle({ onMessage: (m) => void messages.push(m), onEnd: () => void (ended = true), onClose: (code, reason) => resolve({ messages, code, reason, ended }) })
  })
}

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255)

describe('streams over one connection', () => {
  test('a message keeps its border and its kind, in the order in which it was sent', async () => {
    const { a, b, opened } = pair()
    const out = a.begin({ kind: 'x', n: 1 })
    out.send('größe 😀')
    out.send(bytes(3))
    out.send('')
    out.send(new Uint8Array(0))
    out.send(bytes(PART_BYTES * 3 + 7, 5))
    out.close(4100, 'done with it')
    await Bun.sleep(1)
    expect(opened).toHaveLength(1)
    expect(opened[0]!.header).toEqual({ kind: 'x', n: 1 })
    const got = await all(opened[0]!)
    expect(got.messages[0]).toBe('größe 😀')
    expect(got.messages[1]).toEqual(bytes(3))
    expect(got.messages[2]).toBe('')
    expect(got.messages[3]).toEqual(new Uint8Array(0))
    expect(Buffer.compare(got.messages[4] as Uint8Array, bytes(PART_BYTES * 3 + 7, 5))).toBe(0)
    expect(got).toMatchObject({ code: 4100, reason: 'done with it' })
    expect([a.open, b.open]).toEqual([0, 0])
  })

  test('both sides begin streams, and their numbers never meet', async () => {
    const answers: string[] = []
    const { a, b } = pair({ onOpen: (s) => void s.handle({ onMessage: (m) => s.send(`b:${String(m)}`) }) })
    const streams = Array.from({ length: 50 }, (_, i) => a.begin({ i }))
    const back = b.begin({ from: 'b' })
    expect(back.id % 2).toBe(1)
    for (const [i, s] of streams.entries()) {
      expect(s.id % 2).toBe(0)
      s.handle({ onMessage: (m) => void answers.push(String(m)) })
      s.send(String(i))
    }
    await Bun.sleep(5)
    expect(answers).toEqual(streams.map((_, i) => `b:${i}`))
    // the side that opened the connection knows no streams here
    expect(await all(back)).toMatchObject({ code: CLOSED.unknown })
  })

  test('a slow reader stops its own stream only, and nothing is lost', async () => {
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    const slow: Message[] = []
    const fast: Message[] = []
    const { a } = pair({
      onOpen(s, header) {
        s.handle(header.slow ? { onMessage: async (m) => { await held; slow.push(m) } } : { onMessage: (m) => void fast.push(m) })
      },
    })
    const one = a.begin({ slow: true })
    const two = a.begin({})
    const n = 40
    for (let i = 0; i < n; i++) one.send(bytes(PART_BYTES * 2, i))
    for (let i = 0; i < 5; i++) two.send(`key ${i}`)
    await Bun.sleep(10)
    expect(fast).toHaveLength(5)
    expect(slow).toHaveLength(0)
    // what the other side has of it is at most the window
    expect(one.queuedBytes).toBe(n * PART_BYTES * 2 - WINDOW_BYTES)
    let isReady = false
    void one.ready(PART_BYTES).then(() => (isReady = true))
    await Bun.sleep(1)
    expect(isReady).toBe(false)
    release()
    await Bun.sleep(20)
    expect(isReady).toBe(true)
    expect(slow).toHaveLength(n)
    expect(slow.every((m, i) => Buffer.compare(m as Uint8Array, bytes(PART_BYTES * 2, i)) === 0)).toBe(true)
  })

  test('a message longer than the window comes whole', async () => {
    const { a, opened } = pair()
    const s = a.begin({})
    const long = bytes(WINDOW_BYTES * 3 + 11, 9)
    s.send(long)
    s.close()
    await Bun.sleep(1)
    const got = await all(opened[0]!)
    expect(Buffer.compare(got.messages[0] as Uint8Array, long)).toBe(0)
  })

  test('a key press does not wait behind a large file', async () => {
    // a megabyte in 60 ms or so
    const seen: Array<{ at: number; m: string }> = []
    const { a } = pair({ rate: 20_000, onOpen: (s, h) => void s.handle({ onMessage: (m) => void (h.keys && seen.push({ at: performance.now(), m: String(m) })) }) })
    const file = a.begin({})
    file.send(bytes(8 * 1024 * 1024))
    const keys = a.begin({ keys: true })
    await Bun.sleep(20)
    const at = performance.now()
    keys.send('a')
    while (seen.length === 0) await Bun.sleep(1)
    expect(seen[0]!.at - at).toBeLessThan(100)
    expect(file.queuedBytes).toBeGreaterThan(1024 * 1024)
  })

  test('an end closes one direction, and the other still answers', async () => {
    const { a } = pair({
      onOpen(s) {
        let n = 0
        s.handle({ onMessage: (m) => void (n += (m as Uint8Array).byteLength), onEnd: () => { s.send(`${n} bytes`); s.close() } })
      },
    })
    const s = a.begin({})
    s.send(bytes(100))
    s.send(bytes(50))
    s.end()
    s.send('never sent')
    expect(await all(s)).toMatchObject({ messages: ['150 bytes'], code: 1000 })
  })

  test('a stream that both sides ended is forgotten, however many there were, and what came before its end is still read', async () => {
    const { a, b } = pair({
      onOpen: (stream) =>
        stream.handle({
          onEnd() {
            stream.send('one')
            stream.send('two')
            stream.end()
          },
        }),
    })
    const ask = (onMessage: (m: Message) => void | Promise<void>, before = () => {}) =>
      new Promise<boolean>((resolve) => {
        const stream = a.begin({ k: 'x' })
        stream.handle({ onMessage, onEnd: () => (before(), resolve(stream.closed)) })
        stream.end()
      })
    for (let i = 0; i < MAX_STREAMS + 100; i++) expect(await ask(() => {})).toBe(true)
    expect([a.open, b.open]).toEqual([0, 0])

    const slow: Message[] = []
    let wasOpen = -1
    await ask(async (m) => (await Bun.sleep(5), void slow.push(m)), () => (wasOpen = a.open))
    expect([slow, wasOpen]).toEqual([['one', 'two'], 0])
  })

  test('the connection breaks after both ended: what came is read to its end, and nobody hears that it broke off', async () => {
    const { a } = pair({ onOpen: (stream) => (stream.handle({}), stream.send('all of it'), stream.end()) })
    const stream = a.begin({ k: 'x' })
    stream.end()
    await Bun.sleep(5)
    a.lost('cut')
    const heard: unknown[] = []
    stream.handle({ onMessage: (m) => void heard.push(m), onEnd: () => heard.push('end'), onClose: () => heard.push('closed') })
    await Bun.sleep(5)
    expect(heard).toEqual(['all of it', 'end'])
  })

  test('a reader that throws closes its stream, and no other', async () => {
    const { a, b } = pair({ onOpen: (s, h) => void s.handle({ onMessage: (m) => { if (h.bad) throw new Error('no'); s.send(m) } }) })
    const bad = a.begin({ bad: true })
    const good = a.begin({})
    bad.send('x')
    good.send('y')
    const answers: Message[] = []
    good.handle({ onMessage: (m) => void answers.push(m) })
    expect(await all(bad)).toMatchObject({ code: CLOSED.failed })
    expect(answers).toEqual(['y'])
    expect(b.open).toBe(1)
  })

  test('when the connection is lost every stream says so once, and no new one begins', async () => {
    const { a, b, opened, downs } = pair()
    const s = a.begin({})
    const done = all(s)
    await Bun.sleep(1)
    const theirs = all(opened[0]!)
    a.lost('cut')
    a.lost('cut again')
    b.lost('cut')
    expect(await done).toMatchObject({ code: CLOSED.gone })
    expect(await theirs).toMatchObject({ code: CLOSED.gone })
    expect(await all(a.begin({}))).toMatchObject({ code: CLOSED.gone })
    expect(await a.ping(50)).toBeNull()
    expect(downs).toEqual(['a:cut', 'b:cut'])
  })

  test('a ping is answered, or not in time', async () => {
    const { a, b } = pair()
    expect(await a.ping(1000)).toBeNumber()
    expect(await b.ping(1000)).toBeNumber()
    const silent = new Mux({ send() {}, bufferedAmount: 0, close() {} }, { isOpener: true, onOpen() {} })
    expect(await silent.ping(10)).toBeNull()
    const cut = silent.ping(5000)
    silent.lost('cut')
    expect(await cut).toBeNull()
  })

  test('what breaks the rules ends the connection', () => {
    const bad: Array<[string, (b: Mux) => void]> = [
      ['a short frame', (b) => b.receive(new Uint8Array([1, 2]))],
      ['an unknown kind', (b) => b.receive(new Uint8Array([9, 0, 0, 0, 2]))],
      ['a stream with the number of the other side', (b) => b.receive(new Uint8Array([FRAME.open, 0, 0, 0, 1, 123, 125]))],
      ['stream 0', (b) => b.receive(new Uint8Array([FRAME.open, 0, 0, 0, 0, 123, 125]))],
      ['a header that is no object', (b) => b.receive(new Uint8Array([FRAME.open, 0, 0, 0, 2, 91, 93]))],
      ['a header that is no JSON', (b) => b.receive(new Uint8Array([FRAME.open, 0, 0, 0, 2, 255]))],
      ['a credit without its number', (b) => b.receive(new Uint8Array([FRAME.credit, 0, 0, 0, 2, 1]))],
      ['too long', (b) => b.receive(new Uint8Array(70_000))],
    ]
    for (const [what, act] of bad) {
      const { b, closed, downs } = pair()
      act(b)
      expect([what, b.down, closed.length, downs.length]).toEqual([what, true, 1, 1])
    }
  })

  test('a frame for a stream that is over is left alone', async () => {
    const { a, b, opened } = pair()
    const s = a.begin({})
    await Bun.sleep(1)
    opened[0]!.close(1000, '', { now: true })
    s.send('still on its way')
    await Bun.sleep(1)
    expect(b.down).toBe(false)
    expect(a.down).toBe(false)
  })

  test('a message over the limit closes the stream', async () => {
    const { a } = pair()
    const s = a.begin({})
    s.send(new Uint8Array(MESSAGE_BYTES + 1))
    expect(await all(s)).toMatchObject({ code: CLOSED.tooBig })
  })

  test('two streams tied together are one, with codes and ends', async () => {
    const far = pair({ onOpen: (s) => void s.handle({ onMessage: (m) => s.send(m), onEnd: () => s.close(4321, 'bye') }) })
    const near = pair({ onOpen: (s) => splice(s, far.a.begin(s.header)) })
    const s = near.a.begin({ to: 'x' })
    s.send('hello')
    s.send(bytes(100_000))
    s.end()
    const got = await all(s)
    expect(got.messages[0]).toBe('hello')
    expect((got.messages[1] as Uint8Array).byteLength).toBe(100_000)
    expect(got).toMatchObject({ code: 4321, reason: 'bye' })
    expect(far.opened[0]!.header).toEqual({ to: 'x' })
  })
})
