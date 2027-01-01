/**
 * DRF-3 (#2448): a handbook that lies in SharePoint, Google Drive, Confluence or Notion, from the made-up copy of each (`test/fakes/`) over its real connector and the real reading of files into the
 * map: the sentence, where it stands and the name of the place are there. When somebody changes it in that system, whoever is responsible is asked after the next sync.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyMapEntry, CompanyMapPaperChangesList, KNOWLEDGE_CONNECTION_RIGHTS, type KnowledgePlaces } from '@nexgile/platform-client'
import { createFakeConfluence } from '../../../../test/fakes/fake-confluence.ts'
import { createFakeGoogle } from '../../../../test/fakes/fake-google-drive.ts'
import { createFakeGraph } from '../../../../test/fakes/fake-graph.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { createFakeNotion } from '../../../../test/fakes/fake-notion.ts'
import { type SourceServer, serveSources } from '../../../../test/fakes/source-server.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../../knowledge/config.ts'
import { FAKE_DOCUMENT_HOSTS } from '../../../knowledge/connections/development.ts'
import { connectorsFor } from '../../../knowledge/connectors/registry.ts'
import type { ConnectionDeps } from '../../../knowledge/connections/service.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../../knowledge/ingest.ts'
import { SYNC_COPY_JOB, SYNC_LIST_JOB } from '../../../knowledge/queue.ts'
import { createSyncHandlers, startSync } from '../../../knowledge/sync.ts'
import { watchEnv } from '../../watch/env.ts'
import { lookAtAll } from '../../watch/jobs.ts'
import { type DraftWorld, draftWorld, MODEL } from './draft-world.ts'
import { honest } from './papers-world.ts'

const ACTIVE = 'A customer is active when the last order is at most 90 days old.'
const LATER = 'A customer is active when the last order is at most 60 days old.'
const markdown = (says: string) => `# Sales\n\n## Customers\n\n${says}\n`

const log = createCapturingLogger()
let w: DraftWorld
let server: SourceServer
let connections: ConnectionDeps
let app: WorldApp
const now = () => w.x.w.clock.now
const sql = () => w.x.w.t.admin
/** What lies in each system, how this company connects it, the way to the place that is chosen, and what somebody does there later. */
interface System { connect: object; path: string[]; choice?: object; change(): void }
const systems = {} as Record<'sharepoint' | 'google_drive' | 'confluence_cloud' | 'notion', System>

beforeAll(async () => {
  w = await draftWorld()
  await w.flag('specs.knowledge_connected_sources', true)
  await w.flag('specs.source_changes', true)
  const graph = createFakeGraph({ now })
  const google = createFakeGoogle({ now })
  const wiki = createFakeConfluence({ product: 'cloud', now })
  const notion = createFakeNotion({ now })
  server = await serveSources([graph, google, wiki, notion], { now })
  const net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.x.w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  app = w.x.w.app({ deps: { flags: w.x.w.deps.flags, knowledgeConnections: connections }, config: { rateLimitFactor: 1_000 } })

  const [clientId, secret] = ['7c1d5f0e-0000-4000-a000-0000000000aa', 'made-up-secret']
  graph.app({ clientId, secret, permissions: ['Sites.Selected'] })
  const site = graph.site('/sites/sales', 'Sales')
  site.grant(clientId, 'read')
  const library = site.library('Documents')
  library.addFile('Rules/Sales handbook.md', markdown(ACTIVE))
  systems.sharepoint = { connect: { tenant: graph.tenantName, clientId, credential: { secret }, places: [site.address] }, path: ['Sales', 'Documents'], change: () => library.change('Rules/Sales handbook.md', markdown(LATER)) }

  const account = google.account('nexgile-reader')
  const drive = google.drive('Sales')
  drive.member(account, 'reader')
  drive.addFile('Rules/Sales handbook.md', markdown(ACTIVE))
  systems.google_drive = { connect: { credential: { serviceAccountKey: account.keyFile } }, path: ['Sales'], change: () => drive.change('Rules/Sales handbook.md', markdown(LATER)) }

  const token = `made-up-cloud-${crypto.randomUUID()}`
  wiki.token(token, { account: wiki.person('Reader', 'reader@fabrikam.test'), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] })
  const space = wiki.space('SALES', 'Sales')
  const html = (says: string) => `<h2>Customers</h2><p>${says}</p>`
  const page = space.addPage({ title: 'Sales handbook', body: html(ACTIVE) })
  systems.confluence_cloud = { connect: { address: 'https://fabrikam.atlassian.net/wiki', credential: { token }, places: ['SALES'] }, path: [], choice: { space: 'SALES' }, change: () => wiki.change(page, { body: html(LATER) }) }

  const reader = notion.connection('Nexgile reader')
  const handbook = notion.page('Sales handbook', { text: `## Customers\n${ACTIVE}` })
  handbook.share(reader)
  systems.notion = { connect: { credential: { token: reader.token } }, path: ['Sales handbook'], change: () => handbook.write(`## Customers\n${LATER}`) }
}, 120_000)
afterAll(async () => { await server?.stop(); await w?.close() }, 60_000)

const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const got = await app.call(w.x.P.admin, method, `/api/v1/orgs/${w.x.A}${path}`, body, /(-connections|\/sources)$/.test(path) ? { 'idempotency-key': crypto.randomUUID() } : undefined)
  if (got.status > 201) throw new Error(`${path} answered ${got.status} ${got.text.slice(0, 600)}`)
  return got.body as T
}
/** Every job of the sync of this source, and then the reading of each file, as the service does it. */
async function runJobs(sourceId: string): Promise<void> {
  const handlers = createSyncHandlers({ connectors: connectorsFor(connections), objects: w.x.w.deps.objects, keys: w.x.w.deps.keys, config: { ...DEFAULT_KNOWLEDGE_CONFIG }, enabled: () => true, audit: w.x.w.deps.auditSink }, { convertingMax: 10_000 })
  const about = { db: w.x.w.t.db, log: log.logger, signal: new AbortController().signal, now: () => new Date(now()) }
  for (let n = 0; n < 50; n += 1) {
    const [job] = await sql()`select j.id, j.kind, j.payload, j.run_at from jobs j join knowledge_sync_runs r on r.id = (j.payload->>'runId')::uuid
      where j.kind in (${SYNC_LIST_JOB}, ${SYNC_COPY_JOB}) and j.status = 'queued' and r.source_id = ${sourceId} order by j.created_at limit 1`
    if (!job) break
    w.x.w.clock.now = Math.max(now(), job.run_at.getTime())
    await (job.kind === SYNC_LIST_JOB ? handlers.list : handlers.copy)(job.payload, { ...about, orgId: w.x.A, jobId: job.id, attempt: 1, maxAttempts: 2 })
    await sql()`update jobs set status = 'done' where id = ${job.id}`
  }
  const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
  const ingest = createIngestHandler({ objects: w.x.w.deps.objects, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.x.w.deps.auditSink }, conversionPlaces(() => 1), { synced: true })
  for (const { id, version } of await sql()`select id, current_version as version from knowledge_files where source_id = ${sourceId} and status = 'processing'`) {
    expect(await ingest({ fileId: id, version }, { ...about, orgId: w.x.A, attempt: 1, maxAttempts: 3 })).toBe('ready')
  }
}
/** Connects the system, chooses the place as a person does on the page, and copies it. */
async function copied(kind: keyof typeof systems): Promise<string> {
  const { connect, path, choice } = systems[kind]
  const { connection: { id } } = await ok<{ connection: { id: string } }>('POST', '/knowledge-connections', { kind, name: `Our ${kind}`, ...connect })
  let place: string | undefined
  for (const name of path) place = (await ok<KnowledgePlaces>('GET', `/knowledge-connections/${id}/places?${new URLSearchParams({ kind: 'place', ...(place !== undefined && { in: place }) })}`)).places.find((one) => one.name === name)!.id
  const { preview: { sourceId } } = await ok<{ preview: { sourceId: string } }>('POST', `/knowledge-connections/${id}/sources`, { projectId: null, choice: choice ?? { place } })
  await runJobs(sourceId)
  const { preview: { countId } } = await ok<{ preview: { countId: string } }>('GET', `/knowledge-sources/${sourceId}/preview`)
  await ok('POST', `/knowledge-sources/${sourceId}/start`, { countId, readers: { rule: 'everyone', confirmed: true } })
  await runJobs(sourceId)
  return sourceId
}

describe.each(['sharepoint', 'google_drive', 'confluence_cloud', 'notion'] as const)('a handbook in %s', (kind) => {
  test('gives its sentence to the map, and asks whoever is responsible when it says something else', async () => {
    await w.empty()
    await sql()`delete from company_map_papers where org_id = ${w.x.A}`
    const { change } = systems[kind]
    const sourceId = await copied(kind)
    w.model.reset(honest([{ word: 'Active customer', quote: ACTIVE }]))
    const { id } = await w.start({ sources: [], papers: [{ kind: 'source', id: sourceId }], model: MODEL })
    expect(await w.work(id)).toBe('done')
    const { papers } = await w.get(id)
    expect(papers).toMatchObject([{ name: expect.stringMatching(/^Sales handbook/), state: 'read', used: 1, dropped: 0, quotes: [{ quote: ACTIVE, place: 'Customers', entry: { kind: 'word', id: 'active-customer' } }] }])
    expect(papers[0]!.from).toContain(`Our ${kind}`)
    const entries = await w.entries()
    expect(entries.map(({ key, state }) => [key, state])).toEqual([['word/active-customer', 'draft']])

    const written = '/company-map/entries/word/active-customer'
    const entry = CompanyMapEntry.parse(await ok('GET', written))
    await ok('POST', written, { decision: 'approve', seen: entry.digest, revision: entry.revision })
    const env = watchEnv(app.deps)
    await lookAtAll(env)
    w.x.w.clock.now += 3_600_000
    change()
    w.x.w.clock.now += 3_600_000
    await w.x.w.t.db.withOrg(w.x.A, (tx) => startSync(tx, sourceId, { now: new Date(now()) }))
    await runJobs(sourceId)
    await lookAtAll(env)
    const { items } = CompanyMapPaperChangesList.parse(await ok('GET', '/company-map/paper-changes'))
    expect(items).toMatchObject([{ name: papers[0]!.name, changes: [{ state: 'asked', was: ACTIVE, is: expect.stringContaining('60 days') }] }])
  }, 120_000)
})
