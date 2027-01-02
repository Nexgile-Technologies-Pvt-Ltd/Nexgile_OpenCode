/** SRC-10 (#913): what the relay says to Nexgile: what is signed, a clock that is wrong, answers that are not Nexgile's. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { newKey, type Identity } from '../src/identity.ts'
import { Refused, Server } from '../src/server.ts'

interface Seen {
  method: string
  path: string
  headers: Headers
  body: Uint8Array
}
const seen: Seen[] = []
let answer: (at: number) => Response
let nexgile: Bun.Server<undefined>
beforeAll(() => {
  nexgile = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      seen.push({ method: req.method, path: new URL(req.url).pathname, headers: req.headers, body: await req.bytes() })
      return answer(seen.length)
    },
  })
})
afterAll(() => nexgile.stop(true))
beforeEach(() => {
  seen.length = 0
  answer = () => Response.json({ orders: [], newest: '1.0.0', endsAt: null })
})

const { publicKey, key } = newKey()
const me: Identity = { relayId: '01a2a3ce-64d7-70df-9a3d-13e55f458b13', server: '', name: 'Plant', key }
const server = (now?: () => number, path = '') => new Server(`http://127.0.0.1:${nexgile.port}${path}/`, now ? { now } : {})
const WORK = { version: '1.0.0', sources: [], busy: [], free: 8 }
const never = new AbortController().signal
const no = (status: number, code: string, details?: object, headers: Record<string, string> = {}) => Response.json({ error: { code, message: 'No.', requestId: 'x', ...(details ? { details } : {}) } }, { status, headers })
const refused = async (sent: Promise<unknown>): Promise<Refused> => {
  const err = await sent.then(() => null, (e: unknown) => e)
  if (!(err instanceof Refused)) throw new Error(`was not refused: ${String(err)}`)
  return err
}

/** As the server checks it, with nothing of the relay's own code. */
function holds({ method, path, headers, body }: Seen): boolean {
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'base64url')])
  const digest = createHash('sha256').update(body).digest('hex')
  const [time, nonce] = [headers.get('x-relay-time'), headers.get('x-relay-nonce')]
  return headers.get('x-relay-digest') === digest && verify(null, Buffer.from(`nexgile-relay-1\n${method}\n${path}\n${time}\n${nonce}\n${digest}`), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(headers.get('x-relay-signature')!, 'base64url'))
}

describe('a request', () => {
  test('is signed over all of it, with another word each time', async () => {
    const to = server()
    await to.work(me, WORK, never)
    await to.answer(me, 'a1', { failed: 'not_found' })
    await to.file(me, 'a1', { body: new Blob(['bytes']), digest: createHash('sha256').update('bytes').digest('hex') })
    expect(seen.map((s) => [s.method, s.path, holds(s), s.headers.get('x-relay-id')])).toEqual([
      ['POST', '/api/v1/relay/work', true, me.relayId],
      ['POST', '/api/v1/relay/orders/a1/answer', true, me.relayId],
      ['PUT', '/api/v1/relay/orders/a1/file', true, me.relayId],
    ])
    expect(new Set(seen.map((s) => s.headers.get('x-relay-nonce'))).size).toBe(3)
    expect(Buffer.from(seen[2]!.body).toString()).toBe('bytes')
  })

  test('holds nothing of the key', async () => {
    await server().work(me, WORK, never)
    const secret = key.export({ format: 'der', type: 'pkcs8' })
    const sent = JSON.stringify([...seen[0]!.headers]) + Buffer.from(seen[0]!.body).toString()
    for (const form of ['base64', 'base64url', 'hex'] as const) expect(sent).not.toContain(secret.subarray(-32).toString(form))
  })

  test('to pair is not signed, and says the public key only', async () => {
    answer = () => Response.json({ relayId: me.relayId, name: 'Plant', newest: '1.0.0' })
    // a later Nexgile says more than this version knows
    expect(await server().pair({ code: 'AAAA-BBBB-CCCC-DDDD', publicKey, version: '1.0.0' })).toEqual({ relayId: me.relayId, name: 'Plant' })
    expect(JSON.parse(Buffer.from(seen[0]!.body).toString())).toEqual({ code: 'AAAA-BBBB-CCCC-DDDD', publicKey, version: '1.0.0' })
    expect(seen[0]!.headers.get('x-relay-signature')).toBeNull()
  })
})

describe('a clock that is wrong', () => {
  test('is put right by the answer, for this request and the next ones', async () => {
    const real = 1_800_000_000_000
    answer = (n) => (n === 1 ? no(401, 'unauthenticated', { reason: 'clock', time: real }) : Response.json({ orders: [], newest: '1.0.0', endsAt: null }))
    const to = server(() => real - 7_200_000)
    await to.work(me, WORK, never)
    await to.work(me, WORK, never)
    expect(seen.map((s) => Number(s.headers.get('x-relay-time')))).toEqual([real - 7_200_000, real, real])
    expect(seen.every(holds)).toBe(true)
  })
  test('is tried once: a second no is a no', async () => {
    answer = () => no(401, 'unauthenticated', { reason: 'clock', time: 5 })
    expect(await refused(server().work(me, WORK, never))).toMatchObject({ status: 401, reason: 'clock' })
    expect(seen).toHaveLength(2)
  })
})

describe('an answer', () => {
  test('that is a no has its code, its reason and how long to wait', async () => {
    answer = () => no(429, 'rate_limited', undefined, { 'retry-after': '17' })
    expect(await refused(server().work(me, WORK, never))).toMatchObject({ status: 429, code: 'rate_limited', reason: null, retryAfterSeconds: 17 })
    answer = () => no(401, 'unauthenticated', { reason: 'relay_unknown' })
    expect(await refused(server().work(me, WORK, never))).toMatchObject({ status: 401, reason: 'relay_unknown', retryAfterSeconds: null })
    answer = () => no(503, 'unavailable', undefined, { 'retry-after': '99999999' })
    expect((await refused(server().work(me, WORK, never))).retryAfterSeconds).toBe(3600)
  })
  test('of something else on the way, such as a sign-in page, is not Nexgile\'s and is not followed', async () => {
    for (const other of [() => new Response('<html>Sign in</html>', { status: 302, headers: { location: 'https://portal.example.test/' } }), () => new Response('<html>', { status: 502 }), () => Response.json({ error: { code: 'x'.repeat(500), details: { reason: '<b>' } } }, { status: 400 })]) {
      answer = other
      expect(await refused(server().work(me, WORK, never))).toMatchObject({ code: 'unknown', reason: null })
    }
    expect(seen).toHaveLength(3)
    // also a page that comes with a yes, an empty one, and somebody else's JSON
    for (const page of ['<html>Welcome</html>', '', '{"ok":true}', 'null', '[]']) {
      answer = () => new Response(page)
      expect([page, await refused(server().work(me, WORK, never))]).toMatchObject([page, { status: 200, code: 'unknown' }])
      expect(await refused(server().pair({ code: '7Q2M-K4TP-9XWA-3FHB', publicKey, version: '1.0.0' }))).toMatchObject({ status: 200, code: 'unknown' })
    }
  })
  test('of a later Nexgile: what is known is done, and what is not is told apart, never done in part', async () => {
    const [known, other, more] = [{ do: 'list', id: me.relayId, source: 'wiki', marker: null, runId: me.relayId }, { do: 'fetch', id: me.relayId.replace('0', '1'), address: 'http://10.0.0.1/' }, { do: 'list', id: me.relayId.replace('0', '2'), source: 'wiki', marker: null, runId: me.relayId, only: 'drafts' }]
    answer = () => Response.json({ orders: [known, other, more], newest: '3.0.0', endsAt: null, note: 'new' })
    expect(await server().work(me, WORK, never)).toEqual({ orders: [known], unknown: [other.id, more.id], endsAt: null } as never)
    answer = () => Response.json({ orders: ['x'], newest: '1.0.0', endsAt: null })
    await expect(server().work(me, WORK, never)).rejects.toThrow()
  })
})
