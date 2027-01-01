/**
 * SPC-17 on PostgreSQL through the app's routes, PLT-17's storage and its signed URLs, and SPC-02's co-editing service: an image from the create route to `ready` (the PUT, `objects.complete`, storage.verify, the inspection the
 * class enqueues), reads by role and organisation, the refusals (another type in the bytes, SVG, 11 MB, a secret, a
 * huge image header, the per-target limits, 60 uploads an hour), comment and work item attachments, delete and the
 * 24-hour window, a restored version that still shows its deleted image, the route rules (401, 400, idempotency),
 * thirty parallel uploads to one item, the quota and `cloud.uploads`, races, the retention sweep on a fake clock,
 * activity, audit, metrics and logs, the personal export, the timings of the issue, the export of a spec's images to
 * its repository and their import back (SPC-13's sync with the in-memory Git host), and the evidence of a test run's
 * executions with its videos (TST-3.2). Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 *
 * Storage: the local stack's S3-compatible server (OPS-01, `bun run cloud:dev`) when the `OBJECT_STORAGE_*` values are
 * in the environment (`set -a; . infra/.env.local; set +a`) and it answers, in two scratch buckets this file creates
 * and removes; otherwise PLT-17's in-memory store, with a printed line saying so. With S3 the signed URLs are the
 * server's own (their 5 minutes are checked in the URL; the in-memory store's are also tried after the clock moved).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectVersionsCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { ATTACHMENT_CONTENT_TYPES, ATTACHMENT_EVIDENCE_TYPES, ATTACHMENT_LIMITS, AttachmentSummary, attachmentUrl, CreateAttachmentResponse, SpecCommentThreadList, type SpecImport } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createS3Store } from '../../modules/storage/s3-store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { approvalsEnv } from '../approvals.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import {
  createAttachmentMetrics,
  INSPECT_JOB,
  inspectAttachmentJob,
  registerAttachmentJobs,
  SWEEP_JOB,
  sweepAttachments,
  type AttachmentJobsEnv,
} from '../attachments.ts'
import { attachmentsPart } from '../attachments-personal-export.ts'
import { InMemoryGitHostClient } from '../repo-sync/__tests__/memory-host.ts'
import { runExport, startExport, type ExportEnv } from '../repo-sync/export.ts'
import { gitBlobSha } from '../repo-sync/git-host.ts'
import { applyImport, previewImport, type ImportEnv } from '../repo-sync/import.ts'
import { followPullRequest } from '../repo-sync/webhook.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createWorkItem } from '../work-items/service.ts'
import { createTestCase } from '../../testing/service.ts'
import { bytes, gif, jpeg, mp4, pad, png, webm } from './attachment-fixtures.ts'

setDefaultTimeout(60_000)

const MiB = 1024 * 1024
const HOUR = 3_600_000
const DAY = 24 * HOUR
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const j = (...parts: string[]) => parts.join('')
/** A made-up AWS key (written in parts so the repository's own secret scan does not stop at it). */
const AWS_KEY = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')

// ---- storage: the local S3-compatible server when it answers ----

const env = process.env
const s3Endpoint = env.OBJECT_STORAGE_ENDPOINT ?? ''
const s3PublicEndpoint = env.OBJECT_STORAGE_PUBLIC_ENDPOINT || s3Endpoint
const s3Region = env.OBJECT_STORAGE_REGION ?? 'us-east-1'
const s3Keys = { accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID ?? '', secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY ?? '' }

async function s3Unavailable(): Promise<string | null> {
  if (!s3Endpoint || !s3Keys.accessKeyId || !s3Keys.secretAccessKey) return 'OBJECT_STORAGE_ENDPOINT and the access keys are not set'
  try {
    const res = await fetch(new URL('/healthz', s3Endpoint), { signal: AbortSignal.timeout(2000) })
    await res.arrayBuffer()
    return null
  } catch {
    return `the S3-compatible server at ${new URL(s3Endpoint).host} does not answer`
  }
}
const s3Missing = await s3Unavailable()
const USE_S3 = s3Missing === null
console.log(USE_S3 ? `[attachments] storage: the S3-compatible server at ${new URL(s3Endpoint).host}` : `[attachments] storage: in memory (${s3Missing}; run \`set -a; . infra/.env.local; set +a\` with \`bun run cloud:dev\` up for S3)`)
const scratch = { objects: `nexgile-test-att-objects-${Date.now().toString(36)}`, exports: `nexgile-test-att-exports-${Date.now().toString(36)}` }
const s3Admin = USE_S3 ? new S3Client({ endpoint: s3Endpoint, region: s3Region, forcePathStyle: true, credentials: s3Keys }) : null

let w: OrgsWorld
/** The app every call goes through: the world's own (in-memory storage), or one on the S3 server. */
let app: WorldApp
let c: TwoOrgContext
let collab: CollabService
let A = ''
let B = ''
let projectId = ''
let specId = ''
let docs: Record<string, string> = {}
let sctx: SpecsContext
/** `tester` and `caseLimiter` upload to test cases (TST-1.2), so the others keep their hourly upload limit for their own tests. */
const P = {} as Record<
  'owner' | 'editor' | 'commenter' | 'viewer' | 'racer' | 'limiter' | 'timer' | 'tester' | 'caseLimiter' | 'runOwner' | 'runTester' | 'runOther' | 'runLimiter' | 'stranger' | 'outsider',
  Person
>
/** File names the tests upload: none may reach a log line. */
const names = new Set<string>()
const run = Date.now().toString(36)
const log = createCapturingLogger({ env: 'test', version: 'test' })

const jobsEnv = (): AttachmentJobsEnv => ({ db: w.t.db, objects: app.deps.objects, auditSink: app.deps.auditSink, metrics: createAttachmentMetrics(app.deps.metrics.registry) })

beforeAll(async () => {
  w = await orgsWorld()
  app = w
  if (s3Admin) {
    await s3Admin.send(new CreateBucketCommand({ Bucket: scratch.objects }))
    await s3Admin.send(new PutBucketVersioningCommand({ Bucket: scratch.objects, VersioningConfiguration: { Status: 'Enabled' } }))
    await s3Admin.send(new CreateBucketCommand({ Bucket: scratch.exports }))
    const storage = { ...w.config.storage, driver: 's3' as const, endpoint: s3Endpoint, publicEndpoint: s3PublicEndpoint, region: s3Region, buckets: scratch, ...s3Keys, forcePathStyle: true }
    app = w.app({ config: { storage }, deps: { objectStore: createS3Store({ endpoint: s3Endpoint, publicEndpoint: s3PublicEndpoint, region: s3Region, buckets: scratch, ...s3Keys, forcePathStyle: true }) } })
  }
  c = await twoOrgs(w, 'att')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  // an organisation editor without a role on the project
  P.stranger = c.members.A.editor
  for (const who of ['editor', 'commenter', 'viewer', 'racer', 'limiter', 'timer', 'tester', 'caseLimiter', 'runOwner', 'runTester', 'runOther', 'runLimiter'] as const) {
    P[who] = await w.signIn(`att-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Attachments', key: 'ATT', description: 'SPC-17', visibility: 'private' })
      projectId = project.id
      for (const who of ['editor', 'racer', 'limiter', 'timer', 'tester', 'caseLimiter', 'runOwner', 'runTester', 'runOther', 'runLimiter'] as const) await putMember(tx, sctx, actor, project.id, P[who].userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Sign in', type: 'feature', description: 'Email sign-in' })
      specId = spec.id
      docs = Object.fromEntries(documents.map((d) => [d.kind, d.id]))
    },
    { userId: P.owner.userId },
  )
  // SPC-02's service, as main.ts starts it: versions are written and restored through it
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  // no file name and no secret value is ever written to a log line
  const logs = [...(w?.lines ?? []), ...(app && app !== w ? app.lines : []), ...log.lines].join('\n')
  for (const name of names) expect({ name, logged: logs.includes(name) }).toEqual({ name, logged: false })
  expect(logs.includes(AWS_KEY)).toBe(false)
  await w?.close()
  if (s3Admin) {
    // every version and delete marker of the scratch buckets, then the buckets
    for (const bucket of Object.values(scratch)) {
      for (;;) {
        const page = await s3Admin.send(new ListObjectVersionsCommand({ Bucket: bucket, MaxKeys: 1000 })).catch(() => null)
        const all = [...(page?.Versions ?? []), ...(page?.DeleteMarkers ?? [])].map((v) => ({ Key: v.Key as string, VersionId: v.VersionId as string }))
        if (all.length === 0) break
        await s3Admin.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: all, Quiet: true } }))
      }
      await s3Admin.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined)
    }
  }
}, 120_000)

// ---- helpers ----

const org = (id = A) => `/api/v1/orgs/${id}`
const api = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => app.call(who, method, path, body, headers)
/** A signed URL: the app's own development route (in-memory storage), or the S3 server. */
const fetchUrl = (url: string, init?: RequestInit) => (new URL(url).origin === new URL(BASE).origin ? app.fetch(url, init as never) : fetch(url, init))
/** Where the read route sends browsers. */
const storageOrigin = () => new URL(USE_S3 ? s3PublicEndpoint : app.config.publicUrl).origin

type Target = { type: 'document' | 'comment' | 'work_item' | 'test_case' | 'test_execution'; id: string }
interface FileIn {
  name: string
  type: string
  body: Uint8Array
  /** Declared instead of the body's length. */
  size?: number
}

const file = (name: string, type: string, body: Uint8Array, size?: number): FileIn => {
  names.add(name)
  return { name, type, body, ...(size !== undefined ? { size } : {}) }
}
const image = (name = `screen-${run}.png`, width = 640, height = 480) => file(name, 'image/png', png(width, height))

/** The create route as `who`. */
const create = (who: Person | null, target: Target, f: FileIn, headers?: Record<string, string>, project = projectId) =>
  api(who, 'POST', `${org()}/spec-projects/${project}/attachments`, { targetType: target.type, targetId: target.id, name: f.name, contentType: f.type, sizeBytes: f.size ?? f.body.length, sha256: sha(f.body) }, headers)

const info = (who: Person | null, id: string) => api(who, 'GET', `${org()}/attachments/${id}/info`)
const read = (who: Person | null, id: string, orgId = A) => api(who, 'GET', `${org(orgId)}/attachments/${id}`)
const del = (who: Person | null, id: string) => api(who, 'DELETE', `${org()}/attachments/${id}`)
const list = (who: Person | null, key: string) => api(who, 'GET', `${org()}/work-items/${key}/attachments`)

interface Uploaded {
  id: string
  objectId: string
  url: string
  /** The inspection's outcome. */
  outcome: string
}

/** Create, the browser's PUT, `objects.complete` and storage.verify: the attachment waits for its inspection. */
async function uploadOnly(who: Person, target: Target, f: FileIn): Promise<{ id: string; objectId: string; url: string }> {
  const created = await create(who, target, f)
  expect([created.status, created.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  const r = CreateAttachmentResponse.parse(created.body)
  expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: f.body })).status).toBe(200)
  expect((await api(who, 'POST', `${org()}/objects/${r.objectId}/complete`)).status).toBe(200)
  expect(await app.deps.objects.verify(A, r.objectId)).toEqual({ state: 'ready' })
  return { id: r.attachment.id, objectId: r.objectId, url: r.url }
}

/** The whole upload, then the inspection the class queued. */
async function upload(who: Person, target: Target, f: FileIn): Promise<Uploaded> {
  const u = await uploadOnly(who, target, f)
  const outcome = await inspectAttachmentJob(jobsEnv(), log.logger, A, u.id)
  return { ...u, outcome }
}

async function row(id: string) {
  const [r] = (await w.t.admin`select status, refuse_reason, refuse_rule, width, height, deleted_at, object_id, created_at from spec_attachments where id = ${id}`) as Array<{
    status: string
    refuse_reason: string | null
    refuse_rule: string | null
    width: number | null
    height: number | null
    deleted_at: Date | null
    object_id: string | null
    created_at: Date
  }>
  return r ?? null
}
async function objectState(objectId: string): Promise<string | null> {
  const [r] = (await w.t.admin`select state from objects where id = ${objectId}`) as Array<{ state: string }>
  return r?.state ?? null
}
const errorOf = (a: Answer) => [a.status, a.body?.error?.code]

/** A work item of the spec, made through the service. */
async function newItem(title: string): Promise<{ id: string; key: string }> {
  const wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
  const item = await w.t.db.withOrg(A, (tx) => createWorkItem(tx, wctx, { userId: P.owner.userId, source: 'person' }, projectId, { title, specId }), { userId: P.owner.userId })
  return { id: item.id, key: `ATT-${item.number}` }
}

/** TST-1.2: a test case of the project (or of `project`), made through the service by the owner. */
async function newCase(title: string, project = projectId, status: 'draft' | 'active' = 'draft'): Promise<{ id: string; key: string }> {
  const env = { audit: w.deps.auditSink, now: () => w.clock.now }
  const tc = await w.t.db.withOrg(A, (tx) => createTestCase(tx, env, { userId: P.owner.userId, source: 'person' }, project, { title, status, steps: [{ action: 'Open the page', expected: 'It shows' }] }), { userId: P.owner.userId })
  return { id: tc.id, key: `TC-${tc.number}` }
}

/** TST-3.2: a run of `P.runOwner` with one Active case per tester given (null: nobody's), through the route; its executions in that order. */
async function newRun(name: string, testers: Array<Person | null>): Promise<{ runId: string; executions: string[] }> {
  const cases: string[] = []
  for (let i = 0; i < testers.length; i++) cases.push((await newCase(`${name} ${i + 1}`, projectId, 'active')).id)
  const made = await api(P.runOwner, 'POST', `${org()}/spec-projects/${projectId}/test-runs`, {
    name,
    caseIds: cases,
    testers: cases.map((caseId, i) => ({ caseId, testerId: testers[i]?.userId ?? null })),
  })
  expect([made.status, made.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  const runId = made.body.run.id as string
  const page = await api(P.runOwner, 'GET', `${org()}/test-runs/${runId}/executions`)
  const byCase = new Map((page.body.items as Array<{ id: string; caseId: string }>).map((e) => [e.caseId, e.id]))
  return { runId, executions: cases.map((c) => byCase.get(c)!) }
}
const evidenceOf = (who: Person | null, executionId: string, orgId = A) => api(who, 'GET', `${org(orgId)}/test-executions/${executionId}/attachments`)
const executionOf = async (who: Person, executionId: string) => (await api(who, 'GET', `${org()}/test-executions/${executionId}`)).body.execution as { version: number; result: string; comment: string }
async function evidenceHistory(executionId: string): Promise<Array<[unknown, unknown, string | null]>> {
  const rows = (await w.t.admin`select old, new, actor_user_id from test_execution_events where execution_id = ${executionId} and field = 'evidence' order by at, id`) as Array<{ old: unknown; new: unknown; actor_user_id: string | null }>
  return rows.map((r) => [r.old, r.new, r.actor_user_id])
}
const caseFiles = (who: Person | null, caseId: string, orgId = A) => api(who, 'GET', `${org(orgId)}/test-cases/${caseId}/attachments`)

/** Comes back when `n` transactions of this database wait for a lock. */
const waitingFor = async (n: number) => {
  for (let i = 0; i < 200; i++) {
    const [row] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
    if (row.n >= n) return
    await Bun.sleep(25)
  }
  throw new Error(`not ${n} transactions wait for a lock`)
}

/** A comment thread on a document, through the route. */
async function newComment(who: Person, documentId: string, body: string): Promise<string> {
  const t = await api(who, 'POST', `${org()}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body })
  expect(t.status).toBe(201)
  return t.body.comments[0].id as string
}

/** How long a signed URL is valid, in seconds: S3's `X-Amz-Expires`, or the development signer's token (base64url JSON, then its MAC). */
function lifetimeOf(location: string): number {
  const url = new URL(location)
  if (USE_S3) return Number(url.searchParams.get('X-Amz-Expires'))
  const token = url.pathname.split('/').pop()!
  return ((JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8')) as { e: number }).e - w.clock.now) / 1000
}

async function within(limitMs: number, check: () => Promise<boolean>): Promise<number> {
  const start = Date.now()
  while (Date.now() - start < limitMs) {
    if (await check()) return Date.now() - start
    await Bun.sleep(100)
  }
  throw new Error(`not within ${limitMs} ms`)
}

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!

const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown

/** Changes a document's text as a person's edit would, and waits for its Markdown. */
async function edit(documentId: string, change: (markdown: string) => string): Promise<string> {
  const text = change(await markdownOf(documentId))
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  await within(5000, async () => (await markdownOf(documentId)).includes(text.trim().split('\n').pop()!))
  return markdownOf(documentId)
}

// ---- AC1, AC2, C12 ----

describe('an image in a document', () => {
  let shot: Uploaded
  const bodyOf = png(640, 480)

  test('AC1: one spec_attachment object from the create route to ready; the URL the Markdown carries; the inspection queued in the verify transaction', async () => {
    const f = file(`login-screen-${run}.png`, 'image/png', bodyOf)
    const created = await create(P.editor, { type: 'document', id: docs.requirements! }, f)
    expect(created.status).toBe(201)
    const r = CreateAttachmentResponse.parse(created.body)
    expect(r.url).toBe(attachmentUrl(A, r.attachment.id))
    expect(r.attachment).toMatchObject({ projectId, targetType: 'document', targetId: docs.requirements, documentId: docs.requirements, name: f.name, contentType: 'image/png', sizeBytes: bodyOf.length, status: 'uploading', width: null, height: null, createdBy: P.editor.userId })
    expect(r.upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } })
    const [obj] = (await w.t.admin`select class, key, owner_ref, state from objects where id = ${r.objectId}`) as Array<{ class: string; key: string; owner_ref: string; state: string }>
    expect(obj).toMatchObject({ class: 'spec_attachment', owner_ref: `spec_attachment:${r.attachment.id}`, state: 'pending' })
    expect(obj!.key.startsWith(`orgs/${A}/spec_attachment/`)).toBe(true)

    // until it is checked: the uploader sees it uploading, the read answers 409, anyone else 404
    expect((await info(P.editor, r.attachment.id)).body.status).toBe('uploading')
    expect((await info(P.viewer, r.attachment.id)).status).toBe(404)
    const early = await read(P.editor, r.attachment.id)
    expect([early.status, early.body.error?.code, early.body.error?.details]).toEqual([409, 'conflict', { reason: 'object_not_ready' }])

    expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: bodyOf })).status).toBe(200)
    expect((await api(P.editor, 'POST', `${org()}/objects/${r.objectId}/complete`)).status).toBe(200)
    expect(await app.deps.objects.verify(A, r.objectId)).toEqual({ state: 'ready' })
    const jobs = (await w.t.admin`select org_id, payload, dedupe_key from jobs where kind = ${INSPECT_JOB} and dedupe_key = ${`specs-attachment-inspect:${r.attachment.id}`}`) as Array<{ org_id: string; payload: unknown }>
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.payload).toEqual({ orgId: A, attachmentId: r.attachment.id })
    // still uploading until the inspection ran
    expect((await row(r.attachment.id))!.status).toBe('uploading')

    // the worker's kind, as main.ts registers it
    const registry = new JobRegistry()
    registerAttachmentJobs(registry, () => ({ objects: app.deps.objects, auditSink: app.deps.auditSink, metrics: createAttachmentMetrics(app.deps.metrics.registry) }))
    await registry.get(INSPECT_JOB)!.handler({ orgId: A, attachmentId: r.attachment.id }, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now) } as unknown as JobContext)
    const ready = AttachmentSummary.parse((await info(P.viewer, r.attachment.id)).body)
    expect(ready).toMatchObject({ status: 'ready', width: 640, height: 480, url: r.url })
    expect((await w.t.admin`select count(*)::int as n from objects where owner_ref = ${`spec_attachment:${r.attachment.id}`}`)[0]!.n).toBe(1)
    shot = { id: r.attachment.id, objectId: r.objectId, url: r.url, outcome: 'ready' }
  })

  test('AC2, C12: a Viewer gets 302 to a 5-minute signed URL with private, no-store; the bytes are the upload; the link expires', async () => {
    const r = await read(P.viewer, shot.id)
    expect(r.status).toBe(302)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    const location = r.headers.get('location')!
    // the storage's origin (the in-memory store answers on the app's own public URL)
    expect(new URL(location).origin).toBe(storageOrigin())
    expect(lifetimeOf(location)).toBe(300)
    const got = await fetchUrl(location)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-disposition')).toStartWith('attachment')
    expect(sha(new Uint8Array(await got.arrayBuffer()))).toBe(sha(bodyOf))
    w.clock.now += 301_000
    // the development signer reads the world's clock; the S3 server its own (its 300 s are in the URL)
    if (!USE_S3) expect((await fetchUrl(location)).status).toBe(403)
    // a new read signs a new link
    expect((await fetchUrl((await read(P.viewer, shot.id)).headers.get('location')!)).status).toBe(200)
  })

  test('AC2, C2: another organisation, a member without a project role and nobody: 404, 404 and 401 on every route', async () => {
    for (const who of [P.outsider, P.stranger]) {
      expect([await read(who, shot.id), await info(who, shot.id), await del(who, shot.id)].map((a) => a.status)).toEqual([404, 404, 404])
    }
    // B's owner asking under B's own organisation
    expect((await read(P.outsider, shot.id, B)).status).toBe(404)
    for (const a of [await read(null, shot.id), await info(null, shot.id), await del(null, shot.id), await list(null, 'ATT-1'), await create(null, { type: 'document', id: docs.requirements! }, image())]) {
      expect(errorOf(a)).toEqual([401, 'unauthenticated'])
    }
    expect((await row(shot.id))!.deleted_at).toBeNull()
  })

  test('C2: the attachments of a deleted spec answer 404', async () => {
    const other = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: 'Gone soon', type: 'feature' }), { userId: P.owner.userId })
    const doc = other.documents.find((d) => d.kind === 'requirements')!.id
    const u = await upload(P.editor, { type: 'document', id: doc }, image(`gone-${run}.png`))
    expect((await read(P.viewer, u.id)).status).toBe(302)
    expect((await api(P.owner, 'DELETE', `${org()}/specs/${other.spec.id}`)).status).toBe(204)
    expect([(await read(P.editor, u.id)).status, (await info(P.editor, u.id)).status]).toEqual([404, 404])
  })
})

// ---- AC3, AC12, C5 ----

describe('refusals', () => {
  test('AC3: HTML declared as image/png is refused after the upload with 422 type_not_allowed; its file is deleted', async () => {
    const html = file(`totally-a-picture-${run}.png`, 'image/png', bytes('<!DOCTYPE html>\n<html><body><script>alert(1)</script></body></html>\n'))
    const u = await upload(P.editor, { type: 'document', id: docs.design! }, html)
    expect(u.outcome).toBe('refused')
    const answer = await info(P.editor, u.id)
    expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([422, 'type_not_allowed', { attachmentId: u.id }])
    expect((await row(u.id))).toMatchObject({ status: 'refused', refuse_reason: 'type_not_allowed' })
    expect(await objectState(u.objectId)).toBe('deleting')
    expect((await read(P.editor, u.id)).status).toBe(404)
    expect((await info(P.viewer, u.id)).status).toBe(404)
  })

  test('AC3: SVG is refused before the upload with 415, on a document and on a work item; nothing is written', async () => {
    const item = await newItem('SVG check')
    const before = (await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n
    const svg = file(`logo-${run}.svg`, 'image/svg+xml', bytes('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'))
    expect(errorOf(await create(P.editor, { type: 'document', id: docs.design! }, svg))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(P.editor, { type: 'work_item', id: item.id }, svg))).toEqual([415, 'unsupported_media_type'])
    // a document takes images only
    expect(errorOf(await create(P.editor, { type: 'document', id: docs.design! }, file(`notes-${run}.pdf`, 'application/pdf', bytes('%PDF-1.7\n'))))).toEqual([415, 'unsupported_media_type'])
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n).toBe(before)
  })

  test('AC3: 11 MB is refused before the upload with 413 and the limit', async () => {
    const item = await newItem('Big file')
    const big = await create(P.editor, { type: 'work_item', id: item.id }, file(`dump-${run}.log`, 'text/plain', bytes('x'), 11 * MiB))
    expect([big.status, big.body.error.code, big.body.error.details]).toEqual([413, 'payload_too_large', { maxBytes: ATTACHMENT_LIMITS.maxBytes }])
  })

  test('AC3, C5: a .log with an AWS key is refused with 422 secret_in_attachment naming the rule; the key is in no answer, log or audit row', async () => {
    const item = await newItem('Deploy log')
    const u = await upload(P.editor, { type: 'work_item', id: item.id }, file(`deploy-${run}.log`, 'text/plain', bytes(`2026-12-03 10:15 deploy with ${AWS_KEY}\nok\n`)))
    expect(u.outcome).toBe('refused')
    const answer = await info(P.editor, u.id)
    expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([422, 'secret_in_attachment', { attachmentId: u.id, rule: 'secret.aws-access-key' }])
    expect(answer.text.includes(AWS_KEY)).toBe(false)
    expect(await objectState(u.objectId)).toBe('deleting')
    expect((await list(P.editor, item.key)).body.items).toEqual([])
    const refusedLine = log.entries().find((l) => l.event === 'specs.attachment.refused' && l.attachment_id === u.id)
    expect(refusedLine).toMatchObject({ org_id: A, project_id: projectId, reason: 'secret_in_attachment', rule: 'secret.aws-access-key', content_type: 'text/plain' })
    const audit = (await w.t.admin`select details::text as d from audit_events where org_id = ${A}`) as Array<{ d: string }>
    expect(audit.some((r) => r.d.includes(AWS_KEY))).toBe(false)
  })

  test('AC12: a 2 KB PNG whose header says 30,000 by 30,000 is refused with 422 image_too_large; nobody can load it', async () => {
    const bomb = file(`bomb-${run}.png`, 'image/png', bytes(png(30_000, 30_000, 0), pad(2048 - 33)))
    expect(bomb.body.length).toBe(2048)
    const u = await upload(P.editor, { type: 'document', id: docs.design! }, bomb)
    expect(u.outcome).toBe('refused')
    const answer = await info(P.editor, u.id)
    expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([422, 'image_too_large', { attachmentId: u.id, maxSide: 20_000, maxPixels: 100_000_000 }])
    expect((await row(u.id))).toMatchObject({ status: 'refused', refuse_reason: 'image_too_large', width: null })
    expect((await read(P.viewer, u.id)).status).toBe(404)
    expect((await read(P.editor, u.id)).status).toBe(404)
    expect(await objectState(u.objectId)).toBe('deleting')
  })

  test('another file than the one announced (another SHA-256) is rejected by storage.verify: the attachment is refused upload_rejected', async () => {
    const f = image(`swapped-${run}.png`)
    const created = await create(P.editor, { type: 'document', id: docs.design! }, f)
    const r = CreateAttachmentResponse.parse(created.body)
    const other = png(641, 480)
    expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: other })).status).toBe(200)
    expect((await api(P.editor, 'POST', `${org()}/objects/${r.objectId}/complete`)).status).toBe(200)
    expect((await app.deps.objects.verify(A, r.objectId)).state).toBe('rejected')
    expect((await row(r.attachment.id))).toMatchObject({ status: 'refused', refuse_reason: 'upload_rejected' })
    const answer = await info(P.editor, r.attachment.id)
    expect([answer.status, answer.body.error.details.reason]).toEqual([409, 'upload_rejected'])
  })

  test('AC3: the 21st attachment of one work item is 422 limit_reached', async () => {
    const item = await newItem('Twenty files')
    for (let i = 0; i < ATTACHMENT_LIMITS.perWorkItem; i++) expect((await create(P.owner, { type: 'work_item', id: item.id }, file(`part-${i}-${run}.txt`, 'text/plain', bytes(`part ${i}\n`)))).status).toBe(201)
    const over = await create(P.owner, { type: 'work_item', id: item.id }, file(`part-21-${run}.txt`, 'text/plain', bytes('part 21\n')))
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'attachments_per_work_item', max: 20 }])
  })
})

// ---- AC4, AC5, C1 ----

describe('comments and work items', () => {
  test('AC4, C1: a Commenter attaches two images to their own comment; everyone who reads the document sees them in the thread; not on another person comment', async () => {
    const mine = await newComment(P.commenter, docs.requirements!, 'The button is cut off on mobile')
    const a = await upload(P.commenter, { type: 'comment', id: mine }, image(`mobile-1-${run}.png`, 390, 844))
    const b = await upload(P.commenter, { type: 'comment', id: mine }, file(`mobile-2-${run}.jpg`, 'image/jpeg', jpeg(1170, 2532)))
    expect([a.outcome, b.outcome]).toEqual(['ready', 'ready'])
    const threads = SpecCommentThreadList.parse((await api(P.viewer, 'GET', `${org()}/documents/${docs.requirements}/comment-threads`)).body)
    const comment = threads.items.flatMap((t) => t.comments).find((x) => x.id === mine)!
    expect(comment.attachments.map((x) => [x.id, x.contentType, x.width, x.height, x.url])).toEqual([
      [a.id, 'image/png', 390, 844, attachmentUrl(A, a.id)],
      [b.id, 'image/jpeg', 1170, 2532, attachmentUrl(A, b.id)],
    ])
    expect((await read(P.viewer, b.id)).status).toBe(302)
    // the files come after the comment: an open thread reads again on `comment.changed` of its document
    const events = await w.t.admin<{ type: string | null; document: string | null }[]>`
      select event_type as type, document_id as document from spec_activity where object_type = 'spec_attachment' and object_id in (${a.id}, ${b.id})`
    expect(events.map((e) => ({ ...e }))).toEqual([{ type: 'comment.changed', document: docs.requirements! }, { type: 'comment.changed', document: docs.requirements! }])

    const theirs = await newComment(P.editor, docs.requirements!, 'Which phone?')
    expect(errorOf(await create(P.commenter, { type: 'comment', id: theirs }, image()))).toEqual([403, 'forbidden'])
    // a Commenter may not attach to a work item; a Viewer to nothing
    const item = await newItem('Commenter check')
    expect(errorOf(await create(P.commenter, { type: 'work_item', id: item.id }, file(`c-${run}.txt`, 'text/plain', bytes('c\n'))))).toEqual([403, 'forbidden'])
    for (const target of [{ type: 'document' as const, id: docs.requirements! }, { type: 'comment' as const, id: theirs }, { type: 'work_item' as const, id: item.id }]) {
      expect(errorOf(await create(P.viewer, target, image()))).toEqual([403, 'forbidden'])
    }
    // a Commenter's image on a document is a suggestion's
    expect((await create(P.commenter, { type: 'document', id: docs.requirements! }, image(`suggested-${run}.png`))).status).toBe(201)
    // someone else's target in another project: 404
    expect(errorOf(await create(P.outsider, { type: 'comment', id: mine }, image()))).toEqual([404, 'not_found'])
  })

  test('C6: five attachments per comment', async () => {
    const mine = await newComment(P.commenter, docs.design!, 'Five screenshots')
    for (let i = 0; i < ATTACHMENT_LIMITS.perComment; i++) expect((await create(P.commenter, { type: 'comment', id: mine }, image(`five-${i}-${run}.png`))).status).toBe(201)
    const sixth = await create(P.commenter, { type: 'comment', id: mine }, image(`six-${run}.png`))
    expect([sixth.status, sixth.body.error.details]).toEqual([422, { limit: 'attachments_per_comment', max: 5 }])
  })

  test('a picture of a page and one of a comment on that page, begun at once, do not wait for each other', async () => {
    const mine = await newComment(P.commenter, docs.design!, 'Two pictures at once')
    const begun: Array<Promise<Answer>> = []
    // somebody else has the count of the organisation's storage, which both need; the comment's picture is first in the queue for it
    await w.t.admin.begin(async (held) => {
      await held`select 1 from storage_usage where org_id = ${A} for update`
      for (const target of [{ type: 'comment' as const, id: mine }, { type: 'document' as const, id: docs.design! }]) {
        begun.push(create(target.type === 'comment' ? P.commenter : P.editor, target, image(`at-once-${target.type}-${run}.png`)))
        await waitingFor(begun.length)
      }
    })
    expect((await Promise.all(begun)).map((a) => a.status)).toEqual([201, 201])
  })

  test('a page whose version is being written keeps nobody from what only names it', async () => {
    const mine = await newComment(P.commenter, docs.design!, 'While a version is written')
    const versionCtx = { audit: w.deps.auditSink, maxDocumentBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }
    const answer = await w.t.db.withOrg(A, async (tx) => {
      await writeDocumentVersion(tx, docs.design!, { kind: 'named', name: `While it is written ${run}`, createdBy: P.editor.userId }, versionCtx)
      return Promise.race([create(P.commenter, { type: 'comment', id: mine }, image(`beside-a-version-${run}.png`)), Bun.sleep(4_000)])
    })
    expect(answer?.status).toBe(201)
  })

  test('AC5: an Editor attaches a log to an item; listed by key for a Viewer; the download has the same bytes', async () => {
    const item = await newItem('Sign-in fails')
    const logBody = bytes('2026-12-03T10:15:00Z sign-in failed: 502 from the identity provider\n'.repeat(200))
    const u = await upload(P.editor, { type: 'work_item', id: item.id }, file(`signin-${run}.log`, 'text/plain', logBody))
    expect(u.outcome).toBe('ready')
    const listed = await list(P.viewer, item.key)
    expect(listed.status).toBe(200)
    expect(listed.body.items.map((x: AttachmentSummary) => [x.id, x.name, x.contentType, x.sizeBytes, x.createdByName !== undefined])).toEqual([[u.id, `signin-${run}.log`, 'text/plain', logBody.length, true]])
    // by id too
    expect((await list(P.viewer, item.id)).body.items).toHaveLength(1)
    const got = await fetchUrl((await read(P.viewer, u.id)).headers.get('location')!)
    expect(sha(new Uint8Array(await got.arrayBuffer()))).toBe(sha(logBody))
    expect((await list(P.outsider, item.key)).status).toBe(404)
  })
})

// ---- TST-1.2: files of a test case ----

describe('test cases (TST-1.2)', () => {
  test('an Editor attaches a file to a case; a Viewer lists and downloads it; a Commenter and a Viewer may not attach; another organisation and nobody get 404 and 401', async () => {
    const tc = await newCase('Sign in with a passkey')
    const steps = bytes('1. Open the sign-in page\n2. Choose a passkey\n'.repeat(50))
    const u = await upload(P.tester, { type: 'test_case', id: tc.id }, file(`passkey-steps-${run}.md`, 'text/markdown', steps))
    expect(u.outcome).toBe('ready')
    const listed = await caseFiles(P.viewer, tc.id)
    expect(listed.status).toBe(200)
    expect(listed.body.items.map((x: AttachmentSummary) => [x.id, x.targetType, x.targetId, x.documentId, x.name, x.contentType, x.sizeBytes])).toEqual([
      [u.id, 'test_case', tc.id, null, `passkey-steps-${run}.md`, 'text/markdown', steps.length],
    ])
    const got = await fetchUrl((await read(P.viewer, u.id)).headers.get('location')!)
    expect(sha(new Uint8Array(await got.arrayBuffer()))).toBe(sha(steps))
    // the activity names the case as the target; no spec
    const added = (await w.t.admin`select spec_id, data from spec_activity where object_id = ${u.id} and verb = 'specs.attachment.added'`) as Array<{ spec_id: string | null; data: Record<string, unknown> }>
    expect(added.map((a) => [a.spec_id, a.data.target_type, a.data.target_id])).toEqual([[null, 'test_case', tc.id]])
    // tests.write to attach: a Commenter and a Viewer are refused, an organisation editor without a project role gets 404
    expect(errorOf(await create(P.commenter, { type: 'test_case', id: tc.id }, file(`commenter-${run}.txt`, 'text/plain', bytes('c\n'))))).toEqual([403, 'forbidden'])
    expect(errorOf(await create(P.viewer, { type: 'test_case', id: tc.id }, file(`viewer-${run}.txt`, 'text/plain', bytes('v\n'))))).toEqual([403, 'forbidden'])
    expect(errorOf(await create(P.stranger, { type: 'test_case', id: tc.id }, file(`stranger-${run}.txt`, 'text/plain', bytes('s\n'))))).toEqual([404, 'not_found'])
    expect(errorOf(await caseFiles(P.stranger, tc.id))).toEqual([404, 'not_found'])
    // another organisation: 404 on the list and the file, under its own organisation or under A's
    expect((await caseFiles(P.outsider, tc.id)).status).toBe(404)
    expect((await caseFiles(P.outsider, tc.id, B)).status).toBe(404)
    expect((await read(P.outsider, u.id, B)).status).toBe(404)
    expect((await caseFiles(null, tc.id)).status).toBe(401)
    // an SVG is refused before the upload, as on a work item
    expect(errorOf(await create(P.tester, { type: 'test_case', id: tc.id }, file(`diagram-${run}.svg`, 'image/svg+xml', bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))))).toEqual([415, 'unsupported_media_type'])
     // EDT-3's prototypes and videos go into a document only
    const proto = await create(P.tester, { type: 'test_case', id: tc.id }, file(`prototype-${run}.html`, 'text/html', bytes('<!doctype html><p>hi</p>')))
    expect([proto.status, proto.body.error.message]).toEqual([415, 'HTML prototypes and videos go into a document, not onto a comment, a work item or a test case.'])
    expect(errorOf(await create(P.tester, { type: 'test_case', id: tc.id }, file(`clip-${run}.mp4`, 'video/mp4', mp4())))).toEqual([415, 'unsupported_media_type'])
    // over 10 MB: 413 with the limit, before anything is written
    expect(errorOf(await create(P.tester, { type: 'test_case', id: tc.id }, file(`big-${run}.txt`, 'text/plain', bytes('big\n'), ATTACHMENT_LIMITS.maxBytes + 1)))).toEqual([413, 'payload_too_large'])
    expect((await caseFiles(P.viewer, tc.id)).body.items).toHaveLength(1)
  })

  test('a case of another project, an id that is no case and a work item id named as a case: 404, nothing written', async () => {
    const other = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: `Other ${run}`, key: 'ATO', description: 'TST-1.2', visibility: 'private' }), { userId: P.owner.userId })
    const elsewhere = await newCase('Elsewhere', other.id)
    const item = await newItem('Not a case')
    const before = ((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    for (const id of [elsewhere.id, item.id, '01900000-0000-7000-8000-000000000000']) {
      expect({ id, answer: errorOf(await create(P.tester, { type: 'test_case', id }, file(`nowhere-${run}.txt`, 'text/plain', bytes('n\n')))) }).toEqual({ id, answer: [404, 'not_found'] })
    }
    expect(((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`) as Array<{ n: number }>)[0]!.n).toBe(before)
  })

  test('the 21st file of one case is 422 limit_reached attachments_per_test_case', async () => {
    const tc = await newCase('Many files')
    for (let i = 0; i < ATTACHMENT_LIMITS.perTestCase; i++) expect((await create(P.caseLimiter, { type: 'test_case', id: tc.id }, file(`case-part-${i}-${run}.txt`, 'text/plain', bytes(`part ${i}\n`)))).status).toBe(201)
    const over = await create(P.caseLimiter, { type: 'test_case', id: tc.id }, file(`case-part-21-${run}.txt`, 'text/plain', bytes('one more\n')))
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'attachments_per_test_case', max: 20 }])
  })

  test('delete after 24 hours: a Viewer may not; anyone who may change test cases may, the uploader too', async () => {
    const tc = await newCase('Old evidence')
    const a = await upload(P.tester, { type: 'test_case', id: tc.id }, file(`evidence-a-${run}.txt`, 'text/plain', bytes('evidence a\n')))
    const b = await upload(P.tester, { type: 'test_case', id: tc.id }, file(`evidence-b-${run}.txt`, 'text/plain', bytes('evidence b\n')))
    await w.t.admin`update spec_attachments set created_at = created_at - interval '25 hours' where id in (${a.id}, ${b.id})`
    const refused = await del(P.viewer, a.id)
    expect([refused.status, refused.body.error.message]).toEqual([403, 'You cannot delete this attachment.'])
    expect(errorOf(await del(P.commenter, a.id))).toEqual([403, 'forbidden'])
    // another Editor of the project (tests.write)
    expect((await del(P.racer, a.id)).status).toBe(204)
    // the uploader may still change test cases, so the 24 hours do not stop them
    expect((await del(P.tester, b.id)).status).toBe(204)
    expect((await caseFiles(P.viewer, tc.id)).body.items).toEqual([])
  })

  test('a deleted case: its files answer 404, a new upload 404, and the sweep removes them with their file', async () => {
    const tc = await newCase('Going away')
    const u = await upload(P.tester, { type: 'test_case', id: tc.id }, file(`going-${run}.txt`, 'text/plain', bytes('going\n')))
    expect((await api(P.owner, 'DELETE', `${org()}/test-cases/${tc.id}`)).status).toBe(200)
    expect((await read(P.viewer, u.id)).status).toBe(404)
    expect((await info(P.tester, u.id)).status).toBe(404)
    expect((await caseFiles(P.viewer, tc.id)).status).toBe(404)
    expect(errorOf(await create(P.tester, { type: 'test_case', id: tc.id }, file(`late-${run}.txt`, 'text/plain', bytes('late\n'))))).toEqual([404, 'not_found'])
    expect(errorOf(await del(P.tester, u.id))).toEqual([404, 'not_found'])
    const counts = await sweepAttachments({ db: w.t.db, objects: app.deps.objects }, w.clock.now)
    expect(counts.orphaned).toBeGreaterThanOrEqual(1)
    expect(await row(u.id)).toBeNull()
    expect(await objectState(u.objectId)).toBe('deleting')
  })

  test('specs.tests off for the organisation: an upload to a case or an execution and their lists are 403 feature_disabled; a work item still takes files; on again: uploads work', async () => {
    const tc = await newCase('Switched off')
    const kept = await upload(P.tester, { type: 'test_case', id: tc.id }, file(`kept-${run}.txt`, 'text/plain', bytes('kept\n')))
    // TST-3.2: an execution's evidence follows the same switch
    const { executions } = await newRun(`Switched off ${run}`, [P.runTester])
    const keptEvidence = await upload(P.runTester, { type: 'test_execution', id: executions[0]! }, file(`kept-evidence-${run}.webm`, 'video/webm', webm()))
    const setTests = (on: boolean) =>
      changeFlag(
        w.t.db,
        'specs.tests',
        (before) => {
          const { denyOrgs, ...rest } = before ?? { enabled: true }
          const deny = (denyOrgs ?? []).filter((id) => id !== A)
          if (!on) deny.push(A)
          return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
        },
        { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'TST-1.2 test: tests on' : 'TST-1.2 test: tests off' },
      )
    await app.deps.flags.start()
    await setTests(false)
    try {
      await within(30_000, async () => (await caseFiles(P.viewer, tc.id)).status === 403)
      expect(errorOf(await caseFiles(P.viewer, tc.id))).toEqual([403, 'feature_disabled'])
      const refused = await create(P.tester, { type: 'test_case', id: tc.id }, file(`off-${run}.txt`, 'text/plain', bytes('off\n')))
      expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'specs.tests' }])
      const noEvidence = await create(P.runTester, { type: 'test_execution', id: executions[0]! }, file(`off-evidence-${run}.webm`, 'video/webm', webm()))
      expect([noEvidence.status, noEvidence.body.error.code, noEvidence.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'specs.tests' }])
      expect(errorOf(await evidenceOf(P.viewer, executions[0]!))).toEqual([403, 'feature_disabled'])
      expect((await read(P.viewer, keptEvidence.id)).status).toBe(302)
      const item = await newItem('Still takes files')
      expect((await create(P.tester, { type: 'work_item', id: item.id }, file(`item-while-off-${run}.txt`, 'text/plain', bytes('i\n')))).status).toBe(201)
      // a file already there is still a file of the project: its link keeps working
      expect((await read(P.viewer, kept.id)).status).toBe(302)
    } finally {
      await setTests(true)
    }
    await within(30_000, async () => (await create(P.tester, { type: 'test_case', id: tc.id }, file(`on-again-${run}.txt`, 'text/plain', bytes('on\n')))).status === 201)
  })
})

// ---- TST-3.2: evidence on an execution of a test run ----

describe('evidence on an execution of a test run (TST-3.2)', () => {
  test('a WebM recording of the failure and a PNG are taken as evidence: listed, read by a Viewer, counted in the history; up to the video limit, 413 past it', async () => {
    const { executions } = await newRun(`Evidence ${run}`, [P.runTester])
    const x = executions[0]!
    const recording = webm('webm', 4096)
    const v = await upload(P.runTester, { type: 'test_execution', id: x }, file(`checkout-failure-${run}.webm`, 'video/webm', recording))
    const shot = await upload(P.runTester, { type: 'test_execution', id: x }, image(`checkout-error-${run}.png`))
    expect([v.outcome, shot.outcome]).toEqual(['ready', 'ready'])
    const listed = await evidenceOf(P.viewer, x)
    expect(listed.status).toBe(200)
    expect(listed.body.items.map((a: AttachmentSummary) => [a.id, a.targetType, a.targetId, a.documentId, a.contentType, a.sizeBytes])).toEqual([
      [v.id, 'test_execution', x, null, 'video/webm', recording.length],
      [shot.id, 'test_execution', x, null, 'image/png', expect.any(Number)],
    ])
    const got = await fetchUrl((await read(P.viewer, v.id)).headers.get('location')!)
    expect(sha(new Uint8Array(await got.arrayBuffer()))).toBe(sha(recording))
    // the execution's history counts its evidence, by the uploader
    expect(await evidenceHistory(x)).toEqual([
      [{ count: 0 }, { count: 1 }, P.runTester.userId],
      [{ count: 1 }, { count: 2 }, P.runTester.userId],
    ])
    // the activity names the execution as the target; no spec
    const added = (await w.t.admin`select spec_id, data from spec_activity where object_id = ${v.id} and verb = 'specs.attachment.added'`) as Array<{ spec_id: string | null; data: Record<string, unknown> }>
    expect(added.map((a) => [a.spec_id, a.data.target_type, a.data.target_id, a.data.content_type])).toEqual([[null, 'test_execution', x, 'video/webm']])
    // a video up to the limit is signed for upload; one byte more is 413 with the limit, before anything is written
    const atLimit = await create(P.runTester, { type: 'test_execution', id: x }, file(`long-${run}.mp4`, 'video/mp4', mp4(), ATTACHMENT_LIMITS.maxVideoBytes))
    expect(atLimit.status).toBe(201)
    expect((await del(P.runTester, atLimit.body.attachment.id)).status).toBe(204)
    const over = await create(P.runTester, { type: 'test_execution', id: x }, file(`too-long-${run}.webm`, 'video/webm', webm(), ATTACHMENT_LIMITS.maxVideoBytes + 1))
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([413, 'payload_too_large', { maxBytes: ATTACHMENT_LIMITS.maxVideoBytes }])
    // an MP4 from a phone too
    expect((await upload(P.runTester, { type: 'test_execution', id: x }, file(`phone-${run}.mp4`, 'video/mp4', mp4('mp42', 2048)))).outcome).toBe('ready')
    expect((await evidenceOf(P.viewer, x)).body.items).toHaveLength(3)
  })

  test('an .exe renamed to .webm is refused type_not_allowed and its file deleted; a WebM on a work item, a test case or a comment is 415; HTML and SVG on an execution are 415', async () => {
    const { executions } = await newRun(`Refusals ${run}`, [P.runTester])
    const x = executions[0]!
    const exe = bytes('MZ', [0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff], pad(200))
    const u = await upload(P.runTester, { type: 'test_execution', id: x }, file(`screen-recording-${run}.webm`, 'video/webm', exe))
    expect(u.outcome).toBe('refused')
    const answer = await info(P.runTester, u.id)
    expect([answer.status, answer.body.error.code]).toEqual([422, 'type_not_allowed'])
    expect((await row(u.id))!.refuse_reason).toBe('type_not_allowed')
    expect(await objectState(u.objectId)).toBe('deleting')
    expect((await evidenceOf(P.viewer, x)).body.items).toEqual([])
    expect(await evidenceHistory(x)).toEqual([])
    // videos are a document's and an execution's only
    const item = await newItem('No videos here')
    const onItem = await create(P.runTester, { type: 'work_item', id: item.id }, file(`item-clip-${run}.webm`, 'video/webm', webm()))
    expect([onItem.status, onItem.body.error.code, onItem.body.error.message]).toEqual([415, 'unsupported_media_type', 'HTML prototypes and videos go into a document, not onto a comment, a work item or a test case.'])
    const tc = await newCase('No videos on a case')
    expect(errorOf(await create(P.tester, { type: 'test_case', id: tc.id }, file(`case-clip-${run}.webm`, 'video/webm', webm())))).toEqual([415, 'unsupported_media_type'])
    const comment = await newComment(P.commenter, docs.tasks!, 'No videos on a comment')
    expect(errorOf(await create(P.commenter, { type: 'comment', id: comment }, file(`comment-clip-${run}.webm`, 'video/webm', webm())))).toEqual([415, 'unsupported_media_type'])
    const proto = await create(P.runTester, { type: 'test_execution', id: x }, file(`proto-${run}.html`, 'text/html', bytes('<!doctype html><p>hi</p>')))
    expect([proto.status, proto.body.error.message, proto.body.error.details.accepted]).toEqual([415, 'HTML prototypes go into a document; evidence takes images, PDF, text files and MP4 or WebM videos.', [...ATTACHMENT_EVIDENCE_TYPES]])
    expect(errorOf(await create(P.runTester, { type: 'test_execution', id: x }, file(`diagram-${run}.svg`, 'image/svg+xml', bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(P.runTester, { type: 'test_execution', id: x }, file(`clip-${run}.mov`, 'video/quicktime', mp4('qt  '))))).toEqual([415, 'unsupported_media_type'])
  })

  test("who adds evidence: the execution's tester, anyone who writes tests on nobody's, the run's owner and an admin on anyone's; not another editor, a Viewer or a Commenter; 404 outside the project", async () => {
    const { executions } = await newRun(`Rights ${run}`, [P.runTester, null])
    const [mine, nobodys] = [executions[0]!, executions[1]!]
    const txt = (who: string) => file(`${who}-${run}.log`, 'text/plain', bytes(`${who} 2026-12-19T10:00:00Z ERROR timeout\n`))
    expect((await create(P.runTester, { type: 'test_execution', id: mine }, txt('tester'))).status).toBe(201)
    const other = await create(P.runOther, { type: 'test_execution', id: mine }, txt('other'))
    expect([other.status, other.body.error.code, other.body.error.message]).toEqual([403, 'forbidden', "Only its tester, the run's owner or a project admin may add evidence here."])
    expect((await create(P.runOther, { type: 'test_execution', id: nobodys }, txt('other-on-nobodys'))).status).toBe(201)
    expect((await create(P.runOwner, { type: 'test_execution', id: mine }, txt('run-owner'))).status).toBe(201)
    expect((await create(P.owner, { type: 'test_execution', id: mine }, txt('admin'))).status).toBe(201)
    for (const who of [P.viewer, P.commenter]) {
      const refused = await create(who, { type: 'test_execution', id: nobodys }, txt(`reader-${who.userId}`))
      expect([refused.status, refused.body.error.message]).toEqual([403, 'You cannot add evidence to this execution.'])
    }
    // no role on the project, another organisation, nobody
    expect(errorOf(await create(P.stranger, { type: 'test_execution', id: nobodys }, txt('stranger')))).toEqual([404, 'not_found'])
    expect(errorOf(await evidenceOf(P.stranger, mine))).toEqual([404, 'not_found'])
    expect((await evidenceOf(P.outsider, mine)).status).toBe(404)
    expect((await evidenceOf(P.outsider, mine, B)).status).toBe(404)
    expect((await evidenceOf(null, mine)).status).toBe(401)
    // an execution named under another project, an id that is no execution, a case's id: 404, nothing written
    const other2 = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: `Runs elsewhere ${run}`, key: 'ATR', description: 'TST-3.2', visibility: 'private' }), { userId: P.owner.userId })
    const before = ((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    expect(errorOf(await create(P.owner, { type: 'test_execution', id: mine }, txt('wrong-project'), undefined, other2.id))).toEqual([404, 'not_found'])
    const tc = await newCase('A case, not an execution')
    for (const id of [tc.id, '01900000-0000-7000-8000-000000000000']) {
      expect({ id, answer: errorOf(await create(P.owner, { type: 'test_execution', id }, txt('nowhere'))) }).toEqual({ id, answer: [404, 'not_found'] })
    }
    expect(((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`) as Array<{ n: number }>)[0]!.n).toBe(before)
  })

  test('the 11th file of one execution is 422 limit_reached attachments_per_test_execution', async () => {
    const { executions } = await newRun(`Many ${run}`, [null])
    const x = executions[0]!
    for (let i = 0; i < ATTACHMENT_LIMITS.perTestExecution; i++) expect((await create(P.runLimiter, { type: 'test_execution', id: x }, file(`step-${i}-${run}.txt`, 'text/plain', bytes(`step ${i}\n`)))).status).toBe(201)
    const over = await create(P.runLimiter, { type: 'test_execution', id: x }, file(`step-11-${run}.txt`, 'text/plain', bytes('one more\n')))
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'attachments_per_test_execution', max: 10 }])
  })

  test('back to Untested deletes the evidence: the files answer 404, the list is empty, the history says so; new evidence is taken again', async () => {
    const { executions } = await newRun(`Reset ${run}`, [P.runTester])
    const x = executions[0]!
    const a = await upload(P.runTester, { type: 'test_execution', id: x }, image(`reset-a-${run}.png`))
    const b = await upload(P.runTester, { type: 'test_execution', id: x }, file(`reset-b-${run}.webm`, 'video/webm', webm()))
    let ex = await executionOf(P.runTester, x)
    expect((await api(P.runTester, 'PATCH', `${org()}/test-executions/${x}`, { version: ex.version, result: 'fail', comment: 'The total is wrong.' })).status).toBe(200)
    ex = await executionOf(P.runTester, x)
    const reset = await api(P.runTester, 'PATCH', `${org()}/test-executions/${x}`, { version: ex.version, result: 'untested' })
    expect([reset.status, reset.body.execution.result, reset.body.execution.comment]).toEqual([200, 'untested', ''])
    for (const id of [a.id, b.id]) {
      expect((await read(P.viewer, id)).status).toBe(404)
      expect((await info(P.runTester, id)).status).toBe(404)
      expect((await row(id))!.deleted_at).not.toBeNull()
    }
    expect((await evidenceOf(P.viewer, x)).body.items).toEqual([])
    expect((await evidenceHistory(x)).at(-1)).toEqual([{ count: 2 }, { count: 0 }, P.runTester.userId])
    expect((await upload(P.runTester, { type: 'test_execution', id: x }, image(`after-reset-${run}.png`))).outcome).toBe('ready')
  })

  test("delete: the uploader within 24 hours; after that the tester's peers may not, the run's owner may; a Completed run locks its evidence (409 run_completed) for uploads and deletes", async () => {
    const { runId, executions } = await newRun(`Delete ${run}`, [P.runTester])
    const x = executions[0]!
    const a = await upload(P.runTester, { type: 'test_execution', id: x }, file(`del-a-${run}.txt`, 'text/plain', bytes('a\n')))
    const b = await upload(P.runTester, { type: 'test_execution', id: x }, file(`del-b-${run}.txt`, 'text/plain', bytes('b\n')))
    const c = await upload(P.runTester, { type: 'test_execution', id: x }, file(`del-c-${run}.txt`, 'text/plain', bytes('c\n')))
    expect((await del(P.runTester, a.id)).status).toBe(204)
    expect((await evidenceHistory(x)).at(-1)).toEqual([{ count: 3 }, { count: 2 }, P.runTester.userId])
    await w.t.admin`update spec_attachments set created_at = created_at - interval '25 hours' where id in (${b.id}, ${c.id})`
    expect(errorOf(await del(P.runOther, b.id))).toEqual([403, 'forbidden'])
    expect(errorOf(await del(P.viewer, b.id))).toEqual([403, 'forbidden'])
    // the tester may still record on it, so the 24 hours do not stop them; nor the run's owner
    expect((await del(P.runTester, b.id)).status).toBe(204)
    const d = await upload(P.runTester, { type: 'test_execution', id: x }, file(`del-d-${run}.txt`, 'text/plain', bytes('d\n')))
    const e = await executionOf(P.runTester, x)
    expect((await api(P.runTester, 'PATCH', `${org()}/test-executions/${x}`, { version: e.version, result: 'pass' })).status).toBe(200)
    expect((await api(P.runOwner, 'POST', `${org()}/test-runs/${runId}/end`)).status).toBe(200)
    // Completed: no new evidence, and none taken away, not even by the uploader within the hour
    expect(errorOf(await create(P.runTester, { type: 'test_execution', id: x }, file(`late-${run}.txt`, 'text/plain', bytes('late\n'))))).toEqual([409, 'run_completed'])
    expect(errorOf(await del(P.runTester, d.id))).toEqual([409, 'run_completed'])
    expect(errorOf(await del(P.runOwner, c.id))).toEqual([409, 'run_completed'])
    // still read by everyone who reads the run
    expect((await evidenceOf(P.viewer, x)).body.items.map((f: AttachmentSummary) => f.id)).toEqual([c.id, d.id])
    expect((await read(P.viewer, d.id)).status).toBe(302)
  })

  test('a deleted run: its evidence answers 404, a new upload 404, and the sweep removes it with its file', async () => {
    const { runId, executions } = await newRun(`Deleted run ${run}`, [P.runTester])
    const x = executions[0]!
    const u = await upload(P.runTester, { type: 'test_execution', id: x }, file(`gone-${run}.webm`, 'video/webm', webm()))
    expect((await api(P.owner, 'DELETE', `${org()}/test-runs/${runId}`)).status).toBe(200)
    expect((await read(P.viewer, u.id)).status).toBe(404)
    expect((await info(P.runTester, u.id)).status).toBe(404)
    expect((await evidenceOf(P.viewer, x)).status).toBe(404)
    expect(errorOf(await create(P.runTester, { type: 'test_execution', id: x }, file(`late-${run}.txt`, 'text/plain', bytes('late\n'))))).toEqual([404, 'not_found'])
    expect(errorOf(await del(P.runTester, u.id))).toEqual([404, 'not_found'])
    const counts = await sweepAttachments({ db: w.t.db, objects: app.deps.objects }, w.clock.now)
    expect(counts.orphaned).toBeGreaterThanOrEqual(1)
    expect(await row(u.id)).toBeNull()
    expect(await objectState(u.objectId)).toBe('deleting')
  })
})

// ---- C9, AC7 ----

describe('delete', () => {
  test('C9: the uploader within 24 hours; after that 403 for them, 204 for the comment moderator; the read is 404 afterwards', async () => {
    const mine = await newComment(P.commenter, docs.tasks!, 'Old screenshot')
    const u = await upload(P.commenter, { type: 'comment', id: mine }, image(`old-${run}.png`))
    const fresh = await upload(P.commenter, { type: 'comment', id: mine }, image(`new-${run}.png`))
    // someone else (not a moderator) may not
    expect(errorOf(await del(P.viewer, fresh.id))).toEqual([403, 'forbidden'])
    expect((await del(P.commenter, fresh.id)).status).toBe(204)
    expect((await read(P.viewer, fresh.id)).status).toBe(404)
    // again: 204, and nothing more happens
    expect((await del(P.commenter, fresh.id)).status).toBe(204)
    expect((await w.t.admin`select count(*)::int as n from spec_activity where object_id = ${fresh.id} and verb = 'specs.attachment.deleted'`)[0]!.n).toBe(1)

    await w.t.admin`update spec_attachments set created_at = created_at - interval '25 hours' where id = ${u.id}`
    const late = await del(P.commenter, u.id)
    expect([late.status, late.body.error.message]).toEqual([403, 'Your attachment is more than 24 hours old: ask someone who moderates it to delete it.'])
    expect((await del(P.editor, u.id)).status).toBe(204)
    expect((await row(u.id))!.deleted_at).not.toBeNull()
    const events = (await w.t.admin`select verb, actor_user_id, data from spec_activity where org_id = ${A} and object_id = ${u.id} order by at`) as Array<{ verb: string; actor_user_id: string; data: Record<string, unknown> }>
    expect(events.map((e) => [e.verb, e.actor_user_id])).toEqual([
      ['specs.attachment.added', P.commenter.userId],
      ['specs.attachment.deleted', P.editor.userId],
    ])
  })

  test('C7: an upload deleted before its inspection: its file goes at once and the inspection does nothing', async () => {
    const u = await uploadOnly(P.editor, { type: 'document', id: docs.design! }, image(`given-up-${run}.png`))
    expect((await del(P.editor, u.id)).status).toBe(204)
    expect(await objectState(u.objectId)).toBe('deleting')
    expect(await inspectAttachmentJob(jobsEnv(), log.logger, A, u.id)).toBe('skipped')
    expect((await row(u.id))!.status).toBe('uploading')
  })

  test('C7: the inspection twice: one activity row', async () => {
    const u = await upload(P.editor, { type: 'document', id: docs.design! }, image(`twice-${run}.png`))
    expect(await inspectAttachmentJob(jobsEnv(), log.logger, A, u.id)).toBe('skipped')
    expect((await w.t.admin`select count(*)::int as n from spec_activity where object_id = ${u.id}`)[0]!.n).toBe(1)
  })

  test('AC7: an image removed and deleted still shows; the sweep keeps it while a version holds it; restoring that version shows it again', async () => {
    const doc = docs.design!
    const u = await upload(P.editor, { type: 'document', id: doc }, image(`architecture-${run}.png`, 1600, 900))
    const line = `![Architecture](${u.url})`
    expect(await edit(doc, (md) => `${md.trimEnd()}\n\n${line}\n`)).toContain(line)
    const version = await api(P.editor, 'POST', `${org()}/documents/${doc}/versions`, { name: 'With the diagram' })
    expect(version.status).toBe(201)
    expect(await edit(doc, (md) => `${md.replace(line, '').trimEnd()}\n\nThe diagram is out of date.\n`)).not.toContain(u.url)
    expect((await del(P.editor, u.id)).status).toBe(204)
    // a document image stays readable after it was deleted, and its info too (the editor checks its project with it)
    expect((await read(P.viewer, u.id)).status).toBe(302)
    const after = await info(P.viewer, u.id)
    expect(after.status).toBe(200)
    expect(after.body).toMatchObject({ id: u.id, projectId, status: 'ready' })

    const counts = await sweepAttachments({ db: w.t.db, objects: app.deps.objects }, w.clock.now + 31 * DAY)
    expect(counts.kept).toBeGreaterThanOrEqual(1)
    expect(await row(u.id)).not.toBeNull()
    expect(await objectState(u.objectId)).toBe('ready')

    const [{ revision }] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${doc}`) as Array<{ revision: number }>
    const restored = await api(P.owner, 'POST', `${org()}/document-versions/${version.body.id}/restore`, { revision })
    expect(restored.status).toBe(200)
    await within(5000, async () => (await markdownOf(doc)).includes(u.url))
    const r = await read(P.viewer, u.id)
    expect(r.status).toBe(302)
    expect((await fetchUrl(r.headers.get('location')!)).status).toBe(200)
  })

  test('C10: an image whose file is gone: the read and its info are 410, so the editor says it is no longer available', async () => {
    const u = await upload(P.editor, { type: 'document', id: docs.design! }, image(`lost-${run}.png`))
    await w.t.admin`update spec_attachments set object_id = null where id = ${u.id}`
    expect(errorOf(await read(P.viewer, u.id))).toEqual([410, 'gone'])
    expect(errorOf(await info(P.viewer, u.id))).toEqual([410, 'gone'])
  })
})

// ---- EDT-3: prototypes and videos ----

describe('EDT-3: an HTML prototype and a video in a document', () => {
  /** A person of the project's own for this block (the uploads an hour are counted per person). */
  let embedder: Person
  const target = { type: 'document' as const, id: '' }
  const enc = new TextEncoder()
  const checkout = enc.encode(`<!doctype html>\n<html><head><title>Checkout</title></head><body>\n<button id="pay" onclick="document.getElementById('state').textContent='Paid'">Pay</button><p id="state">Not paid</p>\n</body></html>\n`)
  const html = (name: string, body: Uint8Array = checkout, size?: number) => file(name, 'text/html', body, size)
  const htmlOf = (who: Person | null, id: string, orgId = A) => api(who, 'GET', `${org(orgId)}/attachments/${id}/html`)

  beforeAll(async () => {
    embedder = await w.signIn(`att-embedder-${run}@a.test`)
    await addMember(w, A, embedder, 'editor')
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await putMember(tx, sctx, actor, projectId, embedder.userId, 'editor')
        const made = await createSpec(tx, sctx, actor, projectId, { name: 'Checkout prototype', type: 'feature', description: 'EDT-3' })
        target.id = made.documents.find((d) => d.kind === 'design')!.id
      },
      { userId: P.owner.userId },
    )
  })

  test('AC1: checkout.html to ready; …/html gives its text as JSON (no-store, never a page) to every role that reads the document; 404 to others, 401 signed out', async () => {
    const u = await upload(embedder, target, html(`checkout-${run}.html`))
    expect(u.outcome).toBe('ready')
    const r = await row(u.id)
    expect([r!.status, r!.width, r!.height]).toEqual(['ready', null, null])
    for (const who of [P.owner, embedder, P.editor, P.commenter, P.viewer]) {
      const answer = await htmlOf(who, u.id)
      expect([answer.status, answer.headers.get('cache-control'), answer.headers.get('content-type')?.split(';')[0]]).toEqual([200, 'private, no-store', 'application/json'])
      expect(answer.body).toEqual({ id: u.id, html: new TextDecoder().decode(checkout), reaches: [] })
    }
    // a member of the organisation without a role on the project, another organisation (by either address), nobody
    expect(errorOf(await htmlOf(P.stranger, u.id))).toEqual([404, 'not_found'])
    expect((await htmlOf(P.outsider, u.id)).status).toBe(404)
    expect((await htmlOf(P.outsider, u.id, B)).status).toBe(404)
    expect((await htmlOf(null, u.id)).status).toBe(401)
    // the file itself only ever leaves through a signed URL of storage, as a download
    const read302 = await read(P.viewer, u.id)
    expect(read302.status).toBe(302)
    expect(new URL(read302.headers.get('location')!).origin).toBe(storageOrigin())
    const got = await fetchUrl(read302.headers.get('location')!)
    expect(got.headers.get('content-disposition') ?? '').toStartWith('attachment')
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(checkout)
  })

  test('…/html in every other state: an image 415; uploading 409 to its uploader and 404 to others; refused 404; a file gone 410; deleted from the text still 200', async () => {
    const pic = await upload(embedder, target, image(`not-a-prototype-${run}.png`))
    expect([...errorOf(await htmlOf(P.viewer, pic.id)), (await htmlOf(P.viewer, pic.id)).body.error.details]).toEqual([415, 'unsupported_media_type', { accepted: ['text/html'] }])
    const pending = await uploadOnly(embedder, target, html(`pending-${run}.html`))
    expect([...errorOf(await htmlOf(embedder, pending.id)), (await htmlOf(embedder, pending.id)).body.error.details]).toEqual([409, 'conflict', { reason: 'object_not_ready' }])
    expect(errorOf(await htmlOf(P.viewer, pending.id))).toEqual([404, 'not_found'])
    const secret = await upload(embedder, target, html(`secret-${run}.html`, enc.encode(`<!doctype html><script>const key = '${AWS_KEY}'</script>`)))
    expect(secret.outcome).toBe('refused')
    const refusal = await info(embedder, secret.id)
    expect([refusal.status, refusal.body.error.code, refusal.body.error.details.rule]).toEqual([422, 'secret_in_attachment', 'secret.aws-access-key'])
    expect(refusal.text).not.toContain(AWS_KEY)
    expect(errorOf(await htmlOf(embedder, secret.id))).toEqual([404, 'not_found'])
    expect(await objectState(secret.objectId)).not.toBe('ready')
    const lost = await upload(embedder, target, html(`lost-${run}.html`))
    await w.t.admin`update spec_attachments set object_id = null where id = ${lost.id}`
    expect(errorOf(await htmlOf(P.viewer, lost.id))).toEqual([410, 'gone'])
    const removed = await upload(embedder, target, html(`removed-${run}.html`))
    expect((await del(embedder, removed.id)).status).toBe(204)
    // an old version may still show it, as an image
    expect((await htmlOf(P.viewer, removed.id)).status).toBe(200)
  })

  test('…/html names what the prototype tries to reach; its markup is answered as it was uploaded, byte order mark aside', async () => {
    const page = `<!doctype html><script src="https://cdn.tailwindcss.com"></script><img src="https://pics.example.com/a.png"><script>fetch('/api/v1/me')</script>`
    const u = await upload(embedder, target, html(`reaching-${run}.html`, bytes([0xef, 0xbb, 0xbf], page)))
    expect(u.outcome).toBe('ready')
    expect((await htmlOf(P.viewer, u.id)).body).toEqual({ id: u.id, html: page, reaches: ['cdn.tailwindcss.com', 'pics.example.com', 'fetch()'] })
  })

  test('sizes: a prototype up to 5 MB and a video up to 100 MB (413 with the limit past them); an image keeps 10 MB', async () => {
    const declared = (name: string, type: string, size: number) => create(embedder, target, file(name, type, new Uint8Array(8), size))
    expect((await declared(`five-${run}.html`, 'text/html', 5 * MiB)).status).toBe(201)
    const html413 = await declared(`five-plus-${run}.html`, 'text/html', 5 * MiB + 1)
    expect([...errorOf(html413), html413.body.error.details]).toEqual([413, 'payload_too_large', { maxBytes: 5 * MiB }])
    expect((await declared(`hundred-${run}.mp4`, 'video/mp4', 100 * MiB)).status).toBe(201)
    const video413 = await declared(`hundred-plus-${run}.webm`, 'video/webm', 100 * MiB + 1)
    expect([...errorOf(video413), video413.body.error.details]).toEqual([413, 'payload_too_large', { maxBytes: 100 * MiB }])
    const image413 = await declared(`eleven-${run}.png`, 'image/png', 10 * MiB + 1)
    expect([...errorOf(image413), image413.body.error.details]).toEqual([413, 'payload_too_large', { maxBytes: 10 * MiB }])
  })

  test('targets and types: a prototype or a video never on a comment or a work item; a document refuses PDFs and QuickTime (415 naming what it takes); nothing is written', async () => {
    const before = (await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n
    const comment = await newComment(embedder, target.id, 'The checkout flow')
    const item = await newItem(`Embed item ${run}`)
    const onComment = await create(embedder, { type: 'comment', id: comment }, html(`c-${run}.html`))
    expect([...errorOf(onComment), onComment.body.error.details.accepted]).toEqual([415, 'unsupported_media_type', [...ATTACHMENT_CONTENT_TYPES]])
    expect(errorOf(await create(embedder, { type: 'work_item', id: item.id }, file(`i-${run}.mp4`, 'video/mp4', mp4())))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(embedder, { type: 'work_item', id: item.id }, file(`i-${run}.webm`, 'video/webm', webm())))).toEqual([415, 'unsupported_media_type'])
    const pdf = await create(embedder, target, file(`d-${run}.pdf`, 'application/pdf', enc.encode('%PDF-1.7')))
    expect([...errorOf(pdf), pdf.body.error.details.accepted]).toEqual([415, 'unsupported_media_type', ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/html', 'video/mp4', 'video/webm']])
    expect(errorOf(await create(embedder, target, file(`d-${run}.mov`, 'video/quicktime', mp4('qt  '))))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(embedder, target, file(`d-${run}.xhtml`, 'application/xhtml+xml', checkout)))).toEqual([415, 'unsupported_media_type'])
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n).toBe(before)
  })

  test('rights: a Commenter adds an image but never a prototype or a video (403); a Viewer neither; an approved document takes no prototype, even from an Editor', async () => {
    expect((await create(P.commenter, target, image(`commenter-${run}.png`))).status).toBe(201)
    expect(errorOf(await create(P.commenter, target, html(`commenter-${run}.html`)))).toEqual([403, 'forbidden'])
    expect(errorOf(await create(P.commenter, target, file(`commenter-${run}.mp4`, 'video/mp4', mp4())))).toEqual([403, 'forbidden'])
    expect(errorOf(await create(P.viewer, target, html(`viewer-${run}.html`)))).toEqual([403, 'forbidden'])
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${target.id}`
    try {
      expect(errorOf(await create(embedder, target, html(`approved-${run}.html`)))).toEqual([403, 'forbidden'])
      // an image may still be suggested into an approved document (SPC-17)
      expect((await create(embedder, target, image(`approved-${run}.png`))).status).toBe(201)
    } finally {
      await w.t.admin`update spec_documents set lock = 'none' where id = ${target.id}`
    }
  })

  test('a video is checked by its first 64 KB only (a ranged read): MP4 and WebM pass; another container, or one declared as the other, is refused and its file deleted', async () => {
    const reads: Array<{ objectId: string; range?: { offset: number; length: number } }> = []
    const objects = new Proxy(app.deps.objects, {
      get(t, k) {
        if (k === 'read') return (orgId: string, objectId: string, opts?: { range?: { offset: number; length: number } }) => (reads.push({ objectId, ...(opts?.range ? { range: opts.range } : {}) }), t.read(orgId, objectId, opts))
        return Reflect.get(t, k)
      },
    })
    const inspect = async (f: FileIn) => {
      const u = await uploadOnly(embedder, target, f)
      return { ...u, outcome: await inspectAttachmentJob({ ...jobsEnv(), objects }, log.logger, A, u.id) }
    }
    const big = await inspect(file(`demo-${run}.mp4`, 'video/mp4', mp4('isom', 3 * MiB)))
    expect(big.outcome).toBe('ready')
    expect(reads.filter((r) => r.objectId === big.objectId)).toEqual([{ objectId: big.objectId, range: { offset: 0, length: 64 * 1024 } }])
    expect((await inspect(file(`demo-${run}.webm`, 'video/webm', webm()))).outcome).toBe('ready')
    // a tiny video is read as it is (the range is cut at its end)
    expect((await inspect(file(`tiny-${run}.mp4`, 'video/mp4', mp4('mp42', 0)))).outcome).toBe('ready')
    for (const [name, type, body] of [
      [`webm-as-mp4-${run}.mp4`, 'video/mp4', webm()],
      [`mp4-as-webm-${run}.webm`, 'video/webm', mp4()],
      [`quicktime-${run}.mp4`, 'video/mp4', mp4('qt  ')],
      [`matroska-${run}.webm`, 'video/webm', webm('matroska')],
      [`picture-${run}.mp4`, 'video/mp4', png(10, 10)],
      [`page-${run}.webm`, 'video/webm', checkout],
    ] as const) {
      const u = await inspect(file(name, type, body))
      expect({ name, outcome: u.outcome }).toEqual({ name, outcome: 'refused' })
      expect((await row(u.id))!.refuse_reason).toBe('type_not_allowed')
      expect(errorOf(await info(embedder, u.id))).toEqual([422, 'type_not_allowed'])
    }
  })

  test('an HTML prototype that is not UTF-8 text (UTF-16, a NUL byte, a binary) is refused type_not_allowed', async () => {
    for (const [name, body] of [
      [`utf16-${run}.html`, bytes([0xff, 0xfe], '<\0h\0t\0m\0l\0>\0')],
      [`nul-${run}.html`, bytes('<!doctype html><p>a', [0], 'b</p>')],
      [`zip-${run}.html`, bytes([0x50, 0x4b, 0x03, 0x04], pad(64))],
      [`latin1-${run}.html`, bytes('<!doctype html><p>caf', [0xe9], '</p>')],
    ] as const) {
      const u = await upload(embedder, target, html(name, body))
      expect({ name, outcome: u.outcome, reason: (await row(u.id))!.refuse_reason }).toEqual({ name, outcome: 'refused', reason: 'type_not_allowed' })
    }
  })

  test('prototypes and videos count toward the 200 of a document', async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const doc = await w.t.db.withOrg(A, async (tx) => (await createSpec(tx, sctx, actor, projectId, { name: 'Full of embeds', type: 'feature', description: 'EDT-3' })).documents.find((d) => d.kind === 'requirements')!.id, { userId: P.owner.userId })
    const full = { type: 'document' as const, id: doc }
    // 198 rows written directly (the route would take 198 uploads), then a prototype and a video through the route
    await w.t.admin`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, created_at)
      select gen_random_uuid(), ${A}, ${projectId}, 'document', ${doc}, ${doc}, 'x.png', 'image/png', 10, ${'0'.repeat(64)}, 'uploading', ${embedder.userId}, now()
      from generate_series(1, 198)`
    expect((await create(embedder, full, html(`199-${run}.html`))).status).toBe(201)
    expect((await create(embedder, full, file(`200-${run}.mp4`, 'video/mp4', mp4()))).status).toBe(201)
    const over = await create(embedder, full, file(`201-${run}.webm`, 'video/webm', webm()))
    expect([...errorOf(over), over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'images_per_document', max: 200 }])
  })
})

// ---- AC9, AC10 ----

describe('the route rules', () => {
  test('AC9: an unknown field, a 201-character name and a name with a newline are 400; nothing is written', async () => {
    const before = (await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n
    const body = { targetType: 'document', targetId: docs.requirements, name: 'a.png', contentType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64) }
    for (const bad of [{ ...body, extra: true }, { ...body, name: `${'a'.repeat(197)}.png` }, { ...body, name: 'a\nb.png' }, { ...body, targetType: 'project' }, { ...body, sizeBytes: 0 }]) {
      const a = await api(P.editor, 'POST', `${org()}/spec-projects/${projectId}/attachments`, bad)
      expect({ bad, answer: errorOf(a) }).toEqual({ bad, answer: [400, 'validation_failed'] })
    }
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n).toBe(before)
    // a target of another project or kind: 404
    expect(errorOf(await create(P.editor, { type: 'work_item', id: docs.requirements! }, file(`x-${run}.txt`, 'text/plain', bytes('x\n'))))).toEqual([404, 'not_found'])
    expect(errorOf(await create(P.editor, { type: 'document', id: crypto.randomUUID() }, image()))).toEqual([404, 'not_found'])
  })

  test('AC9: the same create twice with one Idempotency-Key gives one row and one upload; another body with that key is 409', async () => {
    const f = image(`idem-${run}.png`)
    const key = `att-${run}-idem`
    const first = await create(P.editor, { type: 'document', id: docs.tasks! }, f, { 'idempotency-key': key })
    const second = await create(P.editor, { type: 'document', id: docs.tasks! }, f, { 'idempotency-key': key })
    expect([first.status, second.status]).toEqual([201, 201])
    expect(second.body.attachment.id).toBe(first.body.attachment.id)
    expect(second.body.objectId).toBe(first.body.objectId)
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where name = ${f.name}`)[0]!.n).toBe(1)
    expect((await w.t.admin`select count(*)::int as n from objects where file_name = ${f.name}`)[0]!.n).toBe(1)
    const reused = await create(P.editor, { type: 'document', id: docs.tasks! }, image(`idem-other-${run}.png`), { 'idempotency-key': key })
    expect([reused.status, reused.body.error.details?.reason]).toEqual([409, 'idempotency_key_reused'])
  })

  test('AC10, C7: thirty parallel uploads to one work item create exactly 20; the others are 422 limit_reached', async () => {
    const item = await newItem('Race')
    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => create(P.racer, { type: 'work_item', id: item.id }, file(`race-${i}-${run}.csv`, 'text/csv', bytes(`n\n${i}\n`)))))
    const statuses = answers.map((a) => a.status).sort()
    expect([statuses.filter((s) => s === 201).length, statuses.filter((s) => s === 422).length]).toEqual([20, 10])
    for (const a of answers.filter((x) => x.status === 422)) expect(a.body.error.code).toBe('limit_reached')
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where target_id = ${item.id}`)[0]!.n).toBe(20)
    expect((await w.t.admin`select count(*)::int as n from objects where owner_ref in (select 'spec_attachment:' || id from spec_attachments where target_id = ${item.id})`)[0]!.n).toBe(20)
  })

  test('C6: 60 uploads per person an hour; the 61st is 429 with Retry-After', async () => {
    const statuses: number[] = []
    for (let i = 0; i < ATTACHMENT_LIMITS.uploadsPerHour; i++) statuses.push((await create(P.limiter, { type: 'document', id: docs.tasks! }, image(`burst-${i}-${run}.png`))).status)
    expect(new Set(statuses)).toEqual(new Set([201]))
    const over = await create(P.limiter, { type: 'document', id: docs.tasks! }, image(`burst-61-${run}.png`))
    expect(errorOf(over)).toEqual([429, 'rate_limited'])
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    // reads are not counted against it
    const [mine] = (await w.t.admin`select id from spec_attachments where created_by = ${P.limiter.userId} limit 1`) as Array<{ id: string }>
    expect((await info(P.limiter, mine!.id)).status).toBe(200)
  })
})

// ---- AC11, C13 ----

describe('the quota and the kill switches', () => {
  let existing: Uploaded

  test('AC11: storage above the plan limit: 402 quota_exceeded; images already there still show', async () => {
    existing = await upload(P.editor, { type: 'document', id: docs.requirements! }, image(`before-quota-${run}.png`))
    await w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A}, 'default', ${{ 'storage.bytes.max': 1 }}::jsonb, 'spc-17 test')
      on conflict (org_id) do update set overrides = excluded.overrides`
    try {
      await within(15_000, async () => (await create(P.editor, { type: 'document', id: docs.requirements! }, image(`over-quota-${run}.png`))).status === 402)
      const refused = await create(P.editor, { type: 'document', id: docs.requirements! }, image(`over-quota-${run}.png`))
      expect([refused.status, refused.body.error.code, refused.body.error.details.limitKey]).toEqual([402, 'quota_exceeded', 'storage.bytes.max'])
      expect((await read(P.viewer, existing.id)).status).toBe(302)
    } finally {
      await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A}`
    }
    await within(15_000, async () => (await create(P.editor, { type: 'document', id: docs.requirements! }, image(`after-quota-${run}.png`))).status === 201)
  })

  test('AC11, C13: cloud.uploads off for the organisation: create is 403 feature_disabled, reads keep working; on again: uploads work', async () => {
    const setUploads = (on: boolean) =>
      changeFlag(
        w.t.db,
        'cloud.uploads',
        (before) => {
          const { denyOrgs, ...rest } = before ?? { enabled: true }
          const deny = (denyOrgs ?? []).filter((id) => id !== A)
          if (!on) deny.push(A)
          return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
        },
        { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SPC-17 test: uploads on' : 'SPC-17 test: uploads off' },
      )
    await app.deps.flags.start()
    await setUploads(false)
    try {
      await within(30_000, async () => (await create(P.editor, { type: 'document', id: docs.requirements! }, image(`paused-${run}.png`))).status === 403)
      expect(errorOf(await create(P.editor, { type: 'document', id: docs.requirements! }, image(`paused-${run}.png`)))).toEqual([403, 'feature_disabled'])
      expect((await read(P.viewer, existing.id)).status).toBe(302)
      expect((await info(P.viewer, existing.id)).status).toBe(200)
    } finally {
      await setUploads(true)
    }
    await within(30_000, async () => (await create(P.editor, { type: 'document', id: docs.requirements! }, image(`resumed-${run}.png`))).status === 201)
  })
})

// ---- C14, the personal export ----

describe('activity, audit, metrics and the personal export', () => {
  test('C14: activity and audit carry ids, type and size only; the metrics count uploads, refusals and inspection time', async () => {
    const u = await upload(P.editor, { type: 'document', id: docs.tasks! }, file(`gif-${run}.gif`, 'image/gif', gif(32, 16)))
    const [activity] = (await w.t.admin`select verb, object_type, spec_id, document_id, source, data from spec_activity where object_id = ${u.id}`) as Array<Record<string, unknown>>
    expect(activity).toEqual({
      verb: 'specs.attachment.added',
      object_type: 'spec_attachment',
      spec_id: specId,
      document_id: docs.tasks,
      source: 'person',
      data: { project_id: projectId, attachment_id: u.id, target_type: 'document', target_id: docs.tasks, content_type: 'image/gif', size_bytes: gif(32, 16).length },
    })
    const audit = (await w.t.admin`select action, target_type, target_id, details from audit_events where org_id = ${A} and target_id = ${u.id}`) as Array<{ action: string; target_type: string; details: Record<string, unknown> }>
    expect(audit.map((r) => [r.action, r.target_type])).toEqual([['specs.attachment.added', 'spec_attachment']])
    expect(JSON.stringify(audit)).not.toContain(`gif-${run}`)

    const metrics = app.deps.metrics.registry.render()
    expect(metrics).toMatch(/specs_attachments_uploaded_total\{type="image\/gif"\} [1-9]/)
    for (const reason of ['type_not_allowed', 'secret_in_attachment', 'image_too_large', 'limit_reached']) expect(metrics).toMatch(new RegExp(`specs_attachments_refused_total\\{reason="${reason}"\\} [1-9]`))
    expect(metrics).toMatch(/specs_attachments_inspect_duration_seconds_count [1-9]/)
  })

  test('the personal export: the person ready attachments in attachments.json and their files with the same bytes', async () => {
    const f = file(`export-me-${run}.json`, 'application/json', bytes('{"ok":true}\n'))
    const item = await newItem('Export')
    const u = await upload(P.timer, { type: 'work_item', id: item.id }, f)
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    const notes: string[] = []
    const ctx = {
      db: w.t.db,
      userId: P.timer.userId,
      signal: new AbortController().signal,
      deps: { objects: app.deps.objects },
      archive: {
        addRedactedJson: (path: string, value: unknown) => void (files[path] = value),
        addStream: async (path: string, stream: ReadableStream<Uint8Array>) => {
          files[path] = new Uint8Array(await new Response(stream).arrayBuffer())
          return (files[path] as Uint8Array).length
        },
      },
      count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
      note: (_name: string, text: string) => void notes.push(text),
    } as unknown as ExportPartContext
    await attachmentsPart(ctx)
    const listed = files['attachments.json'] as Array<Record<string, unknown>>
    expect(listed.map((x) => x.id)).toEqual([u.id])
    expect(listed[0]).toMatchObject({ orgId: A, projectId, target: { type: 'work_item', id: item.id, documentId: null }, name: f.name, contentType: 'application/json', sizeBytes: f.body.length, sha256: sha(f.body), createdBy: P.timer.userId, deletedAt: null })
    const path = `attachments/${u.id}-export-me-${run}.json`
    expect(listed[0]!.file).toBe(path)
    expect(sha(files[path] as Uint8Array)).toBe(sha(f.body))
    expect(counts).toEqual({ attachments: 1, attachmentFiles: 1 })
    expect(notes).toEqual([])
  })
})

// ---- E4 ----

describe('timings', () => {
  test('E4: a 10 MB upload reaches ready in under 3 s at p95 of 10 runs; the image URL redirects in under 50 ms at p95 of 100 calls', async () => {
    const big = bytes(png(4000, 3000, 0), new Uint8Array(10 * MiB - 33).fill(1))
    expect(big.length).toBe(10 * MiB)
    const upTimes: number[] = []
    let last: Uploaded | null = null
    for (let i = 0; i < 10; i++) {
      const started = performance.now()
      last = await upload(P.timer, { type: 'document', id: docs.tasks! }, file(`big-${i}-${run}.png`, 'image/png', big))
      upTimes.push(performance.now() - started)
      expect(last.outcome).toBe('ready')
    }
    const readTimes: number[] = []
    for (let i = 0; i < 100; i++) {
      const started = performance.now()
      const r = await read(P.viewer, last!.id)
      readTimes.push(performance.now() - started)
      expect(r.status).toBe(302)
    }
    const cpu = cpus()
    console.log(`[timing] machine: ${cpu.length} x ${cpu[0]?.model ?? 'unknown'}; 10 MB upload to ready p95 ${p95(upTimes).toFixed(0)} ms; redirect p95 ${p95(readTimes).toFixed(1)} ms`)
    expect(p95(upTimes)).toBeLessThan(3000)
    expect(p95(readTimes)).toBeLessThan(50)
  }, 180_000)
})

// ---- AC15, C11: last, as each sweep runs on a clock days ahead ----

describe('the retention sweep', () => {
  test('AC15: an uploading attachment 25 hours old is gone with its object; one 23 hours old stays', async () => {
    const item = await newItem('Abandoned')
    const created = CreateAttachmentResponse.parse((await create(P.editor, { type: 'work_item', id: item.id }, file(`abandoned-${run}.txt`, 'text/plain', bytes('never sent\n')))).body)
    const id = created.attachment.id
    await sweepAttachments({ db: w.t.db, objects: app.deps.objects }, w.clock.now + 23 * HOUR)
    expect((await row(id))!.status).toBe('uploading')
    const counts = await sweepAttachments({ db: w.t.db, objects: app.deps.objects }, w.clock.now + 25 * HOUR)
    expect(counts.abandoned).toBeGreaterThanOrEqual(1)
    expect(await row(id)).toBeNull()
    expect(await objectState(created.objectId)).toBe('deleting')
  })

  test('C11: deleted and unused, refused, orphaned (a deleted comment) and objects without a row go; a version keeps its image; batches resume', async () => {
    const item = await newItem('Sweep')
    const unused = await upload(P.editor, { type: 'work_item', id: item.id }, file(`unused-${run}.txt`, 'text/plain', bytes('unused\n')))
    expect((await del(P.editor, unused.id)).status).toBe(204)
    const recent = await upload(P.editor, { type: 'work_item', id: item.id }, file(`recent-${run}.txt`, 'text/plain', bytes('recent\n')))
    expect((await del(P.editor, recent.id)).status).toBe(204)
    // deleted 29 days before the sweep's clock
    await w.t.admin`update spec_attachments set deleted_at = ${new Date(w.clock.now + 2 * DAY)} where id = ${recent.id}`
    const live = await upload(P.editor, { type: 'work_item', id: item.id }, file(`live-${run}.txt`, 'text/plain', bytes('live\n')))
    const refused = await upload(P.editor, { type: 'work_item', id: item.id }, file(`refused-${run}.json`, 'application/json', bytes('{not json')))
    expect(refused.outcome).toBe('refused')
    const comment = await newComment(P.commenter, docs.tasks!, 'Temporary')
    const onComment = await upload(P.commenter, { type: 'comment', id: comment }, image(`on-comment-${run}.png`))
    expect((await api(P.commenter, 'DELETE', `${org()}/comments/${comment}`)).status).toBe(200)
    // a deleted comment's attachments are gone for readers at once
    expect((await read(P.viewer, onComment.id)).status).toBe(404)
    const rowless = await upload(P.editor, { type: 'work_item', id: item.id }, file(`rowless-${run}.txt`, 'text/plain', bytes('rowless\n')))
    await w.t.admin`delete from spec_attachments where id = ${rowless.id}`
    // more abandoned uploads than one batch holds
    const abandoned: string[] = []
    for (let i = 0; i < 5; i++) abandoned.push(CreateAttachmentResponse.parse((await create(P.editor, { type: 'work_item', id: (await newItem(`Batch ${i}`)).id }, file(`batch-${i}-${run}.txt`, 'text/plain', bytes('b\n')))).body).attachment.id)

    // the worker's daily kind, on a clock 31 days ahead, in batches of 2
    const registry = new JobRegistry()
    registerAttachmentJobs(registry, () => ({ objects: app.deps.objects, auditSink: app.deps.auditSink, metrics: createAttachmentMetrics(app.deps.metrics.registry) }))
    expect(registry.get(SWEEP_JOB)!.schedule).toEqual({ everySeconds: 86_400 })
    const counts = await sweepAttachments({ db: w.t.db, objects: app.deps.objects }, w.clock.now + 31 * DAY, { batch: 2 })
    expect(counts.abandoned).toBeGreaterThanOrEqual(5)
    expect(counts.deleted).toBeGreaterThanOrEqual(1)
    expect(counts.refused).toBeGreaterThanOrEqual(1)
    expect(counts.orphaned).toBeGreaterThanOrEqual(1)
    expect(counts.objects).toBeGreaterThanOrEqual(1)
    expect(counts.kept).toBeGreaterThanOrEqual(1)
    for (const id of [unused.id, refused.id, onComment.id, ...abandoned]) expect({ id, gone: (await row(id)) === null }).toEqual({ id, gone: true })
    expect(await objectState(unused.objectId)).toBe('deleting')
    expect(await objectState(onComment.objectId)).toBe('deleting')
    expect(await objectState(rowless.objectId)).toBe('deleting')
    expect((await row(recent.id))!.deleted_at).not.toBeNull()
    expect((await row(live.id))!.status).toBe('ready')
    expect(await objectState(live.objectId)).toBe('ready')

    // the job's own run: nothing left, one log line of counts
    await registry.get(SWEEP_JOB)!.handler({}, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now + 31 * DAY) } as unknown as JobContext)
    const swept = log.entries().filter((l) => l.event === 'specs.attachments.swept')
    expect(swept.at(-1)).toMatchObject({ abandoned: 0, refused: 0, deleted: 0, orphaned: 0, objects: 0 })
  })
})

// ---- AC6, AC13, step 8: export to the repository and import back (SPC-13's sync, the in-memory Git host) ----

describe('export and import', () => {
  let host: InMemoryGitHostClient
  let repositoryId = ''
  let gitRepositoryId = ''
  const spec = { id: '', slug: '', docs: {} as Record<string, string> }
  const exportEnv = (): ExportEnv => ({
    db: w.t.db,
    events: { audit: w.deps.auditSink },
    maxDocumentBytes: 524_288,
    host: () => host,
    publicUrl: 'https://app.nexgile.test',
    now: () => w.clock.now,
    logger: log.logger,
    sleep: async () => {},
    objects: app.deps.objects,
  })
  const importEnv = (): ImportEnv => ({
    db: w.t.db,
    specs: sctx,
    approvals: { ...approvalsEnv(w.deps), now: () => w.clock.now },
    host: () => host,
    maxDocumentBytes: 524_288,
    now: () => w.clock.now,
    logger: log.logger,
    objects: app.deps.objects,
  })
  const dir = () => `.nexgile/specs/${spec.slug}`
  /** The bytes of `path` on `branch` of the host. */
  const bytesAt = (branch: string, path: string) => {
    const entry = host.trees.get(host.commits.get(host.branches.get(branch)!)!.treeSha)!.get(path)
    return entry ? host.blobs.get(entry.sha) : undefined
  }
  const exportSpec = async () => {
    const { exportId } = await startExport(exportEnv(), { orgId: A, projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId, specIds: [spec.id] } as never })
    await runExport(exportEnv(), A, exportId)
    return (await w.t.admin`select status, branch, pr_number as "prNumber", files, error from spec_exports where id = ${exportId}`)[0] as {
      status: string
      branch: string
      prNumber: number
      files: Array<{ path: string; blobSha: string; documentId: string | null; specId: string | null }>
      error: string | null
    }
  }
  const preview = () => previewImport(importEnv(), { orgId: A, projectId, actor: { userId: P.owner.userId, source: 'person' }, body: { repositoryId, ref: 'main' } as never })
  const apply = (importId: string) => applyImport(importEnv(), { orgId: A, importId, actor: { userId: P.owner.userId, source: 'person' } })
  const planOf = (files: SpecImport['files']) => Object.fromEntries(files.filter((f) => f.path.startsWith(`${dir()}/`)).map((f) => [f.path.slice(dir().length + 1), f.reason ? `${f.status}:${f.reason}` : f.status]))

  beforeAll(async () => {
    host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
    // a repository of the organisation's GitHub installation, as PLT-05's sync writes it
    const now = new Date(w.clock.now)
    const installationId = Bun.randomUUIDv7()
    gitRepositoryId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installationId}, ${A}, 'github', ${`att-${run}`}, ${`att-${run}`}, 'organization', 'selected', ${{ contents: 'write', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${`att-repo-${run}`}, ${`att-${run}/specs`}, 'main', true, ${`https://github.test/att-${run}/specs`}, ${`https://github.test/att-${run}/specs.git`}, ${now}, ${now})`
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const made = await createSpec(tx, sctx, actor, projectId, { name: 'Export images', type: 'feature', description: 'SPC-17 step 8' })
        Object.assign(spec, { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) })
        repositoryId = (await connectRepository(tx, sctx, actor, projectId, { gitRepositoryId })).id
      },
      { userId: P.owner.userId },
    )
  })

  let source = ''
  let login: Uploaded
  let flow: Uploaded
  let committed = ''

  test('AC6, AC13: the Markdown with assets/ paths and both images; nothing outside the spec folder; the stored text keeps its addresses', async () => {
    login = await upload(P.editor, { type: 'document', id: spec.docs.requirements! }, image(`Login screen ${run}.png`, 800, 600))
    flow = await upload(P.editor, { type: 'document', id: spec.docs.requirements! }, image(`../../.github/workflows/x-${run}.yml.png`, 320, 200))
    const elsewhere = `/api/v1/orgs/${B}/attachments/${crypto.randomUUID()}`
    source = await edit(spec.docs.requirements!, (md) => `${md.trimEnd()}\n\nThe login page ![Login](${login.url}) and the flow ![](${flow.url} "Flow").\n\nElsewhere ![](${elsewhere}) and on the web ![](https://example.com/x.png).\n`)

    const ex = await exportSpec()
    expect([ex.status, ex.error]).toEqual(['opened', null])
    const loginFile = `assets/${login.id}-Login-screen-${run}.png`
    const flowFile = `assets/${flow.id}-github-workflows-x-${run}.yml.png`
    committed = host.fileAt(ex.branch, `${dir()}/requirements.md`)!
    expect(committed).toContain(`The login page ![Login](${loginFile}) and the flow ![](${flowFile} "Flow").`)
    expect(committed).toContain(`Elsewhere ![](${elsewhere}) and on the web ![](https://example.com/x.png).`)
    expect(committed).not.toContain('/attachments/' + login.id)
    // both files with the stored bytes, under the spec's folder only (AC13: the name cannot leave it)
    expect(bytesAt(ex.branch, `${dir()}/${loginFile}`)).toEqual(png(800, 600))
    expect(bytesAt(ex.branch, `${dir()}/${flowFile}`)).toEqual(png(320, 200))
    expect(host.pathsAt(ex.branch).filter((p) => p !== 'README.md' && !p.startsWith(`${dir()}/`))).toEqual([])
    expect(host.pathsAt(ex.branch).filter((p) => p.includes('.github'))).toEqual([])
    // the export records the images with their blobs; the document keeps the attachment addresses
    expect(ex.files.filter((f) => f.path.includes('/assets/')).map((f) => [f.path, f.blobSha, f.documentId, f.specId])).toEqual([
      [`${dir()}/${loginFile}`, gitBlobSha(png(800, 600)), null, spec.id],
      [`${dir()}/${flowFile}`, gitBlobSha(png(320, 200)), null, spec.id],
    ].sort((a, b) => (a[0]! < b[0]! ? -1 : 1)))
    expect(await markdownOf(spec.docs.requirements!)).toBe(source)

    // merged: the sync base is the stored text, with the committed blob (the webhook compares the text as the export wrote it)
    const mergeSha = host.merge(ex.prNumber)
    const changed = await followPullRequest(
      { db: w.t.db, logger: log.logger },
      { provider: 'github', orgId: A, repositoryId: gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number: ex.prNumber, pull_request: { number: ex.prNumber, merged: true, merge_commit_sha: mergeSha, head: { ref: ex.branch } } } },
    )
    expect(changed).toBe(1)
    const [state] = (await w.t.admin`select base_markdown as "baseMarkdown", base_blob_sha as "baseBlobSha" from spec_sync_states where document_id = ${spec.docs.requirements!}`) as Array<{ baseMarkdown: string; baseBlobSha: string }>
    expect(state).toEqual({ baseMarkdown: source, baseBlobSha: gitBlobSha(new TextEncoder().encode(committed)) })
  })

  test('AC6: importing that commit back changes nothing; as a new spec its Markdown is byte-identical to the source', async () => {
    const back = await preview()
    expect(Object.values(planOf(back.files))).toEqual(['unchanged', 'unchanged', 'unchanged', 'unchanged'])
    // the same folder as a new spec: its requirements are the stored source, byte for byte, with no new attachment
    const copy = `${spec.slug}-copy`
    const files: Record<string, Uint8Array> = {}
    for (const path of host.pathsAt('main').filter((p) => p.startsWith(`${dir()}/`))) files[path.replace(`${dir()}/`, `.nexgile/specs/${copy}/`)] = bytesAt('main', path)!
    host.push('main', files, 'a copy of the spec')
    const before = (await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n
    const imp = await preview()
    expect(imp.files.filter((f) => f.path.startsWith(`.nexgile/specs/${copy}/`)).map((f) => [f.path.split('/').pop(), f.status])).toEqual([
      ['design.md', 'new'],
      ['requirements.md', 'new'],
      ['tasks.md', 'new'],
      ['workflow.json', 'new'],
    ])
    expect((await apply(imp.id)).status).toBe('applied')
    const [made] = (await w.t.admin`select d.markdown from spec_documents d join specs s on s.id = d.spec_id where s.project_id = ${projectId} and s.slug = ${copy} and d.kind = 'requirements'`) as Array<{ markdown: string }>
    expect(made!.markdown).toBe(source)
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n).toBe(before)
  })

  test('step 8: an image added in the repository becomes an attachment of the document; files that fail are named and left out', async () => {
    const path = `${dir()}/requirements.md`
    const big = png(640, 480, 11 * MiB)
    const fake = new TextEncoder().encode('<html><script>alert(1)</script></html>')
    host.push('main', {
      [`${dir()}/assets/diagram ${run}.png`]: png(200, 100),
      [`${dir()}/assets/logo.svg`]: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      [`${dir()}/assets/fake.png`]: fake,
      [`${dir()}/assets/huge.png`]: png(30_000, 30_000),
      [`${dir()}/assets/big.png`]: big,
      [`${dir()}/assets/notes.txt`]: 'not linked\n',
      [path]: `${committed.trimEnd()}\n\nAdded: ![Diagram](assets/diagram%20${run}.png) ![](assets/logo.svg) ![](assets/fake.png) ![](assets/huge.png) ![](assets/big.png) ![](assets/missing.png)\n`,
    })
    const imp = await preview()
    expect(planOf(imp.files)).toEqual({
      'assets/big.png': 'refused:asset_too_large',
      [`assets/diagram ${run}.png`]: 'new',
      'assets/fake.png': 'refused:asset_type_not_allowed',
      'assets/huge.png': 'refused:image_too_large',
      'assets/logo.svg': 'refused:asset_type_not_allowed',
      'design.md': 'unchanged',
      'requirements.md': 'fast_forward',
      'tasks.md': 'unchanged',
      'workflow.json': 'unchanged',
    })
    expect(imp.files.find((f) => f.path.endsWith(`diagram ${run}.png`))).toMatchObject({ kind: 'asset', spec: spec.slug, documentId: spec.docs.requirements })
    // the 11 MB file is never read
    expect(host.blobReads).not.toContain(gitBlobSha(big))

    expect((await apply(imp.id)).status).toBe('applied')
    const md = await markdownOf(spec.docs.requirements!)
    const added = (await w.t.admin`
      select id, status, name, content_type as "contentType", width, height, created_by as "createdBy", object_id as "objectId", target_id as "targetId"
      from spec_attachments where org_id = ${A} and name = ${`diagram ${run}.png`}`) as Array<{ id: string; status: string; name: string; contentType: string; width: number; height: number; createdBy: string; objectId: string; targetId: string }>
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ status: 'ready', contentType: 'image/png', width: 200, height: 100, createdBy: P.owner.userId, targetId: spec.docs.requirements })
    expect(md).toContain(`Added: ![Diagram](${attachmentUrl(A, added[0]!.id)}) ![](assets/logo.svg) ![](assets/fake.png) ![](assets/huge.png) ![](assets/big.png) ![](assets/missing.png)`)
    // the earlier images read back as their addresses
    expect(md).toContain(`![Login](${login.url})`)
    // a PLT-17 object of the class, counted toward the quota, readable by a Viewer with the same bytes
    const [obj] = (await w.t.admin`select class, state, owner_ref as "ownerRef" from objects where id = ${added[0]!.objectId}`) as Array<{ class: string; state: string; ownerRef: string }>
    expect(obj).toEqual({ class: 'spec_attachment', state: 'ready', ownerRef: `spec_attachment:${added[0]!.id}` })
    const r = await read(P.viewer, added[0]!.id)
    expect(r.status).toBe(302)
    expect(new Uint8Array(await (await fetchUrl(r.headers.get('location')!)).arrayBuffer()) as Uint8Array).toEqual(png(200, 100))
    const [event] = (await w.t.admin`select verb, actor_user_id as "actorUserId" from spec_activity where object_id = ${added[0]!.id}`) as Array<{ verb: string; actorUserId: string }>
    expect(event).toEqual({ verb: 'specs.attachment.added', actorUserId: P.owner.userId })
    // the next export writes it as its own assets/ file
    const ex = await exportSpec()
    expect(host.fileAt(ex.branch, path)).toContain(`![Diagram](assets/${added[0]!.id}-diagram-${run}.png)`)
    expect(bytesAt(ex.branch, `${dir()}/assets/${added[0]!.id}-diagram-${run}.png`)).toEqual(png(200, 100))
  })

  test('step 8: an image that an earlier import added is not added again: not while its file is the same, and not when another line changes', async () => {
    const path = `${dir()}/requirements.md`
    const name = `twice ${run}.png`
    const link = `![Twice](assets/twice%20${run}.png)`
    const text = `${committed.trimEnd()}\n\n${link}\n`
    const added = async () => (await w.t.admin`select id from spec_attachments where org_id = ${A} and name = ${name}`) as Array<{ id: string }>
    host.push('main', { [`${dir()}/assets/${name}`]: png(64, 48), [path]: text })
    const first = await preview()
    expect(planOf(first.files)[`assets/${name}`]).toBe('new')
    const resolutions = Object.fromEntries(first.files.filter((f) => f.status === 'conflict').map((f) => [f.path, { take: 'theirs' as const }]))
    expect((await applyImport(importEnv(), { orgId: A, importId: first.id, actor: { userId: P.owner.userId, source: 'person' }, resolutions } as never)).status).toBe('applied')
    expect(await added()).toHaveLength(1)
    const url = attachmentUrl(A, (await added())[0]!.id)
    expect(await markdownOf(spec.docs.requirements!)).toContain(`![Twice](${url})`)

    // nothing changed in the repository: there is nothing to import
    expect(planOf((await preview()).files)).toMatchObject({ 'requirements.md': 'unchanged', [`assets/${name}`]: 'unchanged' })

    // another line changed there: that line comes in, the image stays the one that is here
    host.push('main', { [path]: `${text}\nOne more line ${run}.\n` })
    const imp = await preview()
    expect(planOf(imp.files)).toMatchObject({ 'requirements.md': 'fast_forward', [`assets/${name}`]: 'unchanged' })
    expect((await apply(imp.id)).status).toBe('applied')
    const md = await markdownOf(spec.docs.requirements!)
    expect(md).toContain(`![Twice](${url})`)
    expect(md).toContain(`One more line ${run}.`)
    expect(await added()).toHaveLength(1)

    // other bytes under the same name are another image
    host.push('main', { [`${dir()}/assets/${name}`]: png(65, 49), [path]: `${text}\nOne more line ${run}, and a new picture.\n` })
    const other = await preview()
    expect(planOf(other.files)[`assets/${name}`]).toBe('new')
    expect((await apply(other.id)).status).toBe('applied')
    expect(await added()).toHaveLength(2)
    expect(await markdownOf(spec.docs.requirements!)).not.toContain(url)
  })

  test('EDT-3: an embedded prototype and video are exported beside the spec (the line points at assets/, the bytes are the upload) and come back byte for byte', async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const other = { id: '', slug: '', requirements: '' }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const made = await createSpec(tx, sctx, actor, projectId, { name: 'Export embeds', type: 'feature', description: 'EDT-3' })
        Object.assign(other, { id: made.spec.id, slug: made.spec.slug, requirements: made.documents.find((d) => d.kind === 'requirements')!.id })
      },
      { userId: P.owner.userId },
    )
    const page = new TextEncoder().encode(`<!doctype html><button>Pay ${run}</button>\n`)
    const video = mp4('isom', 4096)
    const proto = await upload(P.editor, { type: 'document', id: other.requirements }, file(`Checkout (v2) ${run}.html`, 'text/html', page))
    const clip = await upload(P.editor, { type: 'document', id: other.requirements }, file(`demo ${run}.mp4`, 'video/mp4', video))
    expect([proto.outcome, clip.outcome]).toEqual(['ready', 'ready'])
    const text = await edit(other.requirements, (md) => `${md.trimEnd()}\n\n[Checkout \\(v2\\) ${run}.html](${proto.url}){embed}\n\nThe flow, recorded:\n\n[demo ${run}.mp4](${clip.url}){embed}\n`)
    // the co-editing service read the lines as embeds and wrote them back as they were
    expect(text).toContain(`[Checkout \\(v2\\) ${run}.html](${proto.url}){embed}\n\nThe flow, recorded:\n\n[demo ${run}.mp4](${clip.url}){embed}\n`)

    const { exportId } = await startExport(exportEnv(), { orgId: A, projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId, specIds: [other.id] } as never })
    await runExport(exportEnv(), A, exportId)
    const [ex] = (await w.t.admin`select status, branch, pr_number as "prNumber", error from spec_exports where id = ${exportId}`) as Array<{ status: string; branch: string; prNumber: number; error: string | null }>
    // the project's export pull request still open from the test before is updated with this spec
    expect([['opened', 'updated'].includes(ex!.status), ex!.error]).toEqual([true, null])
    const folder = `.nexgile/specs/${other.slug}`
    const protoFile = `assets/${proto.id}-Checkout-v2-${run}.html`
    const clipFile = `assets/${clip.id}-demo-${run}.mp4`
    const committedText = host.fileAt(ex!.branch, `${folder}/requirements.md`)!
    expect(committedText).toContain(`[Checkout \\(v2\\) ${run}.html](${protoFile}){embed}`)
    expect(committedText).toContain(`[demo ${run}.mp4](${clipFile}){embed}`)
    expect(bytesAt(ex!.branch, `${folder}/${protoFile}`)).toEqual(page)
    expect(bytesAt(ex!.branch, `${folder}/${clipFile}`)).toEqual(video)
    expect(await markdownOf(other.requirements)).toBe(text)

    // merged, then imported back: nothing changes; as a new spec, its Markdown is the source byte for byte with the same embeds
    const mergeSha = host.merge(ex!.prNumber)
    await followPullRequest(
      { db: w.t.db, logger: log.logger },
      { provider: 'github', orgId: A, repositoryId: gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number: ex!.prNumber, pull_request: { number: ex!.prNumber, merged: true, merge_commit_sha: mergeSha, head: { ref: ex!.branch } } } },
    )
    const back = await preview()
    expect(back.files.filter((f) => f.path.startsWith(`${folder}/`)).map((f) => [f.path.slice(folder.length + 1), f.status])).toEqual([
      ['design.md', 'unchanged'],
      ['requirements.md', 'unchanged'],
      ['tasks.md', 'unchanged'],
      ['workflow.json', 'unchanged'],
    ])
    const copy = `${other.slug}-copy`
    const files: Record<string, Uint8Array> = {}
    for (const path of host.pathsAt('main').filter((p) => p.startsWith(`${folder}/`))) files[path.replace(`${folder}/`, `.nexgile/specs/${copy}/`)] = bytesAt('main', path)!
    host.push('main', files, 'a copy of the embeds spec')
    const before = (await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n
    const imp = await preview()
    expect((await apply(imp.id)).status).toBe('applied')
    const [made] = (await w.t.admin`select d.markdown from spec_documents d join specs s on s.id = d.spec_id where s.project_id = ${projectId} and s.slug = ${copy} and d.kind = 'requirements'`) as Array<{ markdown: string }>
    expect(made!.markdown).toBe(text)
    expect((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A}`)[0]!.n).toBe(before)
  })

  test('step 8: past the storage quota the image is left out with quota_exceeded, and the rest of the import is applied', async () => {
    const path = `${dir()}/requirements.md`
    const text = host.fileAt('main', path)!
    host.push('main', { [`${dir()}/assets/later-${run}.png`]: png(120, 90), [path]: `${text.trimEnd()}\n\nLater: ![](assets/later-${run}.png)\n` })
    const imp = await preview()
    expect(planOf(imp.files)[`assets/later-${run}.png`]).toBe('new')
    await w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A}, 'default', ${{ 'storage.bytes.max': 1 }}::jsonb, 'spc-17 test')
      on conflict (org_id) do update set overrides = excluded.overrides`
    try {
      await within(15_000, async () => (await create(P.editor, { type: 'document', id: docs.requirements! }, image(`import-quota-${run}.png`))).status === 402)
      const done = await apply(imp.id)
      expect(done.status).toBe('applied')
      expect(planOf(done.files)[`assets/later-${run}.png`]).toBe('refused:quota_exceeded')
      expect(await markdownOf(spec.docs.requirements!)).toContain(`Later: ![](assets/later-${run}.png)`)
      expect((await w.t.admin`select count(*)::int as n from spec_attachments where org_id = ${A} and name = ${`later-${run}.png`}`)[0]!.n).toBe(0)
    } finally {
      await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A}`
    }
  })
})
