/**
 * RPO-9 (#983) against PostgreSQL, over HTTP: Git servers behind a relay, as platform-api sees them. The relay is made-up-relay.ts; the program,
 * real Git and made-up servers are tried in git-relay-program.integration.ts.
 *
 * - The servers that a relay names, connecting one, and what the connection and its repositories say when the relay is away or gone.
 * - A request: once when it writes, again when it reads; what it sends along; an answer in parts, in this process and from another one.
 * - What another relay, another organisation, another workspace, a role or the switch may not.
 * - The address for a workspace, and events of the server's webhook.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { RELAY_LIMITS, type RelayOrder } from '@nexgile/platform-client'
import type { WorldApp } from '../../../test/helpers/two-orgs.ts'
import { A, B, log, P, w } from '../../knowledge/__tests__/sync-world.ts'
import { GitRelayError } from '../git-errors.ts'
import type { GitAsk } from '../asked.ts'
import { validateConnection } from '../../modules/git/token-validate.ts'
import { RelayService } from '../service.ts'
import { GIT_RELAY_PER_WORKSPACE_MINUTE } from '../workspace-git.ts'
import { clearGit, closeGitWorld, connectBody, connectedServer, create, gitTokens, HOST, openGitWorld, pairedWithGit, repository, TWO, workspaceWith } from './git-world.ts'
import { MadeUpRelay } from './made-up-relay.ts'
import { app, call, flip, ok, relays, shown } from './relay-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openGitWorld('git-relay'), 120_000)
afterAll(closeGitWorld)
beforeEach(clearGit)

const MINUTE = 60_000
const PART = RELAY_LIMITS.gitPartBytes
const text = (value: string) => new TextEncoder().encode(value)
const REFS = '/plant/control.git/info/refs?service=git-upload-pack'
const GET: GitAsk = { method: 'GET', path: REFS, writes: false, headers: { 'git-protocol': 'version=2', authorization: 'Basic a-token-of-the-asker', cookie: 'a=b' }, body: null }
const PUSH: GitAsk = { method: 'POST', path: '/plant/control.git/git-receive-pack', writes: true, headers: { 'content-type': 'application/x-git-receive-pack-request' }, body: text('0000PACK') }
const asks = (id: string | null, ask: Partial<GitAsk> = {}, signal: AbortSignal = AbortSignal.timeout(25_000), from: RelayService = relays, orgId = A) => from.git.request(orgId, id, 'gitlab', { ...GET, ...ask }, { signal })
const whole = async (body: Uint8Array | ReadableStream<Uint8Array>) => Buffer.from(await new Response(body as Uint8Array<ArrayBuffer>).arrayBuffer())
const failed = (once: Promise<unknown>): Promise<[string, string | null] | string> => once.then(() => 'none', (err: unknown) => (err instanceof GitRelayError ? [err.problem, err.since?.toISOString() ?? null] : `not of the relay: ${String(err)}`))
const answered = (body: Uint8Array | null, over: object = {}) => ({ git: { status: 200, headers: { 'content-type': 'application/x-git-upload-pack-advertisement' }, body: body && Buffer.from(body).toString('base64'), ...over } })
const count = async (table: 'relay_orders' | 'relay_parts') => Number(((await w.t.admin.unsafe(`select count(*)::int as n from ${table}`)) as Array<{ n: number }>)[0]!.n)
const objects = async () => ((await w.t.admin`select id from objects where org_id = ${A} and class = 'relay_file' and state = 'ready'`) as unknown[]).length
const jobs = async (kind: string, id: string) => ((await w.t.admin`select id from jobs where kind = ${kind} and payload::text like ${`%${id}%`}`) as unknown[]).length
async function until(what: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await what()) return
    await Bun.sleep(20)
  }
  throw new Error('it did not come')
}
/** The next order that the relay gets, of those for Git. */
async function nextOrder(relay: MadeUpRelay, over: object = {}): Promise<Extract<RelayOrder, { do: 'git' }>> {
  for (let i = 0; i < 20; i++) {
    const [order] = await relay.orders({ free: 0, freeGit: 1, wait: false, ...over })
    if (order) return order as Extract<RelayOrder, { do: 'git' }>
    await Bun.sleep(25)
  }
  throw new Error('no order came')
}
/** A second process of platform-api, for the same database. */
async function another<T>(use: (service: RelayService, its: WorldApp) => Promise<T>): Promise<T> {
  const service = new RelayService({
    db: w.t.db, auditSink: w.deps.auditSink, logger: log.logger, encryptForOrg: (tx, c, plain) => w.deps.keys.encryptForOrg(tx, c, plain), decryptForOrg: (tx, c, value) => w.deps.keys.decryptForOrg(tx, c, value),
    objects: () => w.deps.objects, now: () => w.clock.now, enabled: () => true, gitEnabled: () => true,
  })
  try {
    return await use(service, w.app({ deps: { relays: service } }))
  } finally {
    await service.close()
  }
}
/** The same relay, which happens to be answered by another process. */
const at = (relay: MadeUpRelay, its: WorldApp): MadeUpRelay => Object.assign(new MadeUpRelay(its, w.clock), { keys: relay.keys, publicKey: relay.publicKey, relayId: relay.relayId, git: relay.git })

// ── connecting ───────────────────────────────────────────────────────────────

describe('the Git servers of a relay', () => {
  const list = (who = P.owner as (typeof P)['owner'] | null, orgId = A) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/git/relays`)

  test('are listed with what is wrong with each, for an Owner or Admin of the organisation', async () => {
    const { id } = await pairedWithGit({ ...HOST, problem: 'credential_refused' })
    for (const who of [P.owner, P.admin]) expect(ok(await list(who))).toEqual({ items: [{ connectionId: id, name: (await shown(id)).name, lastSeenAt: new Date(w.clock.now).toISOString(), isAway: false, servers: [{ ref: 'gitlab', kind: 'gitlab', name: 'GitLab of the plant', address: 'https://git.plant.internal', problem: 'credential_refused', installationId: null }] }] })
    expect([(await list(P.editor)).status, (await list(P.viewer)).status, (await list(null)).status, (await list(P.outsider)).status]).toEqual([403, 403, 401, 404])
    expect(ok(await list(P.outsider, B))).toEqual({ items: [] })
    w.clock.now += 5 * MINUTE
    expect(ok(await list()).items[0]).toMatchObject({ isAway: true })
  })

  test('one is connected with the repositories of its file, and what each lets through', async () => {
    const c = await connectedServer()
    expect(c.repositories.map((r) => [r.fullName, r.canPush])).toEqual([['plant/control', true], ['plant/read-me', false]])
    const [installation] = ok(await call('GET', '/git/installations')).items
    expect(installation).toMatchObject({ provider: 'gitlab', connection: { baseUrl: 'https://git.plant.internal', host: 'git.plant.internal', credentialState: 'valid', canPush: true, relay: { connectionId: c.id, source: 'gitlab', webhooks: true, problem: null } } })
    // nothing that opens the server is here
    const [row] = (await w.t.admin`select username, relay_source from git_token_credentials where installation_id = ${c.installationId}`) as Array<{ username: string; relay_source: string }>
    expect(row).toEqual({ username: expect.any(String), relay_source: 'gitlab' })
    const listed = ok(await call('GET', '/repositories')).items
    expect(listed.map((r: any) => [r.fullName, r.canPush, r.htmlUrl, r.relay.problem])).toEqual(expect.arrayContaining([['plant/control', true, 'https://git.plant.internal/plant/control', null], ['plant/read-me', false, 'https://git.plant.internal/plant/read-me', null]]))
    expect(ok(await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/git/relays`)).items[0].servers[0].installationId).toBe(c.installationId)
  })

  test('only by an Owner or Admin, and only one of a relay of the organisation', async () => {
    const { id } = await pairedWithGit()
    const reason = async (body: object, who: (typeof P)['owner'] | null = P.owner, orgId = A) => {
      const r = await create(body, who, orgId)
      return [r.status, r.body?.error?.details?.[0]?.reason ?? r.body?.error?.code]
    }
    expect([await reason(connectBody(id), P.editor), await reason(connectBody(id), P.viewer), await reason(connectBody(id), null), await reason(connectBody(id), P.outsider)].map(([status]) => status)).toEqual([403, 403, 401, 404])
    expect(await reason(connectBody(id), P.outsider, B)).toEqual([400, 'relay_unknown'])
    expect(await reason(connectBody(id, 'other'))).toEqual([400, 'source_not_listed'])
    for (const wrong of [{ label: '   ' }, { label: '' }, { token: 'glpat-made-up-0001' }, { source: 'https://git.plant.internal' }]) expect([wrong, (await reason({ ...connectBody(id), ...wrong }))[0]]).toEqual([wrong, 400])
    expect(await count('relay_orders')).toBe(0)
  })

  test('twice is a conflict, also when two people do it at once', async () => {
    const { id, relay } = await pairedWithGit()
    const serving = relay.serve(async () => (await Bun.sleep(30), { repositories: { repositories: TWO, more: false, account: null } }))
    const both = await Promise.all([create(connectBody(id)), create(connectBody(id), P.admin)])
    await serving.stop()
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    const again = await create(connectBody(id))
    expect([again.status, again.body.error.details.reason]).toEqual([409, 'already_connected'])
  })

  test.each<[string, object, string]>([
    ['refuses the credential of the relay', { failed: 'credential_refused' }, 'credential_refused'],
    ['has none of the repositories', { repositories: { repositories: [], more: false, account: null } }, 'no_repository'],
    ['does not answer the relay', { failed: 'unreachable' }, 'unreachable'],
  ])('one that %s is not connected, and the page says why', async (_, answer, reason) => {
    const { id, relay } = await pairedWithGit()
    const serving = relay.serve(async () => answer as never)
    const made = await create(connectBody(id))
    await serving.stop()
    expect([made.status, made.body.error.details[0].reason]).toEqual([400, reason])
    expect(made.body.error.details[0].message).not.toBe('')
    expect((await w.t.admin`select 1 from git_installations where provider = 'gitlab'`).length).toBe(0)
  })

  test('with a relay that is away: at once, with since when', async () => {
    const { id } = await pairedWithGit()
    const since = new Date(w.clock.now)
    w.clock.now += 6 * MINUTE
    const made = await create(connectBody(id))
    expect([made.status, made.body.error.details[0].reason]).toEqual([400, 'relay_away'])
    expect(made.body.error.details[0].message).toContain(since.toISOString().slice(11, 16))
    expect(await count('relay_orders')).toBe(0)
  })

  test('refuses the credential of the relay later on: the Owner and the Admin are told that the relay needs a new one, once', async () => {
    const c = await connectedServer()
    const serving = c.relay.serve(async () => ({ failed: 'credential_refused' }) as never)
    const deps = { ...gitTokens, relay: relays.git, notifier: w.deps.notifier! }
    for (let i = 0; i < 2; i++) expect(await validateConnection(deps, A, c.installationId)).toEqual({ result: 'invalid', state: 'invalid' })
    await serving.stop()
    const told = (await w.t.admin`select payload from notifications where org_id = ${A} and type = 'git.token_invalid' and payload->>'installationId' = ${c.installationId}`) as Array<{ payload: { relay?: boolean } }>
    expect(told.map((n) => n.payload.relay)).toEqual([true, true])
  })

  test('another list, or another problem, is looked at again soon; the same one is not', async () => {
    const c = await connectedServer()
    const before = [await jobs('git.tokens.sync', c.installationId), await jobs('git.token.validate_one', c.installationId)]
    await c.relay.work({ free: 0, freeGit: 0 })
    expect([await jobs('git.tokens.sync', c.installationId), await jobs('git.token.validate_one', c.installationId)]).toEqual(before)
    w.clock.now += MINUTE
    c.relay.git = [{ ...HOST, list: 'b'.repeat(16) }]
    await c.relay.work({ free: 0, freeGit: 0 })
    expect((await jobs('git.tokens.sync', c.installationId)) + (await jobs('git.token.validate_one', c.installationId))).toBeGreaterThan(before[0]! + before[1]!)
  })
})

describe('what a repository says of its relay', () => {
  const of = async () => ok(await call('GET', '/repositories')).items.find((r: any) => r.fullName === 'plant/control').relay

  test('nothing is wrong; it is away since then; it speaks again', async () => {
    const c = await connectedServer()
    const { name } = await shown(c.id)
    expect(await of()).toEqual({ name, lastSeenAt: new Date(w.clock.now).toISOString(), problem: null })
    const since = new Date(w.clock.now).toISOString()
    w.clock.now += 6 * MINUTE
    expect(await of()).toEqual({ name, lastSeenAt: since, problem: 'relay_away' })
    await c.relay.work({ free: 0, freeGit: 0 })
    expect(await of()).toMatchObject({ problem: null })
  })

  test('its server has a problem, is not in the file any more, or the relay is gone', async () => {
    const c = await connectedServer()
    c.relay.git = [{ ...HOST, problem: 'unreachable' }]
    await c.relay.work({ free: 0, freeGit: 0 })
    expect(await of()).toMatchObject({ problem: 'unreachable' })
    c.relay.git = [{ ...HOST, ref: 'other' }]
    await c.relay.work({ free: 0, freeGit: 0 })
    expect(await of()).toMatchObject({ problem: 'source_not_listed' })
    ok(await call('DELETE', `/knowledge-connections/${c.id}?copies=keep`), 204)
    expect(await of()).toEqual({ name: null, lastSeenAt: null, problem: 'relay_missing' })
    expect(await failed(asks(null))).toEqual(['relay_missing', null])
  })

  test('a connection whose relay is gone goes on with another relay to the same server, and to no other', async () => {
    const c = await connectedServer()
    ok(await call('DELETE', `/knowledge-connections/${c.id}?copies=keep`), 204)
    const next = await pairedWithGit()
    const moved = async (host = HOST) => {
      next.relay.git = [host]
      await next.relay.work({ free: 0, freeGit: 0 })
      const serving = next.relay.serve(async () => ({ repositories: { repositories: TWO, more: false, account: null } }))
      const r = await app.call(P.owner, 'PUT', `/api/v1/orgs/${A}/git/connections/${c.installationId}/token`, { relay: { connectionId: next.id, source: 'gitlab' } })
      await serving.stop()
      return r
    }
    const other = await moved({ ...HOST, address: 'https://git.office.internal' })
    expect([other.status, other.body.error.details[0].reason]).toEqual([400, 'other_target'])
    expect((await moved()).status).toBe(200)
    expect(await of()).toMatchObject({ problem: null })
    // the repositories are the same rows
    expect(ok(await call('GET', '/repositories')).items.find((r: any) => r.fullName === 'plant/control').id).toBe(c.repositories[0]!.id)
  })
})

// ── a request ────────────────────────────────────────────────────────────────

describe('a request', () => {
  test('is an order without a credential, and its answer comes back', async () => {
    const { id, relay } = await pairedWithGit()
    const asked = asks(id)
    const order = await nextOrder(relay)
    expect(order).toEqual({ do: 'git', id: order.id, source: 'gitlab', method: 'GET', path: REFS, headers: { 'git-protocol': 'version=2' }, body: null })
    const secret = { 'set-cookie': 'session=1', 'content-type': 'text/plain' }
    expect((await relay.answer(order.id, answered(text('0000'), { headers: secret }))).status).toBe(200)
    const got = await asked
    expect([got.status, got.headers, (await whole(got.body)).toString()]).toEqual([200, { 'content-type': 'text/plain' }, '0000'])
    expect(await count('relay_orders')).toBe(0)
  })

  test('the words that the relay refuses with, and what the server answers', async () => {
    const { id, relay } = await pairedWithGit()
    for (const word of ['repository_not_listed', 'push_not_allowed', 'credential_refused', 'cut', 'a_later_word']) {
      const asked = failed(asks(id))
      await relay.answer((await nextOrder(relay)).id, { failed: word })
      expect(await asked).toEqual([word === 'a_later_word' ? 'unreachable' : word, null])
    }
    const denied = asks(id)
    await relay.answer((await nextOrder(relay)).id, answered(text('no'), { status: 403 }))
    expect((await denied).status).toBe(403)
    const moved = failed(asks(id))
    await relay.answer((await nextOrder(relay)).id, answered(text(''), { status: 302 }))
    expect(await moved).toEqual(['sent_on', null])
    expect(await count('relay_orders')).toBe(0)
  })

  test('one that reads is given again when the relay lost it; one that writes is cut, and is given once', async () => {
    const { id, relay } = await pairedWithGit()
    const reading = asks(id)
    const first = await nextOrder(relay)
    // the relay was started again: it asks for work, and names nothing
    expect((await nextOrder(relay)).id).toBe(first.id)
    await relay.answer(first.id, answered(text('ok')))
    expect((await reading).status).toBe(200)

    const writing = failed(asks(id, PUSH))
    const push = await nextOrder(relay)
    expect(push.body).toEqual({ inline: Buffer.from('0000PACK').toString('base64') })
    expect(await relay.orders({ free: 0, freeGit: 5, wait: false })).toEqual([])
    expect(await writing).toEqual(['cut', null])
    // it did the push after all: nobody waits
    expect((await relay.answer(push.id, answered(text('ok')))).status).toBe(404)
  })

  test('one that is worked on and named stays with the relay', async () => {
    const { id, relay } = await pairedWithGit()
    const writing = asks(id, PUSH)
    const push = await nextOrder(relay)
    for (let i = 0; i < 4; i++) {
      w.clock.now += MINUTE
      expect(await relay.orders({ free: 0, freeGit: 5, wait: false, busy: [push.id] })).toEqual([])
    }
    await relay.answer(push.id, answered(text('ok')))
    expect((await writing).status).toBe(200)
  })

  test('nobody takes it: the places are taken, or the relay went away', async () => {
    const { id, relay } = await pairedWithGit()
    const busy = failed(asks(id))
    await until(async () => (await count('relay_orders')) === 1)
    w.clock.now += 50_000
    await relay.work({ free: 0, freeGit: 0 })
    expect(await busy).toEqual(['busy', null])
    const since = new Date(w.clock.now).toISOString()
    // it asked for work every 25 seconds, so one that said nothing for this long is not busy: it stopped a moment ago
    w.clock.now += 1_000
    const stopped = failed(asks(id))
    await until(async () => (await count('relay_orders')) === 1)
    w.clock.now += 50_000
    expect(await stopped).toEqual(['relay_away', since])
    const away = failed(asks(id))
    await until(async () => (await count('relay_orders')) === 1)
    w.clock.now += 6 * MINUTE
    expect(await away).toEqual(['relay_away', since])
    expect(await failed(asks(id))).toEqual(['relay_away', since])
    expect(await count('relay_orders')).toBe(0)
  })

  test('whoever asked goes away: the order goes too', async () => {
    const { id, relay } = await pairedWithGit()
    const gone = new AbortController()
    const asked = asks(id, {}, gone.signal).catch(() => 'left')
    const order = await nextOrder(relay)
    gone.abort()
    expect(await asked).toBe('left')
    await until(async () => (await count('relay_orders')) === 0)
    expect((await relay.answer(order.id, answered(text('ok')))).status).toBe(404)
  })

  test('is not made while the switch is off, and one of another relay or organisation is not seen', async () => {
    const { id, relay } = await pairedWithGit()
    const { relay: stranger } = await pairedWithGit()
    const asked = asks(id)
    await until(async () => (await count('relay_orders')) === 1)
    expect(await stranger.orders({ free: 8, freeGit: 16, wait: false })).toEqual([])
    const order = await nextOrder(relay)
    for (const sent of [await stranger.answer(order.id, answered(text('x'))), await stranger.part(order.id, 0, text('x')), await stranger.end(order.id, 0), await stranger.body(order.id)]) expect(sent.status).toBe(404)
    await relay.answer(order.id, answered(text('ok')))
    expect((await asked).status).toBe(200)
    expect(await failed(asks(id, {}, undefined, relays, B))).toEqual(['relay_missing', null])
    await flip('cloud.git_relay', false)
    expect(await failed(asks(id))).toEqual(['turned_off', null])
    // documents go on
    expect((await relay.work({ free: 0, freeGit: 0 })).status).toBe(200)
  })
})

describe('what is sent along', () => {
  const long = crypto.getRandomValues(new Uint8Array(65_000))
  const pack = Buffer.concat(Array.from({ length: 6 }, () => long))

  test('a long push lies in storage until it is over, for this relay only', async () => {
    const { id, relay } = await pairedWithGit()
    const { relay: stranger } = await pairedWithGit()
    const pushed = asks(id, { ...PUSH, body: new Blob([pack]).stream() })
    const order = await nextOrder(relay)
    expect(order.body).toEqual({ bytes: pack.byteLength })
    expect(await objects()).toBe(1)
    expect((await stranger.body(order.id)).status).toBe(404)
    expect((await relay.body(order.id, { key: stranger.keys.privateKey })).status).toBe(401)
    // the relay may fetch it again: the first time broke off
    for (let i = 0; i < 2; i++) expect(Buffer.from((await relay.body(order.id)).bytes).equals(pack)).toBe(true)
    await relay.answer(order.id, answered(text('ok')))
    expect((await pushed).status).toBe(200)
    expect(await objects()).toBe(0)
    expect((await relay.body(order.id)).status).toBe(404)
  })

  test('that breaks off on the way here is no order at all', async () => {
    const { id, relay } = await pairedWithGit()
    let sent = 0
    const cut = new ReadableStream<Uint8Array>({ pull: (c) => (sent++ < 8 ? c.enqueue(long) : c.error(new Error('the workspace stopped'))) })
    await expect(asks(id, { ...PUSH, body: cut })).rejects.toThrow()
    expect([await count('relay_orders'), await objects(), await relay.orders({ free: 0, freeGit: 5, wait: false })]).toEqual([0, 0, []])
  })
})

describe('a long answer', () => {
  const noise = (bytes: number) => {
    const all = new Uint8Array(bytes)
    for (let from = 0; from < bytes; from += 65_536) crypto.getRandomValues(all.subarray(from, Math.min(bytes, from + 65_536)))
    return all
  }
  const cutIntoParts = (all: Uint8Array) => Array.from({ length: Math.ceil(all.byteLength / PART) }, (_, i) => all.subarray(i * PART, (i + 1) * PART))
  /** A relay that has begun to answer, and whoever reads it. */
  async function begun(from: RelayService = relays) {
    const { id, relay } = await pairedWithGit()
    const asked = asks(id, {}, undefined, from)
    const order = await nextOrder(relay)
    expect((await relay.answer(order.id, answered(null))).status).toBe(200)
    const got = await asked
    return { id, relay, order, body: got.body as ReadableStream<Uint8Array> }
  }

  test('comes in the right order, whichever part is first', async () => {
    const { relay, order, body } = await begun()
    const all = noise(PART * 3 + 77)
    const parts = cutIntoParts(all)
    const reading = whole(body)
    for (const i of [2, 1, 3, 0]) expect((await relay.part(order.id, i, parts[i]!)).body).toEqual({ state: 'taken' })
    expect((await relay.end(order.id, 4)).status).toBe(200)
    expect((await reading).equals(all)).toBe(true)
    await until(async () => (await count('relay_orders')) === 0)
  })

  test('from another process: the same, encrypted on the way, and nothing of it stays', async () => {
    await another(async (_, its) => {
      const { relay, order, body } = await begun()
      const there = at(relay, its)
      const all = noise(PART * 6 + 77)
      const parts = cutIntoParts(all)
      // the first four arrive before anybody reads, the first of all as the last
      for (const i of [1, 2, 3, 4, 0]) expect([i, (await there.part(order.id, i, parts[i]!)).body]).toEqual([i, { state: 'taken' }])
      const kept = (await w.t.admin`select part, body_encrypted as b from relay_parts where order_id = ${order.id}`) as Array<{ part: number; b: Uint8Array }>
      expect(kept).toHaveLength(5)
      expect(kept.some((row) => Buffer.from(row.b).includes(Buffer.from(parts[row.part]!.subarray(0, 32))))).toBe(false)
      const reading = whole(body)
      // each process gets some of them
      await relay.part(order.id, 5, parts[5]!)
      await there.part(order.id, 6, parts[6]!)
      expect((await there.end(order.id, 7)).status).toBe(200)
      expect((await reading).equals(all)).toBe(true)
      await until(async () => (await count('relay_parts')) === 0 && (await count('relay_orders')) === 0)
    })
  })

  test('nobody reads: no more than a few parts are here, and the relay is told to wait', async () => {
    const { relay, order, body } = await begun()
    const parts = cutIntoParts(noise(PART * 6))
    for (let i = 0; i < RELAY_LIMITS.gitPartsAhead; i++) expect((await relay.part(order.id, i, parts[i]!)).body).toEqual({ state: 'taken' })
    const early = relay.part(order.id, 4, parts[4]!)
    expect(await Promise.race([early, Bun.sleep(300)])).toBeUndefined()
    const reader = body.getReader()
    expect(Buffer.from((await reader.read()).value!).equals(parts[0]!)).toBe(true)
    expect((await early).body).toEqual({ state: 'taken' })
    await reader.cancel()
    // nobody reads any more, and the relay hears it
    await until(async () => (await count('relay_orders')) === 0)
    expect((await relay.part(order.id, 5, parts[5]!)).status).toBe(404)
  })

  test('nobody reads, in another process: the same', async () => {
    await another(async (_, its) => {
      const { relay, order, body } = await begun()
      const there = at(relay, its)
      const parts = cutIntoParts(noise(PART * 6))
      for (let i = 0; i < RELAY_LIMITS.gitPartsAhead; i++) expect((await there.part(order.id, i, parts[i]!)).body).toEqual({ state: 'taken' })
      const early = there.part(order.id, 4, parts[4]!)
      expect(await Promise.race([early, Bun.sleep(300)])).toBeUndefined()
      const reader = body.getReader()
      expect(Buffer.from((await reader.read()).value!).equals(parts[0]!)).toBe(true)
      expect((await early).body).toEqual({ state: 'taken' })
      await reader.cancel()
      await until(async () => (await count('relay_parts')) === 0)
    })
  })

  test('a part that comes as its reader goes: the relay hears that nobody reads', async () => {
    await another(async (_, its) => {
      const { relay, order } = await begun()
      const there = at(relay, its)
      let sent: ReturnType<typeof there.part> | undefined
      await w.t.admin.begin(async (going) => {
        await going`delete from relay_orders where id = ${order.id}`
        sent = there.part(order.id, 0, text('late'))
        // it waits for the row that is on its way out
        await until(async () => ((await w.t.admin`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like '%relay_%'`) as [{ n: number }])[0].n > 0)
      })
      expect((await sent!).status).toBe(404)
    })
  })

  test('a part that is sent twice counts once', async () => {
    const { relay, order, body } = await begun()
    const parts = cutIntoParts(noise(PART + 5))
    const reading = whole(body)
    for (const i of [0, 0, 1, 1, 0]) expect((await relay.part(order.id, i, parts[i]!)).status).toBe(200)
    await relay.end(order.id, 2)
    expect((await reading).byteLength).toBe(PART + 5)
  })

  test('that breaks off ends with an error, never as if it were whole', async () => {
    const ways: Array<[string, (relay: MadeUpRelay, order: string) => Promise<unknown>]> = [
      ['the relay says that the server broke off', (relay, order) => relay.end(order, 1, 'cut')],
      ['the relay was started again', (relay) => relay.work({ free: 0, freeGit: 0 })],
      ['nothing was heard of the relay any more', async () => void (w.clock.now += 2 * MINUTE)],
    ]
    for (const [way, happens] of ways) {
      const { relay, order, body } = await begun()
      const reader = body.getReader()
      await relay.part(order.id, 0, text('some'))
      expect(Buffer.from((await reader.read()).value!).toString()).toBe('some')
      await happens(relay, order.id)
      expect([way, await failed(reader.read())]).toEqual([way, ['cut', null]])
      await until(async () => (await count('relay_orders')) === 0)
    }
  })

  test('goes on for longer than an order lives, and longer than the relay may be silent', async () => {
    const { relay, order, body } = await begun()
    const reader = body.getReader()
    for (let i = 0; i < 20; i++) {
      w.clock.now += MINUTE
      await relay.work({ free: 0, freeGit: 0, busy: [order.id] })
      // as the reader's own beat does every half minute
      await w.t.admin`update relay_orders set expires_at = ${new Date(w.clock.now + 2 * MINUTE)} where id = ${order.id}`
      expect((await relay.part(order.id, i, text(`${i}`))).status).toBe(200)
      expect(Buffer.from((await reader.read()).value!).toString()).toBe(`${i}`)
    }
    await relay.end(order.id, 20)
    expect((await reader.read()).done).toBe(true)
  })

  test('that is longer than a part may be, or whose bytes are not the signed ones, is not taken', async () => {
    const { relay, order, body } = await begun()
    expect((await relay.part(order.id, 0, noise(PART + 1))).status).toBe(413)
    expect((await relay.part(order.id, 0, text('some'), { signed: { body: 'other' } })).status).toBe(401)
    await body.cancel()
  })
})

// ── a workspace ──────────────────────────────────────────────────────────────

describe('the address for a workspace', () => {
  /** What the runner's Git or its client asks, at the address that it was given. */
  const from = (cloneUrl: string, token: string | null, path: string, over: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array } = {}) =>
    app.fetch(`http://api.test${new URL(cloneUrl).pathname.replace(/\/plant\/.*$/, '')}${path}`, { method: over.method ?? 'GET', headers: { ...(token ? { authorization: `Basic ${Buffer.from(`nexgile-runner:${token}`).toString('base64')}` } : {}), ...over.headers }, ...(over.body ? { body: over.body as NonNullable<RequestInit['body']> } : {}) })
  const said = async (res: Response | Promise<Response>) => [(await res).status, await (await res).text()] as const

  test('a runner gets one address, a token of ours, and the address that people use', async () => {
    const c = await connectedServer()
    const r = await workspaceWith(c.repositories.map((x) => x.id))
    const base = r.repositories[0]!.cloneUrl.replace('/plant/control.git', '')
    expect(r.repositories.map((x) => [x.provider, x.fullName, x.mountPath, x.cloneUrl])).toEqual([['gitlab', 'plant/control', '/data/workspace/plant/control', `${base}/plant/control.git`], ['gitlab', 'plant/read-me', '/data/workspace/plant/read-me', `${base}/plant/read-me.git`]])
    expect(base).toEndWith(`/api/v1/git-relay/${c.installationId}`)
    const { credentials, unavailable } = await r.credentials()
    expect(unavailable ?? []).toEqual([])
    expect(credentials).toEqual([expect.objectContaining({ provider: 'gitlab', baseUrl: base, webUrl: 'https://git.plant.internal', repositories: ['plant/control', 'plant/read-me'] })])
    expect(JSON.stringify(credentials)).not.toContain('relay:')
  })

  test('Git and the REST API go through with it, in each way a client sends a token', async () => {
    const c = await connectedServer()
    const r = await workspaceWith([c.repositories[0]!.id])
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    const seen: Array<Extract<RelayOrder, { do: 'git' }>> = []
    const serving = c.relay.serve(async (order) => (seen.push(order as never), answered(text('0000'))))
    expect(await said(from(cloneUrl, token, REFS))).toEqual([200, '0000'])
    // in other letters it is the same repository, and the server is asked by its own name
    expect((await from(cloneUrl, token, '/Plant/Control.git/info/refs?service=git-upload-pack')).status).toBe(200)
    for (const headers of [{ 'private-token': token }, { authorization: `Bearer ${token}` }] as Record<string, string>[]) expect((await from(cloneUrl, null, '/api/v4/projects/plant%2Fcontrol/merge_requests?state=opened', { headers })).status).toBe(200)
    expect((await from(cloneUrl, null, '/api/v4/projects/7/merge_requests', { method: 'POST', headers: { 'private-token': token, 'content-type': 'application/json' }, body: '{"source_branch":"a","target_branch":"main"}' })).status).toBe(200)
    await serving.stop()
    expect(seen.map((o) => `${o.method} ${o.path}`)).toEqual([`GET ${REFS}`, `GET ${REFS}`, 'GET /api/v4/projects/plant%2Fcontrol/merge_requests?state=opened', 'GET /api/v4/projects/plant%2Fcontrol/merge_requests?state=opened', 'POST /api/v4/projects/7/merge_requests'])
    // the token of the workspace is for us alone
    expect(JSON.stringify(seen)).not.toContain(token)
    expect(JSON.stringify(seen)).not.toContain(Buffer.from(`nexgile-runner:${token}`).toString('base64'))
  })

  test('without a token Git is asked for one; a wrong one, one of another workspace and one of another organisation open nothing', async () => {
    const c = await connectedServer()
    const mine = await workspaceWith([c.repositories[0]!.id])
    const { cloneUrl } = mine.repositories[0]!
    const token = await mine.token()
    const none = await from(cloneUrl, null, REFS)
    expect([none.status, none.headers.get('www-authenticate')]).toEqual([401, 'Basic realm="Nexgile relay", charset="UTF-8"'])
    expect((await from(cloneUrl, 'nothing', REFS)).status).toBe(401)
    expect((await from(cloneUrl, `${token.slice(0, -3)}abc`, REFS)).status).toBe(401)
    // a person's session and API token are none for this
    expect((await app.call(P.owner, 'GET', new URL(cloneUrl).pathname + '/info/refs?service=git-upload-pack')).status).toBe(401)
    // another workspace with a repository of the same server
    const other = await workspaceWith([c.repositories[1]!.id])
    expect(await said(from(cloneUrl, await other.token(), REFS))).toEqual([404, 'This workspace has no such repository behind a relay.\n'])
    w.clock.now += 61 * MINUTE
    expect((await from(cloneUrl, token, REFS)).status).toBe(401)
    expect(await count('relay_orders')).toBe(0)
  })

  test('what is not of the workspace, not to be written, or no request of Git is refused before the relay is asked', async () => {
    const c = await connectedServer()
    const r = await workspaceWith([c.repositories[1]!.id])
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    const ask = (path: string, over: Parameters<typeof from>[3] = {}) => said(from(cloneUrl, token, path, over))
    expect(await ask('/plant/read-me.git/info/refs?service=git-receive-pack')).toEqual([403, expect.stringContaining('The relay allows reading this repository only')])
    expect((await ask('/plant/read-me.git/git-receive-pack', { method: 'POST', body: '0000' }))[1]).toContain('nothing can be pushed to it')
    expect((await ask('/plant/control.git/info/refs?service=git-upload-pack'))[1]).toContain('no such repository')
    expect(await ask('/api/v4/projects/8/variables', { headers: { 'private-token': token } })).toEqual([403, expect.stringContaining('The relay does not pass on this request.')])
    expect((await ask('/api/v4/projects/7'))[0]).toBe(404)
    expect((await ask('/api/v4/projects/8/merge_requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))[0]).toBe(403)
    expect(await ask('/plant/read-me.git/info/lfs/objects/batch', { method: 'POST', body: '{}' })).toEqual([501, expect.stringContaining('Git LFS')])
    expect((await ask('/')).at(0)).toBe(403)
    expect((await said(app.fetch(`http://api.test/api/v1/git-relay/${randomUUID()}${REFS}`, { headers: { authorization: `Bearer ${token}` } })))[1]).toContain('no such repository')
    expect((await app.fetch('http://api.test/api/v1/git-relay/none/x', { headers: { authorization: `Bearer ${token}` } })).status).toBe(404)
    expect(await count('relay_orders')).toBe(0)
  })

  test("a merge request's body: what leads elsewhere, and what is too long", async () => {
    const c = await connectedServer()
    const r = await workspaceWith([c.repositories[0]!.id])
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    const post = (body: string) => from(cloneUrl, token, '/api/v4/projects/7/merge_requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    expect((await post('{"source_branch":"a","target_branch":"main","target_project_id":8}')).status).toBe(403)
    expect((await post(JSON.stringify({ description: 'x'.repeat(1024 * 1024) }))).status).toBe(413)
    // Git still sends when it hears that a push is too long, and then prints nothing but the number
    const push = from(cloneUrl, token, '/plant/control.git/git-receive-pack', { method: 'POST', headers: { 'content-type': 'application/x-git-receive-pack-request', 'content-length': String(RELAY_LIMITS.gitBodyBytes + 1) }, body: '0000' })
    expect(await said(push)).toEqual([413, expect.stringContaining('push fewer commits at a time')])
    expect(await count('relay_orders')).toBe(0)
  })

  test('a text from a workspace gives GitLab no order: the path alone would not tell that it approves or merges', async () => {
    const c = await connectedServer()
    const r = await workspaceWith([c.repositories[0]!.id])
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    const sent: unknown[] = []
    const serving = c.relay.serve(async (order) => {
      const { body } = order as Extract<RelayOrder, { do: 'git' }>
      sent.push(JSON.parse(Buffer.from((body as { inline: string }).inline, 'base64').toString('utf8')))
      return answered(text('{}'))
    })
    const write = (method: string, path: string, body: string) => from(cloneUrl, token, `/api/v4/projects/7/merge_requests${path}`, { method, headers: { 'content-type': 'application/json' }, body })
    for (const [method, path, body] of [
      ['POST', '/3/notes', '{"body":"Fine.\\n/approve"}'], ['PUT', '/3/notes/4', '{"body":"/merge"}'], ['POST', '/3/discussions', '{"body":"  /approve","position":{"new_line":2}}'],
      ['PUT', '/3', '{"description":"Ready.\\n/merge\\n/label ~shop"}'], ['POST', '/3/notes', '{"body":"Nothing of it: a/b, 12 \\u00e9"}'], ['PUT', '/3/merge', '{"sha":"abc"}'],
      // the last one of two counts for GitLab as well as here, and only one goes on
      ['POST', '/3/notes', '{"body":"fine","body":"/approve"}'],
    ] as const) expect((await write(method, path, body)).status).toBe(200)
    await serving.stop()
    expect(sent).toEqual([
      { body: 'Fine.\n/\u200bapprove' }, { body: '/\u200bmerge' }, { body: '  /\u200bapprove', position: { new_line: 2 } },
      { description: 'Ready.\n/\u200bmerge\n/label ~shop' }, { body: 'Nothing of it: a/b, 12 \u00e9' }, { sha: 'abc' }, { body: '/\u200bapprove' },
    ])
    for (const what of ['approve', 'unapprove']) expect((await write('POST', `/3/${what}`, '{}')).status).toBe(403)
  })

  test('the relay is away, or turned off: Git prints it, and no order is written', async () => {
    const c = await connectedServer()
    const r = await workspaceWith([c.repositories[0]!.id])
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    await flip('cloud.git_relay', false)
    expect((await said(from(cloneUrl, token, REFS)))[1]).toContain('turned off')
    expect((await r.credentials()).unavailable).toEqual([expect.objectContaining({ provider: 'gitlab', reason: 'turned_off' })])
    await flip('cloud.git_relay', true)
    await c.relay.work({ free: 0, freeGit: 0 })
    w.clock.now += 6 * MINUTE
    const away = await from(cloneUrl, token, REFS)
    expect(await said(away)).toEqual([503, expect.stringMatching(/^The relay in the network of the Git server has not answered since \d{4}-\d\d-\d\d \d\d:\d\d UTC\./)])
    // the REST API says it with a status that the client tries again
    const api = await from(cloneUrl, token, '/api/v4/projects/7')
    expect([api.status, api.headers.get('retry-after')]).toEqual([503, '30'])
  })

  test('a repository that is taken away, and a workspace that is deleted, have nothing left at once', async () => {
    const c = await connectedServer()
    const r = await workspaceWith(c.repositories.map((x) => x.id))
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    await w.t.admin`delete from workspace_repositories where workspace_id = ${r.id} and repository_id = ${c.repositories[0]!.id}`
    expect((await said(from(cloneUrl, token, REFS)))[1]).toContain('no such repository')
    await w.t.admin`update workspaces set state = 'deleting' where id = ${r.id}`
    expect((await said(from(cloneUrl, token, '/plant/read-me.git/info/refs?service=git-upload-pack')))[1]).toContain('no such repository')
  })

  test('a server that lists its repositories with .git at the end is asked for them so', async () => {
    const plain = { ...HOST, ref: 'gitea', kind: 'generic' as const, address: 'https://gitea.plant.internal/code', webhooks: false }
    const c = await connectedServer(plain, [repository(1, 'team/app', { externalId: 'c'.repeat(64), clonePath: '/team/app.git' }), repository(2, 'team/bare', { externalId: 'd'.repeat(64), clonePath: '/team/bare' })])
    const r = await workspaceWith(c.repositories.map((x) => x.id))
    const token = await r.token()
    const seen: string[] = []
    const serving = c.relay.serve(async (order) => (seen.push((order as { path: string }).path), answered(text('0000'))))
    for (const { cloneUrl } of r.repositories) expect((await app.fetch(`http://api.test${new URL(cloneUrl).pathname}/info/refs?service=git-upload-pack`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200)
    await serving.stop()
    expect(seen.sort()).toEqual(['/team/app.git/info/refs?service=git-upload-pack', '/team/bare/info/refs?service=git-upload-pack'])
  })

  test('too many requests of one workspace are asked to wait', async () => {
    const c = await connectedServer()
    const r = await workspaceWith([c.repositories[0]!.id])
    const [{ cloneUrl }, token] = [r.repositories[0]!, await r.token()]
    await flip('cloud.git_relay', false)
    const got = new Map<number, number>()
    for (let i = 0; i < GIT_RELAY_PER_WORKSPACE_MINUTE + 5; i++) {
      const { status } = await from(cloneUrl, token, '/api/v4/projects/7')
      got.set(status, (got.get(status) ?? 0) + 1)
    }
    expect(got).toEqual(new Map([[503, GIT_RELAY_PER_WORKSPACE_MINUTE], [429, 5]]))
  })
})

// ── events ───────────────────────────────────────────────────────────────────

describe("an event of the server's webhook", () => {
  const [before, after] = ['a'.repeat(40), 'b'.repeat(40)]
  const event = (over: object = {}) => ({ source: 'gitlab', id: randomUUID(), event: 'Push Hook', content: { object_kind: 'push', ref: 'refs/heads/main', before, after, total_commits_count: 1, commits: [{ added: ['a.ts'], modified: [], removed: [] }], project: { id: 7, default_branch: 'main' } }, ...over })
  const kept = async () => (await w.t.admin`select provider, event, payload from webhook_deliveries where provider in ('gitlab', 'bitbucket') order by received_at`) as Array<{ provider: string; event: string; payload: any }>
  beforeEach(async () => void (await w.t.admin`delete from webhook_deliveries`))

  test('is kept once, for the job of a webhook that came from outside', async () => {
    const c = await connectedServer()
    const one = event()
    expect((await c.relay.event(one)).status).toBe(200)
    expect((await c.relay.event(one)).status).toBe(200)
    expect(await kept()).toEqual([{ provider: 'gitlab', event: 'Push Hook', payload: one.content }])
    expect(await jobs('gitlab.webhook', one.id)).toBe(1)
  })

  test('what a relay adds to it is not kept', async () => {
    const c = await connectedServer()
    const { content } = event()
    expect((await c.relay.event(event({ content: { ...content, user_email: 'ada@example.test', project: { id: 7, default_branch: 'main', web_url: 'https://evil.test' } } }))).status).toBe(200)
    expect((await kept())[0]!.payload).toEqual(content)
  })

  test('of a server that nobody connected, of another kind, or of another relay goes nowhere', async () => {
    const c = await connectedServer()
    expect((await c.relay.event(event({ source: 'other' }))).status).toBe(200)
    expect((await c.relay.event(event({ event: 'Wiki Page Hook' }))).status).toBe(200)
    const { relay: stranger } = await pairedWithGit()
    expect((await stranger.event(event())).status).toBe(200)
    expect((await c.relay.event(event(), { key: stranger.keys.privateKey })).status).toBe(401)
    expect(await kept()).toEqual([])
  })

  test('is not taken while the switch is off, so the relay sends it again', async () => {
    const c = await connectedServer()
    await flip('cloud.git_relay', false)
    expect((await c.relay.event(event())).status).toBe(403)
    expect(await kept()).toEqual([])
  })
})
