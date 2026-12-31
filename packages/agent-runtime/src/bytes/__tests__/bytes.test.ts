import { describe, expect, test } from 'bun:test'
import { giveBack, joined } from '../index.ts'

const MB = 1024 * 1024
const filled = (size: number, value: number) => new Uint8Array(size).fill(value)

describe('giveBack', () => {
  test('the memory is free at once, and whoever still holds the bytes finds nothing there', () => {
    Bun.gc(true)
    const before = process.memoryUsage().rss
    let most = 0
    for (let i = 0; i < 1_000; i++) {
      const one = filled(MB, i % 256)
      const same = one.subarray(0, 10)
      giveBack(one)
      expect([one.length, same.length]).toEqual([0, 0])
      if (i % 50 === 0) most = Math.max(most, process.memoryUsage().rss - before)
    }
    // all of them together are 1,000 MB
    expect(most / MB).toBeLessThan(200)
  })

  test('a part of something larger stays, and so does the rest', () => {
    const all = filled(100, 7)
    giveBack(all.subarray(0, 99))
    giveBack(all.subarray(1))
    expect(all).toEqual(filled(100, 7))
    // small Buffers of Node lie in one memory with those of others
    const [one, other] = [Buffer.from('one'), Buffer.from('other')]
    giveBack(one)
    expect(other.toString()).toBe('other')
  })

  test('twice, and for nothing, is no harm', () => {
    const one = filled(10, 1)
    giveBack(one)
    giveBack(one)
    giveBack(new Uint8Array())
    expect(one.length).toBe(0)
  })
})

describe('joined', () => {
  test('all pieces in their order, and their memory is free', () => {
    const pieces = [filled(3, 1), new Uint8Array(), filled(2, 2)]
    expect([...joined(pieces)]).toEqual([1, 1, 1, 2, 2])
    expect(pieces.map(({ length }) => length)).toEqual([0, 0, 0])
    expect(joined([])).toEqual(new Uint8Array())
  })
})

test('what a request and an answer bring can be given back piece by piece, and the rest still comes as it was sent', async () => {
  const sent = new Uint8Array(4 * MB).map((_, i) => (i * 31) % 251)
  const digest = (bytes: AsyncIterable<Uint8Array>) => (async () => {
    const hash = new Bun.CryptoHasher('sha256')
    for await (const piece of bytes) {
      hash.update(piece)
      giveBack(piece)
    }
    return hash.digest('hex')
  })()
  const right = Bun.SHA256.hash(sent, 'hex')
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => ((await digest(request.body as unknown as AsyncIterable<Uint8Array>)) === right ? new Response(sent) : new Response('other bytes', { status: 400 })) })
  try {
    const answers = await Promise.all(Array.from({ length: 8 }, async () => {
      const answer = await fetch(server.url, { method: 'POST', body: sent })
      return [answer.status, await digest(answer.body as unknown as AsyncIterable<Uint8Array>)]
    }))
    expect(answers).toEqual(answers.map(() => [200, right]))
    // what was sent belongs to the sender
    expect(sent.length).toBe(4 * MB)
  } finally {
    await server.stop(true)
  }
})
