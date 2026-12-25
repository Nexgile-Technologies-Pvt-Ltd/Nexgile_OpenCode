/** The requests to Studio (STU-12): what is signed, what an answer means, and that a wrong clock does not cut the line. */
import { expect, test } from 'bun:test'
import { ManualClock } from '../../testing/manual-clock.ts'
import { newStudioKey, pairWithStudio, StudioClient } from '../client.ts'
import { MadeUpStudio } from '../testing/index.ts'

const MINUTE = 60_000
const address = 'https://studio.example.com'
const ASK = { link: 1, version: '1.0.0', takes: [], health: { ready: true, parts: [], troubles: [] }, areas: [], releases: null, clockBehindMs: 0, busy: [], free: 0, wait: false }

async function paired() {
  const clock = new ManualClock()
  const studio = new MadeUpStudio(clock)
  const key = newStudioKey()
  const { runtimeId } = await pairWithStudio({ fetch: studio.fetch, address }, { code: 'AAAA-BBBB-CCCC-DDDD', publicKey: key.publicKey, version: '1.0.0' })
  return { clock, studio, key, client: new StudioClient({ address, fetch: studio.fetch, clock, runtimeId, key }) }
}
const codeOf = (work: Promise<unknown>) => work.then(() => 'answered', (err: { name: string; code: string }) => `${err.name} ${err.code}`)

test('every request is signed anew, goes to the one address, and holds nothing of the private key', async () => {
  const { studio, client, key } = await paired()
  expect(await client.ask(ASK)).toEqual({ orders: [], stopped: [], releases: null, said: [] })
  await client.tell([{ day: '2027-01-04', area: 'finance', package: 'refunds', started: 1, done: 1, failed: 0, canceled: 0, overdue: 0, costUsd: '0.5' }])
  expect([...studio.days.values()]).toMatchObject([{ started: 1, costUsd: '0.5' }])
  const [pairing, first, second] = studio.seen
  expect(JSON.parse(pairing!.body)).toEqual({ code: 'AAAA-BBBB-CCCC-DDDD', publicKey: key.publicKey, version: '1.0.0' })
  expect(first!.headers['x-nexgile-nonce']).not.toBe(second!.headers['x-nexgile-nonce'])
  expect(studio.seen.every(({ url }) => url.startsWith(`${address}/api/v1/studio-link/`))).toBe(true)
  expect(JSON.stringify(studio.seen)).not.toContain(key.privateKey)
})

test('a clock that is 10 minutes wrong: the request goes again with the time of Studio, and so do all after it, until somebody puts the clock right', async () => {
  const { studio, client } = await paired()
  studio.aheadMs = 10 * MINUTE
  await client.ask(ASK)
  expect([client.clockBehindMs, studio.seen.length]).toEqual([10 * MINUTE, 3])
  // the question that found it out says so, because it can stay open for a while
  expect(studio.seen.slice(1).map(({ body }) => JSON.parse(body).clockBehindMs)).toEqual([0, 10 * MINUTE])
  await client.ask(ASK)
  expect(studio.seen.length).toBe(4)
  // the clock is right again, as right as two clocks are: the time that was put on top is wrong now
  studio.aheadMs = 3000
  await client.ask(ASK)
  expect([client.clockBehindMs, studio.seen.length]).toEqual([0, 6])
  // ahead of Studio
  studio.aheadMs = -10 * MINUTE
  await client.ask(ASK)
  expect(client.clockBehindMs).toBe(-10 * MINUTE)
})

test('a Studio that says "clock" for ever is asked twice and not without an end; the same for a request that something on the way sent twice', async () => {
  const { studio, client } = await paired()
  const always = (details: object) => () => Response.json({ error: { code: 'unauthenticated', message: 'x', details } }, { status: 401 })
  for (const details of [{ reason: 'clock', time: Date.now() }, { reason: 'replayed' }]) {
    studio.seen.length = 0
    studio.does = always(details)
    expect(await codeOf(client.ask(ASK))).toBe('StudioAway http_401')
    expect(studio.seen.length).toBe(2)
  }
  // one that names no time is no answer of Studio
  studio.seen.length = 0
  studio.does = always({ reason: 'clock', time: 'now' })
  expect(await codeOf(client.ask(ASK))).toBe('StudioAway http_401')
  expect(studio.seen.length).toBe(1)
})

test('what an answer means: away and refused are different things', async () => {
  const { studio, client } = await paired()
  const error = (status: number, code: string, details?: unknown) => () => Response.json({ error: { code, message: 'a sentence of the server', details } }, { status })
  const cases: Array<[MadeUpStudio['does'], string]> = [
    ['away', 'StudioAway connection'], [503, 'StudioAway http_503'], [429, 'StudioAway http_429'], [404, 'StudioAway http_404'],
    // no redirect is followed: the bytes go to the one address and to no other
    [302, 'StudioAway http_302'],
    [() => new Response('<html>Please sign in</html>'), 'StudioAway not_studio'],
    [() => Response.json({ orders: 'many' }), 'StudioAway not_studio'],
    [() => new Response('<html>Blocked</html>'.repeat(10_000), { status: 403 }), 'StudioAway http_403'],
    [() => new Response('null', { status: 500 }), 'StudioAway http_500'],
    [error(401, 'unauthenticated', { reason: 'runtime_unknown' }), 'StudioRefused runtime_unknown'],
    [error(401, 'unauthenticated', { reason: 'signature_invalid' }), 'StudioRefused signature_invalid'],
    [error(403, 'feature_disabled', { flag: 'studio.enabled' }), 'StudioRefused studio_off'],
    [error(400, 'validation_failed', [{ path: 'areas', message: 'x' }]), 'StudioRefused bad_request'],
  ]
  for (const [does, code] of cases) {
    studio.does = does
    expect([code, await codeOf(client.ask(ASK))]).toEqual([code, code])
  }
  expect(studio.seen.every(({ url }) => url.startsWith(address))).toBe(true)
})

test('an answer that does not end is cut, and a question that somebody ends says so itself', async () => {
  const { studio, client } = await paired()
  const part = new Uint8Array(1024 * 1024)
  let sent = 0
  studio.does = () => new Response(new ReadableStream({ pull: (stream) => void (sent++, stream.enqueue(part)) }))
  expect(await codeOf(client.release('a'.repeat(64)))).toBe('StudioAway answer_too_large')
  expect(sent).toBeLessThan(70)
  studio.does = 'work'
  const over = new AbortController()
  const asking = client.ask({ ...ASK, wait: true }, over.signal)
  over.abort(new Error('the program ends'))
  expect(await asking.catch((err: Error) => err.message)).toBe('the program ends')
})

test('a code that does not work', async () => {
  const studio = new MadeUpStudio(new ManualClock())
  const pair = { code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ', publicKey: newStudioKey().publicKey, version: '1.0.0' }
  expect(await codeOf(pairWithStudio({ fetch: studio.fetch, address }, pair))).toBe('StudioRefused code_invalid')
  studio.does = () => new Response('OK')
  expect(await codeOf(pairWithStudio({ fetch: studio.fetch, address }, pair))).toBe('StudioAway not_studio')
})
