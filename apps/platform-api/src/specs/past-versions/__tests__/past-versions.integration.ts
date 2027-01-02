/**
 * JSY-5 on PostgreSQL through platform-api's routes: the history a document had before Nexgile. A Word file with a
 * signature table that a (made-up) agent reads, a SharePoint library with ten versions of a file (the fake Microsoft
 * Graph, asked over HTTP), a table for many documents, and entries written by hand.
 *
 * - Nothing is taken over before a person confirms it, corrected or not, and only Admins and Owners see what waits.
 * - No entry has a day after the one the document was made here; the order; the same entry twice; two people at once.
 * - Nothing here changes a document, its versions, a phase or an approval, also when a phase waits for one.
 * - The proof: the file's version with its sum, which can be neither deleted nor cleaned up while an entry rests on it.
 * - A release's export names the entries as taken over, also after the document was purged.
 * - Rights per role, another organisation, tokens, the kill switches, and no name in a log line, an audit row or a job.
 * Run by `bun run test:platform past-versions` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import { PAST_VERSION_LIMITS, PastVersionList, PastVersionTable, type PastVersion, type PastVersionFacts, type Release } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { strFromU8, unzipSync } from 'fflate'
import { createFakeGraph } from '../../../../test/fakes/fake-graph.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { excelFile, formatted } from '@nexgile/file-readers/testing/excel-file'
import { NO_TABLES } from '@nexgile/file-readers/testing/saved-tables'
import { p, WORD_FIXTURES, wordFile } from '@nexgile/file-readers/testing/word-file'
import { ConnectorError, type KnowledgeConnector } from '../../../knowledge/connectors/connector.ts'
import { sharePointVersions } from '../../../knowledge/connectors/versions.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { createIngestHandler, pruneVersions } from '../../../knowledge/ingest.ts'
import { INGEST_JOB } from '../../../knowledge/queue.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../../agent-jobs/service.ts'
import { purgeSpecs } from '../../jobs.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { exportRelease } from '../../releases/export.ts'
import { archiveEnv } from '../../repo-sync/routes.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const CSV = 'text/csv'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const ENGINE_WS = 'engine-ws-1'
const DAY = 86_400_000
/** The day every document of these tests was made in Nexgile. */
const MADE = '2026-05-04'
const MADE_AT = new Date(`${MADE}T09:30:00Z`)
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let runners: RunnerServices
let queue: JobQueue
let env: AgentJobsEnv
let microsoft: SourceServer
const registry = new JobRegistry()
const captured = createCapturingLogger()
/** Roles on the project (organisation editors); orgAdmin: of the organisation only; stranger: a member without a role; reader: one with a document shared; outsider: B's owner. */
const P = {} as Record<'projectOwner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgAdmin' | 'stranger' | 'reader' | 'outsider', Person>
const off = new Set<string>()
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const requests: SpecAgentJobRequest[] = []
/** What the agent answers; null: it does not. */
let script: (req: SpecAgentJobRequest) => string | null = () => null

const graph = createFakeGraph({ now: () => graphClock })
let graphClock = Date.parse('2022-01-10T08:00:00Z')

/** Names and words of the entries: none of them may be in a log line, an audit row or a job's payload. */
const words = ['K. Weber', 'O’Brien-Şahin', 'J. Moreau', 'Ada Example', '山田太郎', 'Released for production', 'A. Roux']

const actorOf = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const past = (documentId: string, rest = '') => `${org()}/documents/${documentId}/past-versions${rest}`
const tableOf = (projectId: string) => `${org()}/spec-projects/${projectId}/past-versions/table`
const errorOf = (res: { status: number; body: any }) => [res.status, res.body?.error?.code, ...(res.body?.error?.details?.problem ? [res.body.error.details.problem] : [])]
const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.projectOwner.userId })

beforeAll(async () => {
  microsoft = await serveSources([{ answersFor: (h) => graph.answersFor(h), handle: (r) => graph.handle(r), failure: (s, r) => graph.failure(s, r) }], { now: () => graphClock })
  w = await orgsWorld()
  c = await twoOrgs(w, 'past')
  A = c.orgA.id
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['projectOwner', 'admin', 'editor', 'commenter', 'viewer', 'stranger', 'reader'] as const) {
    P[name] = await w.signIn(`past-${name.toLowerCase()}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }

  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `session-${requests.length}`
    const reply = script(req)
    const result: SpecAgentJobResult = { jobId: req.jobId, sessionId, ok: true, reply: reply ?? '', usage: { model: 'deepseek-chat', inputTokens: 1200, outputTokens: 800, costUsd: 0.0123 } }
    if (reply !== null) queueMicrotask(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]))
    return { sessionId, ...(req.mcp ? { toolsReachable: true } : {}) }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxRunning: 200, maxWorkspaces: 200 } },
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: new FakeRunnerProvider(),
    inProcess: false,
  })
  env = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: (flag) => !off.has(flag), runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(env)
  registerAgentJobJobs(registry)
  queue = createJobQueue(w.t.db)
  await shareAiConnection(w, c.members.A.owner, A)
  w.deps.knowledgeConnectors.register(sharePoint)
}, 120_000)

// each test's rate limits start again
beforeEach(() => {
  off.clear()
  script = () => null
  w.clock.now += 3_601_000
})

afterAll(async () => {
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await runners?.close()
  await microsoft?.stop()
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const payloads = ((await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...captured.lines].join('\n')
  const leaks = words.filter((s) => logs.includes(s) || audit.includes(s) || payloads.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

let projects = 0
interface Made {
  projectId: string
  /** The spec's requirements, and a steering document. */
  documentId: string
  steeringId: string
  specId: string
}
/** A project with a feature spec and a steering document that were made in Nexgile on `MADE`. */
async function newProject(): Promise<Made> {
  const key = `Y${String.fromCharCode(65 + (projects % 26))}${String.fromCharCode(65 + Math.floor(projects / 26))}`
  projects++
  const made = await inA(async (tx) => {
    const owner = actorOf(P.projectOwner)
    const project = await createProject(tx, sctx, owner, { name: `Shop ${key}`, key, description: 'JSY-5', visibility: 'private' }, { builtinSkills: false })
    for (const role of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[role].userId, role)
    const { spec, documents } = await createSpec(tx, sctx, owner, project.id, { name: 'Refunds', type: 'feature', description: 'Refunds' })
    const steering = await createProjectDoc(tx, sctx, owner, project.id, { kind: 'steering', name: 'tech', title: 'Tech' } as never)
    return { projectId: project.id, specId: spec.id, documentId: documents.find((d) => d.kind === 'requirements')!.id, steeringId: steering.id }
  })
  await w.t.admin`update spec_documents set created_at = ${MADE_AT} where project_id = ${made.projectId}`
  return made
}

const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const ingest = createIngestHandler(() => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }))
const context = () => ({ orgId: A, db: w.t.db, log: captured.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

/** Uploads a file (or, with the same name, its next version) into a project's knowledge, or the organisation's, and converts it. */
async function upload(where: string | null, name: string, content: Uint8Array | string, contentType = DOCX, who = P.editor, becomes: 'ready' | 'refused' | 'failed' = 'ready'): Promise<string> {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  const at = where === null ? `${org()}/knowledge` : `${org()}/spec-projects/${where}/knowledge`
  const res = await w.call(who, 'POST', at, { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  const u = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
  expect((await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await w.call(who, 'POST', `${org()}/objects/${u.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, u.objectId)
  for (const job of (await w.t.admin`select id, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' and payload->>'fileId' = ${u.fileId} order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>) {
    expect(await ingest(job.payload, context())).toBe(becomes)
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return u.fileId
}

async function dispatch(): Promise<void> {
  const def = registry.get(DISPATCH_JOB)!
  for (const job of await queue.claim('test-worker', [DISPATCH_JOB], 100, 60)) {
    const ctx: JobContext = { ...context(), jobId: job.id, kind: DISPATCH_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, queue }
    await def.handler(job.payload, ctx)
    await queue.complete(job.id, 'test-worker')
  }
  await agentJobWaitsIdle()
}
const jobOf = async (id: string) => ((await w.t.admin`select status, error_code as error, result from agent_jobs where id = ${id}`) as Array<{ status: string; error: string | null; result: Record<string, any> }>)[0]!

const list = async (documentId: string, who: Person = P.admin): Promise<PastVersionList> => {
  const res = await w.call(who, 'GET', past(documentId))
  expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
  return PastVersionList.parse(res.body)
}
const facts = (over: Partial<PastVersionFacts>): PastVersionFacts => ({ version: null, datedOn: null, author: null, approvedBy: null, approvedOn: null, meaning: null, ...over })
const LINK = 'https://wiki.example.test/refunds?version=3'
const add = (documentId: string, over: Partial<PastVersionFacts> & { fileId?: string; url?: string | null }, who: Person | null = P.admin, headers?: Record<string, string>) => {
  const { fileId = null, url = fileId ? null : LINK, ...said } = over
  return w.call(who, 'POST', past(documentId), { ...facts(said), fileId, url }, headers)
}
const confirm = (documentId: string, entries: Array<PastVersionFacts & { id: string }>, withoutNames = false, who: Person | null = P.admin) => w.call(who, 'POST', past(documentId, '/confirm'), { entries, withoutNames })
const remove = (documentId: string, ids: string[], who: Person | null = P.admin) => w.call(who, 'DELETE', past(documentId), { ids })
const asEntry = ({ id, version, datedOn, author, approvedBy, approvedOn, meaning }: PastVersion, over: Partial<PastVersionFacts> = {}) => ({ id, version, datedOn, author, approvedBy, approvedOn, meaning, ...over })
const said = (v: PastVersion) => [v.version, v.datedOn, v.author, v.approvedBy, v.approvedOn, v.meaning]
const actions = async (documentId: string) =>
  (await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.past_version%' and details->>'document_id' = ${documentId} order by id`) as Array<{ action: string; details: Record<string, unknown> }>

/** Everything that decides about a document and its phases, which nothing here may change. */
const settled = async (made: Made) =>
  JSON.stringify([
    await w.t.admin`select * from spec_documents where project_id = ${made.projectId} order by id`,
    await w.t.admin`select * from spec_document_versions where project_id = ${made.projectId} order by id`,
    await w.t.admin`select * from specs where project_id = ${made.projectId} order by id`,
    await w.t.admin`select r.* from spec_phase_reopens r where r.spec_id = ${made.specId} order by r.id`,
    await w.t.admin`select a.* from spec_phase_approvals a where a.spec_id = ${made.specId} order by a.id`,
    (await w.call(P.editor, 'GET', `${org()}/specs/${made.specId}/approvals`)).body,
  ])

/** The Word file of the issue: three signatures in its table, with a line nobody filled in between them. */
const signed = WORD_FIXTURES['signatures.docx']!()
const agentSays = (...entries: Array<Record<string, unknown>>) => () =>
  `I read the table.\n\n\`\`\`json\n${JSON.stringify({ entries: entries.map((e) => ({ row: null, version: null, date: null, author: null, approvedBy: null, approvedOn: null, meaning: null, ...e })) })}\n\`\`\`\n`
const WEBER = { row: 'Released for production | K. Weber | 12 March 2023 | signed', version: '2.0', approvedBy: 'K. Weber', approvedOn: { written: '12 March 2023', day: '2023-03-12' }, meaning: 'Released for production' }
const OBRIEN = { row: 'Product owner | Amélie O’Brien-Şahin | 14.03.2023 | signed', version: '2.0', approvedBy: 'Amélie O’Brien-Şahin', approvedOn: { written: '14.03.2023', day: '2023-03-14' }, meaning: 'Product owner' }
const MOREAU = { row: 'Works council | J. Moreau | 03/04/2023 | signed', version: '2.0', approvedBy: 'J. Moreau', approvedOn: { written: '03/04/2023', day: null }, meaning: 'Works council' }

/** The agent reads the file for the document; the job's id. */
async function read(documentId: string, fileId: string, who = P.admin): Promise<string> {
  const res = await w.call(who, 'POST', past(documentId, '/read'), { fileId })
  expect([res.status, res.status === 202 ? '' : res.text]).toEqual([202, ''])
  await dispatch()
  return res.body.job.id as string
}

/** SharePoint as SRC-3 will read it, for these tests: only the list of versions, asked over HTTP from the fake Graph. */
let slow = false
const places = new Map<string, { drive: string; item: string }>()
const sharePoint: KnowledgeConnector = {
  // SRC-3's own connector has the kind `sharepoint`; this one asks the fake without a connection
  kind: 'library',
  listsVersions: true,
  open: async () => ({
    changes: async () => ({ items: [], marker: '', more: false }),
    read: async () => {
      throw new ConnectorError('unavailable')
    },
    versions: async ({ externalId }) => {
      if (slow) throw new ConnectorError('unavailable')
      const place = places.get(externalId)!
      const login = await microsoft.ask(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'reader', scope: 'https://graph.microsoft.com/.default', client_secret: 'made up' }),
      })
      if (!login.ok) throw new ConnectorError('unauthorized')
      const { access_token } = (await login.json()) as { access_token: string }
      return sharePointVersions(
        async (path) => {
          const answer = await microsoft.ask(path.startsWith('https:') ? path : `https://graph.microsoft.com/v1.0${path}`, { headers: { authorization: `Bearer ${access_token}` } })
          if (answer.status === 404) throw new ConnectorError('not_found')
          if (!answer.ok) throw new ConnectorError('unavailable')
          return answer.json()
        },
        place.drive,
        place.item,
      )
    },
  }),
}
/** A knowledge file that a connected source brought. */
async function fromSharePoint(made: Made, name: string, place: { drive: string; item: string }, kind = 'library'): Promise<string> {
  const fileId = await upload(made.projectId, name, `# ${name}\n`, 'text/markdown')
  const sourceId = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values (${sourceId}, ${A}, ${made.projectId}, ${kind}, ${`Finance library ${name}`}, 'everyone')`
  await w.t.admin`update knowledge_files set source_id = ${sourceId}, external_id = ${fileId}, source_url = 'https://finance.sharepoint.example.test/refunds.docx', source_state = 'current' where id = ${fileId}`
  places.set(fileId, place)
  return fileId
}

// ── a file the agent reads ──────────────────────────────────────────────────

describe('approvals in a file', () => {
  test('three signatures and an empty line give three proposals; only what a person confirms is taken over, and no phase moves', async () => {
    const made = await newProject()
    const before = await settled(made)
    const fileId = await upload(made.projectId, 'Refund rules.docx', signed)
    script = agentSays(WEBER, OBRIEN, { row: '' }, MOREAU)
    const jobId = await read(made.documentId, fileId)
    expect(await jobOf(jobId)).toMatchObject({ status: 'succeeded', error: null, result: { kind: 'read_past_versions', fileId, counts: { proposals: 3, already: 0, too_new: 0, skipped: 1 } } })
    // the whole table went to the agent, as data, and no tool or file with it
    const prompt = requests.at(-1)!.prompt
    expect(prompt.slice(prompt.indexOf('<untrusted_file '), prompt.indexOf('</untrusted_file>'))).toContain('| Released for production | K. Weber | 12 March 2023 | signed |')
    expect(requests.at(-1)!.mcp).toBeUndefined()

    const waiting = await list(made.documentId)
    expect(waiting.items).toEqual([])
    expect(waiting.madeOn).toBe(MADE)
    expect(waiting.proposed.map(said)).toEqual([
      ['2.0', null, null, 'K. Weber', '2023-03-12', 'Released for production'],
      ['2.0', null, null, 'Amélie O’Brien-Şahin', '2023-03-14', 'Product owner'],
      ['2.0', null, null, 'J. Moreau', null, 'Works council'],
    ])
    expect(waiting.proposed[0]).toMatchObject({ state: 'proposed', origin: 'file', takenOverAt: null, takenOverBy: null, quote: WEBER.row, proof: { fileId, fileVersion: 1, fileName: 'Refund rules.docx', sha256: sha(signed), url: null } })
    expect(waiting.manage?.agent.job).toMatchObject({ id: jobId, status: 'succeeded' })
    // people who may not confirm them do not see them
    for (const who of [P.editor, P.commenter, P.viewer]) expect(await list(made.documentId, who)).toEqual({ items: [], proposed: [], madeOn: MADE, manage: null })

    // the day that can be read in two ways: a person writes it
    const [weber, obrien, moreau] = waiting.proposed as [PastVersion, PastVersion, PastVersion]
    expect(errorOf(await confirm(made.documentId, [asEntry(weber), asEntry(moreau)]))).toEqual([422, 'past_version_refused', 'day_missing'])
    expect((await list(made.documentId)).items).toEqual([])
    expect((await confirm(made.documentId, [asEntry(weber), asEntry(moreau, { approvedOn: '2023-04-03' })])).body).toEqual({ taken: 2 })
    expect((await remove(made.documentId, [obrien.id])).body).toEqual({ removed: 1 })

    const shown = await list(made.documentId, P.viewer)
    expect(shown.items.map(said)).toEqual([
      ['2.0', null, null, 'J. Moreau', '2023-04-03', 'Works council'],
      ['2.0', null, null, 'K. Weber', '2023-03-12', 'Released for production'],
    ])
    expect(shown.items[1]).toMatchObject({ state: 'taken_over', takenOverBy: P.admin.userId, takenOverAt: new Date(w.clock.now).toISOString(), proof: { sha256: sha(signed) } })
    // the day is the person's word, not the document's; the other entry is as it was read
    expect(shown.items.map((v) => v.corrected)).toEqual([['approvedOn'], undefined])
    expect((await list(made.documentId)).proposed).toEqual([])
    expect(await settled(made)).toBe(before)
    expect(await actions(made.documentId)).toEqual([
      { action: 'specs.past_version.taken_over', details: { project_id: made.projectId, document_id: made.documentId, origin: 'file', entries: 2, names_left_out: false } },
      { action: 'specs.past_version.removed', details: { project_id: made.projectId, document_id: made.documentId, taken_over: 0, proposed: 1 } },
    ])

    // read again: what it has is not proposed again, what was discarded is
    await read(made.documentId, fileId)
    const again = (await list(made.documentId)).proposed
    expect(again.map((v) => v.approvedBy)).toEqual(['Amélie O’Brien-Şahin', 'J. Moreau'])

    // an approver whom the file does not name; without the names nothing is said of them
    expect((await confirm(made.documentId, [asEntry(again[0]!, { approvedBy: 'Somebody Else', approvedOn: '2023-03-15' })])).body).toEqual({ taken: 1 })
    expect((await confirm(made.documentId, [asEntry(again[1]!, { approvedBy: 'Somebody Else', approvedOn: '2023-04-05', meaning: 'Seen' })], true)).body).toEqual({ taken: 1 })
    expect((await list(made.documentId)).items.map((v) => [v.approvedBy, v.corrected])).toEqual([
      [null, ['approvedOn', 'meaning']],
      ['J. Moreau', ['approvedOn']],
      ['Somebody Else', ['approvedBy', 'approvedOn']],
      ['K. Weber', undefined],
    ])
    await w.t.admin`update spec_past_versions set taken_over_at = now() where project_id = ${made.projectId}`
    const files = await exported((await freeze(made.projectId, 'For the auditor')).id)
    expect(files['CONTENTS.md']).toMatch(/\| Somebody Else \| 2023-03-15 \|.*, who corrected what the original says: approved by, approved on \|/)
    expect(files['CONTENTS.md']!.match(/who corrected/g)).toHaveLength(3)
    expect(JSON.parse(files['release.json']!).takenOver.map((t: { corrected?: string[] }) => t.corrected?.length ?? 0).toSorted()).toEqual([0, 1, 2, 2])
  })

  test('a name or a role with a point or a slash in it is read as it stands in the file', async () => {
    const made = await newProject()
    const fileId = await upload(made.projectId, 'Approvals.md', '# Approvals\n\n| What | Who | Day |\n| --- | --- | --- |\n| Finance/Legal | J.Moreau | 12 March 2023 |\n', 'text/markdown')
    script = agentSays({ row: 'Finance/Legal | J.Moreau | 12 March 2023', approvedBy: 'J.Moreau', approvedOn: { written: '12 March 2023', day: '2023-03-12' }, meaning: 'Finance/Legal' })
    const jobId = await read(made.documentId, fileId)
    expect(requests.at(-1)!.prompt).toContain('| Finance/Legal | J.Moreau | 12 March 2023 |')
    expect(requests.at(-1)!.prompt).not.toContain('\u001f')
    expect(await jobOf(jobId)).toMatchObject({ status: 'succeeded', result: { counts: { proposals: 1, skipped: 0 } } })
    expect((await list(made.documentId)).proposed.map(said)).toEqual([[null, null, null, 'J.Moreau', '2023-03-12', 'Finance/Legal']])
  })

  test('with a phase that waits for its approval: a taken over one is not counted, and the phase stays closed', async () => {
    const made = await newProject()
    const phase = `${org()}/specs/${made.specId}/phases/requirements`
    const state = async () => {
      const res = await w.call(P.editor, 'GET', `${org()}/specs/${made.specId}/approvals`)
      expect(res.status).toBe(200)
      return res.body
    }
    const before = await state()
    for (const meaning of ['Approved', 'requirements', 'Released for production']) expect((await add(made.documentId, { version: '1.0', approvedBy: 'K. Weber', approvedOn: MADE, meaning })).status).toBe(201)
    expect(await state()).toEqual(before)
    const [counted] = (await w.t.admin`select count(*)::int as n from spec_phase_approvals where spec_id = ${made.specId}`) as Array<{ n: number }>
    expect(counted!.n).toBe(0)
    // the design still asks for the requirements' approval, which only the phase's own route gives
    const finish = await w.call(P.projectOwner, 'POST', `${org()}/specs/${made.specId}/phases/design/finish`, {})
    const approve = await w.call(P.projectOwner, 'POST', `${phase}/approve`, {})
    expect([finish.status >= 400, approve.status]).toEqual([true, approve.status])
    const after = await settled(made)
    expect((await remove(made.documentId, (await list(made.documentId)).items.map((i) => i.id))).body).toEqual({ removed: 3 })
    expect(await settled(made)).toBe(after)
  })

  test('without the names: they and the words they stand in are not kept, and a signature of the same day is still one of its own', async () => {
    const made = await newProject()
    const fileId = await upload(made.projectId, 'Refund rules.docx', signed)
    script = agentSays({ ...WEBER, meaning: null }, { ...OBRIEN, approvedOn: WEBER.approvedOn, meaning: null })
    await read(made.documentId, fileId)
    const { proposed } = await list(made.documentId)
    expect((await confirm(made.documentId, proposed.map((e) => asEntry(e)), true)).body).toEqual({ taken: 2 })
    const { items } = await list(made.documentId, P.viewer)
    expect(items).toHaveLength(2)
    for (const item of items) expect(item).toMatchObject({ version: '2.0', approvedOn: '2023-03-12', approvedBy: null, author: null, quote: null, namesLeftOut: true })
    const [row] = (await w.t.admin`select string_agg(p::text, ' ') as t from spec_past_versions p where document_id = ${made.documentId}`) as Array<{ t: string }>
    expect(['Weber', 'Brien'].filter((name) => row!.t.includes(name))).toEqual([])
    // the same file read again proposes neither of them a second time
    await read(made.documentId, fileId)
    expect((await list(made.documentId)).proposed).toEqual([])
  })

  test('an answer without a list, one that names somebody the file does not, a job that runs already, and a file that is gone', async () => {
    const made = await newProject()
    const fileId = await upload(made.projectId, 'Refund rules.docx', signed)
    script = () => 'Nobody signed this.'
    expect(await jobOf(await read(made.documentId, fileId))).toMatchObject({ status: 'failed', error: 'no_verdict' })
    script = agentSays({ approvedBy: 'The Board', approvedOn: { written: '12 March 2023', day: '2023-03-12' } })
    expect(await jobOf(await read(made.documentId, fileId))).toMatchObject({ status: 'succeeded', result: { counts: { proposals: 0, skipped: 1 } } })
    expect((await list(made.documentId)).proposed).toEqual([])
    // two at once: one document, one job
    const first = await w.call(P.admin, 'POST', past(made.documentId, '/read'), { fileId })
    expect(first.status).toBe(202)
    expect(errorOf(await w.call(P.projectOwner, 'POST', past(made.documentId, '/read'), { fileId }))).toEqual([409, 'job_running'])
    // the file goes before the agent starts
    expect((await w.call(P.editor, 'DELETE', `${org()}/knowledge/${fileId}`)).status).toBeLessThan(300)
    await dispatch()
    expect(await jobOf(first.body.job.id)).toMatchObject({ status: 'failed', result: { counts: {} } })
    expect((await list(made.documentId)).proposed).toEqual([])
  })
})

// ── SharePoint ──────────────────────────────────────────────────────────────

describe('versions of a connected source', () => {
  test('ten versions in SharePoint: all ten with their days, the latest first; what they had before this document only', async () => {
    const library = graph.site('/sites/finance', 'Finance').library('Documents')
    graph.app({ clientId: 'reader', secret: 'made up', permissions: ['Sites.Read.All'] })
    const people = [graph.person('Ada Example', 'ada@example.test'), graph.person('山田太郎', 'taro@example.test')]
    for (let v = 1; v <= 10; v++) {
      graphClock = Date.UTC(2022, v, 3, 23, 30)
      if (v === 1) library.addFile('Rules/Refunds.docx', 'v1', { by: people[0]! })
      else library.change('Rules/Refunds.docx', `v${v}`, people[v % 2]!)
    }
    const made = await newProject()
    const fileId = await fromSharePoint(made, 'Refunds.md', { drive: library.id, item: library.idOf('Rules/Refunds.docx') })
    expect((await list(made.documentId)).manage).toMatchObject({ enabled: true, sourceKinds: ['sharepoint', 'confluence_cloud', 'library'] })
    const res = await w.call(P.admin, 'POST', past(made.documentId, '/from-source'), { fileId })
    expect([res.status, res.body]).toEqual([200, { proposed: 10, already: 0, tooNew: 0, tooMany: 0 }])
    const { proposed, items } = await list(made.documentId)
    expect([proposed.length, items.length]).toEqual([10, 0])
    expect((await confirm(made.documentId, proposed.map((e) => asEntry(e)))).body).toEqual({ taken: 10 })
    const shown = (await list(made.documentId, P.viewer)).items
    expect(shown.map((v) => [v.version, v.datedOn, v.author])).toEqual(
      Array.from({ length: 10 }, (_, i) => 10 - i).map((v) => [`${v}.0`, new Date(Date.UTC(2022, v, 3)).toISOString().slice(0, 10), v % 2 === 0 || v === 1 ? 'Ada Example' : '山田太郎']),
    )
    expect(shown[0]).toMatchObject({ origin: 'source', sourceName: 'Finance library Refunds.md', datedAt: '2022-11-03T23:30:00.000Z', takenOverBy: P.admin.userId, proof: { fileId: null, url: 'https://finance.sharepoint.example.test/refunds.docx' } })

    // versions of the day the document was made here: before that moment they count, after it they do not
    graphClock = MADE_AT.getTime() - 60_000
    library.change('Rules/Refunds.docx', 'v11', people[0]!)
    graphClock = MADE_AT.getTime() + 60_000
    library.change('Rules/Refunds.docx', 'v12', people[0]!)
    graphClock = MADE_AT.getTime() + 90 * DAY
    library.change('Rules/Refunds.docx', 'v13', people[0]!)
    expect((await w.call(P.admin, 'POST', past(made.documentId, '/from-source'), { fileId })).body).toEqual({ proposed: 1, already: 10, tooNew: 2, tooMany: 0 })
    expect((await list(made.documentId)).proposed.map((v) => v.version)).toEqual(['11.0'])
    // asked twice: nothing new
    expect((await w.call(P.admin, 'POST', past(made.documentId, '/from-source'), { fileId })).body).toEqual({ proposed: 0, already: 11, tooNew: 2, tooMany: 0 })
  })

  test('a file that is gone there, a source that does not answer, one without versions, and a file nobody connected', async () => {
    const made = await newProject()
    const ask = async (fileId: string) => errorOf(await w.call(P.admin, 'POST', past(made.documentId, '/from-source'), { fileId }))
    const gone = await fromSharePoint(made, 'Gone.md', { drive: 'nothing', item: 'nowhere' })
    expect(await ask(gone)).toEqual([422, 'past_version_refused', 'not_at_source'])
    slow = true
    try {
      expect(await ask(gone)).toEqual([503, 'unavailable'])
    } finally {
      slow = false
    }
    expect(await ask(await fromSharePoint(made, 'Other.md', { drive: '', item: '' }, 'memory'))).toEqual([422, 'past_version_refused', 'no_versions_there'])
    expect(await ask(await upload(made.projectId, 'mine.md', 'mine', 'text/markdown'))).toEqual([422, 'past_version_refused', 'no_versions_there'])
    expect((await list(made.documentId)).proposed).toEqual([])
  })
})

// ── by hand ─────────────────────────────────────────────────────────────────

describe('an entry written by hand', () => {
  test('nobody takes over what happened after the document was made here, and the day itself still counts', async () => {
    const made = await newProject()
    const next = '2026-05-05'
    for (const over of [{ datedOn: next }, { datedOn: '2023-03-12', approvedBy: 'K. Weber', approvedOn: next }, { version: '9', datedOn: '9999-12-31' }]) {
      const res = await add(made.documentId, { version: '2.0', ...over }, P.projectOwner)
      expect(errorOf(res)).toEqual([422, 'past_version_refused', 'day_too_new'])
      expect(res.body.error.details.madeOn).toBe(MADE)
    }
    expect((await add(made.documentId, { version: '3.0', datedOn: MADE })).status).toBe(201)
    // also when it waits already, and in a table
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, version_label) values (${id}, ${A}, ${made.projectId}, ${made.documentId}, 'proposed', 'file', '4.0')`
    expect(errorOf(await confirm(made.documentId, [{ id, ...facts({ version: '4.0', datedOn: next }) }]))).toEqual([422, 'past_version_refused', 'day_too_new'])
    const csv = await upload(made.projectId, 'late.csv', `document,date,version\nrefunds/requirements,${next},5.0`, CSV)
    expect((await w.call(P.admin, 'POST', tableOf(made.projectId), { fileId: csv })).body.rows[0]).toMatchObject({ state: 'problem', problem: 'day_too_new' })
    expect((await list(made.documentId)).items.map((v) => v.version)).toEqual(['3.0'])
  })

  test('its proof is a file the person can read, or a link; what it says is checked; pressed twice it is there once', async () => {
    const made = await newProject()
    const other = await newProject()
    const fileId = await upload(made.projectId, 'Minutes.docx', signed)
    const whole = await upload(null, `Rules ${Date.now()}.docx`, signed, DOCX, c.members.A.owner)
    const theirs = await upload(other.projectId, 'Theirs.docx', signed)
    const key = { 'idempotency-key': `past-${made.documentId}` }
    const body = { version: '1.0', datedOn: '2022-11-02', author: '山田太郎', fileId, url: LINK }
    const first = await add(made.documentId, body, P.admin, key)
    expect(first.status).toBe(201)
    expect((await add(made.documentId, body, P.admin, key)).body.id).toBe(first.body.id)
    expect(first.body).toMatchObject({ origin: 'person', state: 'taken_over', proof: { fileId, fileName: 'Minutes.docx', sha256: sha(signed), url: LINK } })
    expect(errorOf(await add(made.documentId, { ...body, author: ' 山田太郎 ' }))).toEqual([422, 'past_version_refused', 'already'])
    expect((await add(made.documentId, { version: '1.1', datedOn: '2022-11-03', fileId: whole })).status).toBe(201)
    expect(errorOf(await add(made.documentId, { version: '1.2', datedOn: '2022-11-03', fileId: theirs }))).toEqual([404, 'not_found'])
    expect(errorOf(await add(made.documentId, { version: '1.2', datedOn: '2022-11-03', fileId: crypto.randomUUID() }))).toEqual([404, 'not_found'])
    // a note's text changes in place, so it proves nothing
    const note = await w.call(P.editor, 'POST', `${org()}/spec-projects/${made.projectId}/knowledge/notes`, { name: 'Minutes.md', markdown: '# Minutes\n\nK. Weber approved version 1.2.' })
    expect(note.status).toBe(201)
    await w.t.admin`update knowledge_files set status = 'ready' where id = ${note.body.file.id}`
    expect(errorOf(await add(made.documentId, { version: '1.2', datedOn: '2022-11-03', fileId: note.body.file.id }))).toEqual([422, 'past_version_refused', 'file_not_usable'])
    expect(errorOf(await add(made.documentId, { version: '1.2' }))).toEqual([422, 'past_version_refused', 'day_missing'])
    expect(errorOf(await add(made.documentId, { datedOn: '2022-11-03' }))).toEqual([422, 'past_version_refused', 'nothing_said'])
    const token = `ghp_${'a1B2'.repeat(9)}`
    expect(errorOf(await add(made.documentId, { version: '1.2', datedOn: '2022-11-03', meaning: token }))).toEqual([422, 'past_version_refused', 'secret'])
    for (const bad of [{ url: null }, { url: 'http://wiki.example.test' }, { url: 'https://me:pw@wiki.example.test' }, { url: 'javascript:alert(1)' }, { datedOn: '2023-02-30' }, { datedOn: '0000-01-01' }, { version: 'x'.repeat(101) }, { author: 'two\nlines' }, { author: '\u202eevil' }]) {
      expect([bad, (await add(made.documentId, { version: '1.2', datedOn: '2022-11-03', ...bad })).status]).toEqual([bad, 400])
    }
    expect((await list(made.documentId)).items).toHaveLength(2)
  })

  test('the latest first, by the day of the version or of its approval; a document keeps 500', async () => {
    const made = await newProject()
    for (const over of [{ version: 'b', datedOn: '2023-01-02' }, { version: 'd', approvedOn: '2023-06-01' }, { version: 'a', datedOn: '2021-01-01', approvedOn: '2024-01-01' }, { version: 'c', datedOn: '2023-01-03' }]) expect((await add(made.documentId, over)).status).toBe(201)
    expect((await list(made.documentId)).items.map((v) => v.version)).toEqual(['d', 'c', 'b', 'a'])
    await w.t.admin`insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, version_label, dated_on, taken_over_at)
      select gen_random_uuid(), ${A}, ${made.projectId}, ${made.documentId}, 'taken_over', 'table', '0.' || i, '2020-01-01', now() from generate_series(1, ${PAST_VERSION_LIMITS.perDocument - 4}) i`
    expect(errorOf(await add(made.documentId, { version: 'z', datedOn: '2023-01-03' }))).toEqual([422, 'limit_reached'])
    expect((await list(made.documentId, P.viewer)).items).toHaveLength(PAST_VERSION_LIMITS.perDocument)
  })
})

// ── a table ─────────────────────────────────────────────────────────────────

describe('a table for many documents', () => {
  test('it is read first, with a problem for each row that has one; confirmed, the other rows are taken over; twice changes nothing', async () => {
    const made = await newProject()
    const csv = 'Document;Version;Date;Approved by;Approved on;Link\nrefunds/requirements;1.0;12.03.2023;K. Weber;13.03.2023;https://wiki.example.test/r\nTech;0.9;2022-01-02;A. Roux;;\nTech;0.9;2022-01-02;A. Roux;;\nnobody;1.0;2022-01-02;;;\n'
    const fileId = await upload(made.projectId, 'history.csv', csv, CSV)
    const post = (body: object, who = P.admin) => w.call(who, 'POST', tableOf(made.projectId), body)
    const looked = PastVersionTable.parse((await post({ fileId })).body)
    expect(looked.counts).toEqual({ new: 2, already: 1, problem: 1, documents: 2 })
    expect(looked.taken).toBe(0)
    expect(looked.rows.map((r) => [r.row, r.state, r.problem, r.documentId])).toEqual([[2, 'new', null, made.documentId], [3, 'new', null, made.steeringId], [4, 'already', null, made.steeringId], [5, 'problem', 'document_unknown', null]])
    expect((await list(made.documentId)).items).toEqual([])

    // somebody replaced the file since: what was looked at is not what would be taken over
    await upload(made.projectId, 'history.csv', `${csv}Tech;1.0;2022-02-02;;;\n`, CSV)
    expect(errorOf(await post({ fileId, confirm: looked.sha256 }))).toEqual([422, 'past_version_refused', 'table_changed'])
    const again = PastVersionTable.parse((await post({ fileId })).body)
    expect(PastVersionTable.parse((await post({ fileId, confirm: again.sha256 })).body)).toMatchObject({ taken: 3, counts: { new: 3, documents: 2 } })
    expect((await post({ fileId, confirm: again.sha256 })).body).toMatchObject({ taken: 0, counts: { new: 0, already: 4 } })
    expect((await list(made.documentId, P.viewer)).items.map((v) => [...said(v), v.origin, v.proof.url, v.proof.fileVersion])).toEqual([['1.0', '2023-03-12', null, 'K. Weber', '2023-03-13', null, 'table', 'https://wiki.example.test/r', 2]])
    expect((await list(made.steeringId)).items.map((v) => v.version)).toEqual(['1.0', '0.9'])
    expect((await actions(made.steeringId)).map((a) => a.details)).toEqual([{ project_id: made.projectId, document_id: made.steeringId, origin: 'table', entries: 2, names_left_out: false }])
  })

  test('an Excel workbook: the sheet that has the two columns, its days, and a version as its cell shows it', async () => {
    const made = await newProject()
    const post = (body: object) => w.call(P.admin, 'POST', tableOf(made.projectId), body)
    const book = excelFile({
      sheets: [
        { name: 'Cover', rows: [['History of the old system']] },
        { name: 'History', rows: [['Document', 'Version', 'Date', 'Approved by'], ['refunds/requirements', formatted(1.1, 0), formatted(44_997, 1), 'K. Weber'], ['Tech', '2.0', '2022-01-02', 'A. Roux']] },
      ],
      formats: ['0.00', 'dd.mm.yyyy'],
    })
    const fileId = await upload(made.projectId, 'history.xlsx', book, XLSX)
    const looked = PastVersionTable.parse((await post({ fileId })).body)
    expect(looked.rows.map((r) => [r.row, r.state, r.documentId, r.version, r.datedOn, r.approvedBy])).toEqual([[2, 'new', made.documentId, '1.10', '2023-03-12', 'K. Weber'], [3, 'new', made.steeringId, '2.0', '2022-01-02', 'A. Roux']])
    expect((await post({ fileId, confirm: looked.sha256 })).body.taken).toBe(2)
    expect((await list(made.documentId)).items.map((v) => [v.version, v.datedOn, v.origin])).toEqual([['1.10', '2023-03-12', 'table']])
    // one that no reader of the knowledge can open is no file to choose: of an old Excel version, or with a password
    for (const name of ['old_excel', 'locked'] as const)
      expect([name, errorOf(await post({ fileId: await upload(made.projectId, `${name}.xlsx`, NO_TABLES[name][0], XLSX, P.editor, 'failed') }))]).toEqual([name, [422, 'past_version_refused', 'file_not_usable']])
  })

  test('without the names, and what is no table', async () => {
    const made = await newProject()
    const fileId = await upload(made.projectId, 'history.csv', 'document,date,author,approved by\ntech,2022-01-02,A. Roux,K. Weber', CSV)
    const post = (body: object) => w.call(P.admin, 'POST', tableOf(made.projectId), body)
    const { sha256 } = (await post({ fileId })).body
    expect((await post({ fileId, confirm: sha256, withoutNames: true })).body.taken).toBe(1)
    expect((await list(made.steeringId)).items[0]).toMatchObject({ author: null, approvedBy: null, namesLeftOut: true })
    expect((await post({ fileId })).body.counts).toMatchObject({ new: 0, already: 1 })
    expect(errorOf(await post({ fileId: await upload(made.projectId, 'Refund rules.docx', signed) }))).toEqual([422, 'past_version_refused', 'table_unreadable'])
    // a file with a credential in it is refused before anybody can use it, and a note changes in place
    const secret = await upload(made.projectId, 'secret.csv', `document,date,version\ntech,2022-01-03,ghp_${'a1B2'.repeat(9)}`, CSV, P.editor, 'refused')
    const note = await w.call(P.editor, 'POST', `${org()}/spec-projects/${made.projectId}/knowledge/notes`, { name: 'History.md', markdown: 'document,date,version\ntech,2022-01-03,1' })
    expect(note.status).toBe(201)
    for (const id of [secret, note.body.file.id]) expect(errorOf(await post({ fileId: id }))).toEqual([422, 'past_version_refused', 'file_not_usable'])
    expect((await list(made.steeringId)).items).toHaveLength(1)
  })
})

// ── the proof ───────────────────────────────────────────────────────────────

test('a file that proves an entry is not deleted, and its version is not cleaned up, until the entry is removed', async () => {
  const made = await newProject()
  const fileId = await upload(made.projectId, 'Proof.docx', signed)
  const entry = (await add(made.documentId, { version: '1.0', datedOn: '2022-11-02', fileId })).body as PastVersion
  for (let i = 0; i < 3; i++) await upload(made.projectId, 'Proof.docx', wordFile({ body: p(`Version ${i}`) }))
  const versions = async () => ((await w.t.admin`select version from knowledge_versions where file_id = ${fileId} order by version`) as Array<{ version: number }>).map((r) => r.version)
  expect(await versions()).toEqual([1, 2, 3, 4])
  await inA((tx) => pruneVersions(tx, w.deps.objects, fileId, 4, 2))
  expect(await versions()).toEqual([1, 3, 4])
  const refusal = await w.call(P.editor, 'DELETE', `${org()}/knowledge/${fileId}`)
  expect([...errorOf(refusal), refusal.body.error.details]).toEqual([409, 'file_is_proof', { entries: 1 }])
  const tried = await w.t.admin`select outcome, target_id, details from audit_events where org_id = ${A} and action = 'specs.knowledge.file_deleted' and target_id = ${fileId}`
  expect([...tried]).toEqual([{ outcome: 'failure', target_id: fileId, details: {} }])
  expect((await list(made.documentId)).items[0]!.proof).toMatchObject({ fileVersion: 1, sha256: sha(signed) })
  // what is only proposed goes with its file
  script = agentSays(WEBER)
  const read2 = await upload(made.projectId, 'Read.docx', signed)
  await read(made.documentId, read2)
  expect((await list(made.documentId)).proposed).toHaveLength(1)
  expect((await w.call(P.editor, 'DELETE', `${org()}/knowledge/${read2}`)).status).toBeLessThan(300)
  expect((await list(made.documentId)).proposed).toEqual([])
  expect((await remove(made.documentId, [entry.id])).body).toEqual({ removed: 1 })
  expect((await w.call(P.editor, 'DELETE', `${org()}/knowledge/${fileId}`)).status).toBeLessThan(300)
})

test('two people confirm the same entry at the same time: one does; an entry of another document is not found through this one', async () => {
  const made = await newProject()
  const fileId = await upload(made.projectId, 'Refund rules.docx', signed)
  script = agentSays(WEBER, OBRIEN)
  await read(made.documentId, fileId)
  const [weber, obrien] = (await list(made.documentId)).proposed as [PastVersion, PastVersion]
  const both = await Promise.all([confirm(made.documentId, [asEntry(weber)]), confirm(made.documentId, [asEntry(weber)], false, P.projectOwner)])
  expect(both.map((r) => r.status).toSorted()).toEqual([200, 422])
  expect(errorOf(both.find((r) => r.status === 422)!)).toEqual([422, 'past_version_refused', 'decided'])
  expect(errorOf(await confirm(made.steeringId, [asEntry(obrien)]))).toEqual([422, 'past_version_refused', 'decided'])
  expect((await remove(made.steeringId, [obrien.id, weber.id])).body).toEqual({ removed: 0 })
  // who still sees the entry waiting and discards it does not take away what was taken over meanwhile
  expect(errorOf(await w.call(P.projectOwner, 'DELETE', past(made.documentId), { ids: [obrien.id, weber.id], onlyProposed: true }))).toEqual([422, 'past_version_refused', 'decided'])
  const kept = await list(made.documentId)
  expect([kept.items.map((i) => i.id), kept.proposed.map((i) => i.id)]).toEqual([[weber.id], [obrien.id]])
  // corrected into what is there already
  expect(errorOf(await confirm(made.documentId, [asEntry(obrien, { approvedBy: 'k. weber', approvedOn: '2023-03-12', meaning: 'released for production' })]))).toEqual([422, 'past_version_refused', 'already'])
  const after = await list(made.documentId)
  expect([after.items.length, after.proposed.length]).toEqual([1, 1])
})

// ── releases ────────────────────────────────────────────────────────────────

test("a release's export names the entries as taken over, with their proof; also when the document was purged; later ones are not in it", async () => {
  const made = await newProject()
  const fileId = await upload(made.projectId, 'Minutes | 2023.docx', signed)
  const plain = await freeze(made.projectId, 'Before')
  expect(Object.keys(await exported(plain.id))).toEqual(['CONTENTS.md', 'release.json'])
  expect((await exported(plain.id))['CONTENTS.md']).not.toContain('Taken over')
  expect(JSON.parse((await exported(plain.id))['release.json']!)).not.toHaveProperty('takenOver')

  await add(made.steeringId, { version: '2.0', datedOn: '2023-03-01', author: 'A. Roux', approvedBy: 'K. Weber', approvedOn: '2023-03-12', meaning: 'Released for production', fileId })
  await add(made.documentId, { version: '1.0', datedOn: '2022-03-01' })
  // a release is frozen by the database's clock, which this test's own is ahead of
  await w.t.admin`update spec_past_versions set taken_over_at = now() where project_id = ${made.projectId}`
  const release = await freeze(made.projectId, 'After')
  await add(made.steeringId, { version: '2.1', datedOn: '2023-04-01' })
  const check = async () => {
    const files = await exported(release.id)
    expect(files['CONTENTS.md']).toContain('## Taken over from before Nexgile\n\nThese are earlier versions and approvals as other systems, files or tables name them.')
    expect(files['CONTENTS.md']).toContain(`| \`.nexgile/steering/tech.md\` | 2.0 | 2023-03-01 | A. Roux | K. Weber | 2023-03-12 | Released for production | Minutes \\| 2023.docx | \`${sha(signed)}\` |`)
    expect(files['CONTENTS.md']!.match(/\| 2\.1 \|/)).toBeNull()
    const json = JSON.parse(files['release.json']!)
    expect(json.takenOver.map((t: { path: string; version: string; proof: { sha256: string | null } }) => [t.path, t.version, t.proof.sha256])).toEqual([
      ['.nexgile/specs/refunds/requirements.md', '1.0', null],
      ['.nexgile/steering/tech.md', '2.0', sha(signed)],
    ])
    // never among the approvals given here
    expect(json.approvals).toEqual([])
  }
  await check()
  await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), made.steeringId))
  expect((await purgeSpecs(w.t.db, w.clock.now + 31 * DAY)).kept).toBeGreaterThanOrEqual(1)
  const [left] = (await w.t.admin`select count(*)::int as n from spec_documents where id = ${made.steeringId}`) as Array<{ n: number }>
  expect(left!.n).toBe(0)
  await check()
})

async function freeze(projectId: string, name: string): Promise<Release> {
  const res = await w.call(P.admin, 'POST', `${org()}/spec-projects/${projectId}/releases`, { name, kind: 'baseline', freeze: true })
  if (res.status !== 201) throw new Error(`freeze answered ${res.status} ${res.text}`)
  return res.body.release
}
/** The two lists of a release's zip, as text. */
async function exported(releaseId: string): Promise<Record<string, string>> {
  const files = unzipSync((await exportRelease(archiveEnv(w.deps), A, actorOf(P.viewer), releaseId)).bytes)
  return Object.fromEntries(['CONTENTS.md', 'release.json'].map((name) => [name, strFromU8(files[name]!)]))
}

// ── who may, and the switches ───────────────────────────────────────────────

test('every role: reading for who reads the document; everything else for Admins and Owners; elsewhere nothing', async () => {
  const made = await newProject()
  const fileId = await upload(made.projectId, 'history.csv', 'document,date,version\ntech,2022-01-02,1', CSV)
  const entry = (await add(made.documentId, { version: '1.0', datedOn: '2022-11-02', approvedBy: 'K. Weber' })).body as PastVersion
  await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${made.projectId}, ${made.documentId}, ${P.reader.userId}, 'commenter', ${P.projectOwner.userId})`
  for (const who of [P.projectOwner, P.admin, P.editor, P.commenter, P.viewer, P.orgAdmin, P.reader]) expect((await list(made.documentId, who)).items.map((v) => v.id)).toEqual([entry.id])
  for (const who of [P.stranger, P.outsider]) expect(errorOf(await w.call(who, 'GET', past(made.documentId)))).toEqual([404, 'not_found'])
  expect(errorOf(await w.call(null, 'GET', past(made.documentId)))).toEqual([401, 'unauthenticated'])
  const changes: Array<(who: Person | null) => Promise<{ status: number; body: any }>> = [
    (who) => add(made.documentId, { version: '1.1', datedOn: '2022-11-02' }, who),
    (who) => w.call(who, 'POST', past(made.documentId, '/read'), { fileId }),
    (who) => w.call(who, 'POST', past(made.documentId, '/from-source'), { fileId }),
    (who) => confirm(made.documentId, [{ id: entry.id, ...facts({ version: '1' }) }], false, who),
    (who) => remove(made.documentId, [entry.id], who),
    (who) => w.call(who, 'POST', tableOf(made.projectId), { fileId }),
  ]
  for (const [i, change] of changes.entries()) {
    for (const who of [P.editor, P.commenter, P.viewer]) expect([i, ...errorOf(await change(who))]).toEqual([i, 403, 'forbidden'])
    for (const who of [P.stranger, P.outsider]) expect([i, ...errorOf(await change(who))]).toEqual([i, 404, 'not_found'])
    expect([i, (await change(null)).status]).toEqual([i, 401])
  }
  // one document shared with somebody gives no right to its history
  expect((await remove(made.documentId, [entry.id], P.reader)).status).toBeGreaterThanOrEqual(403)
  expect((await list(made.documentId)).items).toHaveLength(1)
  expect((await list(made.documentId, P.viewer)).manage).toBeNull()

  // the document's versions are a signed-in person's, and so is this
  const at = new Date(w.clock.now)
  const { token } = await inA((tx) => insertToken(tx, { kind: 'personal', userId: P.admin.userId, name: 'read', scopes: ['specs:read', 'specs:write'], serviceRole: null, createdBy: P.admin.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY) }))
  const bearer = { authorization: `Bearer ${token}` }
  expect((await w.call(null, 'GET', past(made.documentId), undefined, bearer)).status).toBe(401)
  expect((await add(made.documentId, { version: '1.1', datedOn: '2022-11-02' }, null, bearer)).status).toBe(401)
})

test('a deleted document, and a project that is archived, have no history to read or to change', async () => {
  const made = await newProject()
  const entry = (await add(made.steeringId, { version: '1.0', datedOn: '2022-11-02' })).body as PastVersion
  const refusals = async () => {
    for (const res of [await w.call(P.admin, 'GET', past(made.steeringId)), await add(made.steeringId, { version: '1.1', datedOn: '2022-11-02' }), await remove(made.steeringId, [entry.id])]) expect(errorOf(res)).toEqual([404, 'not_found'])
  }
  await w.t.admin`update spec_projects set archived_at = now() where id = ${made.projectId}`
  await refusals()
  await w.t.admin`update spec_projects set archived_at = null where id = ${made.projectId}`
  expect((await list(made.steeringId, P.viewer)).items).toHaveLength(1)
  await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), made.steeringId))
  await refusals()
})

test('specs.past_versions off: what is there stays readable and can be removed, nothing is added; the agent job stops too', async () => {
  const made = await newProject()
  const fileId = await upload(made.projectId, 'Refund rules.docx', signed)
  const entry = (await add(made.documentId, { version: '1.0', datedOn: '2022-11-02' })).body as PastVersion
  const waiting = await w.call(P.admin, 'POST', past(made.documentId, '/read'), { fileId })
  const set = async (on: boolean) => {
    await changeFlag(w.t.db, 'specs.past_versions', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'JSY-5 test' })
    await w.deps.flags.refresh()
    if (on) off.delete('specs.past_versions')
    else off.add('specs.past_versions')
  }
  await set(false)
  try {
    script = agentSays(WEBER)
    await dispatch()
    expect(await jobOf(waiting.body.job.id)).toMatchObject({ error: 'feature_disabled' })
    expect((await list(made.documentId)).manage).toMatchObject({ enabled: false, agent: { enabled: false } })
    for (const res of [
      await add(made.documentId, { version: '1.1', datedOn: '2022-11-02' }),
      await w.call(P.admin, 'POST', past(made.documentId, '/read'), { fileId }),
      await w.call(P.admin, 'POST', past(made.documentId, '/from-source'), { fileId }),
      await confirm(made.documentId, [{ id: entry.id, ...facts({ version: '1' }) }]),
      await w.call(P.admin, 'POST', tableOf(made.projectId), { fileId }),
    ])
      expect(errorOf(res)).toEqual([403, 'feature_disabled'])
    expect((await list(made.documentId, P.viewer)).items).toHaveLength(1)
    expect((await remove(made.documentId, [entry.id])).body).toEqual({ removed: 1 })
  } finally {
    await set(true)
  }
  // with only the reading switched off, people still write
  off.add('specs.knowledge')
  expect((await list(made.documentId)).manage).toMatchObject({ enabled: true, agent: { enabled: false } })
  expect(errorOf(await w.call(P.admin, 'POST', past(made.documentId, '/read'), { fileId }))).toEqual([403, 'feature_disabled'])
})
