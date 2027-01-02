/**
 * AGT-4.2 (#651) on PostgreSQL through platform-api's routes and PLT-17's storage (the world's in-memory store and its
 * signed URLs): files attached to Ask the agent questions, from the create route to `ready` (the PUT, PLT-17's complete,
 * storage.verify, the conversion the `agent_chat_attachment` class queues), with a real PDF through the knowledge
 * module's converter and an image's pixels; the refusals (an unknown type, SVG, 26 MB, a 21st unsent file, a name too
 * long, a credential in the text, bytes that are not the image they claim, bytes that are not what was declared, a
 * converter that fails); the kill switches `specs.agent_chat_attachments`, `specs.agent_chat` and `cloud.uploads`;
 * personal chats (another member, an admin, another organisation and a signed-out caller get 404 or 401, a viewer
 * attaches to their own chat); send with `attachmentIds` (the chips on the question, a file not ready, sent already,
 * of another chat, too many, twice); the agent's `[file:<id>]` citations; Delete chat, the purge, an account's
 * deletion and the daily sweep deleting the files; the personal export; the Specs tool `read_chat_attachment` through
 * `/mcp` (a document's text by pages, an image as image content, only the person's own sent files, only the turn's
 * chat with a token bound to a turn, nothing while the switch is off); and that no file name or text reaches a log line
 * or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { AGENT_CHAT_LIMITS, AgentChatAttachmentUpload, AgentChatDetail, PERSONAL_DATA_KINDS, SentAgentChatMessage } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { ExtractError, ExtractUnavailable, processExtractor, type KnowledgeExtractor } from '../../../knowledge/extractor.ts'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import { madeUpPhoto, seenOf } from '@nexgile/shared/utils/photo-testing'
import { bytes, png } from '../../__tests__/attachment-fixtures.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { AGENT_CHAT_EXTRACT_JOB } from '../attachment-class.ts'
import { AGENT_CHAT_ATTACHMENTS_SWEEP_JOB, createChatAttachmentMetrics, registerChatAttachmentJobs, sweepChatAttachments, type ChatAttachmentJobsEnv } from '../attachments.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { agentChatsPersonalPart, deleteAgentChatsOf, purgeAgentChats } from '../privacy.ts'
import { finishTurn, type AgentChatEnv, type AgentChatTurnStart } from '../service.ts'

setDefaultTimeout(60_000)

const MiB = 1024 * 1024
const HOUR = 3_600_000
const DAY = 24 * HOUR
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const j = (...parts: string[]) => parts.join('')
/** A made-up AWS key (written in parts so the repository's own secret scan does not stop at it). */
const AWS_KEY = j('AKIA', 'Q4WE7RTY', 'ZXCV2BNM')
const PDF = readFileSync(join(import.meta.dir, '../../../../../../packages/file-readers/src/__tests__/fixtures/rate-limits.pdf'))
const SCAN = readFileSync(join(import.meta.dir, '../../../../../../packages/file-readers/src/__tests__/fixtures/scan-2-pages.pdf'))

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let sctx: SpecsContext
let A = ''
let B = ''
let projectId = ''
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'viewer' | 'stranger' | 'outsider', Person>
const flag = { attachments: true }
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const started: AgentChatTurnStart[] = []
const run = Date.now().toString(36)
const log = createCapturingLogger({ env: 'test', version: 'test' })

/** File names and texts the tests upload: none may reach a log line or an audit row. */
const secrets = new Set<string>()
const kept = (text: string) => (secrets.add(text), text)

/** What converts documents: a fake that returns the bytes as text, unless a test sets another. */
const noHiding = { parts: async function* () {}, hide: async (b: Uint8Array) => b, examples: async () => ({}), picture: async () => null, recognise: async function* () {}, attachments: async () => [], reads: async () => true }
const echo: KnowledgeExtractor = { ...noHiding, mode: 'process', extract: async (b) => ({ markdown: new TextDecoder().decode(b), report: [], converterVersion: 1 }) }
let extractor: KnowledgeExtractor = echo
const jobsEnv = (): ChatAttachmentJobsEnv => ({ objects: w.deps.objects, extractor, concurrency: 2, metrics: createChatAttachmentMetrics(w.deps.metrics.registry) })
const registry = new JobRegistry()

/**
 * An app of the world with the world's objects, store and flags: the signed PUT, storage.verify, the agent's tool through
 * the world's `/mcp` and the flags the tests change all see the same; each test gets its own rate limits.
 */
const sharedApp = () => w.app({ deps: { objects: w.deps.objects, objectStore: w.deps.objectStore, flags: w.deps.flags } })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'aga')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'stranger'] as const) {
    P[k] = await w.signIn(`aga-${k}-${run}@a.test`)
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: 'Chat files', key: 'AGA', description: 'AGT-4.2', visibility: 'private' })
      projectId = p.id
      for (const who of [P.editor, P.editor2]) await putMember(tx, sctx, actor, p.id, who.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  api = sharedApp()
  apps.push(api)
  await shareAiConnection(api, P.owner, A)
  env = {
    ...agentChatEnvOf(api.deps),
    config: cfg,
    now: () => w.clock.now,
    flagEnabled: (key) => (key === 'specs.agent_chat_attachments' ? flag.attachments : true),
    startTurn: (t) => void started.push(t),
    stopTurn: async () => undefined,
  }
  configureAgentChat(env)
  registerChatAttachmentJobs(registry, jobsEnv)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines), ...log.lines].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const payloads = ((await w.t.admin`select payload::text as t from jobs where kind like 'agent_chat.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = [...secrets].filter((s) => logs.includes(s) || audit.includes(s) || payloads.includes(s))
  expect(logs.includes(AWS_KEY)).toBe(false)
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

beforeEach(() => {
  api = sharedApp()
  apps.push(api)
  extractor = echo
  flag.attachments = true
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (id = A) => `/api/v1/orgs/${id}`
const chatPath = (id: string, orgId = A) => `${org(orgId)}/agent-chats/${id}`
const filesPath = (chatId: string, orgId = A) => `${chatPath(chatId, orgId)}/attachments`
const errorOf = (a: Answer) => [a.status, a.body?.error?.code]
/** A signed URL of the in-memory store is the app's own development route. */
const fetchUrl = (url: string, init?: RequestInit) => (new URL(url).origin === new URL(BASE).origin ? w.fetch(url, init as never) : fetch(url, init))

async function newChat(who: Person): Promise<string> {
  const res = await api.call(who, 'POST', `${org()}/spec-projects/${projectId}/agent-chats`, {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.chat.id as string
}

interface FileIn {
  name: string
  type: string
  body: Uint8Array
  size?: number
}
const file = (name: string, type: string, body: Uint8Array, size?: number): FileIn => ({ name: kept(name), type, body, ...(size !== undefined ? { size } : {}) })
const note = (text = `Rate limits are 600 requests a minute ${Math.random()}`) => file(`notes-${run}-${Math.random().toString(36).slice(2, 8)}.md`, 'text/markdown', bytes(kept(text)))
const screenshot = (width = 640, height = 480) => file(`screen-${run}-${Math.random().toString(36).slice(2, 8)}.png`, 'image/png', png(width, height))

const create = (who: Person | null, chatId: string, f: FileIn, orgId = A) =>
  api.call(who, 'POST', filesPath(chatId, orgId), { name: f.name, contentType: f.type, sizeBytes: f.size ?? f.body.length, sha256: sha(f.body) })

/** Create, the PUT, PLT-17's complete and storage.verify. */
async function uploadOnly(who: Person, chatId: string, f: FileIn, opts: { put?: Uint8Array } = {}) {
  const created = await create(who, chatId, f)
  expect([created.status, created.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  const r = AgentChatAttachmentUpload.parse(created.body)
  expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: opts.put ?? f.body })).status).toBe(200)
  const done = await api.call(who, 'POST', `${org()}/objects/${r.objectId}/complete`)
  expect([done.status, done.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  const verified = await w.deps.objects.verify(A, r.objectId)
  return { id: r.attachment.id, objectId: r.objectId, verified }
}

/** The conversion job, as the worker runs it. */
async function convert(id: string, attempt = 1) {
  await registry.get(AGENT_CHAT_EXTRACT_JOB)!.handler({ orgId: A, attachmentId: id }, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now), attempt, maxAttempts: 3 } as unknown as JobContext)
}

/** The whole upload and its conversion. */
async function upload(who: Person, chatId: string, f: FileIn) {
  const u = await uploadOnly(who, chatId, f)
  expect(u.verified).toEqual({ state: 'ready' })
  await convert(u.id)
  return u
}

async function row(id: string) {
  const [r] = (await w.t.admin`select status, reason, text, width, height, object_id, message_id, user_id, reading_report from spec_agent_chat_attachments where id = ${id}`) as Array<{
    reading_report: unknown
    status: string
    reason: string | null
    text: string | null
    width: number | null
    height: number | null
    object_id: string | null
    message_id: string | null
    user_id: string
  }>
  return r ?? null
}
async function objectState(objectId: string): Promise<string | null> {
  const [r] = (await w.t.admin`select state from objects where id = ${objectId}`) as Array<{ state: string }>
  return r?.state ?? null
}

const send = (who: Person, chatId: string, text: string, extra: Record<string, unknown> = {}) => api.call(who, 'POST', `${chatPath(chatId)}/messages`, { text, ...extra })
async function sentWith(who: Person, chatId: string, attachmentIds: string[], text = 'What do these files say?'): Promise<SentAgentChatMessage> {
  const res = await send(who, chatId, text, { attachmentIds })
  expect([res.status, res.text.slice(0, 300)]).toEqual([202, expect.any(String)])
  return SentAgentChatMessage.parse(res.body)
}
/** Ends the streaming answer, so the chat takes the next question. */
async function answer(messageId: string, text = 'Done.') {
  const done = await finishTurn(env, { orgId: A, messageId, status: 'done', text, usage: { model: 'deepseek-chat', costUsd: 0.001, toolCalls: 1 } })
  if (!done) throw new Error('the turn did not finish')
  return done.message
}

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `AGT-4.2 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

/** An SDK client of `/mcp` with `token`. */
async function mcpClient(token: string): Promise<Client> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => w.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}
async function agentToken(who: Person, turn?: { chatId: string; messageId: string }): Promise<string> {
  const t = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 600, now: new Date(w.clock.now), ...(turn ? { turn } : {}) })
  return kept(t.accessToken)
}
type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> }
const readTool = async (client: Client, args: Record<string, unknown>) => (await client.callTool({ name: 'read_chat_attachment', arguments: args })) as ToolResult

// ── the happy path ──────────────────────────────────────────────────────────

describe('an editor attaches a note and a screenshot to a question', () => {
  test('upload, storage.verify, the conversion the class queues, the list, the file, and the chips the question keeps', async () => {
    const chatId = await newChat(P.editor)
    const n = note()
    const shot = screenshot()
    const created = await create(P.editor, chatId, n)
    expect(created.status).toBe(201)
    const r = AgentChatAttachmentUpload.parse(created.body)
    expect(r.attachment).toMatchObject({ chatId, name: n.name, contentType: 'text/markdown', sizeBytes: n.body.length, status: 'uploading', reason: null, messageId: null })
    expect(r.upload.method).toBe('PUT')
    const [obj] = (await w.t.admin`select state, class, owner_ref, created_by from objects where id = ${r.objectId}`) as Array<Record<string, string>>
    expect(obj).toEqual({ state: 'pending', class: 'agent_chat_attachment', owner_ref: `agent_chat:${chatId}`, created_by: P.editor.userId })
    // while it uploads, the file route answers 409
    const early = await api.call(P.editor, 'GET', `${filesPath(chatId)}/${r.attachment.id}/file`)
    expect([early.status, early.body.error?.details?.reason]).toEqual([409, 'object_not_ready'])

    expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: n.body })).status).toBe(200)
    expect((await api.call(P.editor, 'POST', `${org()}/objects/${r.objectId}/complete`)).status).toBe(200)
    expect(await w.deps.objects.verify(A, r.objectId)).toEqual({ state: 'ready' })
    // storage.verify's transaction made it processing and queued its conversion once
    expect((await row(r.attachment.id))!.status).toBe('processing')
    const queued = (await w.t.admin`select org_id, payload from jobs where kind = ${AGENT_CHAT_EXTRACT_JOB} and dedupe_key = ${`agent-chat-attachment-extract:${r.attachment.id}`}`) as Array<{ org_id: string; payload: unknown }>
    expect(queued).toEqual([{ org_id: A, payload: { orgId: A, attachmentId: r.attachment.id } }])
    expect(registry.has(AGENT_CHAT_ATTACHMENTS_SWEEP_JOB)).toBe(true)
    await convert(r.attachment.id)
    expect(await row(r.attachment.id)).toMatchObject({ status: 'ready', reason: null, text: new TextDecoder().decode(n.body), width: null })
    // a second run of the job changes nothing
    await convert(r.attachment.id)
    expect((await row(r.attachment.id))!.status).toBe('ready')

    const s = await upload(P.editor, chatId, shot)
    expect(await row(s.id)).toMatchObject({ status: 'ready', text: null, width: 640, height: 480 })

    // the list: both, oldest first, ready
    const list = await api.call(P.editor, 'GET', filesPath(chatId))
    expect(list.status).toBe(200)
    expect(list.body.attachments.map((a: { id: string; status: string; width: number | null }) => [a.id, a.status, a.width])).toEqual([
      [r.attachment.id, 'ready', null],
      [s.id, 'ready', 640],
    ])
    expect((await api.call(P.editor, 'GET', `${filesPath(chatId)}/${s.id}`)).body.attachment).toMatchObject({ id: s.id, name: shot.name, contentType: 'image/png', width: 640, height: 480 })
    // the file: 302 to a signed link, never cached; the bytes as uploaded
    const res = await api.call(P.editor, 'GET', `${filesPath(chatId)}/${s.id}/file`)
    expect(res.status).toBe(302)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const got = await fetchUrl(res.headers.get('location')!)
    expect(got.status).toBe(200)
    expect(Buffer.from(await got.arrayBuffer()).equals(Buffer.from(shot.body))).toBe(true)

    // the question takes both; its chips are stored and answered; the list of unsent files is empty again
    const sent = await sentWith(P.editor, chatId, [r.attachment.id, s.id])
    expect(sent.question.attachments).toEqual([
      { id: r.attachment.id, name: n.name, contentType: 'text/markdown', sizeBytes: n.body.length, width: null, height: null },
      { id: s.id, name: shot.name, contentType: 'image/png', sizeBytes: shot.body.length, width: 640, height: 480 },
    ])
    expect((await row(s.id))!.message_id).toBe(sent.question.id)
    expect((await api.call(P.editor, 'GET', filesPath(chatId))).body.attachments).toEqual([])
    const detail = AgentChatDetail.parse((await api.call(P.editor, 'GET', chatPath(chatId))).body)
    expect(detail.messages[0]!.attachments?.map((a) => a.id)).toEqual([r.attachment.id, s.id])
    expect(detail.messages[1]!.attachments).toBeUndefined()
    // a sent file still opens, and cannot be deleted on its own
    expect((await api.call(P.editor, 'GET', `${filesPath(chatId)}/${s.id}/file`)).status).toBe(302)
    const del = await api.call(P.editor, 'DELETE', `${filesPath(chatId)}/${s.id}`)
    expect([del.status, del.body.error?.details?.reason]).toEqual([409, 'attachment_sent'])
    await answer(sent.messageId)
  })

  test('a real PDF goes through the knowledge converter and keeps its text', async () => {
    extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, file(`rate-limits-${run}.pdf`, 'application/pdf', new Uint8Array(PDF)))
    const r = await row(u.id)
    expect(r!.status).toBe('ready')
    expect(r!.text).toContain('Rate limits')
    expect(r!.text).toContain('600 requests a minute')
    expect(r!.reading_report).toEqual([])
  })

  test('DRD-1: a scan is ready and keeps that no text was found; the log names the code, not the file', async () => {
    extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, file(`signed-${run}.pdf`, 'application/pdf', new Uint8Array(SCAN)))
    expect(await row(u.id)).toMatchObject({ status: 'ready', reason: null, reading_report: [{ code: 'no_text', count: 1, places: [] }] })
    const line = log.entries().find((l) => l.event === 'specs.agent_chat.attachment_converted' && l.attachment_id === u.id)
    expect(line).toMatchObject({ outcome: 'ready', reading_notes: ['no_text'] })
  })

  test('a viewer attaches to their own chat; the owner and an admin attach to theirs', async () => {
    for (const who of [P.viewer, P.owner, P.admin]) {
      const chatId = await newChat(who)
      const u = await upload(who, chatId, note())
      expect((await row(u.id))!.status).toBe('ready')
      expect((await row(u.id))!.user_id).toBe(who.userId)
    }
  })
})

// ── refusals ────────────────────────────────────────────────────────────────

describe('what is refused at upload', () => {
  test('a type that is not a document or an image is 415; SVG too; over 25 MB is 413 with maxBytes; a name past 200 characters is 400; nothing is stored', async () => {
    const chatId = await newChat(P.editor)
    const before = Number(((await w.t.admin`select count(*)::int as n from objects where owner_ref = ${`agent_chat:${chatId}`}`) as Array<{ n: number }>)[0]!.n)
    const exe = await create(P.editor, chatId, file(`tool-${run}.exe`, 'application/x-msdownload', bytes('MZ')))
    expect(errorOf(exe)).toEqual([415, 'unsupported_media_type'])
    expect(exe.body.error.message).toContain('PDF, Word, PowerPoint')
    expect(errorOf(await create(P.editor, chatId, file(`logo-${run}.svg`, 'image/svg+xml', bytes('<svg/>'))))).toEqual([415, 'unsupported_media_type'])
    const big = await create(P.editor, chatId, file(`big-${run}.pdf`, 'application/pdf', bytes('%PDF'), 25 * MiB + 1))
    expect(errorOf(big)).toEqual([413, 'payload_too_large'])
    expect(big.body.error.details).toMatchObject({ maxBytes: AGENT_CHAT_LIMITS.attachmentMaxBytes })
    // exactly 25 MB is taken
    expect((await create(P.editor, chatId, file(`edge-${run}.pdf`, 'application/pdf', bytes('%PDF'), 25 * MiB))).status).toBe(201)
    expect(errorOf(await create(P.editor, chatId, file(`${'n'.repeat(201)}.md`, 'text/markdown', bytes('x'))))).toEqual([400, 'validation_failed'])
    expect(errorOf(await api.call(P.editor, 'POST', filesPath(chatId), { name: 'a.md', contentType: 'text/markdown', sizeBytes: 0, sha256: sha(bytes('')) }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await api.call(P.editor, 'POST', filesPath(chatId), { name: 'a.md', contentType: 'text/markdown', sizeBytes: 1, sha256: 'nope' }))).toEqual([400, 'validation_failed'])
    const after = Number(((await w.t.admin`select count(*)::int as n from objects where owner_ref = ${`agent_chat:${chatId}`}`) as Array<{ n: number }>)[0]!.n)
    expect(after - before).toBe(1)
  })

  test('20 files a chat has not sent yet: the 21st is 422 limit_reached; a refused one does not count, and sending frees the places', async () => {
    const chatId = await newChat(P.editor)
    const ids: string[] = []
    for (let i = 0; i < 20; i++) {
      const r = await create(P.editor, chatId, note(`file ${i}`))
      expect(r.status).toBe(201)
      ids.push(r.body.attachment.id)
    }
    const over = await create(P.editor, chatId, note())
    expect(errorOf(over)).toEqual([422, 'limit_reached'])
    expect(over.body.error.details).toEqual({ limit: 'attachments_per_message', max: 20 })
    // one refused: its place is free again
    await w.t.admin`update spec_agent_chat_attachments set status = 'refused', reason = 'upload_rejected' where id = ${ids[0]!}`
    expect((await create(P.editor, chatId, note())).status).toBe(201)
    expect(errorOf(await create(P.editor, chatId, note()))).toEqual([422, 'limit_reached'])
    // deleting an unsent one frees its place too
    expect((await api.call(P.editor, 'DELETE', `${filesPath(chatId)}/${ids[1]!}`)).status).toBe(204)
    expect((await create(P.editor, chatId, note())).status).toBe(201)
  })

  test('a credential in the text refuses the file with the rule and the line, never the value; the object is deleted; the file answers 404', async () => {
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, file(`env-${run}.md`, 'text/markdown', bytes(`# Config\n\naws_access_key_id = ${AWS_KEY}\n`)))
    const r = await row(u.id)
    expect(r!.status).toBe('refused')
    expect(r!.reason).toMatch(/^secret_in_attachment:[a-z0-9_.-]+:3$/i)
    expect(r!.reason).not.toContain(AWS_KEY)
    expect(r!.text).toBeNull()
    expect(await objectState(u.objectId)).toBe('deleting')
    expect(errorOf(await api.call(P.editor, 'GET', `${filesPath(chatId)}/${u.id}/file`))).toEqual([404, 'not_found'])
    expect((await api.call(P.editor, 'GET', `${filesPath(chatId)}/${u.id}`)).body.attachment).toMatchObject({ status: 'refused', reason: 'secret_in_attachment' })
    const s = await send(P.editor, chatId, 'Read it', { attachmentIds: [u.id] })
    expect([s.status, s.body.error?.details?.reason]).toEqual([409, 'attachment_not_ready'])
  })

  test('bytes that are not the image they claim fail convert_error; bytes that are not what was declared are refused upload_rejected', async () => {
    const chatId = await newChat(P.editor)
    const fake = await upload(P.editor, chatId, file(`fake-${run}.png`, 'image/png', bytes('not a png at all')))
    expect(await row(fake.id)).toMatchObject({ status: 'failed', reason: 'convert_error' })
    expect(await objectState(fake.objectId)).toBe('deleting')
    // the same length (the signed PUT binds it), other bytes: storage.verify's checksum refuses them
    const declared = note('what was declared')
    const swapped = await uploadOnly(P.editor, chatId, declared, { put: new Uint8Array(declared.body.length).fill(65) })
    expect(swapped.verified.state).toBe('rejected')
    expect(await row(swapped.id)).toMatchObject({ status: 'refused', reason: 'upload_rejected' })
  })

  test('a converter that cannot be reached is retried, and fails convert_error on the last attempt; a timeout fails at once; text past 2,000,000 characters is too_large', async () => {
    const chatId = await newChat(P.editor)
    extractor = { ...noHiding, mode: 'service', extract: async () => Promise.reject(new ExtractUnavailable('the extract service did not answer')) }
    const u = await uploadOnly(P.editor, chatId, note())
    await expect(convert(u.id, 1)).rejects.toThrow(ExtractUnavailable)
    expect((await row(u.id))!.status).toBe('processing')
    await convert(u.id, 3)
    expect(await row(u.id)).toMatchObject({ status: 'failed', reason: 'convert_error' })
    extractor = { ...noHiding, mode: 'process', extract: async () => Promise.reject(new ExtractError('timeout')) }
    const t = await uploadOnly(P.editor, chatId, note())
    await convert(t.id, 1)
    expect(await row(t.id)).toMatchObject({ status: 'failed', reason: 'timeout' })
    extractor = { ...noHiding, mode: 'process', extract: async () => ({ markdown: 'x'.repeat(2_000_001), report: [], converterVersion: 1 }) }
    const big = await uploadOnly(P.editor, chatId, note())
    await convert(big.id, 1)
    expect(await row(big.id)).toMatchObject({ status: 'failed', reason: 'too_large' })
    extractor = { ...noHiding, mode: 'process', extract: async () => ({ markdown: 'x'.repeat(2_000_000), report: [], converterVersion: 1 }) }
    const edge = await uploadOnly(P.editor, chatId, note())
    await convert(edge.id, 1)
    expect((await row(edge.id))!.status).toBe('ready')
  })
})

// ── personal data (DSI-6) ───────────────────────────────────────────────────

describe('personal data in a file of a question', () => {
  const policy = (rules: Record<string, string>) => api.call(P.admin, 'PUT', `${org()}/settings/personal-data`, { policy: { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, 'ask'])), ...rules } })
  afterEach(async () => {
    expect((await policy({})).status).toBe(200)
  })
  const PERSON = kept('mira.holt@web-post.net')
  const customers = () => file(`customers-${run}-${Math.random().toString(36).slice(2, 8)}.md`, 'text/markdown', bytes(`# Customers\n\nWrite to ${PERSON} about the chairs.\n`))

  test('ask: the chip says what is in it, by kind and count; the agent is told not to repeat it', async () => {
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, customers())
    const { attachment } = (await api.call(P.editor, 'GET', `${filesPath(chatId)}/${u.id}`)).body
    expect(attachment).toMatchObject({ status: 'ready' })
    expect(attachment.readingReport).toEqual([{ code: 'personal_data', count: 1, places: ['email'] }])
    expect(await objectState(u.objectId)).toBe('ready')
  })

  test('mask: the agent reads the text without it, and the file itself is not kept', async () => {
    expect((await policy({ email: 'mask' })).status).toBe(200)
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, customers())
    const r = await row(u.id)
    expect([r!.status, r!.text]).toEqual(['ready', '# Customers\n\nWrite to [email address hidden] about the chairs.\n'])
    expect(r!.reading_report).toEqual([{ code: 'personal_data_hidden', count: 1, places: ['email'] }])
    expect(await objectState(u.objectId)).toBe('deleting')
  })

  test('refuse: the file is refused with a reason of its own, and a question that holds it is too; masked questions are stored without it', async () => {
    expect((await policy({ email: 'refuse', phone: 'mask' })).status).toBe(200)
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, customers())
    expect(await row(u.id)).toMatchObject({ status: 'refused', reason: 'personal_data_in_attachment', text: null })
    expect(await objectState(u.objectId)).toBe('deleting')
    const asked = await send(P.editor, chatId, `Who is ${PERSON}?`)
    expect([asked.status, asked.body.error]).toMatchObject([422, { code: 'personal_data_refused', details: { found: [{ kind: 'email', count: 1 }] } }])
    expect(asked.text).not.toContain(PERSON)
    const masked = await send(P.editor, chatId, `Is ${kept('+44 7700 900199')} ours?`)
    expect(masked.status).toBe(202)
    expect(masked.body.question.text).toBe('Is [phone number hidden] ours?')
  })
})

// ── the kill switches ───────────────────────────────────────────────────────

describe('kill switches', () => {
  test('specs.agent_chat_attachments off: uploads 403 feature_disabled; files already attached are listed, opened and deleted; back on, uploads work', async () => {
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, note())
    await setFlag('specs.agent_chat_attachments', false)
    try {
      const r = await create(P.editor, chatId, note())
      expect(errorOf(r)).toEqual([403, 'feature_disabled'])
      expect(r.body.error.details).toEqual({ flag: 'specs.agent_chat_attachments' })
      expect((await api.call(P.editor, 'GET', filesPath(chatId))).body.attachments.map((a: { id: string }) => a.id)).toEqual([u.id])
      expect((await api.call(P.editor, 'GET', `${filesPath(chatId)}/${u.id}/file`)).status).toBe(302)
      expect((await api.call(P.editor, 'DELETE', `${filesPath(chatId)}/${u.id}`)).status).toBe(204)
      expect(await objectState(u.objectId)).toBe('deleting')
    } finally {
      await setFlag('specs.agent_chat_attachments', true)
    }
    expect((await create(P.editor, chatId, note())).status).toBe(201)
  })

  test("the send path's switch: a question with files is 403; without files it goes through", async () => {
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, note())
    flag.attachments = false
    const r = await send(P.editor, chatId, 'Read it', { attachmentIds: [u.id] })
    expect(errorOf(r)).toEqual([403, 'feature_disabled'])
    expect(r.body.error.details).toEqual({ flag: 'specs.agent_chat_attachments' })
    expect((await row(u.id))!.message_id).toBeNull()
    const plain = await send(P.editor, chatId, 'No files')
    expect(plain.status).toBe(202)
    await answer(plain.body.messageId)
  })

  test('specs.agent_chat off: uploads 403; cloud.uploads off: uploads 403 (the route is behind it)', async () => {
    const chatId = await newChat(P.editor)
    await setFlag('specs.agent_chat', false)
    try {
      const r = await create(P.editor, chatId, note())
      expect(errorOf(r)).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag('specs.agent_chat', true)
    }
    await setFlag('cloud.uploads', false)
    try {
      expect(errorOf(await create(P.editor, chatId, note()))).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag('cloud.uploads', true)
    }
    expect((await create(P.editor, chatId, note())).status).toBe(201)
  })
})

// ── whose files ─────────────────────────────────────────────────────────────

describe('a chat is personal: its files too', () => {
  test('another editor, an admin, the owner, a member without a role on the project and another organisation get 404 on every route; signed out is 401', async () => {
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, note())
    const routes = (orgId = A): Array<[string, string, unknown?]> => [
      ['POST', filesPath(chatId, orgId), { name: 'x.md', contentType: 'text/markdown', sizeBytes: 1, sha256: sha(bytes('x')) }],
      ['GET', filesPath(chatId, orgId)],
      ['GET', `${filesPath(chatId, orgId)}/${u.id}`],
      ['GET', `${filesPath(chatId, orgId)}/${u.id}/file`],
      ['DELETE', `${filesPath(chatId, orgId)}/${u.id}`],
    ]
    for (const who of [P.editor2, P.admin, P.owner, P.stranger, P.viewer]) {
      for (const [method, path, body] of routes()) expect({ who: who.userId, method, path, status: (await api.call(who, method, path, body)).status }).toEqual({ who: who.userId, method, path, status: 404 })
    }
    for (const [method, path, body] of [...routes(), ...routes(B)]) expect({ method, path, status: (await api.call(P.outsider, method, path, body)).status }).toEqual({ method, path, status: 404 })
    for (const [method, path, body] of routes()) expect((await api.call(null, method, path, body)).status).toBe(401)
    // nothing changed
    expect(await row(u.id)).toMatchObject({ status: 'ready', message_id: null })
    expect(await objectState(u.objectId)).toBe('ready')
  })

  test("a file of the person's other chat, under this chat's path, is 404; so is a made-up id", async () => {
    const one = await newChat(P.editor)
    const two = await newChat(P.editor)
    const u = await upload(P.editor, one, note())
    expect((await api.call(P.editor, 'GET', `${filesPath(two)}/${u.id}`)).status).toBe(404)
    expect((await api.call(P.editor, 'GET', `${filesPath(two)}/${u.id}/file`)).status).toBe(404)
    expect((await api.call(P.editor, 'DELETE', `${filesPath(two)}/${u.id}`)).status).toBe(404)
    expect((await api.call(P.editor, 'GET', `${filesPath(one)}/${Bun.randomUUIDv7()}`)).status).toBe(404)
    expect((await api.call(P.editor, 'GET', `${filesPath(one)}/not-an-id`)).status).toBe(400)
  })
})

// ── send ────────────────────────────────────────────────────────────────────

describe('a question takes files', () => {
  test("refusals name the file: not ready (409), sent already (409), another chat's or another person's (404 with its index), too many or twice (400)", async () => {
    const chatId = await newChat(P.editor)
    const ready = await upload(P.editor, chatId, note())
    const waiting = await uploadOnly(P.editor, chatId, note())
    expect((await row(waiting.id))!.status).toBe('processing')
    const notReady = await send(P.editor, chatId, 'Read', { attachmentIds: [ready.id, waiting.id] })
    expect([notReady.status, notReady.body.error?.details]).toEqual([409, { reason: 'attachment_not_ready', index: 1, attachmentId: waiting.id, status: 'processing' }])
    // nothing was stored by the refused question
    expect((await row(ready.id))!.message_id).toBeNull()
    expect(AgentChatDetail.parse((await api.call(P.editor, 'GET', chatPath(chatId))).body).messages).toEqual([])

    const other = await newChat(P.editor)
    const elsewhere = await upload(P.editor, other, note())
    const theirChat = await newChat(P.editor2)
    const theirs = await upload(P.editor2, theirChat, note())
    for (const [id, index] of [
      [elsewhere.id, 1],
      [theirs.id, 1],
      [Bun.randomUUIDv7(), 1],
    ] as const) {
      const r = await send(P.editor, chatId, 'Read', { attachmentIds: [ready.id, id] })
      expect([r.status, r.body.error?.code, r.body.error?.details]).toEqual([404, 'not_found', { reason: 'attachment_not_found', index, attachmentId: id }])
    }
    expect(errorOf(await send(P.editor, chatId, 'Read', { attachmentIds: [ready.id, ready.id] }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await send(P.editor, chatId, 'Read', { attachmentIds: Array.from({ length: 21 }, () => Bun.randomUUIDv7()) }))).toEqual([400, 'validation_failed'])

    const s = await sentWith(P.editor, chatId, [ready.id])
    await answer(s.messageId)
    const again = await send(P.editor, chatId, 'Read it again', { attachmentIds: [ready.id] })
    expect([again.status, again.body.error?.details]).toEqual([409, { reason: 'attachment_sent', index: 0, attachmentId: ready.id }])
  })

  test("the agent cites a file of the chat as [file:<id>]: a file citation with its name; another chat's or another person's file is dropped", async () => {
    const chatId = await newChat(P.editor)
    const n = note()
    const u = await upload(P.editor, chatId, n)
    const other = await newChat(P.editor)
    const unsentElsewhere = await upload(P.editor, other, note())
    const theirChat = await newChat(P.editor2)
    const theirs = await upload(P.editor2, theirChat, note())
    const s = await sentWith(P.editor, chatId, [u.id])
    const message = await answer(s.messageId, `It says 600 a minute [file:${u.id}]. Also [file:${unsentElsewhere.id}] and [file:${theirs.id}].`)
    expect(message.citations).toEqual([{ kind: 'file', marker: `[file:${u.id}]`, attachmentId: u.id, name: n.name, contentType: 'text/markdown' }])
    expect(message.text).toContain(`[file:${u.id}]`)
    expect(message.text).not.toContain(unsentElsewhere.id)
    expect(message.text).not.toContain(theirs.id)
  })
})

// ── deletion, retention and export ──────────────────────────────────────────

describe('files go with their chat', () => {
  test("Delete chat deletes the files' objects at once; the purge removes the rows 24 hours later; the routes answer 404 meanwhile", async () => {
    const chatId = await newChat(P.editor)
    const sent = await upload(P.editor, chatId, note())
    const s = await sentWith(P.editor, chatId, [sent.id])
    await answer(s.messageId)
    const unsent = await upload(P.editor, chatId, note())
    expect((await api.call(P.editor, 'DELETE', chatPath(chatId))).status).toBe(204)
    expect(await objectState(sent.objectId)).toBe('deleting')
    expect(await objectState(unsent.objectId)).toBe('deleting')
    expect((await api.call(P.editor, 'GET', `${filesPath(chatId)}/${sent.id}/file`)).status).toBe(404)
    expect((await api.call(P.editor, 'GET', filesPath(chatId))).status).toBe(404)
    await purgeAgentChats(w.t.db, w.clock.now + DAY + HOUR, 180, w.deps.objects)
    expect(await row(sent.id)).toBeNull()
    expect(await row(unsent.id)).toBeNull()
  })

  test('the purge of a chat unused past the retention deletes its files with it; an account deleted takes its chats and files', async () => {
    const chatId = await newChat(P.editor)
    const u = await upload(P.editor, chatId, note())
    await w.t.admin`update spec_agent_chats set updated_at = ${new Date(w.clock.now - 181 * DAY)} where id = ${chatId}`
    await purgeAgentChats(w.t.db, w.clock.now, 180, w.deps.objects)
    expect(await row(u.id)).toBeNull()
    expect(await objectState(u.objectId)).toBe('deleting')

    const leaving = await w.signIn(`aga-leaving-${run}@a.test`)
    await addMember(w, A, leaving, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, leaving.userId, 'editor'), { userId: P.owner.userId })
    const theirChat = await newChat(leaving)
    const theirs = await upload(leaving, theirChat, note())
    const mine = await upload(P.editor, await newChat(P.editor), note())
    expect(await deleteAgentChatsOf(w.t.db, leaving.userId, w.deps.objects)).toBe(1)
    expect(await row(theirs.id)).toBeNull()
    expect(await objectState(theirs.objectId)).toBe('deleting')
    // nobody else's
    expect((await row(mine.id))!.status).toBe('ready')
    expect(await objectState(mine.objectId)).toBe('ready')
  })

  test('the daily sweep: an upload never finished (24 hours), a refused file (a day), a file no question took (7 days), and objects left without their row; sent files stay', async () => {
    const chatId = await newChat(P.editor)
    const abandoned = await create(P.editor, chatId, note())
    const refused = await upload(P.editor, chatId, file(`env-${run}-2.md`, 'text/markdown', bytes(`key ${AWS_KEY}\n`)))
    const unsent = await upload(P.editor, chatId, note())
    const fresh = await upload(P.editor, chatId, note())
    const sent = await upload(P.editor, chatId, note())
    const s = await sentWith(P.editor, chatId, [sent.id])
    await answer(s.messageId)
    const now = w.clock.now
    await w.t.admin`update spec_agent_chat_attachments set created_at = ${new Date(now - 25 * HOUR)} where id = ${abandoned.body.attachment.id}`
    await w.t.admin`update spec_agent_chat_attachments set created_at = ${new Date(now - 25 * HOUR)} where id = ${refused.id}`
    await w.t.admin`update spec_agent_chat_attachments set created_at = ${new Date(now - 8 * DAY)} where id in (${unsent.id}, ${sent.id})`
    // an object of the class whose row went (its chat's owner, project or organisation was deleted)
    const orphanId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, created_at, ready_at)
      values (${orphanId}, ${A}, 'agent_chat_attachment', 'objects', ${`orgs/${A}/agent_chat_attachment/${orphanId}`}, ${`agent_chat:${Bun.randomUUIDv7()}`}, 'orphan.md', 'text/markdown', 3, decode(${sha(bytes('abc'))}, 'hex'), 'ready', ${P.editor.userId}, ${new Date(now - 2 * HOUR)}, now())`
    const counts = await sweepChatAttachments({ db: w.t.db, objects: w.deps.objects }, now)
    expect(counts.abandoned).toBeGreaterThanOrEqual(1)
    expect(counts.unusable).toBeGreaterThanOrEqual(1)
    expect(counts.unsent).toBeGreaterThanOrEqual(1)
    expect(counts.objects).toBeGreaterThanOrEqual(1)
    expect(await row(abandoned.body.attachment.id)).toBeNull()
    expect(await row(refused.id)).toBeNull()
    expect(await row(unsent.id)).toBeNull()
    expect(await objectState(unsent.objectId)).toBe('deleting')
    expect(await objectState(orphanId)).toBe('deleting')
    // a file sent with a question, and one attached today, stay
    expect((await row(sent.id))!.status).toBe('ready')
    expect(await objectState(sent.objectId)).toBe('ready')
    expect((await row(fresh.id))!.status).toBe('ready')
  })

  test("the person's export: each question's chips, every file's row, and the files themselves; another person's are not in it", async () => {
    const person = await w.signIn(`aga-export-${run}@a.test`)
    await addMember(w, A, person, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, person.userId, 'editor'), { userId: P.owner.userId })
    const chatId = await newChat(person)
    const shot = screenshot(10, 20)
    const s1 = await upload(person, chatId, shot)
    const refused = await upload(person, chatId, file(`env-${run}-3.md`, 'text/markdown', bytes(`key ${AWS_KEY}\n`)))
    const s = await sentWith(person, chatId, [s1.id])
    await answer(s.messageId)
    const theirs = await upload(P.editor, await newChat(P.editor), note())
    const files: Record<string, unknown> = {}
    const streams: Record<string, Uint8Array> = {}
    const counts: Record<string, number> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: person.userId,
      db: w.t.db,
      archive: {
        addRedactedJson: (name: string, value: unknown) => void (files[name] = value),
        addJson: () => undefined,
        addText: () => undefined,
        addStream: async (name: string, stream: ReadableStream<Uint8Array>) => void (streams[name] = new Uint8Array(await new Response(stream).arrayBuffer())),
      },
      count: (name: string, n: number) => void (counts[name] = n),
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: { objects: w.deps.objects },
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const chats = files['agent-chats.json'] as Array<{ id: string; messages: Array<{ role: string; attachments: Array<{ id: string }> | null }> }>
    expect(chats.find((x) => x.id === chatId)!.messages.map((m) => m.attachments?.map((a) => a.id) ?? null)).toEqual([[s1.id], null])
    const list = files['agent-chat-files.json'] as Array<{ id: string; status: string; file: string | null; name: string; messageId: string | null }>
    expect(list.map((f) => [f.id, f.status, f.messageId])).toEqual([
      [s1.id, 'ready', s.question.id],
      [refused.id, 'refused', null],
    ])
    const path = `agent-chat-files/${chatId}/${s1.id}-${shot.name}`
    expect(list[0]!.file).toBe(path)
    expect(list[1]!.file).toBeNull()
    expect(streams[path]).toEqual(shot.body)
    expect(Object.keys(streams)).toEqual([path])
    expect(counts.agentChatFiles).toBe(1)
    expect(JSON.stringify(files)).not.toContain(theirs.id)
    // the text a file was converted to is not exported (the file is)
    expect(JSON.stringify(list)).not.toContain('"text"')
  })
})

// ── the agent's read tool ───────────────────────────────────────────────────

describe('read_chat_attachment through /mcp', () => {
  test("a document's text page by page, an image as image content; only the person's own sent files; a token bound to a turn reads only that chat's; nothing while the switch is off", async () => {
    const chatId = await newChat(P.editor)
    const long = `# Long\n\n${'Line of the attached document. '.repeat(2_000)}\nThe end.`
    const doc = await upload(P.editor, chatId, file(`long-${run}.md`, 'text/markdown', bytes(kept(long))))
    const shot = screenshot(32, 16)
    const img = await upload(P.editor, chatId, shot)
    const unsent = await upload(P.editor, chatId, note())
    const s = await sentWith(P.editor, chatId, [doc.id, img.id])
    // the chat's own client lists the tool (a client that listed checks results against the schemas, errors included,
    // so the calls below use another one)
    const lister = await mcpClient(await agentToken(P.editor))
    try {
      expect((await lister.listTools()).tools.map((t) => t.name)).toContain('read_chat_attachment')
    } finally {
      await lister.close()
    }
    const client = await mcpClient(await agentToken(P.editor))
    try {
      const first = await readTool(client, { attachmentId: doc.id })
      expect(first.isError).toBeUndefined()
      expect(first.structuredContent).toMatchObject({ attachmentId: doc.id, contentType: 'text/markdown', total: long.length, next: '50000', shown: false, notShown: null, width: null })
      expect((first.structuredContent!.text as string).length).toBe(50_000)
      const second = await readTool(client, { attachmentId: doc.id, cursor: '50000' })
      expect(second.structuredContent).toMatchObject({ next: null })
      expect((first.structuredContent!.text as string) + (second.structuredContent!.text as string)).toBe(long)
      const image = await readTool(client, { attachmentId: img.id })
      expect(image.structuredContent).toMatchObject({ attachmentId: img.id, contentType: 'image/png', width: 32, height: 16, shown: true, notShown: null, text: null })
      expect(image.content.find((x) => x.type === 'image')).toEqual({ type: 'image', data: Buffer.from(shot.body).toString('base64'), mimeType: 'image/png' })
      // a file not sent with a question, another person's, a made-up one: not_found
      for (const id of [unsent.id, Bun.randomUUIDv7()]) {
        const r = await readTool(client, { attachmentId: id })
        expect([r.isError, r.structuredContent?.code]).toEqual([true, 'not_found'])
      }
      const theirChat = await newChat(P.editor2)
      const theirs = await upload(P.editor2, theirChat, note())
      const ts = await sentWith(P.editor2, theirChat, [theirs.id])
      await answer(ts.messageId)
      expect((await readTool(client, { attachmentId: theirs.id })).structuredContent?.code).toBe('not_found')
      // with the kill switch off, nothing is found
      await setFlag('specs.agent_chat_attachments', false)
      try {
        expect((await readTool(client, { attachmentId: doc.id })).structuredContent?.code).toBe('not_found')
      } finally {
        await setFlag('specs.agent_chat_attachments', true)
      }
    } finally {
      await client.close()
    }
    await answer(s.messageId)

    // a token bound to another chat's turn does not read this chat's files
    const otherChat = await newChat(P.editor)
    const o = await sentWith(P.editor, otherChat, [])
    const bound = await mcpClient(await agentToken(P.editor, { chatId: otherChat, messageId: o.messageId }))
    try {
      expect((await readTool(bound, { attachmentId: doc.id })).structuredContent?.code).toBe('not_found')
    } finally {
      await bound.close()
    }
    await answer(o.messageId)
    // once the chat is deleted, nothing is found
    expect((await api.call(P.editor, 'DELETE', chatPath(chatId))).status).toBe(204)
    const after = await mcpClient(await agentToken(P.editor))
    try {
      expect((await readTool(after, { attachmentId: doc.id })).structuredContent?.code).toBe('not_found')
    } finally {
      await after.close()
    }
  })

  test('JSY-4: a list that Rally exported: the tool says which column holds what, and so does the prompt', async () => {
    extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
    const chatId = await newChat(P.editor)
    const list = await upload(P.editor, chatId, file(`rally-${run}.csv`, 'text/csv', bytes('Formatted ID,Name,Schedule State\nUS1001,Pay by card,Accepted\nDE1002,The total is wrong,Defined\n')))
    const s = await sentWith(P.editor, chatId, [list.id])
    const client = await mcpClient(await agentToken(P.editor))
    try {
      const read = await readTool(client, { attachmentId: list.id })
      expect(read.structuredContent!.ticketExport).toMatchObject({ name: 'Rally list', version: 1, how: expect.stringContaining('"Formatted ID" is the key; "Name" is the title; "Schedule State" is the status.') })
      expect(read.content[0]!.text).toStartWith('_Nexgile knows this export: ready mapping Rally list, version 1.')
    } finally {
      await client.close()
    }
    await answer(s.messageId)
  })

  test('DRD-1: a scan says so in the box, in the sent question, to the tool and in the prompt; a file read whole does not', async () => {
    extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
    const chatId = await newChat(P.editor)
    const scan = await upload(P.editor, chatId, file(`scan-${run}.pdf`, 'application/pdf', new Uint8Array(SCAN)))
    const whole = await upload(P.editor, chatId, file(`whole-${run}.pdf`, 'application/pdf', new Uint8Array(PDF)))
    const report = [{ code: 'no_text', count: 1, places: [] }]
    const box = (await api.call(P.editor, 'GET', `${chatPath(chatId)}/attachments`)).body as { attachments: Array<{ id: string; readingReport: unknown }> }
    expect(Object.fromEntries(box.attachments.map((a) => [a.id, a.readingReport]))).toEqual({ [scan.id]: report, [whole.id]: [] })
    const s = await sentWith(P.editor, chatId, [scan.id, whole.id])
    const chat = (await api.call(P.editor, 'GET', chatPath(chatId))).body as { messages: Array<{ id: string; attachments?: Array<{ id: string; readingReport?: unknown }> }> }
    const sent = chat.messages.flatMap((m) => m.attachments ?? [])
    expect(sent.find((a) => a.id === scan.id)?.readingReport).toEqual(report)
    expect(sent.find((a) => a.id === whole.id)).not.toHaveProperty('readingReport')
    const client = await mcpClient(await agentToken(P.editor))
    try {
      const r = await readTool(client, { attachmentId: scan.id })
      expect(r.isError).toBeUndefined()
      expect(r.structuredContent?.readingNotes).toEqual(['No text was found in this file. It may be a scan. Do not guess what it says: tell the person that you could not read it.'])
      expect((r.content[0] as { text: string }).text).toContain('No text was found in this file.')
      expect((await readTool(client, { attachmentId: whole.id })).structuredContent).not.toHaveProperty('readingNotes')
    } finally {
      await client.close()
    }
    await answer(s.messageId)
  })

  test('a photo from a telephone, which lies on its side: the agent is shown it upright and small enough, and the person opens their own file', async () => {
    const chatId = await newChat(P.editor)
    const photo = await madeUpPhoto({ width: 3024, height: 4032, turn: 6, bytes: 4_300_000 })
    const up = await upload(P.editor, chatId, file(`IMG_0006-${run}.JPG`, 'image/jpeg', photo))
    const s = await sentWith(P.editor, chatId, [up.id])
    const client = await mcpClient(await agentToken(P.editor))
    try {
      const r = await readTool(client, { attachmentId: up.id })
      expect(r.structuredContent).toMatchObject({ shown: true, notShown: null, sizeBytes: photo.length })
      expect(r.content[0]!.text).toContain('It is shown upright, as 1932 × 2576 pixels.')
      const image = r.content.find((x) => x.type === 'image') as { data: string; mimeType: string }
      expect(image.mimeType).toBe('image/jpeg')
      expect(await seenOf(new Uint8Array(Buffer.from(image.data, 'base64')))).toEqual({ width: 1932, height: 2576, red: 'above left' })
    } finally {
      await client.close()
    }
    await answer(s.messageId)
  })

  test('an image larger than a model is shown, which cannot be made smaller, is described, not shown', async () => {
    const chatId = await newChat(P.editor)
    const big = await upload(P.editor, chatId, screenshot(9000, 100))
    const s = await sentWith(P.editor, chatId, [big.id])
    const client = await mcpClient(await agentToken(P.editor))
    try {
      const r = await readTool(client, { attachmentId: big.id })
      expect(r.structuredContent).toMatchObject({ shown: false, notShown: 'too_large', width: 9000, height: 100 })
      expect(r.content.some((x) => x.type === 'image')).toBe(false)
      expect(r.content[0]!.text).toContain('The image is not shown')
    } finally {
      await client.close()
    }
    await answer(s.messageId)
  })
})
