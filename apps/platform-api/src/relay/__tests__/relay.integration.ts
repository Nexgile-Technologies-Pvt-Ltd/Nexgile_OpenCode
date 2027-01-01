/**
 * SRC-10 (#913) against PostgreSQL, over HTTP: a customer's relay as platform-api sees it. The relay is made-up-relay.ts, which signs by
 * itself; the program is tried in relay-program.integration.ts.
 *
 * - Pairing: a code works once, for 15 minutes, and only the last one; two that send it at once are not both paired.
 * - Signed requests: another key, path, method, body or time, a second time, a removed relay and one that was replaced.
 * - Orders: at once, once, for this relay only; one that is not spoken of any more is given again, and given up after three times.
 * - Answers: a list, an original, readers; what a relay refuses is on the connection and in the audit log.
 * - Silence: a sync waits, somebody is told after an hour, once; an old version; the kill switch.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { RELAY_VERSION, type KnowledgeSource } from '@nexgile/platform-client'
import { addMember } from '../../../test/helpers/two-orgs.ts'
import { A, B, log, P, w } from '../../knowledge/__tests__/sync-world.ts'
import { ConnectorError } from '../../knowledge/connectors/connector.ts'
import { watchRelays } from '../jobs.ts'
import { RELAY_RELEASES } from '../versions.ts'
import { MadeUpRelay, SPACE } from './made-up-relay.ts'
import { app, call, closeRelayWorld, codeOf, create, flip, ok, openRelayWorld, paired, relays, shown } from './relay-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openRelayWorld('relay'), 120_000)
afterAll(closeRelayWorld)
beforeEach(async () => {
  w.clock.now += 3_600_000
  await w.t.admin`delete from knowledge_connections where org_id in (${A}, ${B})`
  await flip('specs.knowledge_relay', true)
})

const MINUTE = 60_000
/** The version that the made-up relay says. */
const BEFORE = RELAY_RELEASES.at(-2)!.version
const soon = () => ({ signal: AbortSignal.timeout(20_000) })
const LIST = { do: 'list' as const, source: 'wiki', marker: null, runId: '01934f5e-7a1b-7c3d-8e9f-000000000001' }
const list = (id: string, over: object = {}) => relays.ask<'list'>(A, id, { ...LIST, ...over }, soon())
const read = (id: string) => relays.ask<'read'>(A, id, { do: 'read', source: 'wiki', item: { externalId: '7', version: '2' }, maxBytes: 1000 }, soon())
const problem = async (work: Promise<unknown>): Promise<string> => work.then(() => 'none', (err: unknown) => (err instanceof ConnectorError ? err.code : `not a connector error: ${String(err)}`))
const reasonOf = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.details?.reason ?? sent.body?.error?.details?.[0]?.reason ?? sent.body?.error?.code]
const EMPTY = { listed: { items: [], marker: null, more: false } }
const rows = async (table: 'relay_orders' | 'relay_nonces' | 'relays') => Number(((await w.t.admin.unsafe(`select count(*)::int as n from ${table}`)) as Array<{ n: number }>)[0]!.n)
const audits = async (action: string, id: string) => [...((await w.t.admin`select details, actor_type, outcome from audit_events where org_id = ${A} and action = ${action} and target_id = ${id} order by occurred_at, id`) as Array<{ details: any; actor_type: string; outcome: string }>)]
const objects = async () => ((await w.t.admin`select id from objects where org_id = ${A} and class = 'relay_file' and state = 'ready'`) as unknown[]).length
async function until(what: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await what()) return
    await Bun.sleep(25)
  }
  throw new Error('it did not come')
}

describe('pairing', () => {
  test('an Admin makes a relay with a name, and nothing else is asked for', async () => {
    const made = await create('Plant in Ulm')
    expect(made).toMatchObject({ kind: 'relay', name: 'Plant in Ulm', state: 'failing', lastErrorCode: 'relay_unpaired', places: [], relay: { pairedAt: null, version: null, lastSeenAt: null, waiting: 0, refused: null, codeExpiresAt: null } })
    expect((await call('POST', '/knowledge-connections', { kind: 'relay', name: 'With more', address: 'https://wiki.plant.test' })).status).toBe(400)
    expect((await call('POST', '/knowledge-connections', { kind: 'relay', name: 'Plant in Ulm' })).status).toBe(409)
  })

  test('only an Owner or Admin of the organisation gets a code', async () => {
    const { id } = await create()
    for (const who of [P.editor, P.viewer]) expect((await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, who)).status).toBe(403)
    expect((await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, P.outsider)).status).toBe(404)
    expect((await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, null)).status).toBe(401)
    expect((await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, P.outsider, B)).status).toBe(404)
    expect((await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, P.owner)).status).toBe(200)
  })

  test('a code works once', async () => {
    const { id, name } = await create()
    const code = await codeOf(id)
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/)
    const [relay, other] = [new MadeUpRelay(app, w.clock), new MadeUpRelay(app, w.clock)]
    expect(await relay.pair(code)).toMatchObject({ status: 200, body: { name } })
    expect(reasonOf(await other.pair(code))).toEqual([400, 'code_invalid'])
    expect((await relay.work({ free: 0 })).status).toBe(200)
    // the second changed nothing
    expect((await shown(id)).relay).toMatchObject({ version: BEFORE, codeExpiresAt: null })
  })

  test('two that send it at the same moment are not both paired', async () => {
    const code = await codeOf((await create()).id)
    const all = Array.from({ length: 6 }, () => new MadeUpRelay(app, w.clock))
    const sent = await Promise.all(all.map((r) => r.pair(code)))
    expect(sent.map((s) => s.status).sort()).toEqual([200, 400, 400, 400, 400, 400])
  })

  test('not after 15 minutes', async () => {
    const { id } = await create()
    const code = await codeOf(id)
    w.clock.now += 15 * MINUTE + 1
    expect(reasonOf(await new MadeUpRelay(app, w.clock).pair(code))).toEqual([400, 'code_invalid'])
    const next = await codeOf(id)
    w.clock.now += 15 * MINUTE - 1000
    expect((await new MadeUpRelay(app, w.clock).pair(next)).status).toBe(200)
  })

  test('a code of somebody who left the organisation does not work (LST-5)', async () => {
    const leaver = await w.signIn(`leaver-${crypto.randomUUID().slice(0, 8)}@relay.test`)
    await addMember(w, A, leaver, 'admin')
    const { id } = await create()
    const { code } = ok(await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, leaver))
    ok(await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${leaver.userId}`), 204)
    expect(reasonOf(await new MadeUpRelay(app, w.clock).pair(code))).toEqual([400, 'code_invalid'])
    expect((await new MadeUpRelay(app, w.clock).pair(await codeOf(id))).status).toBe(200)
  })

  test('a code of somebody who is no Admin any more does not work either', async () => {
    const admin = await w.signIn(`admin-${crypto.randomUUID().slice(0, 8)}@relay.test`)
    await addMember(w, A, admin, 'admin')
    const { id } = await create()
    const { code } = ok(await call('POST', `/knowledge-connections/${id}/pairing-code`, undefined, admin))
    ok(await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/members/${admin.userId}`, { role: 'editor' }))
    expect(reasonOf(await new MadeUpRelay(app, w.clock).pair(code))).toEqual([400, 'code_invalid'])
    ok(await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/members/${admin.userId}`, { role: 'admin' }))
    expect((await new MadeUpRelay(app, w.clock).pair(code)).status).toBe(200)
  })

  test('only the last code works, and a code of a removed connection does not', async () => {
    const { id } = await create()
    const [first, second] = [await codeOf(id), await codeOf(id)]
    expect((await new MadeUpRelay(app, w.clock).pair(first)).status).toBe(400)
    ok(await call('DELETE', `/knowledge-connections/${id}?copies=delete`), 204)
    expect((await new MadeUpRelay(app, w.clock).pair(second)).status).toBe(400)
  })

  test('a made-up code, one in another form and a key that is none are refused in the same way for everybody', async () => {
    const relay = new MadeUpRelay(app, w.clock)
    expect(reasonOf(await relay.pair('AAAA-BBBB-CCCC-DDDD'))).toEqual([400, 'code_invalid'])
    expect((await relay.pair("' or 1=1 --")).status).toBe(400)
    const code = await codeOf((await create()).id)
    expect((await relay.pair(code, { publicKey: 'short' })).status).toBe(400)
    expect((await relay.pair(code, { version: 'one' })).status).toBe(400)
    // none of them used the code up
    expect((await relay.pair(code)).status).toBe(200)
  })

  test('the code is in no answer but its own, and in no row and no log line', async () => {
    const { id } = await create()
    const code = await codeOf(id)
    expect(JSON.stringify(await shown(id))).not.toContain(code)
    expect(JSON.stringify(await w.t.admin`select * from relays`)).not.toContain(code)
    expect(JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A}`)).not.toContain(code)
    expect(JSON.stringify(log.lines)).not.toContain(code)
    expect((await shown(id)).relay?.codeExpiresAt).toBe(new Date(w.clock.now + 15 * MINUTE).toISOString())
  })

  test('who made a code, and that a relay was paired, are in the audit log', async () => {
    const { id } = await paired()
    await codeOf(id)
    expect(await audits('specs.knowledge.relay_code_made', id)).toMatchObject([{ details: { again: false }, actor_type: 'user' }, { details: { again: true } }])
    expect(await audits('specs.knowledge.relay_paired', id)).toMatchObject([{ details: { version: BEFORE, again: false }, actor_type: 'system' }])
  })

  test('noise is limited for each address', async () => {
    const relay = new MadeUpRelay(app, w.clock)
    const sent = await Promise.all(Array.from({ length: 12 }, () => relay.pair('AAAA-BBBB-CCCC-DDDD', {}, '10.77.0.1')))
    expect(sent.filter((s) => s.status === 429).length).toBe(2)
  })
})

describe('signed requests', () => {
  test('nothing is accepted that this relay did not sign, for this path, this body and now', async () => {
    const { relay } = await paired()
    const other = generateKeyPairSync('ed25519').privateKey
    const before = await rows('relay_nonces')
    expect(reasonOf(await relay.work({ free: 0 }, { key: other }))).toEqual([401, 'signature_invalid'])
    expect(reasonOf(await relay.work({ free: 0 }, { signed: { path: '/api/v1/relay/pair' } }))).toEqual([401, 'signature_invalid'])
    expect(reasonOf(await relay.work({ free: 0 }, { signed: { method: 'PUT' } }))).toEqual([401, 'signature_invalid'])
    expect(reasonOf(await relay.work({ free: 0 }, { signed: { body: '{}' } }))).toEqual([401, 'signature_invalid'])
    expect(reasonOf(await relay.work({ free: 0 }, { headers: { 'x-relay-signature': '' } }))).toEqual([401, 'signature_invalid'])
    expect(reasonOf(await relay.work({ free: 0 }, { relayId: crypto.randomUUID() }))).toEqual([401, 'relay_unknown'])
    // only the one whose signature was good had its word written down: the body that came was another
    expect(await rows('relay_nonces')).toBe(before + 1)
    const res = await app.fetch('http://api.test/api/v1/relay/work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: relay.workBody() })
    expect(res.status).toBe(401)
    expect((await relay.work({ free: 0 })).status).toBe(200)
  })

  test('a recorded request is refused the second time', async () => {
    const { relay } = await paired()
    const again = { nonce: 'a-word-that-is-used-twice', time: w.clock.now }
    expect((await relay.work({ free: 0 }, again)).status).toBe(200)
    expect(reasonOf(await relay.work({ free: 0 }, again))).toEqual([401, 'replayed'])
    w.clock.now += 4 * MINUTE
    expect(reasonOf(await relay.work({ free: 0 }, again))).toEqual([401, 'replayed'])
    // later its time is too old, and the word is kept for as long as it is not
    w.clock.now += 2 * MINUTE
    expect(reasonOf(await relay.work({ free: 0 }, again))).toEqual([401, 'clock'])
    w.clock.now += 20 * MINUTE
    await relay.work({ free: 0 })
    expect(await rows('relay_nonces')).toBe(1)
  })

  // LST-4: at night one relay that waits rang the alarms for slow answers
  test('the time that a relay waits for work is no slowness of ours in the numbers', async () => {
    const { id, relay } = await paired()
    const { requestDuration } = app.deps.metrics
    const work = { route: 'relay.work', method: 'POST' }
    const before = requestDuration.observed(work)
    const waits = relay.work()
    await Bun.sleep(1_500)
    const asked = list(id)
    const orders = (await waits).body.orders as { id: string }[]
    const after = requestDuration.observed(work)
    expect([orders.length, after.count - before.count]).toEqual([1, 1])
    expect(after.sum - before.sum).toBeLessThan(1)
    await relay.answer(orders[0]!.id, EMPTY)
    await asked
  })

  test('of two that send the same at the same moment one is refused', async () => {
    const { relay } = await paired()
    const again = { nonce: 'both-at-the-same-time', time: w.clock.now }
    const sent = await Promise.all([relay.work({ free: 0 }, again), relay.work({ free: 0 }, again)])
    expect(sent.map((s) => s.status).sort()).toEqual([200, 401])
  })

  test('a clock that is wrong is told the time, and only who has the key', async () => {
    const { relay } = await paired()
    const wrong = await relay.work({ free: 0 }, { time: w.clock.now - 6 * MINUTE })
    expect(wrong.body.error.details).toEqual({ reason: 'clock', time: w.clock.now })
    expect(reasonOf(await relay.work({ free: 0 }, { time: w.clock.now + 6 * MINUTE }))).toEqual([401, 'clock'])
    expect(reasonOf(await relay.work({ free: 0 }, { time: w.clock.now + 6 * MINUTE, key: generateKeyPairSync('ed25519').privateKey }))).toEqual([401, 'signature_invalid'])
    expect((await relay.work({ free: 0 }, { time: w.clock.now - 4 * MINUTE })).status).toBe(200)
  })

  test("a removed relay's next request is refused", async () => {
    const { id, relay } = await paired()
    ok(await call('DELETE', `/knowledge-connections/${id}?copies=delete`), 204)
    expect(reasonOf(await relay.work())).toEqual([401, 'relay_unknown'])
    expect(await rows('relays')).toBe(0)
  })

  test('the program before is refused once another was paired', async () => {
    const { id, relay } = await paired()
    const next = new MadeUpRelay(app, w.clock)
    expect((await next.pair(await codeOf(id))).status).toBe(200)
    expect(next.relayId).toBe(relay.relayId)
    expect(reasonOf(await relay.work({ free: 0 }))).toEqual([401, 'signature_invalid'])
    expect((await next.work({ free: 0 })).status).toBe(200)
  })

  test('a request that is not of the protocol is refused, and says where, not what', async () => {
    const { relay } = await paired()
    const sent = await relay.work({ sources: [{ ...SPACE, name: 'A secret name', address: 'https://wiki.plant.test' }] })
    expect(sent.status).toBe(400)
    expect(JSON.stringify(sent.body)).not.toMatch(/secret|plant/)
    expect((await relay.send('POST', '/api/v1/relay/work', 'no json')).status).toBe(400)
    expect((await relay.send('POST', '/api/v1/relay/work', `{"version":"1.0.0","sources":[],"busy":[],"free":0,"x":"${'x'.repeat(70_000)}"}`)).status).toBe(413)
  })
})

describe('what the connection says', () => {
  test('the sources of the relay, its version and when it was heard of', async () => {
    const { id, relay } = await paired()
    relay.sources = [SPACE, { ref: 'files', kind: 'files', name: 'Drawings\u0007 of the plant', problem: 'host_not_listed', readers: 'none' }]
    await relay.work({ free: 0 })
    const now = await shown(id)
    expect(now).toMatchObject({ state: 'ok', lastErrorCode: null, relay: { version: BEFORE, newest: RELAY_VERSION, endsAt: null, lastSeenAt: new Date(w.clock.now).toISOString() } })
    expect(now.places).toMatchObject([
      { ref: 'wiki', name: 'Wiki of the plant', access: 'read', system: 'confluence', readers: 'all' },
      { ref: 'files', access: 'none', system: 'files', problem: 'host_not_listed' },
    ])
    expect(now.places[1]!.name).not.toContain('\u0007')
    relay.sources = [{ ...SPACE, problem: 'credential_refused' }]
    await relay.work({ free: 0 })
    expect((await shown(id)).lastErrorCode).toBe('credential_refused')
  })

  test('a check asks nothing of the relay and says how it is', async () => {
    const { id, relay } = await paired()
    expect(ok(await call('POST', `/knowledge-connections/${id}/check`)).connection.lastErrorCode).toBeNull()
    w.clock.now += MINUTE
    expect(await shown(id)).toMatchObject({ state: 'ok', lastErrorCode: null })
    w.clock.now += 2 * MINUTE
    // the page that lists it does not call it working until somebody checks
    expect(await shown(id)).toMatchObject({ state: 'failing', lastErrorCode: 'relay_away' })
    expect(ok(await call('POST', `/knowledge-connections/${id}/check`)).connection.lastErrorCode).toBe('relay_away')
    await relay.work({ free: 0 })
    expect((await shown(id)).lastErrorCode).toBeNull()
  })

  test('a credential cannot be set, and another kind has no code', async () => {
    const { id } = await paired()
    expect((await call('PUT', `/knowledge-connections/${id}/credential`, { credential: { token: 'x' } })).status).toBeGreaterThanOrEqual(400)
  })
})

describe('orders', () => {
  test('come at once to a relay that waits, and once', async () => {
    const { id, relay } = await paired()
    const waiting = relay.work()
    await Bun.sleep(150)
    const began = performance.now()
    const asked = list(id)
    const sent = await waiting
    expect(performance.now() - began).toBeLessThan(900)
    expect(sent.body.orders).toEqual([{ ...LIST, id: expect.any(String) }])
    // while it is worked on nobody else gets it
    expect((await shown(id)).relay?.waiting).toBe(1)
    const [order] = sent.body.orders
    expect(await relay.work({ busy: [order.id], free: 7 }, {}, AbortSignal.timeout(1500))).toMatchObject({ body: { orders: [] } })
    expect((await relay.answer(order.id, EMPTY)).status).toBe(200)
    expect(await asked).toEqual(EMPTY.listed)
    expect(await rows('relay_orders')).toBe(0)
    // it is over: a second answer is for nobody
    expect((await relay.answer(order.id, EMPTY)).status).toBe(404)
  })

  test('two requests at once get different ones', async () => {
    const { id, relay } = await paired()
    const asked = Promise.all(Array.from({ length: 6 }, () => list(id)))
    await until(async () => (await rows('relay_orders')) === 6)
    const [a, b] = await Promise.all([relay.orders({ free: 3 }), relay.orders({ free: 3 })])
    expect(new Set([...a, ...b].map((o) => o.id)).size).toBe(6)
    for (const order of [...a, ...b]) await relay.answer(order.id, EMPTY)
    expect(await asked).toHaveLength(6)
  })

  test('are encrypted, with their answers', async () => {
    const { id, relay } = await paired()
    const asked = list(id, { marker: 'the-marker-of-the-relay' })
    const [order] = await relay.orders()
    expect(JSON.stringify(await w.t.admin`select encode(order_encrypted, 'escape') as o from relay_orders`)).not.toContain('the-marker')
    await relay.answer(order!.id, { listed: { items: [], marker: 'next', more: true } })
    expect(await asked).toMatchObject({ marker: 'next' })
  })

  test('of another relay are not there', async () => {
    const { id, relay } = await paired()
    const asked = problem(list(id))
    const [order] = await relay.orders()
    const other = await paired()
    expect((await other.relay.answer(order!.id, EMPTY)).status).toBe(404)
    expect((await other.relay.file(order!.id, new Uint8Array([1]))).status).toBe(404)
    expect((await other.relay.orders({ busy: [order!.id], free: 0 }))).toEqual([])
    await relay.answer(order!.id, { failed: 'unavailable' })
    expect(await asked).toBe('unavailable')
    // the relay's own log has the error under the same number
    expect(log.entries().filter(({ event }) => event === 'relay.order_failed').at(-1)).toMatchObject({ org_id: A, order_id: order!.id, reason: 'unavailable' })
  })

  test('one that the relay does not speak of any more is given again, and given up after three times', async () => {
    const { id, relay } = await paired()
    const asked = problem(list(id))
    const [first] = await relay.orders()
    w.clock.now += 91_000
    // as long as it is named it is not given to anybody
    const [again] = await relay.orders()
    expect(again!.id).toBe(first!.id)
    w.clock.now += 80_000
    expect(await relay.orders({ busy: [first!.id], free: 0 })).toEqual([])
    w.clock.now += 80_000
    expect(await relay.work({ busy: [first!.id], free: 0 })).toMatchObject({ body: { orders: [] } })
    w.clock.now += 91_000
    expect((await relay.orders()).map((o) => o.id)).toEqual([first!.id])
    w.clock.now += 91_000
    expect(await asked).toBe('unavailable')
    expect(await rows('relay_orders')).toBe(0)
  })

  test('are not given to a relay whose connection is paused', async () => {
    const { id, relay } = await paired()
    const asked = problem(list(id))
    await until(async () => (await rows('relay_orders')) === 1)
    ok(await call('POST', `/knowledge-connections/${id}/pause`))
    expect(await relay.orders()).toEqual([])
    ok(await call('POST', `/knowledge-connections/${id}/resume`))
    const [order] = await relay.orders()
    await relay.answer(order!.id, EMPTY)
    expect(await asked).toBe('none')
  })

  test('end when the connection is removed, and when nobody waits any more', async () => {
    const { id } = await paired()
    const asked = problem(list(id))
    await until(async () => (await rows('relay_orders')) === 1)
    ok(await call('DELETE', `/knowledge-connections/${id}?copies=delete`), 204)
    expect(await asked).toBe('unauthorized')
    const other = await paired()
    const gone = new AbortController()
    const given = relays.ask<'list'>(A, other.id, LIST, { signal: gone.signal }).then(() => 'done', () => 'ended')
    await until(async () => (await rows('relay_orders')) === 1)
    gone.abort()
    expect(await given).toBe('ended')
    expect(await rows('relay_orders')).toBe(0)
  })
})

describe('answers', () => {
  test('an original comes with its bytes, which are not kept', async () => {
    const { id, relay } = await paired()
    const asked = read(id)
    const [order] = await relay.orders()
    expect(order).toEqual({ do: 'read', id: order!.id, source: 'wiki', item: { externalId: '7', version: '2' }, maxBytes: 1000 })
    const bytes = new Uint8Array(700_000).map((_, i) => i % 251)
    expect((await relay.file(order!.id, bytes)).status).toBe(200)
    expect(await objects()).toBe(1)
    await relay.answer(order!.id, { read: { version: '3', modifiedAt: '2026-12-01T00:00:00.000Z', stateWords: ['Approved'] } })
    const { body, ...told } = await asked
    expect(told).toEqual({ version: '3', modifiedAt: '2026-12-01T00:00:00.000Z', stateWords: ['Approved'] })
    expect(Buffer.from(await new Response(body).arrayBuffer()).equals(Buffer.from(bytes))).toBe(true)
    await until(async () => (await objects()) === 0)
  })

  test('bytes that are not the ones that were signed are not taken', async () => {
    const { id, relay } = await paired()
    const asked = problem(read(id))
    const [order] = await relay.orders()
    expect(reasonOf(await relay.file(order!.id, new Uint8Array([1, 2, 3]), { digest: 'a'.repeat(64) }))).toEqual([401, 'signature_invalid'])
    expect(await objects()).toBe(0)
    // sent twice: the second one counts, and one is kept
    await relay.file(order!.id, new Uint8Array([1]))
    await relay.file(order!.id, new Uint8Array([2]))
    expect(await objects()).toBe(1)
    await relay.answer(order!.id, { failed: 'too_large' })
    expect(await asked).toBe('too_large')
    await until(async () => (await objects()) === 0)
  })

  test('an answer without its bytes, or to another question, is no answer', async () => {
    const { id, relay } = await paired()
    const asked = problem(read(id))
    const [order] = await relay.orders()
    await relay.answer(order!.id, { read: {} })
    expect(await asked).toBe('unavailable')
    const listing = problem(list(id))
    const [next] = await relay.orders()
    await relay.answer(next!.id, { read: {} })
    expect(await listing).toBe('unavailable')
  })

  test.each([
    ['throttled', 'throttled'], ['marker_expired', 'marker_expired'], ['unauthorized', 'unauthorized'], ['place_gone', 'place_gone'], ['not_found', 'unavailable'], ['a_word_of_a_later_version', 'unavailable'],
  ])('a list that failed with %s', async (failed, expected) => {
    const { id, relay } = await paired()
    const asked = list(id).catch((err: unknown) => err)
    const [order] = await relay.orders()
    await relay.answer(order!.id, { failed, retryAfter: '120' })
    expect(await asked).toMatchObject({ code: expected, ...(expected === 'throttled' ? { retryAfter: '120' } : {}) })
  })

  test('what the relay refuses by its own file is on the connection and in the audit log, once an hour', async () => {
    const { id, relay } = await paired()
    const refuse = async (reason: string) => {
      const asked = problem(list(id))
      const [order] = await relay.orders()
      await relay.answer(order!.id, { failed: reason })
      return asked
    }
    expect(await refuse('host_not_listed')).toBe('unauthorized')
    expect((await shown(id)).relay?.refused).toEqual({ at: new Date(w.clock.now).toISOString(), source: 'Wiki of the plant', reason: 'host_not_listed' })
    await refuse('host_not_listed')
    expect(await audits('specs.knowledge.relay_refused', id)).toMatchObject([{ details: { reason: 'host_not_listed', order: 'list', system: 'confluence' }, outcome: 'failure', actor_type: 'system' }])
    expect(await refuse('source_not_listed')).toBe('place_gone')
    expect(await audits('specs.knowledge.relay_refused', id)).toHaveLength(2)
  })
})

describe('a refusal and a request for work at the same moment', () => {
  test('do not wait for each other for ever: both take the row of the relay first', async () => {
    const { id, relay } = await paired()
    const asked = problem(list(id))
    const [order] = await relay.orders()
    // as the request for work does it: the relay, then the orders that it names as still busy
    const { answered } = await w.t.admin.begin(async (sql) => {
      await sql`update relays set last_seen_at = last_seen_at where connection_id = ${id}`
      const answered = relay.answer(order!.id, { failed: 'host_not_listed' })
      await until(async () => ((await w.t.admin`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as unknown[]).length > 0)
      await sql`update relay_orders set taken_until = taken_until where id = ${order!.id}`
      return { answered }
    })
    expect((await answered).status).toBeLessThan(300)
    expect(await asked).toBe('unauthorized')
  })
})

describe('silence', () => {
  test('a relay that was not heard of for two minutes is waited for, not failed', async () => {
    const { id, relay } = await paired()
    w.clock.now += 2 * MINUTE + 1
    expect(await list(id).catch((err: unknown) => err)).toMatchObject({ code: 'throttled', retryAfter: '60' })
    await relay.work({ free: 0 })
    const asked = problem(list(id))
    await until(async () => (await rows('relay_orders')) === 1)
    // it goes away while somebody waits
    w.clock.now += 2 * MINUTE + 1
    expect(await asked).toBe('throttled')
    expect(await rows('relay_orders')).toBe(0)
  })

  test('the row of a source says since when its relay is away, and nothing of that while the relay answers', async () => {
    const { id } = await paired()
    const source = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, kind, name, state, connection_id, wait_until, readers_rule) values (${source}, ${A}, 'relay', 'Handbook of the plant', 'active', ${id}, now() + interval '1 minute', 'everyone')`
    const sync = async () => (ok(await call('GET', '/knowledge-sources')).sources as KnowledgeSource[]).find((s) => s.id === source)!.sync!
    await w.t.admin`update relays set last_seen_at = now() where connection_id = ${id}`
    expect(await sync()).not.toHaveProperty('relayAwaySince')
    const seen = new Date(Date.now() - 20 * MINUTE)
    await w.t.admin`update relays set last_seen_at = ${seen} where connection_id = ${id}`
    expect((await sync()).relayAwaySince).toBe(seen.toISOString())
  })

  test('one that was never paired reads nothing', async () => {
    expect(await problem(list((await create()).id))).toBe('unauthorized')
  })

  test('somebody is told after an hour, once for each silence', async () => {
    const { id, relay } = await paired()
    const watch = () => watchRelays({ notifier: w.deps.notifier, logger: log.logger, now: () => w.clock.now, enabled: () => true }, w.t.db)
    const told = async () => ((await w.t.admin`select user_id, payload from notifications where org_id = ${A} and type = 'knowledge.relay_away' and payload->>'connectionId' = ${id}`) as Array<{ user_id: string }>).map((r) => r.user_id).sort()
    w.clock.now += 59 * MINUTE
    await watch()
    expect(await told()).toEqual([])
    // the page says it before that, as the Git page and "Check now" do
    expect(await shown(id)).toMatchObject({ state: 'failing', lastErrorCode: 'relay_away' })
    w.clock.now += 2 * MINUTE
    await watch()
    await watch()
    const people = [P.admin.userId, P.owner.userId].sort()
    expect(await told()).toEqual(people)
    expect(await shown(id)).toMatchObject({ state: 'failing', lastErrorCode: 'relay_away' })
    await relay.work({ free: 0 })
    expect((await shown(id)).lastErrorCode).toBeNull()
    w.clock.now += 61 * MINUTE
    await watch()
    expect(await told()).toEqual([...people, ...people].sort())
  })

  test('a program that was paired and never started is told of too, and a paused connection is not', async () => {
    const { id } = await create()
    await new MadeUpRelay(app, w.clock).pair(await codeOf(id))
    const other = await paired()
    ok(await call('POST', `/knowledge-connections/${other.id}/pause`))
    w.clock.now += 61 * MINUTE
    await watchRelays({ notifier: w.deps.notifier, logger: log.logger, now: () => w.clock.now, enabled: () => true }, w.t.db)
    const about = ((await w.t.admin`select distinct payload->>'connectionId' as id from notifications where org_id = ${A} and type = 'knowledge.relay_away'`) as Array<{ id: string }>).map((r) => r.id)
    expect(about).toContain(id)
    expect(about).not.toContain(other.id)
  })

  test('with the switch off no relay is heard and no order is written; on again, all goes on', async () => {
    const { id, relay } = await paired()
    await flip('specs.knowledge_relay', false)
    const refused = await relay.work({ free: 0 })
    expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
    expect(await problem(list(id))).toBe('unavailable')
    expect((await call('POST', '/knowledge-connections', { kind: 'relay', name: 'While it is off' })).status).toBe(403)
    expect((await call('POST', `/knowledge-connections/${id}/pairing-code`)).status).toBe(403)
    await flip('specs.knowledge_relay', true)
    expect((await relay.work({ free: 0 })).status).toBe(200)
  })
})
