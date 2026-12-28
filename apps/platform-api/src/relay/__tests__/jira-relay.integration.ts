/**
 * A Jira Data Center that only a customer's relay reaches, against PostgreSQL and the made-up Jira (`test/fakes/fake-jira.ts`). The relay
 * is made of the parts of apps/relay that the program is made of; it runs in this process, and it alone can reach the Jira.
 *
 * - The connection: by the Jira that the relay's file names, without an address and without a token; what is refused, and why.
 * - Tickets are copied with their comments and files, and changes of work items get to them, as in a Jira that is called from here.
 * - What the file does not list, or lists for reading only, stays closed, whatever is asked.
 * - A relay that is away: the copying waits and goes on; one that was replaced or names the Jira no more says so.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitWork } from '../../../../relay/src/git/work.ts'
import { hostEntryOf } from '../../../../relay/src/hosts.ts'
import { newKey, type Identity } from '../../../../relay/src/identity.ts'
import { jiraServer } from '../../../../relay/src/jira/server.ts'
import { networkOf } from '../../../../relay/src/network.ts'
import { Server } from '../../../../relay/src/server.ts'
import { Worker } from '../../../../relay/src/worker.ts'
import type { JiraConfig } from '../../../../relay/src/config.ts'
import { P, A, add, answers, app, call, capture, clear, closeWorld, drain, get, items, net, one, openWorld, own, refusal, server, tokens, turnOf, w } from '../../trackers/__tests__/trackers-world.ts'
import { clearItems, item, patch, set, settings } from '../../trackers/sync/__tests__/sync-world.ts'
import { NOBODY, sending, settle, start, stop, writerIn, writerTokens } from '../../trackers/send/__tests__/send-world.ts'
import { RelayService } from '../service.ts'

setDefaultTimeout(60_000)
const ADDRESS = 'https://jira.fabrikam.test/tracker'
let relays: RelayService
let folder: string
let isOn = true
const PATH = `/knowledge-connections`
const here = (path: string) => `/api/v1/orgs/${A}${path}`

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'jira-relay-'))
  await openWorld('jira-relay', () => {
    relays = new RelayService({
      db: w.t.db,
      auditSink: w.deps.auditSink,
      logger: capture.logger,
      encryptForOrg: (tx, c, plain) => w.deps.keys.encryptForOrg(tx, c, plain),
      decryptForOrg: (tx, c, value) => w.deps.keys.decryptForOrg(tx, c, value),
      objects: () => w.deps.objects,
      now: Date.now,
      enabled: () => isOn,
    })
    return relays
  })
  // nobody but the relay finds the way to it
  net.route('jira.fabrikam.test', { addresses: [], port: server.port })
}, 120_000)
afterAll(async () => {
  await relays?.close()
  await closeWorld()
  if (folder) rmSync(folder, { recursive: true, force: true })
})

// ── the relay ────────────────────────────────────────────────────────────────

const running = new Set<() => Promise<void>>()
interface Running {
  /** Of the relay's connection. */
  id: string
  stop(): Promise<void>
}
let n = 0
/** Its file's Jiras, on a new connection or as the new program of one that is there. */
async function relayWith(jira: Array<Partial<JiraConfig>>, of?: string): Promise<Running> {
  const id = of ?? ((await call(P.owner, 'POST', here(PATH), { kind: 'relay', name: `Plant ${++n}` })).body.connection.id as string)
  const { code } = (await call(P.owner, 'POST', here(`${PATH}/${id}/pairing-code`))).body as { code: string }
  const { publicKey, key } = newKey()
  const nexgile = new Server('http://api.test', { fetch: ((url: string, init?: RequestInit) => app.fetch(url, init)) as typeof fetch })
  const { relayId, name } = await nexgile.pair({ code, publicKey, version: '1.3.0' })
  const me: Identity = { relayId, server: 'http://api.test', name, key }
  const ends = new AbortController()
  const network = networkOf([hostEntryOf('jira.fabrikam.test')!], { fetch: ((url: string, init?: RequestInit) => server.ask(url, init)) as typeof fetch })
  const log = { info: () => {}, warn: () => {} }
  const servers = jira.map((one) => jiraServer({ ref: 'jira', name: 'Jira of the plant', address: ADDRESS, token: tokens.own, projects: [{ key: 'SHOP', write: true }], ...one }, network))
  const git = new GitWork({ server: nexgile, servers: [], trackers: servers.map((s) => ({ ref: s.ref, told: s.told, server: s })), temp: folder, log, send: (once) => once() })
  const worker = new Worker({ server: nexgile, identity: () => me, sources: [], git, temp: join(folder, `temp-${relayId}`), log, sleep: (ms, signal) => Bun.sleep(Math.min(ms, 200)).then(() => signal.throwIfAborted()).catch(() => {}) }).run(ends.signal)
  const stops = async () => {
    running.delete(stops)
    ends.abort()
    await worker
  }
  running.add(stops)
  const end = Date.now() + 10_000
  while ((await relayOf(id))?.trackers?.length !== jira.length || (await relayOf(id))?.lastSeenAt === null) {
    if (Date.now() > end) throw new Error('the relay was not heard of')
    await Bun.sleep(20)
  }
  return { id, stop: stops }
}
const shown = async (id: string) => (await call(P.owner, 'GET', here(`${PATH}/${id}`))).body.connection
const relayOf = async (id: string) => (await shown(id)).relay as { trackers?: unknown[]; lastSeenAt: string | null; refused: { reason: string } | null } | undefined

const connectBody = (connectionId: string, more: object = {}) => ({ kind: 'jira_datacenter', name: `Our Jira ${++n}`, relay: { connectionId, source: 'jira' }, places: [], ...more })
const connect = async (relay: Running, more: object = {}): Promise<string> => {
  const a = await call(P.owner, 'POST', here(PATH), connectBody(relay.id, more))
  if (a.status !== 201) throw new Error(`connecting answered ${a.status} ${a.text}`)
  return a.body.connection.id as string
}
const refusedWith = async (body: object) => {
  const a = await call(P.owner, 'POST', here(PATH), body)
  return [a.status, a.body.error?.details?.[0]?.path, a.body.error?.details?.[0]?.reason]
}
/** What came to Jira, each kind of request once. */
const asked = () => [...new Set(server.seen.filter((s) => s.host === 'jira.fabrikam.test').map((s) => `${s.method} ${s.path.split('?')[0]!.replace(/\d{3,}/g, '#')}`))]

beforeEach(async () => {
  isOn = true
  await clear()
  await clearItems()
  sending.on = true
})
afterEach(async () => {
  for (const stops of [...running]) await stops()
})

describe('the connection', () => {
  test('is made with the Jira that the relay names: no address and no token is asked for, and none is kept', async () => {
    own.project('SHOP', 'Web shop')
    own.project('HR', 'People')
    const relay = await relayWith([{}])
    expect((await relayOf(relay.id))?.trackers).toEqual([{ ref: 'jira', kind: 'jira', name: 'Jira of the plant', address: ADDRESS, problem: null }])
    expect(await shown(relay.id)).toMatchObject({ state: 'ok', lastErrorCode: null })
    const id = await connect(relay)
    expect(await shown(id)).toMatchObject({ kind: 'jira_datacenter', state: 'ok', address: ADDRESS, credential: 'relay', credentialExpiresAt: null, through: { connectionId: relay.id, source: 'jira' }, excessRights: [], missingRights: [] })
    // of the two projects that the token opens, the file lists one
    const choices = await call(P.owner, 'GET', here(`${PATH}/${id}/tracker-projects`))
    expect(choices.body.projects.map((p: { key: string }) => p.key)).toEqual(['SHOP'])
    const kept = (await w.t.admin`select config::text as config from knowledge_connections where id = ${id}`) as Array<{ config: string }>
    expect(kept[0]!.config).not.toContain(tokens.own)
    const [audit] = (await w.t.admin`select details from audit_events where action = 'specs.knowledge.connection_created' and target_id = ${id}`) as Array<{ details: object }>
    expect(audit!.details).toMatchObject({ kind: 'jira_datacenter', sign_in: 'relay' })
  })

  test('says of each thing that is wrong what it is, at the field of the relay', async () => {
    own.project('SHOP', 'Web shop')
    const relay = await relayWith([{}, { ref: 'wrong', token: 'made-up-of-nobody' }, { ref: 'elsewhere', address: 'https://jira.example.test' }, { ref: 'nothing', projects: [{ key: 'GONE', write: false }] }])
    const at = (source: string) => ({ ...connectBody(relay.id), relay: { connectionId: relay.id, source } })
    expect(await refusedWith(at('other'))).toEqual([400, 'relay', 'not_on_relay'])
    expect(await refusedWith(at('wrong'))).toEqual([400, 'relay', 'relay_credential_refused'])
    expect(await refusedWith(at('elsewhere'))).toEqual([400, 'relay', 'host_not_listed'])
    expect(await refusedWith(at('nothing'))).toEqual([400, 'places', 'places_closed'])
    expect(await refusedWith({ ...connectBody(crypto.randomUUID()) })).toEqual([400, 'relay', 'relay_unpaired'])
    // both ways at once, or neither
    expect(await refusedWith({ ...at('jira'), address: ADDRESS })).toEqual([400, 'body.address', undefined])
    expect(await refusedWith({ ...at('jira'), credential: { token: tokens.own } })).toEqual([400, 'body.credential', undefined])
    expect((await refusedWith({ kind: 'jira_datacenter', name: 'Neither', places: [] }))[0]).toBe(400)
    // and one of an address inside the network is still refused without a relay
    expect((await refusedWith({ kind: 'jira_datacenter', name: 'Direct', address: ADDRESS, credential: { token: tokens.own }, places: [] }))[0]).toBe(400)
    isOn = false
    const off = await call(P.owner, 'POST', here(PATH), at('jira'))
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  })

  test('has no credential to replace, and a project that the file does not list is a closed one', async () => {
    own.project('SHOP', 'Web shop')
    own.project('HR', 'People')
    const relay = await relayWith([{}])
    expect(await refusedWith(connectBody(relay.id, { places: ['SHOP', 'HR'] }))).toEqual([400, 'places', 'places_closed'])
    const id = await connect(relay, { places: ['SHOP'] })
    const a = await call(P.owner, 'PUT', here(`${PATH}/${id}/credential`), { credential: { token: tokens.own } })
    expect([a.status, a.body.error.details[0].path]).toEqual([400, 'credential'])
    // the relay said no, which its page and the audit log tell
    expect((await relayOf(relay.id))?.refused).toMatchObject({ source: 'Jira of the plant', reason: 'project_not_listed' })
    const rows = (await w.t.admin`select details from audit_events where action = 'specs.knowledge.relay_refused' and target_id = ${relay.id}`) as Array<{ details: object }>
    expect(rows.map((r) => r.details)).toEqual([{ reason: 'project_not_listed', order: 'tracker', system: 'jira' }])
  })
})

/** A copied project, whose tickets come through the relay. */
async function copied(relay: Running, more: object = {}) {
  const shop = own.project('SHOP', 'Web shop')
  const keys = [shop.addTicket({ title: 'Refunds', status: 'To Do' }), shop.addTicket({ title: 'Pay later' })]
  const id = await connect(relay, more)
  const t = await add(id, shop.id)
  await drain(t.id)
  return { connectionId: id, id: t.id, shop, keys }
}

/** "Read again" on the page of the project. */
const readAgain = async (id: string) => {
  const a = await call(P.owner, 'POST', `${one(id)}/read`)
  if (a.status >= 300) throw new Error(`reading again answered ${a.status} ${a.text}`)
}

describe('its tickets', () => {
  test('are copied with comments and files, and only what the relay passes on comes to Jira', async () => {
    const relay = await relayWith([{}])
    const { id, shop, keys } = await copied(relay)
    expect(await get(id)).toMatchObject({ key: 'SHOP', state: 'active', tickets: 2 })
    expect((await items(id)).map((i) => [i.key, i.title])).toEqual([[keys[0], 'Refunds'], [keys[1], 'Pay later']])
    own.comment(keys[0]!, { text: 'Within 14 days.' })
    const file = own.attach(keys[0]!, { name: 'rules.md', type: 'text/markdown', bytes: new TextEncoder().encode('# Rules\n\nWithin 14 days.') })
    own.change(keys[0]!, { title: 'Refunds in 14 days' })
    await readAgain(id)
    await drain(id)
    const turn = await turnOf(P.editor)
    const ticket = SPECS_MCP_TOOLS.read_tracker_item.output.parse((await turn.call('read_tracker_item', { project: 'SHO', ticket: keys[0]! })).structuredContent)
    expect((await items(id))[0]!.title).toBe('Refunds in 14 days')
    expect([ticket.files.map((f) => f.name), JSON.stringify(ticket).includes('Within 14 days.')]).toEqual([['rules.md'], true])
    // a file is under another path of Jira, and is asked for with its ticket
    const brought = await turn.call('read_ticket_file', { project: 'SHO', ticket: keys[0]!, file, requestId: `req-${crypto.randomUUID()}` })
    expect([refusal(brought), SPECS_MCP_TOOLS.read_ticket_file.output.parse(brought.structuredContent).file.name]).toEqual([null, `${keys[0]} - rules.md`])
    expect(server.seen.every((s) => s.signIn === 'bearer')).toBeTrue()
    expect(asked().filter((line) => !/^(?:GET|POST) \/tracker\/rest\/api\/2\//.test(line))).toEqual(['GET /tracker/secure/attachment/#/rules.md'])
  })

  test('get the changes of their work items, once the file allows it; without that Start says so', async () => {
    writerIn(own)
    const closed = await relayWith([{ projects: [{ key: 'SHOP', write: false }] }])
    const { connectionId, id, keys } = await copied(closed)
    const mine = await item({ title: 'Refunds' }, `${ADDRESS}/browse/${keys[0]}`)
    await set(id, { on: true, owners: { ...NOBODY, title: 'nexgile', status: 'nexgile' } })
    await drain(id)
    await settle()
    // a relay's Jira has its writer in the relay's file, so none is asked for
    expect((await settings(id)).sending).toMatchObject({ on: false, writer: { relay: true, setBy: null, expiresAt: null } })
    const refused = await start(id, {})
    expect([refused.status, refused.body.error.details[0].reason]).toEqual([400, 'relay_writes_off'])
    const token = await start(id, { credential: { token: writerTokens.own } })
    expect([token.status, token.body.error.details[0].path]).toEqual([400, 'credential'])

    await closed.stop()
    await relayWith([{ writeToken: writerTokens.own }], closed.id)
    expect((await start(id, {})).status).toBe(200)
    expect((await patch(mine, { title: 'Refunds within 14 days', status: 'in_progress' })).status).toBe(200)
    expect(await settle()).toContain('done')
    expect(own.see(keys[0]!)).toMatchObject({ title: 'Refunds within 14 days', status: 'In Progress' })
    // with the token that may write, and nothing else was done with it
    expect(own.writes.map((x) => [x.what, x.by])).toEqual([['edit', 'Nexgile Writer'], ['move', 'Nexgile Writer']])
    // Stop has no token to forget
    expect((await stop(id, '?writer=delete')).sending).toMatchObject({ on: false, writer: { relay: true } })
    expect((await shown(connectionId)).state).toBe('ok')
  })

  test('wait while the relay is away, and come once it is back', async () => {
    const relay = await relayWith([{}])
    const { connectionId, id, shop, keys } = await copied(relay)
    await relay.stop()
    await w.t.admin`update relays set last_seen_at = now() - interval '10 minutes'`
    own.change(keys[0]!, { title: 'Refunds in 14 days' })
    await readAgain(id)
    expect(await drain(id, {}, 1).catch(() => 'waits')).toBe('waits')
    expect((await get(id)).run).toMatchObject({ state: 'waiting', waiting: { reason: 'relay_away' } })
    // a check says the same, and what was copied stays
    const checked = await call(P.owner, 'POST', here(`${PATH}/${connectionId}/check`))
    expect(checked.body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'relay_away' })
    await relayWith([{}], relay.id)
    await drain(id)
    expect((await items(id))[0]!.title).toBe('Refunds in 14 days')
    expect(await shown(connectionId)).toMatchObject({ state: 'ok', lastErrorCode: null })
  })

  test('stop when the file names the Jira no more, or another address says where it is now', async () => {
    const relay = await relayWith([{}])
    const { connectionId } = await copied(relay)
    await relay.stop()
    const other = await relayWith([{ ref: 'new-jira' }], relay.id)
    const gone = await call(P.owner, 'POST', here(`${PATH}/${connectionId}/check`))
    expect(gone.body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'not_on_relay' })
    await other.stop()
    await relayWith([{ address: 'https://jira.fabrikam.test/tracker/' }], relay.id)
    expect((await call(P.owner, 'POST', here(`${PATH}/${connectionId}/check`))).body.connection).toMatchObject({ state: 'ok', address: ADDRESS })
    // removed with its relay, it has no way any more
    expect((await call(P.owner, 'DELETE', here(`${PATH}/${relay.id}?copies=keep`))).status).toBeLessThan(300)
    expect((await call(P.owner, 'POST', here(`${PATH}/${connectionId}/check`))).body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'relay_unpaired' })
  })
})

test('no token of a Jira is in what Nexgile keeps, answers, logs or records', async () => {
  const kept = (await w.t.admin`
    select (select json_agg(k) from knowledge_connections k)::text || (select json_agg(r) from relays r)::text || coalesce((select json_agg(o) from relay_orders o)::text, '')
      || (select json_agg(e) from audit_events e)::text || (select json_agg(s) from tracker_sync s)::text as said`) as Array<{ said: string }>
  const all = [kept[0]!.said, ...answers, ...capture.lines.map((line) => JSON.stringify(line))].join('\n')
  expect(all.length).toBeGreaterThan(10_000)
  for (const token of [tokens.own, writerTokens.own]) expect(all).not.toContain(token)
})
