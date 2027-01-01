import { expect, test } from 'bun:test'
import { onPurpose, Waited } from '../waited.ts'

test('counts the time of each wait, of several at the same time once, and of one that fails', async () => {
  let now = 100
  const waited = new Waited(undefined, () => now)
  expect(waited.ms).toBe(0)
  const ends: (() => void)[] = []
  const wait = () => new Promise<void>((resolve) => ends.push(resolve))
  const first = waited.during(wait)
  now += 50
  expect(waited.ms).toBe(50)
  const second = waited.during(wait)
  now += 30
  ends[0]!()
  await first
  now += 20
  ends[1]!()
  await second
  expect(waited.ms).toBe(100)
  now += 1_000
  expect(waited.ms).toBe(100)
  await expect(waited.during(async () => ((now += 5), Promise.reject(new Error('gone'))))).rejects.toThrow('gone')
  expect(waited.ms).toBe(105)
  expect(await onPurpose({ waited }, async () => ((now += 1), 'news'))).toBe('news')
  expect(waited.ms).toBe(106)
})

test('the server does not close the connection of a request that waits longer than a connection may be silent', async () => {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 1,
    async fetch(request, itself) {
      const wait = () => Bun.sleep(6_000)
      await (new URL(request.url).pathname === '/on-purpose' ? new Waited((seconds) => itself.timeout(request, seconds)).during(wait) : wait())
      return new Response('nothing new')
    },
  })
  try {
    const ask = (path: string) => fetch(new URL(path, server.url)).then((answer) => answer.text(), () => 'cut off')
    expect(await Promise.all([ask('/on-purpose'), ask('/other')])).toEqual(['nothing new', 'cut off'])
  } finally {
    await server.stop(true)
  }
}, 15_000)

test('a part that runs without a request just waits', async () => {
  expect(await onPurpose({}, async () => 'news')).toBe('news')
})
