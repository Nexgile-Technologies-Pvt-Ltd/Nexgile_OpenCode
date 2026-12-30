/** What can go wrong between a call and its answer, and which of the four ends each of it is: done, refused, not sent, or not known. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolConnector, ToolOutcome } from '../../../contracts/index.ts'
import type { HttpSettings } from '../index.ts'
import { answer, callOf, closedPort, connected, object, openWire, text, type SeenRequest, type WireServer } from './world.ts'

const GOOD = '{"id":"r-1"}'
const page = '<!doctype html><title>Sign in</title>'
const cutBy = (bytes: Uint8Array, count: number) => bytes.subarray(0, bytes.length - count)

type End = `${ToolOutcome['kind']}${string}`
interface Row {
  /** What the system does with the call, or a system of its own. */
  reply?: (request: SeenRequest, socket: import('node:net').Socket) => string | Uint8Array | void
  settings?: () => Promise<Partial<HttpSettings>>
  timeoutMs?: number
  call?: JsonObject
  read: End
  write: End
  /** How often a read asks. */
  reads: number
  /** How often a write with a key asks, when it is more than once. */
  keyed?: number
}

/** Three tries for what may pass, one for all else. A write is sent twice only when the system took no calls for now and knows its key. */
const ROWS: Record<string, Row> = {
  'nobody listens': { settings: async () => ({ url: `http://127.0.0.1:${await closedPort()}` }), read: 'not_sent not_reachable', write: 'not_sent not_reachable', reads: 0 },
  'the name has no address': { settings: async () => ({ url: 'http://ledger.invalid', tls: 'off' }), read: 'not_sent not_reachable', write: 'not_sent not_reachable', reads: 0 },
  'the time is over before the call leaves': { settings: async () => ({ sign_in: { oauth: { token_url: silent.url, client_id: 'made-up' } } }), timeoutMs: 200, read: 'not_sent timeout', write: 'not_sent timeout', reads: 0 },
  'the time is over before the answer': { reply: () => {}, timeoutMs: 200, read: 'not_known timeout', write: 'not_known timeout', reads: 1 },
  'the time is over in the middle of the answer': { reply: () => cutBy(answer(200, GOOD), 3), timeoutMs: 200, read: 'not_known timeout', write: 'not_known timeout', reads: 1 },
  'the connection is closed without an answer': { reply: (_, socket) => void socket.destroy(), read: 'not_known connection_lost', write: 'not_known connection_lost', reads: 3 },
  'the connection is reset without an answer': { reply: (_, socket) => void socket.resetAndDestroy(), read: 'not_known connection_lost', write: 'not_known connection_lost', reads: 3 },
  'the first line of the answer is cut': { reply: (_, socket) => void socket.end('HTTP/1.1 20'), read: 'not_known connection_lost', write: 'not_known connection_lost', reads: 3 },
  'the body is cut': { reply: (_, socket) => void socket.end(cutBy(answer(200, GOOD), 3)), read: 'not_known connection_lost', write: 'not_known connection_lost', reads: 3 },
  'the body in chunks is cut': { reply: (_, socket) => void socket.end('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\n\r\n5\r\n{"id"\r\n'), read: 'not_known connection_lost', write: 'not_known connection_lost', reads: 3 },
  'the answer is not HTTP': { reply: (_, socket) => void socket.end('SSH-2.0-OpenSSH_9.6\r\n\r\n'), read: 'not_known connection_lost', write: 'not_known connection_lost', reads: 3 },
  'the JSON is broken': { reply: () => answer(200, '{"id":"r-1"'), read: 'refused bad_answer', write: 'not_known bad_answer', reads: 1 },
  'a page comes in place of JSON': { reply: () => answer(200, page, { 'content-type': 'text/html' }), read: 'refused bad_answer', write: 'not_known bad_answer', reads: 1 },
  'the answer has another shape': { reply: () => answer(200, '{"result":[]}'), read: 'refused bad_answer', write: 'not_known bad_answer', reads: 1 },
  'the answer is a list and no object': { reply: () => answer(200, `[${GOOD}]`), read: 'refused bad_answer', write: 'not_known bad_answer', reads: 1 },
  'the answer is written in an unknown way': { reply: () => answer(200, GOOD, { 'content-type': 'application/json; charset=made-up-1' }), read: 'refused bad_answer', write: 'not_known bad_answer', reads: 1 },
  'nothing is in the answer': { reply: () => answer(204), read: 'refused bad_answer', write: 'done', reads: 1 },
  'a good status holds an error': { reply: () => answer(200, '{"error":"no money left"}'), call: { is_error: 'not is_missing(${output.error})' }, read: 'refused error_in_answer', write: 'refused error_in_answer', reads: 1 },
  'whether it is an error cannot be decided': { reply: () => answer(200, GOOD), call: { is_error: "${output.error} != ''" }, read: 'refused bad_answer', write: 'not_known bad_answer', reads: 1 },
  '301 to the same system': { reply: ({ line }) => (line.includes('/there') ? answer(200, GOOD) : answer(301, '', { location: '/there' })), read: 'done', write: 'not_known redirected', reads: 2 },
  '302 to a page to sign in at another host': { reply: () => answer(302, '', { location: `${other.url}/login` }), read: 'refused redirected', write: 'not_known redirected', reads: 1 },
  '303 to the same system': { reply: ({ line }) => (line.includes('/there') ? answer(200, GOOD) : answer(303, '', { location: '/there' })), read: 'done', write: 'not_known redirected', reads: 2 },
  '307 to another host': { reply: () => answer(307, '', { location: other.url }), read: 'refused redirected', write: 'refused redirected', reads: 1 },
  '308 to another host': { reply: () => answer(308, '', { location: other.url }), read: 'refused redirected', write: 'refused redirected', reads: 1 },
  'a redirect in a circle': { reply: () => answer(302, '', { location: '/again' }), read: 'refused redirected', write: 'not_known redirected', reads: 6 },
  'a redirect to nowhere': { reply: () => answer(302), read: 'refused redirected', write: 'not_known redirected', reads: 1 },
  '304': { reply: () => answer(304), read: 'refused redirected', write: 'not_known redirected', reads: 1 },
  '400': { reply: () => answer(400), read: 'refused server_refused', write: 'refused server_refused', reads: 1 },
  '401': { reply: () => answer(401), read: 'refused sign_in_needed', write: 'refused sign_in_needed', reads: 1 },
  '403': { reply: () => answer(403), read: 'refused not_allowed', write: 'refused not_allowed', reads: 1 },
  '404': { reply: () => answer(404), read: 'refused not_found', write: 'refused not_found', reads: 1 },
  '405': { reply: () => answer(405), read: 'refused server_refused', write: 'refused server_refused', reads: 1 },
  '407, from a proxy': { reply: () => answer(407), read: 'not_sent proxy_refused', write: 'not_sent proxy_refused', reads: 1 },
  '408': { reply: () => answer(408), read: 'not_known server_error', write: 'not_known server_error', reads: 3 },
  '409': { reply: () => answer(409), read: 'refused server_refused', write: 'refused server_refused', reads: 1 },
  '412': { reply: () => answer(412), read: 'refused version_changed', write: 'refused version_changed', reads: 1 },
  '413': { reply: () => answer(413), read: 'refused server_refused', write: 'refused server_refused', reads: 1 },
  '422': { reply: () => answer(422), read: 'refused server_refused', write: 'refused server_refused', reads: 1 },
  '425': { reply: () => answer(425), read: 'not_known server_error', write: 'not_known server_error', reads: 3 },
  '429': { reply: () => answer(429), read: 'refused too_many_calls', write: 'refused too_many_calls', reads: 3, keyed: 3 },
  '500': { reply: () => answer(500), read: 'not_known server_error', write: 'not_known server_error', reads: 3 },
  '501': { reply: () => answer(501), read: 'not_known server_error', write: 'not_known server_error', reads: 1 },
  '502': { reply: () => answer(502, page, { 'content-type': 'text/html' }), read: 'not_known system_away', write: 'not_known system_away', reads: 3 },
  '503': { reply: () => answer(503), read: 'not_known system_away', write: 'not_known system_away', reads: 3 },
  '504': { reply: () => answer(504), read: 'not_known system_away', write: 'not_known system_away', reads: 3 },
  '505': { reply: () => answer(505), read: 'not_known server_error', write: 'not_known server_error', reads: 1 },
  'a code that nobody knows': { reply: () => answer(599), read: 'not_known server_error', write: 'not_known server_error', reads: 3 },
}

const outputSchema = object({ id: text(), error: text() }, ['id'])
const endOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)
const wires: WireServer[] = []
let silent: WireServer
let other: WireServer
const seen: Record<string, Awaited<ReturnType<typeof play>>> = {}

async function play({ reply, settings, timeoutMs, call }: Row) {
  const wire = await openWire(reply ?? (() => {}))
  wires.push(wire)
  const more = await settings?.()
  const run = async (way: keyof Pick<ToolConnector, 'read' | 'write'>, key: string | null = null) => {
    // each with a line of its own: after "too many calls" the next one in the same line waits
    const { connector } = connected({ url: wire.url, ...more }, 'made-up-secret')
    const outcome = await connector[way](callOf({ method: way === 'read' ? 'GET' : 'POST', path: '/records', ...(key !== null && { key_sent_as: { header: 'Idempotency-Key' } }), ...call }, { id: 'r-1' }, { outputSchema, key, ...(timeoutMs === undefined ? {} : { timeoutMs }) }))
    return { end: endOf(outcome), outcome, calls: wire.seen.splice(0).length }
  }
  return { read: await run('read'), write: await run('write'), keyed: await run('write', 'k-1') }
}

beforeAll(async () => {
  ;[silent, other] = await Promise.all([openWire(() => {}), openWire(() => answer(200, GOOD))])
  await Promise.all(Object.entries(ROWS).map(async ([name, row]) => { seen[name] = await play(row) }))
}, 30_000)
afterAll(() => Promise.all([...wires, silent, other].map((wire) => wire.close())))

describe('each failure has its one end, a read is repeated when it may pass, and a write only when it is certain that nothing came of it', () => {
  for (const [name, row] of Object.entries(ROWS)) {
    test(name, () => {
      const { read, write, keyed } = seen[name]!
      expect({ read: read.end, reads: read.calls }).toEqual({ read: row.read, reads: row.reads })
      expect({ write: write.end, writes: write.calls }).toEqual({ write: row.write, writes: row.reads === 0 ? 0 : 1 })
      expect({ keyed: keyed.end, writes: keyed.calls }).toEqual({ keyed: row.write, writes: row.reads === 0 ? 0 : (row.keyed ?? 1) })
    })
  }

  test('nothing ever went to the host of a redirect', () => expect(other.seen).toEqual([]))

  test('every message is a sentence for a person, and names no address and no secret', () => {
    for (const { read, write } of Object.values(seen)) {
      for (const { outcome } of [read, write]) {
        if (outcome.kind === 'done') continue
        expect(outcome.message).toMatch(/^(The (system|connection|account|proxy|record|answer|service)|Whether) .*[.")]$/)
        expect(outcome.message).not.toMatch(/127\.0\.0\.1|made-up-secret/)
      }
    }
  })
})
