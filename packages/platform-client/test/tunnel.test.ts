/** MCH-12 (#2337): the two ends of a connection to a system, with nothing but their messages between them. */
import { expect, test } from 'bun:test'
import { TUNNEL_LIMITS, TunnelFailed, TunnelStream, type TunnelWord, tunnelWordOf } from '../src/tunnel.ts'

/** Two ends; what goes from one to the other can be held back. */
function pair() {
  const sent: { from: 'a' | 'b'; message: string | Uint8Array }[] = []
  const words: TunnelWord[] = []
  let isHeld = false
  const queue: (() => void)[] = []
  const carry = (from: 'a' | 'b', to: () => TunnelStream) => ({
    send(message: string | Uint8Array) {
      sent.push({ from, message: typeof message === 'string' ? message : Uint8Array.from(message) })
      const go = () => to().heard(message)
      if (isHeld) queue.push(go)
      else queueMicrotask(go)
    },
    close: () => queueMicrotask(() => to().lost()),
  })
  const a: TunnelStream = new TunnelStream(carry('a', () => b))
  const b: TunnelStream = new TunnelStream(carry('b', () => a), (word) => words.push(word))
  for (const end of [a, b]) end.on('error', () => undefined)
  return {
    a,
    b,
    sent,
    words,
    hold: () => void (isHeld = true),
    let: () => {
      isHeld = false
      for (const go of queue.splice(0)) go()
    },
    bytesFrom: (from: 'a' | 'b') => sent.filter((s) => s.from === from && typeof s.message !== 'string').reduce((n, s) => n + s.message.length, 0),
  }
}
/** Not with `for await`: that destroys the other half too. */
const read = (end: TunnelStream) =>
  new Promise<Buffer>((resolve) => {
    const parts: Buffer[] = []
    end.on('data', (part: Buffer) => parts.push(part)).once('end', () => resolve(Buffer.concat(parts)))
  })

test('bytes go both ways, however many, and each side ends for itself', async () => {
  const { a, b, sent } = pair()
  const big = Buffer.alloc(TUNNEL_LIMITS.windowBytes * 3 + 7, 'nexgile')
  const [atB, atA] = [read(b), read(a)]
  a.end(big)
  expect((await atB).equals(big)).toBe(true)
  b.end('done')
  expect((await atA).toString()).toBe('done')
  await Bun.sleep(1)
  expect([a.destroyed, b.destroyed]).toEqual([true, true])
  expect([a.errored, b.errored]).toEqual([null, null])
  expect(Math.max(...sent.map((s) => s.message.length))).toBeLessThanOrEqual(TUNNEL_LIMITS.messageBytes)
})

test('an end that nobody reads gets a window and no more, and goes on once somebody does', async () => {
  const { a, b, bytesFrom } = pair()
  let written = 0
  const part = Buffer.alloc(100_000)
  const writing = (async () => {
    for (let i = 0; i < 100; i++) {
      await new Promise((resolve) => a.write(part, resolve))
      written += part.length
    }
    a.end()
  })()
  await Bun.sleep(20)
  expect(bytesFrom('a')).toBe(TUNNEL_LIMITS.windowBytes)
  expect(written).toBeLessThanOrEqual(TUNNEL_LIMITS.windowBytes)
  expect((await read(b)).length).toBe(10_000_000)
  await writing
})

test('an end that sends more than there is room for is cut off', async () => {
  const { b } = pair()
  for (let i = 0; i <= TUNNEL_LIMITS.windowBytes / TUNNEL_LIMITS.messageBytes; i++) b.heard(new Uint8Array(TUNNEL_LIMITS.messageBytes))
  await Bun.sleep(1)
  expect(b.errored).toMatchObject({ name: 'TunnelFailed', code: 'too_much' })
})

test('more room than a window is not given, whatever the other end says', async () => {
  const { a, bytesFrom } = pair()
  for (let i = 0; i < 5; i++) a.heard(JSON.stringify({ t: 'credit', n: TUNNEL_LIMITS.windowBytes }))
  a.write(Buffer.alloc(TUNNEL_LIMITS.windowBytes * 2))
  await Bun.sleep(5)
  expect(bytesFrom('a')).toBe(TUNNEL_LIMITS.windowBytes)
})

test('why it did not begin, or broke off, is told', async () => {
  const first = pair()
  first.b.say({ t: 'failed', code: 'not_open', note: 'wiki.acme.internal is not open for this workspace.' })
  await expect(first.a.opened).rejects.toMatchObject({ code: 'not_open', note: 'wiki.acme.internal is not open for this workspace.' })
  const second = pair()
  second.b.say({ t: 'ready' })
  await second.a.opened
  second.b.destroy()
  await Bun.sleep(1)
  expect(second.a.errored).toBeInstanceOf(TunnelFailed)
  expect(second.a.errored).toMatchObject({ code: 'cut' })
  // a write after it fails, and does not wait for ever
  await expect(new Promise((resolve, reject) => second.a.write('x', (err) => (err ? reject(err) : resolve(null))))).rejects.toBeInstanceOf(Error)
})

test('a word that is not known is nothing, and one that is comes out', async () => {
  expect([tunnelWordOf('{"t":"credit","n":-1}'), tunnelWordOf('{"t":"later"}'), tunnelWordOf('['), tunnelWordOf('{"t":"credit","n":1e12}'), tunnelWordOf('{"t":"count","requests":3,"more":1}')]).toEqual([null, null, null, null, { t: 'count', requests: 3 }])
  const { a, b, words } = pair()
  a.say({ t: 'count', requests: 7 })
  a.write('x')
  b.heard('not json')
  await Bun.sleep(1)
  expect(words).toEqual([{ t: 'count', requests: 7 }])
  expect(b.read()?.toString()).toBe('x')
})
