/**
 * SRC-4.1 (#901) against PostgreSQL and the made-up Confluence (`test/fakes/`): Confluence Cloud and Confluence Data
 * Center as a source of the sync. Every test runs for both products, unless it is about what only one of them has.
 *
 * - A space of 800 pages in six levels: each page once, with its link, in the folders of its tree; also when pages are added,
 *   moved, archived and removed while the lists are read. The next run reads no page again.
 * - A move keeps the file and changes its folder; a new title renames it; drafts, archived and trashed pages do not come,
 *   and one that is archived later is withdrawn.
 * - A page with everything below it; a label, which a page can lose; attached files beside their page and linked to it.
 * - A page's table is found by a search with its row, and an "include" macro leads to the page it includes.
 * - What goes wrong: a revoked token, a missing right, a space that is closed while it is read, a wait that is asked for, a
 *   removed connection, two workers at once.
 * - No title, address, label or token is in a log line, a job or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS, type KnowledgeFile } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { unbreakTags } from '../chunker.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import { noteConnection, type ConnectionDeps } from '../connections/service.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import type { ConfluenceKind, ConfluenceSettings } from '../connectors/confluence.ts'
import { namedFile } from '../connectors/connection-reader.ts'
import { ConnectorError } from '../connectors/connector.ts'
import { connectorsFor } from '../connectors/registry.ts'
import { chooseNodes, chosenPages, nodesInDatabase, storeNodes } from '../connectors/source-nodes.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { useLabelsSwitch } from '../labels/switch.ts'
import { SYNC_COPY_JOB, SYNC_LIST_JOB } from '../queue.ts'
import { foldersOfPath } from '../sources.ts'
import { createSyncHandlers, startSync, type SyncDeps } from '../sync.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let project = ''
let app: WorldApp
let deps: ConnectionDeps
let net: FakeNetwork
let server: SourceServer
let extractor: ReturnType<typeof processExtractor>
const P = {} as Record<'owner' | 'editor', Person>
const capture = createCapturingLogger({ level: 'debug' })
const wikis = {} as Record<ConfluenceKind, FakeConfluence>
const tokens = { confluence_cloud: `made-up-cloud-${crypto.randomUUID()}`, confluence_datacenter: `made-up-own-${crypto.randomUUID()}` }
const ADDRESS = { confluence_cloud: 'https://fabrikam.atlassian.net/wiki', confluence_datacenter: 'https://confluence.fabrikam.test' }
let n = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kwiki')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Wiki', key: 'WIK', description: 'SRC-4', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      return p.id
    },
    { userId: P.owner.userId },
  )
  const now = () => w.clock.now
  wikis.confluence_cloud = createFakeConfluence({ product: 'cloud', now })
  wikis.confluence_datacenter = createFakeConfluence({ product: 'datacenter', now })
  server = await serveSources(Object.values(wikis), { now })
  net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  for (const kind of ['confluence_cloud', 'confluence_datacenter'] as const) {
    wikis[kind].person('Reader', 'reader@fabrikam.test')
    grant(kind)
  }
  deps = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  app = w.app({ deps: { knowledgeConnections: deps } })
  extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
}, 120_000)
afterAll(async () => {
  await server?.stop()
  await w?.close()
})
beforeEach(async () => {
  await w.t.admin`update knowledge_files set status = 'deleted', name = 'deleted:' || id, folder_id = null where org_id = ${A} and status <> 'deleted'`
  await w.t.admin`delete from knowledge_sources where org_id = ${A}`
  await w.t.admin`delete from published_pages where org_id = ${A}`
  await w.t.admin`delete from knowledge_connections where org_id = ${A}`
  await w.t.admin`delete from knowledge_folders where org_id = ${A}`
  await w.t.admin`update knowledge_files set source_label_ids = '{}' where org_id = ${A} and source_label_ids <> '{}'`
  await w.t.admin`delete from knowledge_labels where org_id = ${A}`
  await w.t.admin`delete from knowledge_label_settings where org_id = ${A}`
  useLabelsSwitch(() => true)
  server.clearFaults()
  server.forget()
})

const grant = (kind: ConfluenceKind, scopes: readonly string[] = KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud) => {
  const account = wikis[kind].person('Reader', 'reader@fabrikam.test')
  wikis[kind].token(tokens[kind], { account, ...(kind === 'confluence_cloud' ? { scopes: [...scopes] } : {}) })
}
const newSpace = (kind: ConfluenceKind): ConfluenceSpace => wikis[kind].space(`S${++n}`, `Space ${n}`)

/** A source of a space, or of a page or label of it, as SRC-4.2 will make one. */
async function sourceOf(kind: ConfluenceKind, space: ConfluenceSpace, choice: Omit<ConfluenceSettings, 'space'> = {}): Promise<{ id: string; connectionId: string }> {
  const made = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections`, { kind, name: `Wiki ${++n}`, address: ADDRESS[kind], credential: { token: tokens[kind] }, places: [space.key] })
  if (made.status !== 201) throw new Error(`the connection answered ${made.status} ${made.text}`)
  const connectionId = (made.body.connection as { id: string }).id
  const id = Bun.randomUUIDv7()
  const settings: ConfluenceSettings = { space: { id: space.id, key: space.key }, ...choice }
  await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, connection_id, settings, readers_rule) values (${id}, ${A}, ${project}, ${kind}, ${`Source ${n}`}, ${connectionId}, ${JSON.stringify(settings)}::text::jsonb, 'everyone')`
  server.forget()
  return { id, connectionId }
}

const syncDeps = (over: Partial<SyncDeps> = {}): SyncDeps => ({ connectors: connectorsFor(deps), objects: w.deps.objects, keys: w.deps.keys, config: { ...DEFAULT_KNOWLEDGE_CONFIG }, enabled: () => true, audit: w.deps.auditSink, ...over })

interface Job {
  id: string
  org_id: string
  kind: string
  payload: Record<string, unknown>
  run_at: Date
  attempts: number
}
async function nextJob(sourceId: string): Promise<Job | null> {
  const [job] = (await w.t.admin`
    select j.id, j.org_id, j.kind, j.payload, j.run_at, j.attempts from jobs j join knowledge_sync_runs r on r.id = (j.payload->>'runId')::uuid
    where j.kind in (${SYNC_LIST_JOB}, ${SYNC_COPY_JOB}) and j.status = 'queued' and r.source_id = ${sourceId} order by j.created_at limit 1`) as Job[]
  return job ?? null
}
async function runJob(job: Job, over: Partial<SyncDeps> = {}): Promise<void> {
  if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
  const handlers = createSyncHandlers(syncDeps(over), { convertingMax: 100_000 })
  const attempt = job.attempts + 1
  const ctx = { orgId: job.org_id, db: w.t.db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now), jobId: job.id, attempt, maxAttempts: 2 }
  const outcome = await (job.kind === SYNC_LIST_JOB ? handlers.list : handlers.copy)(job.payload, ctx).then(() => 'done', () => 'queued')
  await w.t.admin`update jobs set status = ${outcome}, attempts = ${attempt} where id = ${job.id}`
}
const start = (sourceId: string) => w.t.db.withOrg(A, (tx) => startSync(tx, sourceId, { now: new Date(w.clock.now) }))

/** A run to its end; `between` is called after each of its jobs with how many there were. */
async function sync(sourceId: string, between: (jobs: number) => void | Promise<void> = () => {}) {
  w.clock.now += 3_600_000
  expect(await start(sourceId)).not.toBeNull()
  for (let i = 1; i < 500; i++) {
    const job = await nextJob(sourceId)
    if (!job) break
    await runJob(job)
    await between(i)
  }
  const [run] = (await w.t.admin`
    select kind, state, error_code, listed, added, changed, updated, unchanged, withdrawn, left_out, failed from knowledge_sync_runs where source_id = ${sourceId} order by started_at desc, id desc limit 1`) as Array<Record<string, unknown>>
  return run!
}

interface FileRow {
  id: string
  external_id: string
  name: string
  version: number
  state: string
  url: string | null
  folders: string[]
  attached_to: string | null
  content_type: string
}
const files = async (sourceId: string): Promise<FileRow[]> =>
  (await w.t.admin`
    with recursive path as (
      select id, array[name] as names from knowledge_folders where parent_id is null and org_id = ${A}
      union all select f.id, p.names || f.name from knowledge_folders f join path p on p.id = f.parent_id
    )
    select f.id, f.external_id, f.name, f.current_version as version, f.source_state as state, f.source_url as url, coalesce(to_jsonb(p.names), '[]'::jsonb) as folders, m.external_id as attached_to, v.content_type
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version left join path p on p.id = f.folder_id left join knowledge_files m on m.id = f.attached_to
    where f.source_id = ${sourceId} and f.status <> 'deleted' order by f.external_id`) as FileRow[]
const file = async (sourceId: string, externalId: string) => (await files(sourceId)).find((f) => f.external_id === externalId)
const names = async (sourceId: string, state = 'current') => (await files(sourceId)).filter((f) => f.state === state).map((f) => f.name).sort()
const leftOut = async (sourceId: string) => ((await w.t.admin`select item->>'name' as name, error_code as why from knowledge_sync_items where source_id = ${sourceId} and state in ('left_out', 'failed') order by item->>'name' collate "C"`) as Array<{ name: string; why: string }>).map((r) => [r.name, r.why])
const connectionOf = async (id: string) => ((await w.t.admin`select state, last_error_code as problem from knowledge_connections where id = ${id}`) as Array<{ state: string; problem: string | null }>)[0]!
/** What was asked for a page's or a file's content, and not for a list. */
const contentCalls = () => server.seen.filter((r) => /body-format=|body\.storage|\/download/.test(r.path)).length

/** Converts the source's files as the job does. */
async function convert(sourceId: string): Promise<void> {
  const ingest = createIngestHandler({ objects: w.deps.objects, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 1), { synced: true })
  for (const f of await files(sourceId)) {
    const signal = new AbortController().signal
    expect([f.name, await ingest({ fileId: f.id, version: f.version }, { orgId: A, db: w.t.db, log: capture.logger, signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })]).toEqual([f.name, 'ready'])
  }
}
/** The file's text as it is searched. */
const textIn = async (fileId: string) => ((await w.t.admin`select text from knowledge_chunks where file_id = ${fileId} order by ordinal`) as Array<{ text: string }>).map((r) => unbreakTags(r.text)).join('\n')

/** Each file with its confidentiality labels and the rule that holds (SRC-15), as the app shows them. */
const labelled = async (sourceId: string): Promise<Record<string, string>> => {
  const { items } = (await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`)).body as { items: KnowledgeFile[] }
  const here = new Set((await files(sourceId)).map((f) => f.id))
  return Object.fromEntries(items.filter((f) => here.has(f.id)).map((f) => [f.name, f.labels ? `${f.labels.labels.map((l) => `${l.name} (${l.from})`).join(', ')}: ${f.labels.rule}` : 'none']))
}
const labelRoute = async (method: string, path: string, body: unknown): Promise<number> => (await app.call(P.owner, method, `/api/v1/orgs/${A}/${path}`, body)).status
const syncedSoon = async (sourceId: string) => ((await w.t.admin`select next_sync_at <= ${new Date(w.clock.now)} as soon from knowledge_sources where id = ${sourceId}`) as Array<{ soon: boolean | null }>)[0]!.soon

describe.each(['confluence_cloud', 'confluence_datacenter'] as const)('%s', (kind) => {
  const cloud = kind === 'confluence_cloud'
  let wiki: FakeConfluence
  beforeEach(() => {
    wiki = wikis[kind]
    grant(kind)
  })

  test('a space of 800 pages in six levels: 800 files, each once and with its link, in the same tree down to level five; then nothing is read again', async () => {
    const space = newSpace(kind)
    const ids = space.fill({ pages: 800, levels: 6 })
    const file800 = wiki.attach(ids[3]!, 'Fees.csv', 'a,b\n1,2\n')
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ kind: 'full', state: 'done', listed: 801, added: 801, left_out: 0, failed: 0 })
    const got = await files(source.id)
    const pages = got.filter((f) => f.external_id !== file800)
    expect(pages.map((f) => f.external_id).sort()).toEqual([...ids].sort())
    const holds = new Set(ids.map((id) => wiki.pathOf(id).slice(0, -1).join('/')))
    let deepest = 0
    for (const f of pages) {
      const path = wiki.pathOf(f.external_id)
      deepest = Math.max(deepest, path.length)
      const isFolder = holds.has(path.join('/'))
      expect([f.name, f.folders]).toEqual([`${path.at(-1)}.html`, foldersOfPath(isFolder ? path : path.slice(0, -1))])
      expect(f.url).toBe(cloud ? `${ADDRESS[kind]}/spaces/${space.key}/pages/${f.external_id}/${path.at(-1)!.replace(' ', '+')}` : `${ADDRESS[kind]}/pages/viewpage.action?pageId=${f.external_id}`)
    }
    expect(deepest).toBe(6)
    expect(got.find((f) => f.external_id === file800)).toMatchObject({ name: `${wiki.pathOf(ids[3]!).at(-1)} - Fees.csv`, attached_to: ids[3], content_type: 'text/csv' })
    // each page's body was read once, and the list took more than one answer
    expect(contentCalls()).toBe(801)
    const lists = server.seen.filter((r) => (cloud ? /\/spaces\/\d+\/pages\?/ : /content\/scan\?/).test(r.path))
    expect(lists.length).toBe(cloud ? 4 : 8)
    // 800 pages are not asked for their files one by one
    expect(server.requests).toBeLessThan(850)

    server.forget()
    expect(await sync(source.id)).toMatchObject({ kind: 'full', state: 'done', listed: 801, added: 0, changed: 0, updated: 0, unchanged: 801, withdrawn: 0 })
    expect(contentCalls()).toBe(0)
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'ok', problem: null })
  }, 600_000) // about two minutes on a busy machine with four cores

  test('while the list is read, pages are added, moved, archived and removed: every page that was there all the time comes, once', async () => {
    const space = newSpace(kind)
    const ids = space.fill({ pages: 600, levels: 3, perPage: 8 })
    const source = await sourceOf(kind, space)
    const removed = [ids[0]!, ids[5]!]
    let late = ''
    const run = await sync(source.id, (jobs) => {
      if (jobs !== 1) return
      // the first answer had these: in a list that counts from its start, the two after them would now be skipped
      for (const id of removed) wiki.remove(id)
      wiki.status(ids[599]!, 'archived')
      wiki.move(ids[20]!, ids[580]!)
      wiki.move(ids[590]!, ids[21]!)
      late = space.addPage({ title: 'Late page' })
    })
    expect(run).toMatchObject({ state: 'done', failed: 0 })
    const got = await files(source.id)
    expect(new Set(got.map((f) => f.external_id)).size).toBe(got.length)
    const stayed = ids.filter((id) => !removed.includes(id) && id !== ids[599])
    expect(stayed.filter((id) => !got.some((f) => f.external_id === id))).toEqual([])
    expect(got.map((f) => f.external_id)).not.toContain(ids[599]!)
    expect(await leftOut(source.id)).toEqual(removed.map((_, i) => [i === 0 ? 'Page 0001.html' : 'Page 0006.html', 'not_found']))
    // the next run has the tree as it is now
    expect(await sync(source.id)).toMatchObject({ state: 'done', failed: 0, withdrawn: 0 })
    expect((await file(source.id, late))!.name).toBe('Late page.html')
    for (const id of [ids[20]!, ids[590]!]) expect((await file(source.id, id))!.folders.slice(0, 2)).toEqual(foldersOfPath(wiki.pathOf(id)).slice(0, 2))
  })

  test('a page moved below another one keeps its file, which is in the new folder; a new title renames it; new text makes a version', async () => {
    const space = newSpace(kind)
    const rules = space.addPage({ title: 'Rules' })
    const drafts = space.addPage({ title: 'Old rules' })
    space.addPage({ title: 'Kept', parent: drafts })
    const vat = space.addPage({ title: 'VAT', parent: drafts, body: '<p>19 percent</p>' })
    const source = await sourceOf(kind, space)
    await sync(source.id)
    const before = (await file(source.id, vat))!
    expect([before.folders, before.name, (await file(source.id, rules))!.folders]).toEqual([['Old rules'], 'VAT.html', []])

    wiki.move(vat, rules)
    expect(await sync(source.id)).toMatchObject({ added: 0, changed: 0, withdrawn: 0 })
    expect(await file(source.id, vat)).toMatchObject({ id: before.id, version: 1, folders: ['Rules'], name: 'VAT.html', state: 'current' })
    // its new parent has a page below it now, so its own file is in the folder too
    expect((await file(source.id, rules))!.folders).toEqual(['Rules'])

    wiki.change(vat, { title: 'VAT / sales tax', body: '<p>19 percent</p>' })
    wiki.change(rules, { body: '<p>Read these.</p>' })
    expect(await sync(source.id)).toMatchObject({ added: 0, withdrawn: 0, changed: 2 })
    expect(await file(source.id, vat)).toMatchObject({ id: before.id, version: 2, name: 'VAT - sales tax.html' })
  })

  test('drafts, archived and trashed pages do not come; one that is archived later is withdrawn, and comes back', async () => {
    const space = newSpace(kind)
    const good = space.addPage({ title: 'Good' })
    for (const status of ['draft', 'archived', 'trashed'] as const) space.addPage({ title: `A ${status} page`, status })
    const below = space.addPage({ title: 'Below', parent: good })
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ listed: 2, added: 2 })
    expect(await names(source.id)).toEqual(['Below.html', 'Good.html'])
    for (const status of ['archived', 'trashed', 'draft'] as const) {
      wiki.status(below, status)
      expect(await sync(source.id)).toMatchObject({ listed: 1, withdrawn: 1 })
      expect(await names(source.id, 'withdrawn')).toEqual(['Below.html'])
      wiki.status(below, 'current')
      expect(await sync(source.id)).toMatchObject({ listed: 2, withdrawn: 0, added: 0 })
      expect(await names(source.id)).toEqual(['Below.html', 'Good.html'])
    }
  })

  test('TRC-3: why a page is gone: archived, in the trash, closed to us or deleted for good, or without the label; one that is restored counts again', async () => {
    const space = newSpace(kind)
    const label = `rules-${n}`
    const pages = Object.fromEntries(['Archived', 'Closed', 'Deleted', 'Kept', 'Trashed', 'Unlabelled'].map((title) => [title, space.addPage({ title, labels: [label] })])) as Record<string, string>
    const source = await sourceOf(kind, space, { label: { name: label } })
    expect(await sync(source.id)).toMatchObject({ listed: 6, added: 6 })
    const why = async () =>
      ((await w.t.admin`select name::text, source_state as state, withdrawn_reason as reason from knowledge_files where source_id = ${source.id} and status <> 'deleted' order by name`) as Array<{ name: string; state: string; reason: string | null }>).map((f) => `${f.name.replace('.html', '')}: ${f.reason ?? f.state}`)
    wiki.status(pages.Archived!, 'archived')
    wiki.status(pages.Trashed!, 'trashed')
    wiki.remove(pages.Deleted!)
    wiki.restrict(pages.Closed!, [{ person: wiki.person('Somebody else', 'else@fabrikam.test') }])
    wiki.label(pages.Unlabelled!, label, false)
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 1, withdrawn: 5 })
    // Confluence says the same of a page that is closed and of one that is not there: so we say what is true of both
    expect(await why()).toEqual(['Archived: archived', 'Closed: no_access', 'Deleted: no_access', 'Kept: current', 'Trashed: deleted', 'Unlabelled: out_of_scope'])
    wiki.status(pages.Archived!, 'current')
    wiki.status(pages.Trashed!, 'current')
    wiki.restrict(pages.Closed!, null)
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 4, added: 0, withdrawn: 0 })
    expect(await why()).toEqual(['Archived: current', 'Closed: current', 'Deleted: no_access', 'Kept: current', 'Trashed: current', 'Unlabelled: out_of_scope'])
  })

  test('one page with everything below it: its folders start with it; a page that leaves the tree is withdrawn', async () => {
    const space = newSpace(kind)
    const home = space.addPage({ title: 'Home' })
    const orders = space.addPage({ title: 'Orders', parent: home })
    const limits = space.addPage({ title: 'Limits', parent: orders })
    space.addPage({ title: 'New customers', parent: limits })
    space.addPage({ title: 'About', parent: home })
    const source = await sourceOf(kind, space, { page: { id: orders } })
    expect(await sync(source.id)).toMatchObject({ listed: 3, added: 3 })
    expect((await files(source.id)).map((f) => [f.name, f.folders])).toEqual([['Orders.html', ['Orders']], ['Limits.html', ['Orders', 'Limits']], ['New customers.html', ['Orders', 'Limits']]])
    wiki.move(limits, home)
    expect(await sync(source.id)).toMatchObject({ listed: 1, withdrawn: 2 })
    expect(await names(source.id)).toEqual(['Orders.html'])
  })

  test('a label: only the pages that carry it, in any case of its letters; one that loses it is withdrawn', async () => {
    const space = newSpace(kind)
    const other = newSpace(kind)
    const label = `approved-${n}`
    const home = space.addPage({ title: 'Home', labels: ['other'] })
    const orders = space.addPage({ title: 'Orders', parent: home, labels: [label] })
    const vouchers = space.addPage({ title: 'Vouchers', parent: home, labels: [label, 'other'] })
    space.addPage({ title: 'Old', parent: home, labels: [label], status: 'archived' })
    other.addPage({ title: 'Elsewhere', labels: [label] })
    wiki.attach(orders, 'limits.txt', 'five')
    wiki.attach(home, 'plan.txt', 'not chosen')
    const source = await sourceOf(kind, space, { label: { name: label.toUpperCase() } })
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 3, added: 3 })
    expect((await files(source.id)).map((f) => [f.name, f.folders]).sort()).toEqual([['Orders - limits.txt', ['Home']], ['Orders.html', ['Home']], ['Vouchers.html', ['Home']]])
    wiki.label(vouchers, label, false)
    wiki.label(home, label)
    expect(await sync(source.id)).toMatchObject({ listed: 4, added: 2, withdrawn: 1 })
    expect(await names(source.id, 'withdrawn')).toEqual(['Vouchers.html'])
    // nothing carries it any more
    for (const id of [home, orders]) wiki.label(id, label, false)
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 0, withdrawn: 4 })
  })

  test('a page that we published there (SRC-17) is not copied back, nor its files; one that people made below it is, and one that came before is withdrawn', async () => {
    const space = newSpace(kind)
    const guide = space.addPage({ title: 'Guide' })
    const pay = space.addPage({ title: 'Pay: Requirements', parent: guide })
    wiki.attach(pay, 'diagram-1.png', new Uint8Array([137, 80, 78, 71]))
    const notes = space.addPage({ title: 'Notes of the team', parent: pay })
    const published = (id: string, org = A) => w.t.admin`insert into published_pages (id, org_id, system, external_id, title) values (${Bun.randomUUIDv7()}, ${org}, ${ADDRESS[kind]}, ${id}, 'Pay')`
    await published(pay)
    // another organisation published one with the same address, which says nothing about ours
    await published(guide, c.orgB.id)
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 2, added: 2, left_out: 0 })
    const got = await files(source.id)
    expect(got.map((f) => f.external_id).sort()).toEqual([guide, notes].sort())
    expect(got.find((f) => f.external_id === notes)!.folders).toEqual(['Guide', 'Pay: Requirements'])
    await published(guide)
    expect(await sync(source.id)).toMatchObject({ state: 'done', withdrawn: 1 })
    expect(await names(source.id)).toEqual(['Notes of the team.html'])
  })

  test('its status (Cloud) or its labels (Data Center) say what a page is; without the right to see that, nothing is said (REG-3)', async () => {
    const space = newSpace(kind)
    const home = space.addPage({ title: 'Home' })
    const terms = space.addPage({ title: 'Terms', parent: home, labels: ['finance'] })
    const say = (word: string, before?: string) => {
      if (cloud) return wiki.pageState(terms, word)
      if (before) wiki.label(terms, before, false)
      wiki.label(terms, word)
    }
    const states = async (id: string) => (await w.t.admin`select name, document_state as state, state_words as words from knowledge_files where source_id = ${id} and status <> 'deleted' order by name`) as Array<{ name: string; state: string; words: string[] | null }>
    say('Rough draft')
    if (cloud) grant(kind, [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:confluence-content.summary'])
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 2 })
    expect(await states(source.id)).toEqual([{ name: 'Home.html', state: 'unknown', words: [] }, { name: 'Terms.html', state: 'draft', words: cloud ? ['Rough draft'] : ['finance', 'Rough draft'] }])
    say('Verified', 'Rough draft')
    expect(await sync(source.id)).toMatchObject(cloud ? { changed: 0, updated: 1 } : { changed: 0, updated: 1 })
    expect((await states(source.id))[1]).toMatchObject({ state: 'valid' })
    expect(await sync(source.id)).toMatchObject({ changed: 0, updated: 0 })
    if (!cloud) return
    // the right is gone: what was said stays, the pages still come, and it is asked once in a job
    grant(kind)
    wiki.change(terms, { body: '<p>new</p>' })
    wiki.change(home, { body: '<p>new</p>' })
    server.forget()
    expect(await sync(source.id)).toMatchObject({ state: 'done', changed: 2, failed: 0 })
    expect((await states(source.id))[1]).toMatchObject({ state: 'valid' })
    expect(server.seen.filter((r) => r.path.includes('/state')).length).toBeLessThanOrEqual(2)
  })

  test('who keeps a page (TRC-5): the member with the address of its owner, else a name; its files have the same; another owner is no new version', async () => {
    const space = newSpace(kind)
    const [mine, theirs, hidden, given] = ['Mine', 'Theirs', 'Hidden', 'Given'].map((title) => space.addPage({ title })) as [string, string, string, string]
    const fees = wiki.attach(mine, 'Fees.csv', 'a,b\n1,2\n')
    if (cloud) {
      wiki.owner(mine, wiki.person('Ed at Work', P.editor.email.toUpperCase()))
      wiki.owner(theirs, wiki.person('Sam Stranger', 'stranger@fabrikam.test'))
      // Atlassian answers no address of somebody who hides it: only the name is left
      wiki.owner(hidden, wiki.person('Olga Hidden', P.owner.email, { emailShown: false }))
    }
    const owners = async (sourceId: string) =>
      Object.fromEntries(((await w.t.admin`
        select f.external_id as id, coalesce(u.primary_email::text, f.owner_label) as owner from knowledge_files f left join users u on u.id = f.owner_user_id where f.source_id = ${sourceId} and f.status <> 'deleted'`) as Array<{ id: string; owner: string | null }>).map((r) => [r.id, r.owner]))
    const source = await sourceOf(kind, space)
    // Data Center has no owner of a page: who made it is named, and no address is asked for
    const made = { [mine]: 'Wiki Author', [fees]: 'Wiki Author', [theirs]: 'Wiki Author', [hidden]: 'Wiki Author', [given]: 'Wiki Author' }
    // a token that may not read people: the pages come all the same
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 5, failed: 0 })
    expect(await owners(source.id)).toEqual(cloud ? { [mine]: null, [fees]: null, [theirs]: null, [hidden]: null, [given]: null } : made)
    expect(server.seen.filter((r) => r.path.includes('/rest/api/user')).length).toBeLessThanOrEqual(cloud ? 4 : 0)
    if (!cloud) return

    grant(kind, [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:confluence-user'])
    server.forget()
    expect(await sync(source.id)).toMatchObject({ state: 'done', changed: 0 })
    const known = { ...made, [mine]: P.editor.email, [fees]: P.editor.email, [theirs]: 'Sam Stranger', [hidden]: 'Olga Hidden' }
    expect(await owners(source.id)).toEqual(known)
    expect(server.seen.filter((r) => r.path.includes('/rest/api/user')).length).toBe(4)
    const { body } = await app.call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`)
    expect((body.items as KnowledgeFile[]).find((f) => f.name === 'Mine.html')!.owner).toMatchObject({ userId: P.editor.userId, by: 'source' })
    expect(JSON.stringify(body)).not.toContain('@')

    wiki.owner(given, wiki.person('Ed at Work', P.editor.email))
    server.forget()
    expect(await sync(source.id)).toMatchObject({ state: 'done', changed: 0, updated: 1 })
    expect(await owners(source.id)).toEqual({ ...known, [given]: P.editor.email })
    expect(contentCalls()).toBe(0)
  })

  test('a label that says how confidential a page is holds for it and its files, also when only the label changes; a topic is none (SRC-15)', async () => {
    const space = newSpace(kind)
    const home = space.addPage({ title: 'Home', labels: ['release-notes'] })
    const terms = space.addPage({ title: 'Terms', parent: home, labels: ['confidential', 'finance'] })
    wiki.attach(terms, 'limits.txt', 'five')
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 3 })
    expect(await labelled(source.id)).toEqual({ 'Home.html': 'none', 'Terms.html': 'confidential (source): search_only', 'Terms - limits.txt': 'confidential (source): search_only' })
    // on the page and off again, without a version of it
    wiki.label(home, 'internal-use-only')
    expect(await sync(source.id)).toMatchObject({ changed: 0, updated: 1 })
    expect(await labelled(source.id)).toMatchObject({ 'Home.html': 'internal-use-only (source): search_only' })
    wiki.label(home, 'internal-use-only', false)
    expect(await sync(source.id)).toMatchObject({ changed: 0, updated: 1 })
    expect(await labelled(source.id)).toMatchObject({ 'Home.html': 'none' })
    expect(await sync(source.id)).toMatchObject({ changed: 0, updated: 0 })
  })

  test('a topic counts once an Admin adds it, and every label once they say so: the pages are looked at again, soon (SRC-15)', async () => {
    const space = newSpace(kind)
    space.addPage({ title: 'Terms', labels: ['finance', 'release-notes'] })
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 1 })
    const later = () => w.t.admin`update knowledge_sources set next_sync_at = ${new Date(w.clock.now + 3_600_000)} where id = ${source.id}`
    await later()
    expect(await labelRoute('POST', 'knowledge-labels', { name: 'Finance', origin: 'confluence', rule: 'allow' })).toBe(201)
    expect(await syncedSoon(source.id)).toBe(true)
    expect(await sync(source.id)).toMatchObject({ changed: 0, updated: 1 })
    expect(await labelled(source.id)).toEqual({ 'Terms.html': 'Finance (source): allow' })
    await later()
    expect(await labelRoute('PUT', 'knowledge-label-settings', { everyConfluenceLabel: true })).toBe(200)
    expect(await syncedSoon(source.id)).toBe(true)
    await sync(source.id)
    expect(await labelled(source.id)).toEqual({ 'Terms.html': 'release-notes (source), Finance (source): search_only' })
    expect(await labelRoute('PUT', 'knowledge-label-settings', { everyConfluenceLabel: false })).toBe(200)
    await sync(source.id)
    expect(await labelled(source.id)).toEqual({ 'Terms.html': 'Finance (source): allow' })
  })

  test('"Do not copy": neither the page nor what is attached to it is read; another rule brings both (SRC-15)', async () => {
    const space = newSpace(kind)
    const terms = space.addPage({ title: 'Terms', labels: ['finance'] })
    wiki.attach(terms, 'limits.txt', 'five')
    space.addPage({ title: 'Home' })
    expect(await labelRoute('POST', 'knowledge-labels', { name: 'secret', origin: 'confluence', rule: 'no_copy' })).toBe(201)
    wiki.label(terms, 'secret')
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 1, left_out: 2 })
    expect([await names(source.id), await leftOut(source.id)]).toEqual([['Home.html'], [['Terms - limits.txt', 'label_no_copy'], ['Terms.html', 'label_no_copy']]])
    expect(server.seen.some((r) => /\/download/.test(r.path))).toBe(false)
    const { labels } = (await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge-labels`)).body as { labels: Array<{ id: string }> }
    expect(await labelRoute('PATCH', `knowledge-labels/${labels[0]!.id}`, { rule: 'search_only' })).toBe(200)
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 2, left_out: 0 })
    expect(await labelled(source.id)).toEqual({ 'Home.html': 'none', 'Terms.html': 'secret (source): search_only', 'Terms - limits.txt': 'secret (source): search_only' })
  })

  test('while labels are switched off, nobody asks for them (SRC-15)', async () => {
    const space = newSpace(kind)
    space.addPage({ title: 'Terms', labels: ['confidential'] })
    const source = await sourceOf(kind, space)
    useLabelsSwitch(() => false)
    server.forget()
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 1 })
    expect(await labelled(source.id)).toEqual({ 'Terms.html': 'none' })
    if (cloud) expect(server.seen.filter((r) => r.path.includes('/labels')).length).toBe(0)
  })

  test('attached files are files beside their page, linked to it; a new version, one that goes, and types we do not read', async () => {
    const space = newSpace(kind)
    const travel = space.addPage({ title: 'Travel' })
    const rates = space.addPage({ title: 'Rates', parent: travel })
    const xlsx = wiki.attach(rates, 'Fees 2026.xlsx', new Uint8Array(await Bun.file(new URL('../../../../../packages/file-readers/src/__tests__/fixtures/pricing.xlsx', import.meta.url)).arrayBuffer()), { mediaType: 'application/octet-stream' })
    const flow = wiki.attach(rates, 'Order flow', '<mxfile><diagram name="A"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" value="Pack" vertex="1" parent="0"/></root></mxGraphModel></diagram></mxfile>', { mediaType: 'application/vnd.jgraph.mxfile' })
    wiki.attach(rates, 'Order flow.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))
    wiki.attach(rates, '~Order flow.tmp', '<mxfile/>', { mediaType: 'application/vnd.jgraph.mxfile' })
    wiki.attach(rates, 'film.mp4', 'x', { mediaType: 'video/mp4' })
    const source = await sourceOf(kind, space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 6, added: 4, left_out: 2 })
    const page = (await file(source.id, rates))!
    expect(await file(source.id, xlsx)).toMatchObject({ name: 'Rates - Fees 2026.xlsx', folders: ['Travel'], attached_to: rates, content_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    expect(await file(source.id, flow)).toMatchObject({ name: 'Rates - Order flow.drawio', attached_to: rates, content_type: 'application/vnd.jgraph.mxfile' })
    expect(await leftOut(source.id)).toEqual([['Rates - film.mp4', 'unsupported_type'], ['Rates - ~Order flow.tmp', 'unsupported_type']])
    // the app shows which page a file is attached to, and how many files a page has
    const shown = (await app.call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`)).body.items as KnowledgeFile[]
    expect(shown.find((f) => f.id === page.id)).toMatchObject({ attachedFiles: 2, attachedTo: null })
    expect(shown.find((f) => f.name === 'Rates - Fees 2026.xlsx')).toMatchObject({ attachedTo: { id: page.id, name: 'Rates.html' } })

    wiki.attach(rates, 'Fees 2026.xlsx', 'not a workbook, but new')
    wiki.detach(rates, 'Order flow')
    wiki.move(rates, null)
    expect(await sync(source.id)).toMatchObject({ added: 1, changed: 1, withdrawn: 1 })
    expect(await file(source.id, xlsx)).toMatchObject({ version: 2, folders: [], attached_to: rates })
    // the picture beside the drawing stands for itself once the drawing is gone
    expect(await names(source.id)).toEqual(['Rates - Fees 2026.xlsx', 'Rates - Order flow.png', 'Rates.html', 'Travel.html'])
    wiki.remove(rates)
    expect(await sync(source.id)).toMatchObject({ withdrawn: 3 })
  })

  test('a page with more files than fit beside it has them all, also when one is deleted while they are listed', async () => {
    const space = newSpace(kind)
    const page = space.addPage({ title: 'Archive' })
    for (let i = 0; i < 420; i++) wiki.attach(page, `note-${String(i).padStart(3, '0')}.txt`, `note ${i}`)
    const source = await sourceOf(kind, space)
    let removed = false
    const fetched = deps.fetchRules!.fetch!
    deps.fetchRules!.fetch = async (input, init) => {
      const res = await fetched(input, init)
      if (!removed && /attachments?\?/.test(input)) {
        removed = true
        wiki.detach(page, 'note-000.txt')
      }
      return res
    }
    try {
      const run = await sync(source.id)
      expect(run).toMatchObject({ state: 'done', failed: 0 })
    } finally {
      deps.fetchRules!.fetch = fetched
    }
    const got = await names(source.id)
    for (let i = 1; i < 420; i++) expect(got).toContain(`Archive - note-${String(i).padStart(3, '0')}.txt`)
    expect(got.filter((name) => name.endsWith('.txt')).length).toBe(419)
  })

  test("a page's table is found by a search with its row, and an include macro links the page and does not copy its text", async () => {
    const space = newSpace(kind)
    const elsewhere = newSpace(kind)
    const abroad = elsewhere.addPage({ title: 'Abroad & beyond', body: '<p>Quokka text of another space.</p>' })
    const rates = space.addPage({ title: 'Rates', body: '<table><tbody><tr><th>Country</th><th>Daily rate</th></tr><tr><td>Zanzibar</td><td>74 euros</td></tr><tr><td>Norway</td><td>98 euros</td></tr></tbody></table>' })
    const travel = space.addPage({
      title: 'Travel',
      body: `<p>Who travels asks first. See <ac:link><ri:page ri:content-title="Not there" /></ac:link>.</p><ac:structured-macro ac:name="include"><ac:parameter ac:name=""><ac:link><ri:page ri:content-title="Rates" /></ac:link></ac:parameter></ac:structured-macro><ac:structured-macro ac:name="excerpt-include"><ac:parameter ac:name=""><ac:link><ri:page ri:space-key="${elsewhere.key}" ri:content-title="Abroad &amp; beyond" /></ac:link></ac:parameter></ac:structured-macro>`,
    })
    const source = await sourceOf(kind, space)
    await sync(source.id)
    await convert(source.id)
    const found = await app.call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge/search?q=zanzibar`)
    expect(found.status).toBe(200)
    const hits = found.body.hits as Array<{ name: string; snippet: string; sourceUrl: string }>
    expect(hits.map((h) => h.name)).toEqual(['Rates.html'])
    expect(hits[0]!.snippet).toContain('74 euros')
    const address = (id: string, title: string, key: string) => (cloud ? `${ADDRESS[kind]}/spaces/${key}/pages/${id}/${title}` : `${ADDRESS[kind]}/pages/viewpage.action?pageId=${id}`)
    expect(hits[0]!.sourceUrl).toBe(address(rates, 'Rates', space.key))
    const text = await textIn((await file(source.id, travel))!.id)
    expect(text).toContain('See Not there.')
    expect(text).toContain(`[Confluence macro: include, not included] ([Rates](${address(rates, 'Rates', space.key)}))`)
    expect(text).toContain(`[Confluence macro: excerpt-include, not included] ([Abroad & beyond](${address(abroad, 'Abroad+%26+beyond', elsewhere.key)}))`)
    expect(text).not.toContain('Quokka')
    expect(text).not.toContain('74 euros')
  })

  test('a revoked token fails the run and is written on the connection; a new one makes both work again, and nothing was withdrawn', async () => {
    const space = newSpace(kind)
    space.addPage({ title: 'One' })
    const source = await sourceOf(kind, space)
    await sync(source.id)
    wiki.revoke(tokens[kind])
    expect(await sync(source.id)).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'failing', problem: 'credential_refused' })
    expect(await names(source.id)).toEqual(['One.html'])
    grant(kind)
    expect(await sync(source.id)).toMatchObject({ state: 'done', unchanged: 1 })
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'ok', problem: null })
  })

  test('a space that is closed to us, before or while it is read, withdraws nothing', async () => {
    const space = newSpace(kind)
    space.fill({ pages: 300 })
    const source = await sourceOf(kind, space)
    await sync(source.id)
    const someone = wiki.person('Someone', 'someone@fabrikam.test')
    wiki.spaceReaders(space.key, [{ person: someone }])
    expect(await sync(source.id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    wiki.spaceReaders(space.key, [{ anonymous: true }])
    expect(await sync(source.id, (jobs) => void (jobs === 1 && wiki.spaceReaders(space.key, [{ person: someone }])))).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect((await files(source.id)).filter((f) => f.state === 'current').length).toBe(300)
    // one closed space is not a connection that does not work
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'ok', problem: null })
    wiki.spaceReaders(space.key, [{ anonymous: true }])
    expect(await sync(source.id)).toMatchObject({ state: 'done', unchanged: 300 })
  })

  test('a wait that is asked for and an answer that breaks off are tried again, and say nothing of the connection', async () => {
    const space = newSpace(kind)
    const page = space.addPage({ title: 'One' })
    wiki.attach(page, 'big.txt', 'x'.repeat(300_000))
    const source = await sourceOf(kind, space)
    const list = cloud ? `/spaces/${space.id}/pages` : '/content/scan'
    server.fail({ path: list }, { kind: 'status', status: 429, retryAfter: 300 })
    server.fail({ path: '/download' }, { kind: 'cut', afterBytes: 1000 })
    let asked = 0
    expect(
      await sync(source.id, async (jobs) => {
        if (jobs !== 1) return
        asked = w.clock.now
        const [row] = (await w.t.admin`select wait_until as until from knowledge_sources where id = ${source.id}`) as Array<{ until: Date }>
        expect(row!.until.getTime()).toBe(asked + 300_000)
      }),
    ).toMatchObject({ state: 'done', added: 2, failed: 0 })
    const lists = server.seen.filter((r) => r.path.includes(list))
    expect(lists.map((r) => r.status)).toEqual([429, 200])
    expect(lists[1]!.at - asked).toBeGreaterThanOrEqual(300_000)
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'ok', problem: null })

    server.fail({ path: list, times: 20 }, { kind: 'status', status: 500 })
    expect(await sync(source.id)).toMatchObject({ state: 'failed', error_code: 'unavailable', withdrawn: 0 })
    server.clearFaults()
    // no time that can be read: the waits grow, and end the run when they come to 8 hours
    server.fail({ path: list, times: 100 }, { kind: 'status', status: 503, retryAfter: 'soon' })
    expect(await sync(source.id)).toMatchObject({ state: 'failed', error_code: 'throttled', withdrawn: 0 })
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'ok', problem: null })
  })

  test('a job that runs twice, and one that another worker took over, change nothing of the result', async () => {
    const space = newSpace(kind)
    const ids = space.fill({ pages: 130, levels: 3 })
    const source = await sourceOf(kind, space)
    w.clock.now += 3_600_000
    await start(source.id)
    for (let job = await nextJob(source.id); job; job = await nextJob(source.id)) {
      await Promise.all([runJob(job), runJob({ ...job, attempts: 1 })])
      // the one that lost the run may have been written last
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    }
    expect((await files(source.id)).map((f) => [f.external_id, f.version])).toEqual([...ids].sort().map((id) => [id, 1]))
  })

  test('the connection is removed and the copies stay: what was listed of the space goes at once', async () => {
    const space = newSpace(kind)
    space.fill({ pages: 5 })
    const source = await sourceOf(kind, space)
    await sync(source.id)
    const nodes = async () => Number(((await w.t.admin`select count(*)::int as n from knowledge_source_nodes where source_id = ${source.id}`) as Array<{ n: number }>)[0]!.n)
    expect(await nodes()).toBe(5)
    expect((await app.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/knowledge-connections/${source.connectionId}?copies=keep`)).status).toBe(204)
    expect(await nodes()).toBe(0)
    await expect(connectorsFor(deps).get(kind)!.open({ orgId: A, sourceId: source.id }, { db: w.t.db, signal: new AbortController().signal })).rejects.toMatchObject({ code: 'unauthorized' })
  })

  test('two that note the pages of a space at the same time end well, also when its connection is removed meanwhile, and nothing of the space comes back', async () => {
    const source = await sourceOf(kind, newSpace(kind))
    const listing = Bun.randomUUIDv7()
    const pages = Array.from({ length: 1000 }, (_, i) => ({ id: String(700_000 + i), kind: 'page' as const, parentId: null, name: `Page ${i}`, version: '1', labelled: i % 2 === 0 }))
    const ids = pages.map((p) => p.id)
    // each has an order of its own
    const work = async () => {
      const nodes = nodesInDatabase(w.t.db, { orgId: A, sourceId: source.id }, null)
      await Promise.all([
        nodes.store(listing, pages),
        nodes.store(listing, pages.toReversed()),
        nodes.label(listing, ids),
        nodes.mark(listing, ids.toReversed().map((id) => ({ id, label: 'x' })), true),
        nodes.choose(listing, { of: 'all' }),
      ])
    }
    for (let i = 0; i < 4; i++) await work()
    const kept = async () => ((await w.t.admin`select count(*)::int as n from knowledge_source_nodes where source_id = ${source.id}`) as Array<{ n: number }>)[0]!.n
    expect(await kept()).toBe(1000)

    const writing = (async () => {
      for (;;) await work()
    })().catch((err: unknown) => err)
    await Bun.sleep(100)
    expect((await app.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/knowledge-connections/${source.connectionId}?copies=keep`)).status).toBe(204)
    expect(await writing).toMatchObject({ name: 'ConnectorError', code: 'unauthorized' })
    expect(await kept()).toBe(0)
  })

  test('settings that are none, a connection of the other product and another organisation open nothing', async () => {
    const space = newSpace(kind)
    const source = await sourceOf(kind, space)
    const open = (of: ConfluenceKind, orgId = A) => connectorsFor(deps).get(of)!.open({ orgId, sourceId: source.id }, { db: w.t.db, signal: new AbortController().signal })
    expect(await open(kind)).toBeDefined()
    await expect(open(cloud ? 'confluence_datacenter' : 'confluence_cloud')).rejects.toBeInstanceOf(ConnectorError)
    await expect(open(kind, c.orgB.id)).rejects.toMatchObject({ code: 'unauthorized' })
    for (const settings of [null, '{}', '{"space":{"id":"../7","key":"A"}}', '{"space":{"id":"7","key":"A"},"page":{"id":"7"},"label":{"name":"x"}}']) {
      await w.t.admin`update knowledge_sources set settings = ${settings}::text::jsonb where id = ${source.id}`
      await expect(open(kind)).rejects.toMatchObject({ code: 'unauthorized' })
    }
    expect(server.requests).toBe(0)
  })
})

describe('only Confluence Cloud', () => {
  const wiki = () => wikis.confluence_cloud
  beforeEach(() => grant('confluence_cloud'))

  test('folders of Confluence are folders, also ones inside each other; what is below a whiteboard stands at the top', async () => {
    const space = newSpace('confluence_cloud')
    const outer = space.addFolder('Rules')
    const inner = space.addFolder('Tax', { parent: outer })
    const vat = space.addPage({ title: 'VAT', parent: inner })
    space.addPage({ title: 'Rates', parent: vat })
    const board = space.addFolder('Ideas', { kind: 'whiteboard' })
    space.addPage({ title: 'Idea one', parent: board })
    space.addFolder('Empty')
    const source = await sourceOf('confluence_cloud', space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', listed: 3, added: 3 })
    expect((await files(source.id)).map((f) => [f.name, f.folders])).toEqual([['VAT.html', ['Rules', 'Tax', 'VAT']], ['Rates.html', ['Rules', 'Tax', 'VAT']], ['Idea one.html', []]])
    expect(server.seen.filter((r) => r.path.includes('/folders/')).length).toBe(2)
  })

  test('a token without the scope for folders: the run says that a right is missing, and a good run does not take that back', async () => {
    const space = newSpace('confluence_cloud')
    space.addPage({ title: 'VAT', parent: space.addFolder('Tax') })
    const source = await sourceOf('confluence_cloud', space)
    grant('confluence_cloud', KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud.filter((s) => s !== 'read:folder:confluence'))
    expect(await sync(source.id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'failing', problem: 'rights_missing' })
    await noteConnection(deps, A, source.connectionId, null)
    expect(await connectionOf(source.connectionId)).toEqual({ state: 'failing', problem: 'rights_missing' })
    grant('confluence_cloud')
    expect((await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections/${source.connectionId}/check`)).body.connection).toMatchObject({ state: 'ok', missingRights: [] })
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 1 })
  })

  test('a label by its id is not looked up, and one that has another id by now is found by its name', async () => {
    const space = newSpace('confluence_cloud')
    space.addPage({ title: 'Orders', labels: [`by-id-${n}`] })
    const name = `by-id-${n}`
    const listed = (await (await server.ask(`https://api.atlassian.com/ex/confluence/${wiki().cloudId}/wiki/api/v2/labels?limit=250`, { headers: { authorization: `Bearer ${tokens.confluence_cloud}` } })).json()) as { results: Array<{ id: string; name: string }> }
    const id = listed.results.find((l) => l.name === name)!.id
    const known = await sourceOf('confluence_cloud', space, { label: { name, id } })
    expect(await sync(known.id)).toMatchObject({ listed: 1, added: 1 })
    // the labels of its page are read (SRC-15), the site's own are not
    expect(server.seen.some((r) => r.path.includes('/api/v2/labels?'))).toBe(false)
    const stale = await sourceOf('confluence_cloud', space, { label: { name, id: '99999999' } })
    expect(await sync(stale.id)).toMatchObject({ listed: 1, added: 1 })
  })

  test('an account that may not see labels: the pages come, and what was known of them stays (SRC-15)', async () => {
    const space = newSpace('confluence_cloud')
    space.addPage({ title: 'Terms', labels: ['confidential'] })
    const source = await sourceOf('confluence_cloud', space)
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 1 })
    grant('confluence_cloud', KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud.filter((s) => s !== 'read:label:confluence'))
    space.addPage({ title: 'Home', labels: ['confidential'] })
    expect(await sync(source.id)).toMatchObject({ state: 'done', added: 1, failed: 0 })
    expect(await labelled(source.id)).toEqual({ 'Terms.html': 'confidential (source): search_only', 'Home.html': 'none' })
  })

  test("a file's bytes come from Atlassian's host for files, which never sees the token", async () => {
    const space = newSpace('confluence_cloud')
    wiki().attach(space.addPage({ title: 'One' }), 'a.txt', 'text')
    const source = await sourceOf('confluence_cloud', space)
    await sync(source.id)
    const media = server.seen.filter((r) => r.host === 'api.media.atlassian.com')
    expect(media.map((r) => [r.signIn, r.status])).toEqual([['none', 200]])
  })

  test('the versions of a page for the history of a document (JSY-5): with names only where the token may read them', async () => {
    const space = newSpace('confluence_cloud')
    const page = space.addPage({ title: 'Rules' })
    wiki().change(page, { body: '<p>2</p>', message: 'Approved' })
    const txt = wiki().attach(page, 'a.txt', 'text')
    const source = await sourceOf('confluence_cloud', space)
    await sync(source.id)
    const signal = new AbortController().signal
    const versions = async (externalId: string) => (await connectorsFor(deps).get('confluence_cloud')!.open({ orgId: A, sourceId: source.id }, { db: w.t.db, signal })).versions!({ externalId }, { signal })
    expect((await versions(page)).map((v) => [v.label, v.by, v.note])).toEqual([['1', null, null], ['2', null, 'Approved']])
    expect(await versions(txt)).toEqual([])
    await expect(versions('4711')).rejects.toMatchObject({ code: 'not_found' })
    grant('confluence_cloud', [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:content-details:confluence'])
    expect((await versions(page)).map((v) => v.by)).toEqual(['Wiki Author', 'Wiki Author'])
  })
})

describe('the table of a source', () => {
  test('a late write of an earlier listing changes nothing of a later one', async () => {
    const space = newSpace('confluence_cloud')
    const { id } = await sourceOf('confluence_cloud', space)
    const [older, newer] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const inOrg = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work)
    const page = (pageId: string, name: string) => ({ id: pageId, kind: 'page' as const, parentId: null, name })
    await inOrg((tx) => storeNodes(tx, id, newer, [page('1', 'New title'), page('2', 'Two')]))
    await inOrg((tx) => storeNodes(tx, id, older, [page('1', 'Old title'), page('3', 'Gone')]))
    expect(await inOrg((tx) => chooseNodes(tx, id, older, { of: 'all' }, 'here'))).toBe(1)
    expect(await inOrg((tx) => chooseNodes(tx, id, newer, { of: 'all' }, 'here'))).toBe(2)
    expect(await inOrg((tx) => chosenPages(tx, id, '', 10))).toEqual(['1', '2'])
    expect(((await w.t.admin`select name from knowledge_source_nodes where source_id = ${id} order by node_id`) as Array<{ name: string }>).map((r) => r.name)).toEqual(['New title', 'Two'])
    expect(await w.t.db.withOrg(c.orgB.id, (tx) => chosenPages(tx, id, '', 10))).toEqual([])
  })

  test('the type of an attached file', () => {
    expect(namedFile('a.PDF', 'application/octet-stream')).toEqual({ name: 'a.PDF', contentType: 'application/pdf' })
    expect(namedFile('Contract v1.2', 'application/pdf; charset=binary')).toEqual({ name: 'Contract v1.2.pdf', contentType: 'application/pdf' })
    expect(namedFile('page', 'text/html')).toEqual({ name: 'page.html', contentType: 'text/html' })
    expect(namedFile('x.zip', 'application/zip')).toEqual({ name: 'x.zip', contentType: 'application/zip' })
    expect(namedFile('nothing', null)).toEqual({ name: 'nothing', contentType: 'application/octet-stream' })
  })
})

test('last: no title, label, address or token is in a log line, a job or an audit row', async () => {
  const space = newSpace('confluence_cloud')
  const page = space.addPage({ title: 'Wombat secret title', labels: ['wombat-label'] })
  wikis.confluence_cloud.attach(page, 'wombat-file.txt', 'x')
  const source = await sourceOf('confluence_cloud', space, { label: { name: 'wombat-label' } })
  await sync(source.id)
  const kept = [
    capture.lines.join('\n'),
    JSON.stringify(await w.t.admin`select payload, last_error from jobs`),
    JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A} and action like 'specs.knowledge.source%'`),
  ]
  expect(kept[0]).toContain('knowledge.sync_listed')
  for (const text of kept) for (const hidden of [/wombat/i, /Page 0001/, /atlassian\.net/, new RegExp(tokens.confluence_cloud), new RegExp(tokens.confluence_datacenter)]) expect(text).not.toMatch(hidden)
})
