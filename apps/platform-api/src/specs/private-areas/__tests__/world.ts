/**
 * KNW-3: a project with people of every kind and what the private areas of two of them hold, for the tests of who sees it. Every text,
 * name and title in Pia's area holds {@link SECRET}, so a test can look for it in whatever anybody else is told.
 */
import { createHash } from 'node:crypto'
import { createCollabProvider, type CollabProvider, type CollabSocket, type CollabTicket } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAttachmentsHandler } from '../../../knowledge/attachments.ts'
import { createDocumentIndexHandler, startKnowledgeNotes } from '../../../knowledge/documents.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../../knowledge/ingest.ts'
import { ATTACHMENTS_JOB, DOCUMENT_INDEX_JOB, INDEX_BUCKET_MS, INGEST_JOB } from '../../../knowledge/queue.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { startSearchIndex } from '../../search/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { ensurePrivateArea } from '../store.ts'

/** In whatever Pia keeps for herself. */
export const SECRET = 'Zarquon'

export type Who = 'owner' | 'admin' | 'lead' | 'pia' | 'eddie' | 'vic' | 'look' | 'nora' | 'outsider'

export interface NoteFile {
  id: string
  name: string
  documentId: string
  projectId: string
  status: string
  currentVersion: number
}

export interface PrivateWorld {
  w: OrgsWorld
  c: TwoOrgContext
  /** The app the requests go to: the one with co-editing. */
  app: WorldApp
  A: string
  B: string
  /**
   * `owner` and `admin` are the organisation's; `lead` is an Owner of the project, `pia` and `eddie` its Editors, `vic` a Viewer (an editor of
   * the organisation); `look` is a Viewer who may only view in the organisation; `nora` has no role on the project. `gil` is a guest with a
   * role on it, whose requests a test makes as a transaction.
   */
  P: Record<Who, Person>
  guestId: string
  sctx: SpecsContext
  project: { id: string; key: string }
  /** The API path of the organisation, a project and the shared project's knowledge. */
  org(path?: string): string
  of(projectId: string, path?: string): string
  /** The area of the person in the project, made when they have none. */
  areaOf(who: Person, projectId?: string): Promise<string>
  note(who: Person, projectId: string, name: string, markdown: string, folderId?: string): Promise<NoteFile>
  /** `text`: Markdown, or the bytes of a file of `contentType`; `more`: what else is said about the file. */
  upload(who: Person, projectId: string, name: string, text: string | Uint8Array, folderId?: string, contentType?: string, more?: object): Promise<{ id: string; projectId: string }>
  /** Runs the queued ingest and indexing jobs of these files, or of all, and adds what is attached to an email. */
  runJobs(...fileIds: string[]): Promise<string[]>
  /** The text of a note as a server change; its indexing job is queued then (in the next bucket, as a change queues one per bucket). */
  write(documentId: string, markdown: string, by: Person): Promise<void>
  ticket(who: Person, documentId: string): Promise<{ status: number; body: CollabTicket }>
  connect(who: Person, documentId: string): CollabProvider
  until(check: () => boolean | Promise<boolean>, what: string, ms?: number): Promise<void>
  close(): Promise<void>
}

const until: PrivateWorld['until'] = async (check, what, ms = 10_000) => {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 20))
  }
}

/** `deps`: what else the app is given, the speech models for example; `on`: switches that are off until somebody turns them on. */
export async function privateWorld(o: { deps?: Partial<AppDeps>; on?: readonly string[] } = {}): Promise<PrivateWorld> {
  const w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  const c = await twoOrgs(w, 'only')
  const [A, B] = [c.orgA.id, c.orgB.id]
  const run = Date.now().toString(36)
  const P = { owner: c.members.A.owner, admin: c.members.A.admin, outsider: c.members.B.owner } as PrivateWorld['P']
  for (const [who, name, role] of [['lead', 'Lena Lead', 'editor'], ['pia', 'Pia Private', 'editor'], ['eddie', 'Eddie Editor', 'editor'], ['vic', 'Vic View', 'editor'], ['look', 'Lou Look', 'viewer'], ['nora', 'Nora None', 'editor']] as const) {
    P[who] = await w.signIn(`only-${who}-${run}@a.test`)
    await addMember(w, A, P[who], role)
    await w.t.admin`update users set display_name = ${name} where id = ${P[who].userId}`
  }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Shop', key: 'SHOP', visibility: 'private', description: 'The shop' })
      for (const [who, role] of [['lead', 'owner'], ['pia', 'editor'], ['eddie', 'editor'], ['vic', 'viewer'], ['look', 'viewer']] as const) await putMember(tx, sctx, owner, p.id, P[who].userId, role)
      return { id: p.id, key: 'SHOP' }
    },
    { userId: P.owner.userId },
  )
  const guest = await guestRows(w.t.admin, { orgId: A, projectId: project.id, by: P.owner.userId, email: `gil-${run}@guests.test`, role: 'editor', now: w.clock.now })

  const flags = o.on && new FlagService({ env: 'test', source: staticFlagSource(new Map(o.on.map((key) => [key, { enabled: true, percent: 100 }]))), logger: w.deps.logger })
  await flags?.start()
  const app = w.app({ config: { port: 0, internalPort: 0 }, deps: { ...o.deps, ...(flags ? { flags } : {}), objects: w.deps.objects } })
  const webSockets = new WebSocketRouteRegistry()
  const origin = new URL(BASE).origin
  const collab: CollabService = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, allowedOrigins: [origin], groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets,
    flags: w.deps.flags,
  })
  const servers: RunningServers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  const wsBase = `ws://127.0.0.1:${servers.public.port}`
  const stops = [startSearchIndex({ db: w.t.db, logger: app.deps.logger }), startKnowledgeNotes({ db: w.t.db, logger: app.deps.logger })]

  const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
  const ingest = createIngestHandler(() => ({
    objects: w.deps.objects,
    extractor,
    config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 },
    enabled: () => true,
    auditSink: w.deps.auditSink,
  }))
  const attach = createAttachmentsHandler({ objects: w.deps.objects, extractor, enabled: () => true, refuses: async () => false, audit: w.deps.auditSink, config: w.deps.config.knowledge }, conversionPlaces(() => 2))
  const index = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))
  const providers: CollabProvider[] = []
  const org = (path = '') => `/api/v1/orgs/${A}${path}`
  const of = (projectId: string, path = '') => org(`/spec-projects/${projectId}${path}`)
  const ticket = async (who: Person, documentId: string) => {
    const res = await app.call(who, 'POST', org(`/documents/${documentId}/collab-ticket`))
    return { status: res.status, body: res.body as CollabTicket }
  }

  return {
    w, c, app, A, B, P, sctx, project, org, of, ticket,
    guestId: guest.userId,
    areaOf: (who, projectId = project.id) => w.t.db.withOrg(A, async (tx) => (await ensurePrivateArea(tx, { projectId, userId: who.userId, now: new Date(w.clock.now) })).id, { userId: who.userId }),
    async note(who, projectId, name, markdown, folderId) {
      const res = await app.call(who, 'POST', of(projectId, '/knowledge/notes'), { name, markdown, ...(folderId ? { folderId } : {}) })
      if (res.status !== 201) throw new Error(`note ${name}: ${res.status} ${res.text}`)
      return res.body.file as NoteFile
    },
    async upload(who, projectId, name, text, folderId, contentType = 'text/markdown', more = {}) {
      const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text
      const res = await app.call(who, 'POST', of(projectId, '/knowledge'), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), ...more }], ...(folderId ? { folderId } : {}) })
      if (res.status !== 201) throw new Error(`upload ${name}: ${res.status} ${res.text}`)
      const [file] = res.body.files as [{ id: string; projectId: string }]
      const [send] = res.body.uploads as [{ url: string; headers: Record<string, string>; objectId: string }]
      const put = await w.fetch(send.url, { method: 'PUT', headers: { ...send.headers, 'content-length': String(bytes.byteLength) }, body: bytes })
      const done = await app.call(who, 'POST', org(`/objects/${send.objectId}/complete`))
      if (put.status !== 200 || done.status !== 200) throw new Error(`upload ${name}: sent ${put.status}, completed ${done.status} ${done.text}`)
      await w.deps.objects.verify(A, send.objectId)
      return file
    },
    async runJobs(...fileIds) {
      const jobs = (await w.t.admin`
        select id, kind, org_id as "orgId", payload from jobs where kind in (${INGEST_JOB}, ${DOCUMENT_INDEX_JOB}, ${ATTACHMENTS_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; kind: string; orgId: string; payload: Record<string, unknown> }>
      const out: string[] = []
      for (const j of jobs.filter((job) => fileIds.length === 0 || fileIds.includes(String(job.payload.fileId)))) {
        const ctx = { orgId: j.orgId, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) }
        if (j.kind === ATTACHMENTS_JOB) await attach(j.payload, ctx)
        else out.push(j.kind === DOCUMENT_INDEX_JOB ? await index(j.payload, ctx) : await ingest(j.payload, ctx))
        await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
      }
      return out
    },
    async write(documentId, markdown, by) {
      await new Promise((done) => setTimeout(done, INDEX_BUCKET_MS - (Date.now() % INDEX_BUCKET_MS) + 100))
      const jobs = async () => ((await w.t.admin`select count(*)::int as n from jobs j join knowledge_files f on f.id::text = j.payload->>'fileId' where j.kind = ${DOCUMENT_INDEX_JOB} and f.document_id = ${documentId}`) as [{ n: number }])[0].n
      const before = await jobs()
      await applyServerChange(A, documentId, { kind: 'api', actorUserId: by.userId, ref: 'private-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'private-test'))
      await until(async () => (await jobs()) > before, 'the indexing job of the change')
    },
    connect(who, documentId) {
      const provider = createCollabProvider({
        documentId,
        doc: new Y.Doc(),
        kind: 'knowledge',
        async getTicket() {
          const got = await ticket(who, documentId)
          if (got.status !== 201) throw Object.assign(new Error(`ticket ${got.status}`), { status: got.status })
          return got.body
        },
        createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
        backoff: { minMs: 50, maxMs: 200 },
      })
      providers.push(provider)
      return provider
    },
    until,
    async close() {
      for (const p of providers) p.destroy()
      for (const stop of stops) stop()
      await collab.close()
      servers.forceClose()
      await flags?.stop()
      await w.close()
    },
  }
}
