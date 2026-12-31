/**
 * Approved specs in a space of a Confluence Data Center that only a customer's relay reaches, against PostgreSQL and the made-up
 * Confluence (`test/fakes/fake-confluence.ts`). The relay is made of the parts of apps/relay that the program is made of; it runs in this
 * process, and it alone can reach the Confluence.
 *
 * - The place: by the space that the relay's file names, without an address, a space or a token; what is refused, and why.
 * - Pages, their pictures and the later versions get there, as in a Confluence that is called from here.
 * - The account of the relay can write in other spaces too: nothing is asked for there, whatever is wanted.
 * - A relay that is away: what is due waits and goes on; one that was replaced or names the space no more says so.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PublishConfig } from '../../../../../relay/src/config.ts'
import { GitWork } from '../../../../../relay/src/git/work.ts'
import { hostEntryOf } from '../../../../../relay/src/hosts.ts'
import { newKey, type Identity } from '../../../../../relay/src/identity.ts'
import { networkOf } from '../../../../../relay/src/network.ts'
import { spaceServer } from '../../../../../relay/src/publish/server.ts'
import { Server } from '../../../../../relay/src/server.ts'
import { Worker } from '../../../../../relay/src/worker.ts'
import { RelayConnector } from '../../../knowledge/connectors/relay.ts'
import { RelayService } from '../../../relay/service.ts'
import { MadeUpRelay } from '../../../relay/__tests__/made-up-relay.ts'
import {
  A, ADDRESS, answers, app, approve, audits, c, call, capture, clear, closeWorld, connections, errorOf, good, mayWrite, net, newSpec, openWorld, orgPath, P, pages, pageThere, publication, publishTo, reopen, run, server,
  targetsPath, TEXT, TOKEN, w, wikis, write, writes,
} from './publishing-world.ts'

setDefaultTimeout(60_000)
const KIND = 'confluence_datacenter'
let relays: RelayService
let folder: string
let isOn = true
const here = (rest = '') => orgPath(`/knowledge-connections${rest}`, A)

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'publish-relay-'))
  await openWorld('publ-relay', () => {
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
  net.route('confluence.fabrikam.test', { addresses: [], port: server.port })
}, 120_000)
afterAll(async () => {
  await relays?.close()
  const rows = (await w.t.admin`select details::text as details from audit_events where org_id = ${A} and (action like 'specs.publishing.%' or action like 'specs.knowledge.%')`) as Array<{ details: string }>
  const kept = [...rows.map((r) => r.details), ...capture.lines, ...app.lines, ...w.lines].join('\n')
  for (const text of ['falcon', 'Pay by card', 'fabrikam', 'Approved specs', 'Sales', TOKEN]) expect([text, kept.split('\n').find((l) => l.includes(text))]).toEqual([text, undefined])
  expect(answers.join('\n')).not.toContain(TOKEN)
  await closeWorld()
  rmSync(folder, { recursive: true, force: true })
}, 60_000)

// ── the relay ────────────────────────────────────────────────────────────────

const running = new Set<() => Promise<void>>()
interface Running {
  /** Of the relay's connection. */
  id: string
  stop(): Promise<void>
}
let n = 0
/** Its file's spaces, on a new connection or as the new program of one that is there. */
async function relayWith(spaces: Array<Partial<PublishConfig>>, of?: string): Promise<Running> {
  const id = of ?? (good(await call(P.owner, 'POST', here(), { kind: 'relay', name: `Plant ${++n}` }), 201).body.connection.id as string)
  const { code } = good(await call(P.owner, 'POST', here(`/${id}/pairing-code`))).body as { code: string }
  const { publicKey, key } = newKey()
  const nexgile = new Server('http://api.test', { fetch: ((url: string, init?: RequestInit) => app.fetch(url, init)) as typeof fetch })
  const { relayId, name } = await nexgile.pair({ code, publicKey, version: '1.3.0' })
  const me: Identity = { relayId, server: 'http://api.test', name, key }
  const ends = new AbortController()
  const network = networkOf([hostEntryOf('confluence.fabrikam.test')!], { fetch: ((url: string, init?: RequestInit) => server.ask(url, init)) as typeof fetch })
  const log = { info: () => {}, warn: () => {} }
  const servers = spaces.map((one) => spaceServer({ ref: 'specs', name: 'Wiki of the plant', address: ADDRESS[KIND], space: 'SPECS', token: TOKEN, ...one }, [], network))
  const git = new GitWork({ server: nexgile, servers: [], trackers: servers.map((s) => ({ ref: s.ref, told: s.told, server: s })), temp: folder, log, send: (once) => once() })
  const worker = new Worker({ server: nexgile, identity: () => me, sources: [], git, temp: join(folder, `temp-${relayId}`), log, sleep: (ms, signal) => Bun.sleep(Math.min(ms, 200)).then(() => signal.throwIfAborted()).catch(() => {}) }).run(ends.signal)
  const stops = async () => {
    running.delete(stops)
    ends.abort()
    await worker
  }
  running.add(stops)
  for (const end = Date.now() + 10_000; ; await Bun.sleep(20)) {
    const [heard] = (await w.t.admin`select version is not null and last_seen_at is not null and jsonb_array_length(trackers) = ${spaces.length} as heard from relays where connection_id = ${id}`) as Array<{ heard: boolean }>
    if (heard?.heard) break
    if (Date.now() > end) throw new Error('the relay was not heard of')
  }
  return { id, stop: stops }
}
const shown = async (id: string) => good(await call(P.owner, 'GET', here(`/${id}`))).body.connection
const relayOf = async (id: string) => (await shown(id)).relay as { trackers?: unknown[]; lastSeenAt: string | null; refused: { reason: string } | null } | undefined
/** As if nothing was heard of it for ten minutes. */
const silent = (id: string) => w.t.admin`update relays set last_seen_at = now() - interval '10 minutes' where connection_id = ${id}`

const body = (relay: Pick<Running, 'id'>, over: object = {}) => ({ kind: KIND, name: `Plant wiki ${++n}`, relay: { connectionId: relay.id, source: 'specs' }, ...over })
const add = async (relay: Running) => good(await call(P.owner, 'POST', targetsPath(), body(relay)), 201).body.target as { id: string }
const refusedWith = async (given: object) => {
  const a = await call(P.owner, 'POST', targetsPath(), given)
  return [a.status, a.body.error?.details?.[0]?.path, a.body.error?.details?.[0]?.reason]
}
const target = async (id: string) => (good(await call(P.owner, 'GET', targetsPath())).body.targets as Array<{ id: string; problem: string | null; state: string }>).find((t) => t.id === id)!
/** What was asked of Confluence about a space, or a page, that is not the one of the file. */
const elsewhere = () => server.seen.filter((s) => /SALES/i.test(s.path)).map((s) => s.path)

beforeEach(async () => {
  isOn = true
  await clear()
  await w.t.admin`delete from knowledge_connections`
  // the account of the relay's token may write in every space
  mayWrite(KIND, ['SPECS', 'SALES'])
})
afterEach(async () => {
  for (const stops of [...running]) await stops()
})

describe('the place', () => {
  test('is made with the space that the relay names: no address, no space and no token is asked for, and none is kept', async () => {
    const relay = await relayWith([{}])
    expect((await relayOf(relay.id))?.trackers).toEqual([{ ref: 'specs', kind: 'confluence', name: 'Wiki of the plant', address: ADDRESS[KIND], space: 'SPECS', problem: null }])
    expect(await shown(relay.id)).toMatchObject({ state: 'ok', lastErrorCode: null })
    const { id } = await add(relay)
    expect(await target(id)).toMatchObject({
      kind: KIND, state: 'ok', problem: null, address: ADDRESS[KIND], credential: 'relay', credentialExpiresAt: null, through: { connectionId: relay.id, source: 'specs' }, elsewhere: [], place: { name: 'Approved specs', url: `${ADDRESS[KIND]}/display/SPECS` },
    })
    const [kept] = (await w.t.admin`select config::text as config from publish_targets where id = ${id}`) as Array<{ config: string }>
    expect(kept!.config).not.toContain(TOKEN)
    expect(await audits('target_added')).toEqual(expect.arrayContaining([expect.objectContaining({ kind: KIND, sign_in: 'relay', expires_at: null })]))
    // the account may write in SALES too, which the relay never lets it do; so nobody has to be asked for a smaller account
    expect(elsewhere()).toEqual([])
    expect(writes()).toEqual([])
  })

  test('what goes wrong is said at the relay, and nothing is stored', async () => {
    const relay = await relayWith([{}, { ref: 'gone', space: 'GONE' }, { ref: 'refused', token: 'made-up-and-wrong' }])
    expect(await refusedWith(body(relay, { relay: { connectionId: relay.id, source: 'other' } }))).toEqual([400, 'relay', 'not_on_relay'])
    expect(await refusedWith(body(relay, { relay: { connectionId: Bun.randomUUIDv7(), source: 'specs' } }))).toEqual([400, 'relay', 'relay_unpaired'])
    expect(await refusedWith(body(relay, { relay: { connectionId: relay.id, source: 'gone' } }))).toEqual([400, 'relay', 'places_closed'])
    expect(await refusedWith(body(relay, { relay: { connectionId: relay.id, source: 'refused' } }))).toEqual([400, 'relay', 'relay_credential_refused'])
    mayWrite(KIND, ['SALES'])
    expect(await refusedWith(body(relay))).toEqual([400, 'relay', 'place_read_only'])
    await silent(relay.id)
    await relay.stop()
    await silent(relay.id)
    expect(await refusedWith(body(relay))).toEqual([400, 'relay', 'relay_away'])
    // a relay and a token, or half of each
    for (const over of [{ address: ADDRESS[KIND], place: 'SPECS', credential: { token: TOKEN } }, { place: 'SPECS' }, { relay: undefined, place: 'SPECS' }, { credentialExpiresAt: '2027-12-01' }]) expect([over, (await call(P.owner, 'POST', targetsPath(), body(relay, over))).status]).toEqual([over, 400])
    expect(good(await call(P.owner, 'GET', targetsPath())).body.targets).toEqual([])
  })

  test('with relays turned off none is added; one that is there has no sign-in to replace here', async () => {
    const relay = await relayWith([{}])
    const { id } = await add(relay)
    const change = await call(P.owner, 'PUT', targetsPath(`/${id}/credential`), { credential: { token: 'made-up-new-token' } })
    expect([change.status, change.body.error.details[0].path]).toEqual([400, 'credential'])
    isOn = false
    expect(errorOf(await call(P.owner, 'POST', targetsPath(), body(relay)))).toEqual([403, 'feature_disabled', 'specs.knowledge_relay'])
  })

  test('is only of the own organisation, and only its Owners and Admins add one', async () => {
    const relay = await relayWith([{}])
    expect((await call(P.editor, 'POST', targetsPath(), body(relay))).status).toBe(403)
    const theirs = await call(P.outsider, 'POST', targetsPath('', c.orgB.id), body(relay))
    expect([theirs.status, theirs.body.error?.details?.[0]?.reason]).toEqual([400, 'relay_unpaired'])
  })
})

describe('what was approved', () => {
  test('is a page in the space, with its drawing; the next approval changes the same page', async () => {
    const relay = await relayWith([{}])
    await publishTo((await add(relay)).id)
    const spec = await newSpec('Pay by card', { requirements: `${TEXT}\n\`\`\`mermaid\nflowchart LR\n  A[Pay] --> B[Done]\n\`\`\`\n` })
    await approve(spec)
    server.forget()
    expect(await run()).toEqual({ published: 1 })
    const rows = await pages(spec)
    expect(rows.map((r) => [r.title, r.system, wikis[KIND].pathOf(r.external_id)])).toEqual([
      ['Pay by card', 'https://confluence.fabrikam.test', ['Home', 'Pay by card']],
      ['Pay by card: Requirements', 'https://confluence.fabrikam.test', ['Home', 'Pay by card: Requirements']],
    ])
    const there = async () => (await pageThere(KIND, rows[1]!.external_id))!
    const first = await there()
    expect(first.body).toContain('The falcon lands at noon.')
    expect(first.body).toContain('<ac:image')
    expect(writes().some((path) => path.includes('/child/attachment'))).toBeTrue()
    expect((await publication(spec)).documents[0]!.url).toContain(rows[1]!.external_id)

    await reopen(spec)
    await write(spec, `${TEXT}\nThe gate opens at six.\n`)
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    expect((await pages(spec)).map((r) => r.external_id)).toEqual(rows.map((r) => r.external_id))
    const second = await there()
    expect(second.body).toContain('The gate opens at six.')
    expect(second.version).toBeGreaterThan(first.version)
    // Home and the spec's two, and nothing was asked for elsewhere
    expect(wikis[KIND].pageCount()).toBe(3)
    expect(elsewhere()).toEqual([])
  })

  test('waits while the relay is away, and is published when it is back', async () => {
    const relay = await relayWith([{}])
    const { id } = await add(relay)
    await publishTo(id)
    const spec = await newSpec()
    await approve(spec)
    await relay.stop()
    await silent(relay.id)
    expect(await run()).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'unreachable', nextTryAt: expect.any(String) })
    // the place is not broken: nobody has to do anything here
    expect(await target(id)).toMatchObject({ state: 'ok', problem: null })
    await relayWith([{}], relay.id)
    w.clock.now += 60_000
    expect(await run()).toEqual({ published: 1 })
  })

  test('is not published any more when the file names another space, or none; it goes on when the file is right again', async () => {
    const relay = await relayWith([{}])
    const { id } = await add(relay)
    await publishTo(id)
    const spec = await newSpec()
    await approve(spec)
    await relay.stop()
    const other = await relayWith([{ space: 'SALES' }], relay.id)
    expect(await run()).toEqual({ failed: 1 })
    expect(await publication(spec)).toMatchObject({ state: 'failed', problem: 'target_failing' })
    expect((await target(id)).problem).toBe('places_closed')
    expect((await relayOf(relay.id))?.refused?.reason).toBe('space_not_listed')
    const checked = async () => good(await call(P.owner, 'POST', targetsPath(`/${id}/check`), {})).body.target.problem as string | null
    expect(await checked()).toBe('places_closed')
    await other.stop()
    const none = await relayWith([], relay.id)
    expect(await checked()).toBe('not_on_relay')
    expect(writes()).toEqual([])
    await none.stop()
    await relayWith([{}], relay.id)
    expect(await checked()).toBeNull()
    expect(await run()).toEqual({ published: 1 })
    expect(await checked()).toBeNull()
  })

  test('is no document of a source of the relay that reads the same space', async () => {
    const relay = await relayWith([{}])
    await publishTo((await add(relay)).id)
    const spec = await newSpec()
    await approve(spec)
    expect(await run()).toEqual({ published: 1 })
    const [index, page] = (await pages(spec)).map((r) => r.external_id) as [string, string]
    await relay.stop()

    // another program of the same relay, whose file has the space as a source too
    const { code } = good(await call(P.owner, 'POST', here(`/${relay.id}/pairing-code`))).body as { code: string }
    const reader = new MadeUpRelay(app, { get now() { return Date.now() } })
    reader.version = '1.3.0'
    await reader.pair(code)
    const space = { ref: 'specs', kind: 'confluence', name: 'Wiki of the plant', address: ADDRESS[KIND], space: 'SPECS', problem: null }
    const reads = async (trackers: object[]) => {
      reader.workBody = (over = {}) => JSON.stringify({ version: reader.version, sources: reader.sources, busy: [], free: 8, git: [], freeGit: 8, trackers, ...over })
      const item = (externalId: string, more: object = {}) => ({ externalId, name: `${externalId}.html`, folderPath: [], url: null, version: '1', modifiedAt: '2026-12-28T10:00:00.000Z', contentType: 'text/html', sizeBytes: null, ...more })
      await reader.work({ free: 0, freeGit: 0 })
      const serving = reader.serve(async () => ({ listed: { items: [item(index), item(page), item('att1', { attachedTo: page }), item('99999')], marker: 'm1', more: false } }))
      try {
        const [row] = (await w.t.admin`select id from knowledge_sources where connection_id = ${relay.id}`) as Array<{ id: string }>
        const source = await new RelayConnector(connections).open({ orgId: A, sourceId: row!.id } as never)
        const { items } = await source.changes(null, { runId: Bun.randomUUIDv7(), signal: AbortSignal.timeout(20_000) } as never)
        return items.map((i) => [i.externalId, 'gone' in i])
      } finally {
        await serving.stop()
      }
    }
    await w.t.admin`
      insert into knowledge_sources (id, org_id, connection_id, kind, name, settings, created_by) select ${Bun.randomUUIDv7()}, ${A}, ${relay.id}, 'relay', 'Wiki', ${JSON.stringify({ ref: 'wiki', system: 'confluence' })}::text::jsonb, ${P.owner.userId}`
    expect(await reads([{ ...space, sources: ['wiki'] }])).toEqual([[index, true], [page, true], ['att1', true], ['99999', false]])
    // a source of another space has none of them
    expect(await reads([space])).toEqual([[index, false], [page, false], ['att1', false], ['99999', false]])
  })
})
