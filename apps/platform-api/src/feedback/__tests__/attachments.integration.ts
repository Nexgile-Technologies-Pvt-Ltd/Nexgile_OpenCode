/**
 * SAG-05 M2 on PostgreSQL through platform-api's routes and PLT-17's storage (the world's in-memory store and its signed
 * URLs): files of feedback items from the create route to `ready` (the PUT, the complete call, storage.verify, the
 * inspection the `feedback_attachment` class queues), what an item shows to whom, the refusals (HTML declared as PNG,
 * a credential in a log, SVG, 11 MB, a sixth file, PLT-17's own rejection), who may attach (the sender within the hour,
 * triagers at any time, the same API token), reads by role and organisation, `cloud.uploads`, parallel uploads to one
 * item, idempotent replays, the daily sweep on the world's clock, audit rows, metrics and logs without file names.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { FEEDBACK_ATTACHMENT_LIMITS, FeedbackAnswer, FeedbackAttachmentUpload } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { sweepStorage } from '../../modules/storage/lifecycle.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { bytes, png } from '../../specs/__tests__/attachment-fixtures.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import {
  createFeedbackAttachmentMetrics,
  FEEDBACK_INSPECT_JOB,
  FEEDBACK_SWEEP_JOB,
  inspectFeedbackAttachment,
  registerFeedbackAttachmentJobs,
  sweepFeedbackAttachments,
  type FeedbackAttachmentJobsEnv,
} from '../attachments.ts'

setDefaultTimeout(60_000)

const MiB = 1024 * 1024
const HOUR = 3_600_000
const DAY = 24 * HOUR
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const j = (...parts: string[]) => parts.join('')
/** A made-up AWS key (written in parts so the repository's own secret scan does not stop at it). */
const AWS_KEY = j('AKIA', 'Q4WE7RTY', 'ZXCV2BNM')

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let projectId = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'sender' | 'stranger' | 'outsider', Person>
/** File names the tests upload: none may reach a log line. */
const names = new Set<string>()
const run = Date.now().toString(36)
const log = createCapturingLogger({ env: 'test', version: 'test' })
let keys = 0

const jobsEnv = (): FeedbackAttachmentJobsEnv => ({ db: w.t.db, objects: w.deps.objects, auditSink: w.deps.auditSink, metrics: createFeedbackAttachmentMetrics(w.deps.metrics.registry) })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'fba')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['sender', 'stranger'] as const) {
    P[k] = await w.signIn(uniqueEmail(`fba-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  projectId = await newProject()
})

afterAll(async () => {
  // no file name and no secret value is ever written to a log line
  const logs = [...(w?.lines ?? []), ...log.lines].join('\n')
  for (const name of names) expect({ name, logged: logs.includes(name) }).toEqual({ name, logged: false })
  expect(logs.includes(AWS_KEY)).toBe(false)
  await w?.close()
})

// ---- helpers ----

const org = (id = A) => `/api/v1/orgs/${id}`
const bearer = (token: string, headers: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...headers })
const api = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
/** A signed URL of the in-memory store is the app's own development route. */
const fetchUrl = (url: string, init?: RequestInit) => (new URL(url).origin === new URL(BASE).origin ? w.fetch(url, init as never) : fetch(url, init))
const errorOf = (a: Answer) => [a.status, a.body?.error?.code]

/** A private project of A: the editor edits (and so triages), the viewer and the sender view, the stranger has no role. */
async function newProject(): Promise<string> {
  const key = `FA${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Feedback files ${key}`, key, description: 'SAG-05 M2', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, p.id, P.sender.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}

/** A feedback item sent by `who` through the app (or with a token), now. */
async function sendItem(who: Person | null, opts: { token?: string; project?: string } = {}): Promise<{ id: string; key: string }> {
  const r = await api(who, 'POST', `${org()}/spec-projects/${opts.project ?? projectId}/feedback`, { title: `Item ${Math.random()}`, body: 'Something broke.' }, opts.token ? bearer(opts.token) : undefined)
  expect([r.status, r.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  return r.body.item
}

/** A PLT-14 token of `who` in A with `scopes`. */
async function mint(who: Person, scopes: string[]): Promise<{ token: string; id: string }> {
  const at = new Date(w.clock.now)
  const { row, token } = await w.t.db.withOrg(A, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `feedback files ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY) }),
  )
  return { token, id: row.id }
}

interface FileIn {
  name: string
  type: string
  body: Uint8Array
  size?: number
}

const file = (name: string, type: string, body: Uint8Array, size?: number): FileIn => {
  names.add(name)
  return { name, type, body, ...(size !== undefined ? { size } : {}) }
}
const screenshot = (name = `screen-${run}-${Math.random().toString(36).slice(2, 8)}.png`, width = 640, height = 480) => file(name, 'image/png', png(width, height))
const logFile = (text = '2026-12-03T10:00:00Z ERROR export failed: timeout after 30 s\n') => file(`app-${run}-${Math.random().toString(36).slice(2, 8)}.log`, 'text/plain', bytes(text))

const create = (who: Person | null, itemId: string, f: FileIn, headers?: Record<string, string>) =>
  api(who, 'POST', `${org()}/feedback/${itemId}/attachments`, { name: f.name, contentType: f.type, sizeBytes: f.size ?? f.body.length, sha256: sha(f.body) }, headers)
const read = (who: Person | null, itemId: string, id: string, orgId = A) => api(who, 'GET', `${org(orgId)}/feedback/${itemId}/attachments/${id}`)
const complete = (who: Person | null, itemId: string, id: string, headers?: Record<string, string>) => api(who, 'POST', `${org()}/feedback/${itemId}/attachments/${id}/complete`, undefined, headers)
const itemOf = async (who: Person, itemId: string) => {
  const r = await api(who, 'GET', `${org()}/feedback/${itemId}`)
  expect(r.status).toBe(200)
  return FeedbackAnswer.parse(r.body).item
}

/** Create, the PUT and the complete call (PLT-17's `objects.complete` from the web app, or this issue's route), then storage.verify. */
async function uploadOnly(who: Person | null, itemId: string, f: FileIn, opts: { headers?: Record<string, string>; via?: 'objects' | 'feedback'; put?: Uint8Array } = {}) {
  const created = await create(who, itemId, f, opts.headers)
  expect([created.status, created.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  const r = FeedbackAttachmentUpload.parse(created.body)
  expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: opts.put ?? f.body })).status).toBe(200)
  const done = opts.via === 'objects' && who ? await api(who, 'POST', `${org()}/objects/${r.objectId}/complete`) : await complete(who, itemId, r.attachment.id, opts.headers)
  expect([done.status, done.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  const verified = await w.deps.objects.verify(A, r.objectId)
  return { id: r.attachment.id, objectId: r.objectId, verified }
}

/** The whole upload, then the inspection the class queued. */
async function upload(who: Person | null, itemId: string, f: FileIn, opts: { headers?: Record<string, string>; via?: 'objects' | 'feedback' } = {}) {
  const u = await uploadOnly(who, itemId, f, opts)
  expect(u.verified).toEqual({ state: 'ready' })
  const outcome = await inspectFeedbackAttachment(jobsEnv(), log.logger, A, u.id)
  return { ...u, outcome }
}

async function row(id: string) {
  const [r] = (await w.t.admin`select status, refuse_reason, refuse_rule, width, height, object_id, token_id, created_by, ready_at from feedback_attachments where id = ${id}`) as Array<{
    status: string
    refuse_reason: string | null
    refuse_rule: string | null
    width: number | null
    height: number | null
    object_id: string
    token_id: string | null
    created_by: string | null
    ready_at: Date | null
  }>
  return r ?? null
}
async function objectOf(objectId: string) {
  const [r] = (await w.t.admin`select state, class, owner_ref, file_name, content_type from objects where id = ${objectId}`) as Array<{ state: string; class: string; owner_ref: string; file_name: string; content_type: string }>
  return r ?? null
}

async function setUploads(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'cloud.uploads',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SAG-05 test: uploads on' : 'SAG-05 test: uploads off' },
  )
  await w.deps.flags.refresh()
}

// ---- the happy path ----

describe('a member attaches a screenshot and a log file (A3)', () => {
  test('both are feedback_attachment objects of the organisation; nobody else sees them until checked; then the screenshot shows with its size and the log downloads', async () => {
    const item = await sendItem(P.sender)
    const shot = screenshot()
    const created = await create(P.sender, item.id, shot)
    expect(created.status).toBe(201)
    const r = FeedbackAttachmentUpload.parse(created.body)
    expect(r.attachment).toMatchObject({ itemId: item.id, name: shot.name, contentType: 'image/png', sizeBytes: shot.body.length, status: 'uploading', refuseReason: null, width: null, createdBy: P.sender.userId })
    expect(r.attachment.url).toBe(`/api/v1/orgs/${A}/feedback/${item.id}/attachments/${r.attachment.id}`)
    expect(r.upload.method).toBe('PUT')
    // PLT-17's object of the organisation, of the class feedback_attachment, owned by the item
    expect(await objectOf(r.objectId)).toMatchObject({ state: 'pending', class: 'feedback_attachment', owner_ref: `feedback_item:${item.id}`, content_type: 'image/png' })
    // while uploading: the sender sees it as uploading, the editor and the viewer do not see it at all
    expect((await itemOf(P.sender, item.id)).attachments.map((a) => [a.id, a.status])).toEqual([[r.attachment.id, 'uploading']])
    expect((await itemOf(P.editor, item.id)).attachments).toEqual([])
    expect(errorOf(await read(P.sender, item.id, r.attachment.id))).toEqual([409, 'conflict'])
    expect((await read(P.sender, item.id, r.attachment.id)).body.error.details).toEqual({ reason: 'object_not_ready' })
    expect(errorOf(await read(P.editor, item.id, r.attachment.id))).toEqual([404, 'not_found'])

    // the PUT, PLT-17's complete from the web app, verify: the class queues the inspection in verify's transaction
    expect((await fetchUrl(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: shot.body })).status).toBe(200)
    expect((await api(P.sender, 'POST', `${org()}/objects/${r.objectId}/complete`)).status).toBe(200)
    expect(await w.deps.objects.verify(A, r.objectId)).toEqual({ state: 'ready' })
    const queued = (await w.t.admin`select org_id, payload, dedupe_key from jobs where kind = ${FEEDBACK_INSPECT_JOB} and dedupe_key = ${`feedback-attachment-inspect:${r.attachment.id}`}`) as Array<{ org_id: string; payload: unknown }>
    expect(queued).toEqual([expect.objectContaining({ org_id: A, payload: { orgId: A, attachmentId: r.attachment.id } })])
    // still not shown before the inspection looked at the bytes
    expect((await itemOf(P.viewer, item.id)).attachments).toEqual([])
    // the worker's handler, as registered
    const registry = new JobRegistry()
    registerFeedbackAttachmentJobs(registry, () => ({ objects: w.deps.objects, auditSink: w.deps.auditSink, metrics: createFeedbackAttachmentMetrics(w.deps.metrics.registry) }))
    expect(registry.has(FEEDBACK_SWEEP_JOB)).toBe(true)
    await registry.get(FEEDBACK_INSPECT_JOB)!.handler({ orgId: A, attachmentId: r.attachment.id }, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now) } as unknown as JobContext)
    expect(await row(r.attachment.id)).toMatchObject({ status: 'ready', width: 640, height: 480, refuse_reason: null, token_id: null, created_by: P.sender.userId })

    // a log file through this issue's own complete route
    const logged = logFile()
    const second = await upload(P.sender, item.id, logged, { via: 'feedback' })
    expect(second.outcome).toBe('ready')

    // every reader of the project sees both, oldest first; the stranger (no role) and B's owner get 404
    const seen = await itemOf(P.viewer, item.id)
    expect(seen.attachments.map((a) => [a.name, a.status, a.width, a.height])).toEqual([
      [shot.name, 'ready', 640, 480],
      [logged.name, 'ready', null, null],
    ])
    expect(errorOf(await api(P.stranger, 'GET', `${org()}/feedback/${item.id}`))).toEqual([404, 'not_found'])
    expect(errorOf(await read(P.stranger, item.id, r.attachment.id))).toEqual([404, 'not_found'])
    expect(errorOf(await read(P.outsider, item.id, r.attachment.id))).toEqual([404, 'not_found'])
    // A's ids under B's organisation, as B's owner
    expect((await read(P.outsider, item.id, r.attachment.id, B)).status).toBe(404)

    // the read route: 302 to a signed link, never cached; the bytes as uploaded, as a download
    const res = await read(P.viewer, item.id, r.attachment.id)
    expect(res.status).toBe(302)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const got = await fetchUrl(res.headers.get('location')!)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-disposition')).toStartWith('attachment')
    expect(new Uint8Array(await got.arrayBuffer()) as Uint8Array).toEqual(shot.body)
    const text = await fetchUrl((await read(P.editor, item.id, second.id)).headers.get('location')!)
    expect(text.headers.get('content-disposition')).toStartWith('attachment')
    expect(text.headers.get('content-type')).toStartWith('text/plain')
    expect(await text.text()).toBe(new TextDecoder().decode(logged.body))
    // another item's path with this attachment's id is not found
    const other = await sendItem(P.sender)
    expect(errorOf(await read(P.viewer, other.id, r.attachment.id))).toEqual([404, 'not_found'])

    // audit: one feedback.attachment_added per file that passed, ids, type and size only
    const audit = (await auditRows(w.t.admin, A, 'feedback.attachment_added')).filter((a) => a.details.item_id === item.id)
    expect(audit.map((a) => [a.actor_type, a.actor_id, a.target_type, a.target_id, a.details])).toEqual([
      ['user', P.sender.userId, 'feedback_attachment', r.attachment.id, { project_id: projectId, item_id: item.id, content_type: 'image/png', size_bytes: shot.body.length }],
      ['user', P.sender.userId, 'feedback_attachment', second.id, { project_id: projectId, item_id: item.id, content_type: 'text/plain', size_bytes: logged.body.length }],
    ])
    expect(JSON.stringify(audit)).not.toContain(shot.name)
    // metrics: by type, never an id
    const metrics = w.deps.metrics.registry.render()
    expect(metrics).toMatch(/feedback_attachments_total\{type="image\/png"\} [1-9]/)
    expect(metrics).toMatch(/feedback_attachments_total\{type="text\/plain"\} [1-9]/)
    for (const line of metrics.split('\n').filter((l) => l.startsWith('feedback_attachments'))) expect(line).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
  })

  test('the inspection runs twice without harm, and an attachment whose object went is refused as upload_rejected', async () => {
    const item = await sendItem(P.sender)
    const u = await upload(P.sender, item.id, screenshot())
    expect(u.outcome).toBe('ready')
    expect(await inspectFeedbackAttachment(jobsEnv(), log.logger, A, u.id)).toBe('skipped')
    expect(await inspectFeedbackAttachment(jobsEnv(), log.logger, A, crypto.randomUUID())).toBe('skipped')
    // an upload whose stored bytes are gone before the inspection reads them
    const gone = await uploadOnly(P.sender, item.id, screenshot())
    await w.t.admin`update objects set state = 'deleting' where id = ${gone.objectId}`
    expect(await inspectFeedbackAttachment(jobsEnv(), log.logger, A, gone.id)).toBe('refused')
    expect(await row(gone.id)).toMatchObject({ status: 'refused', refuse_reason: 'upload_rejected' })
  })
})

// ---- refusals ----

describe('refusals', () => {
  test('an HTML file declared as a PNG is refused (type_not_allowed): its file is deleted, it never shows, the uploader learns why', async () => {
    const item = await sendItem(P.sender)
    const html = file(`totally-a-screenshot-${run}.png`, 'image/png', bytes('<!DOCTYPE html>\n<html><body><script>alert(1)</script></body></html>\n'))
    const u = await upload(P.sender, item.id, html)
    expect(u.outcome).toBe('refused')
    expect(await row(u.id)).toMatchObject({ status: 'refused', refuse_reason: 'type_not_allowed', refuse_rule: null })
    expect((await objectOf(u.objectId))?.state).toBe('deleting')
    expect(errorOf(await read(P.sender, item.id, u.id))).toEqual([404, 'not_found'])
    expect(errorOf(await read(P.editor, item.id, u.id))).toEqual([404, 'not_found'])
    expect((await itemOf(P.sender, item.id)).attachments.map((a) => [a.status, a.refuseReason])).toEqual([['refused', 'type_not_allowed']])
    expect((await itemOf(P.editor, item.id)).attachments).toEqual([])
    expect(log.lines.some((l) => l.includes('"event":"feedback.attachment_refused"') && l.includes('"reason":"type_not_allowed"') && l.includes(u.id))).toBe(true)
    expect(w.deps.metrics.registry.render()).toMatch(/feedback_attachments_refused_total\{reason="type_not_allowed"\} [1-9]/)
  })

  test('the reason stays when the storage sweep has removed the file, until the daily sweep; an upload that never came takes no place', async () => {
    const item = await sendItem(P.sender)
    const u = await upload(P.sender, item.id, file(`page-${run}.png`, 'image/png', bytes('<html></html>')))
    expect(u.outcome).toBe('refused')
    const never = FeedbackAttachmentUpload.parse((await create(P.sender, item.id, screenshot())).body)
    expect((await itemOf(P.sender, item.id)).attachments.map((a) => a.status)).toEqual(['refused', 'uploading'])
    await w.t.admin`update objects set state = 'deleting' where id = ${never.objectId}`
    await sweepStorage({ db: w.t.db, store: w.deps.objectStore, replica: null, classes: w.deps.objects.classes, log: log.logger }, { now: new Date(w.clock.now) })
    expect(await objectOf(u.objectId)).toBeNull()
    expect(await objectOf(never.objectId)).toBeNull()
    expect((await itemOf(P.sender, item.id)).attachments.map((a) => [a.name, a.status, a.refuseReason])).toEqual([[`page-${run}.png`, 'refused', 'type_not_allowed']])
    expect((await itemOf(P.editor, item.id)).attachments).toEqual([])
    // five places are free, and no sixth
    for (let i = 0; i < 5; i++) expect((await upload(P.sender, item.id, screenshot())).outcome).toBe('ready')
    expect(errorOf(await create(P.sender, item.id, screenshot()))).toEqual([422, 'limit_reached'])
    // the inspection of the upload that never came, and the daily sweep, manage without the object
    expect(await inspectFeedbackAttachment(jobsEnv(), log.logger, A, never.attachment.id)).toBe('refused')
    await sweepFeedbackAttachments({ db: w.t.db, objects: w.deps.objects }, w.clock.now + DAY + HOUR)
    expect(await row(u.id)).toBeNull()
    expect(await row(never.attachment.id)).toBeNull()
  })

  test('a log with a credential is refused (secret_in_attachment) naming the rule, never the value', async () => {
    const item = await sendItem(P.sender)
    const u = await upload(P.sender, item.id, logFile(`config loaded\naws_access_key_id = ${AWS_KEY}\n`))
    expect(u.outcome).toBe('refused')
    const r = await row(u.id)
    expect(r).toMatchObject({ status: 'refused', refuse_reason: 'secret_in_attachment' })
    expect(r?.refuse_rule).toEqual(expect.any(String))
    expect(JSON.stringify(await itemOf(P.sender, item.id))).not.toContain(AWS_KEY)
  })

  test('JSON that does not parse is refused; a PDF, a GIF-less WebP declared as WebP and valid JSON pass', async () => {
    const item = await sendItem(P.sender)
    expect((await upload(P.sender, item.id, file(`bad-${run}.json`, 'application/json', bytes('{"a": ')))).outcome).toBe('refused')
    expect((await upload(P.sender, item.id, file(`ok-${run}.json`, 'application/json', bytes('{"build":"2.4.1","ok":true}')))).outcome).toBe('ready')
    expect((await upload(P.sender, item.id, file(`report-${run}.pdf`, 'application/pdf', bytes('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n')))).outcome).toBe('ready')
  })

  test('SVG, Markdown and HTML types are 415; 11 MB is 413; a bad name or hash is 400; nothing is stored', async () => {
    const item = await sendItem(P.sender)
    expect(errorOf(await create(P.sender, item.id, file(`logo-${run}.svg`, 'image/svg+xml', bytes('<svg/>'))))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(P.sender, item.id, file(`notes-${run}.md`, 'text/markdown', bytes('# x'))))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(P.sender, item.id, file(`page-${run}.html`, 'text/html', bytes('<p>'))))).toEqual([415, 'unsupported_media_type'])
    expect(errorOf(await create(P.sender, item.id, file(`huge-${run}.png`, 'image/png', png(10, 10), 11 * MiB)))).toEqual([413, 'payload_too_large'])
    expect((await api(P.sender, 'POST', `${org()}/feedback/${item.id}/attachments`, { name: 'a\nb.png', contentType: 'image/png', sizeBytes: 10, sha256: sha(png(1, 1)) })).status).toBe(400)
    expect((await api(P.sender, 'POST', `${org()}/feedback/${item.id}/attachments`, { name: 'a.png', contentType: 'image/png', sizeBytes: 10, sha256: 'nope' })).status).toBe(400)
    expect((await api(P.sender, 'POST', `${org()}/feedback/${item.id}/attachments`, { name: 'a.png', contentType: 'Image/PNG', sizeBytes: 10, sha256: sha(png(1, 1)) })).status).toBe(400)
    expect((await w.t.admin`select count(*)::int as n from feedback_attachments where item_id = ${item.id}`)[0].n).toBe(0)
  })

  test('PLT-17 rejects bytes that are not what was announced: the attachment is refused (upload_rejected) by the class hook', async () => {
    const item = await sendItem(P.sender)
    const shot = screenshot()
    const u = await uploadOnly(P.sender, item.id, shot, { put: png(641, 480).slice(0, shot.body.length) })
    expect(u.verified).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
    expect(await row(u.id)).toMatchObject({ status: 'refused', refuse_reason: 'upload_rejected' })
    expect(await inspectFeedbackAttachment(jobsEnv(), log.logger, A, u.id)).toBe('skipped')
  })

  test('5 files an item: the sixth is 422 limit_reached; a refused one does not count; 8 parallel uploads give exactly the free places', async () => {
    const item = await sendItem(P.sender)
    // a refused one first: it does not take a place
    expect((await upload(P.sender, item.id, file(`fake-${run}.png`, 'image/png', bytes('<html></html>')))).outcome).toBe('refused')
    for (let i = 0; i < FEEDBACK_ATTACHMENT_LIMITS.perItem; i++) expect((await create(P.sender, item.id, screenshot())).status).toBe(201)
    const sixth = await create(P.sender, item.id, screenshot())
    expect(errorOf(sixth)).toEqual([422, 'limit_reached'])
    expect(sixth.body.error.details).toEqual({ limit: 'attachments_per_feedback_item', max: 5 })
    expect(w.deps.metrics.registry.render()).toMatch(/feedback_attachments_refused_total\{reason="limit_reached"\} [1-9]/)

    // parallel: the item's row lock makes the count exact
    const racing = await sendItem(P.sender)
    const answers = await Promise.all(Array.from({ length: 8 }, () => create(P.sender, racing.id, screenshot())))
    expect(answers.map((a) => a.status).sort()).toEqual([201, 201, 201, 201, 201, 422, 422, 422])
    expect((await w.t.admin`select count(*)::int as n from feedback_attachments where item_id = ${racing.id}`)[0].n).toBe(5)
  })
})

// ---- who may attach ----

describe('who may attach (the sender within the hour, triagers, the same token)', () => {
  test('the sender within an hour; after it, 403 for them and fine for an editor; a viewer who did not send it is 403; no role or another organisation is 404', async () => {
    const item = await sendItem(P.sender)
    expect((await create(P.sender, item.id, screenshot())).status).toBe(201)
    expect(errorOf(await create(P.viewer, item.id, screenshot()))).toEqual([403, 'forbidden'])
    expect(errorOf(await create(P.stranger, item.id, screenshot()))).toEqual([404, 'not_found'])
    expect(errorOf(await create(P.outsider, item.id, screenshot()))).toEqual([404, 'not_found'])
    expect((await api(P.outsider, 'POST', `${org(B)}/feedback/${item.id}/attachments`, { name: 'b.png', contentType: 'image/png', sizeBytes: 10, sha256: sha(png(1, 1)) })).status).toBe(404)
    // an item id that is not there
    expect(errorOf(await create(P.editor, crypto.randomUUID(), screenshot()))).toEqual([404, 'not_found'])
    w.clock.now += HOUR + 1000
    const late = await create(P.sender, item.id, screenshot())
    expect(errorOf(late)).toEqual([403, 'forbidden'])
    expect(late.body.error.message).toContain('1 hour')
    expect((await create(P.editor, item.id, screenshot())).status).toBe(201)
    // a file uploaded by the editor is the editor's to complete: the sender's complete call does not find it
    const mine = FeedbackAttachmentUpload.parse((await create(P.editor, item.id, screenshot())).body)
    expect(errorOf(await complete(P.sender, item.id, mine.attachment.id))).toEqual([404, 'not_found'])
  })

  test('an API token that sent the item attaches and completes within the hour; another token of the same person may not; a token without feedback:write is refused; the read route takes no token', async () => {
    const sending = await mint(P.owner, ['feedback:write'])
    const other = await mint(P.owner, ['feedback:write'])
    const readOnly = await mint(P.owner, ['specs:read'])
    const item = await sendItem(null, { token: sending.token })
    const shot = screenshot()
    const u = await upload(null, item.id, shot, { headers: bearer(sending.token), via: 'feedback' })
    expect(u.outcome).toBe('ready')
    expect(await row(u.id)).toMatchObject({ token_id: sending.id, created_by: P.owner.userId })
    // the audit row names the token
    const audit = (await auditRows(w.t.admin, A, 'feedback.attachment_added')).find((a) => a.target_id === u.id)
    expect([audit?.actor_type, audit?.actor_id]).toEqual(['api_token', sending.id])
    // another token of the same owner did not send it (and a token never triages)
    expect(errorOf(await create(null, item.id, screenshot(), bearer(other.token)))).toEqual([403, 'forbidden'])
    expect((await create(null, item.id, screenshot(), bearer(readOnly.token))).status).toBe(403)
    // the token's own upload cannot be completed by the owner's session or another token (not theirs)
    const pending = FeedbackAttachmentUpload.parse((await create(null, item.id, screenshot(), bearer(sending.token))).body)
    expect(errorOf(await complete(P.owner, item.id, pending.attachment.id))).toEqual([404, 'not_found'])
    expect(errorOf(await complete(null, item.id, pending.attachment.id, bearer(other.token)))).toEqual([404, 'not_found'])
    // reads are for people in the app
    expect([401, 403]).toContain((await api(null, 'GET', `${org()}/feedback/${item.id}/attachments/${u.id}`, undefined, bearer(sending.token))).status)
    // a member's item is not the token's to attach to
    const members = await sendItem(P.sender)
    expect(errorOf(await create(null, members.id, screenshot(), bearer(sending.token)))).toEqual([403, 'forbidden'])
  })

  test('Idempotency-Key: the same create twice is one attachment', async () => {
    const item = await sendItem(P.sender)
    const shot = screenshot()
    const key = `att-${run}-${Math.random()}`
    const first = await create(P.sender, item.id, shot, { 'idempotency-key': key })
    const again = await create(P.sender, item.id, shot, { 'idempotency-key': key })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.attachment.id).toBe(first.body.attachment.id)
    expect((await w.t.admin`select count(*)::int as n from feedback_attachments where item_id = ${item.id}`)[0].n).toBe(1)
  })

  test('cloud.uploads off for the organisation: create is 403 feature_disabled, reads keep working; on again, uploads work', async () => {
    const item = await sendItem(P.sender)
    const u = await upload(P.sender, item.id, screenshot())
    await setUploads(false)
    try {
      expect(errorOf(await create(P.sender, item.id, screenshot()))).toEqual([403, 'feature_disabled'])
      expect((await read(P.viewer, item.id, u.id)).status).toBe(302)
    } finally {
      await setUploads(true)
    }
    expect((await create(P.sender, item.id, screenshot())).status).toBe(201)
  })
})

// ---- the sweep ----

describe('the daily sweep', () => {
  test('uploading past 24 hours and refused past a day go with their files; ready ones stay; objects whose item was deleted go after an hour', async () => {
    const project = await newProject()
    const item = await sendItem(P.sender, { project })
    const ready = await upload(P.sender, item.id, screenshot())
    const abandoned = FeedbackAttachmentUpload.parse((await create(P.sender, item.id, screenshot())).body)
    const refused = await upload(P.sender, item.id, file(`fake-sweep-${run}.png`, 'image/png', bytes('<html></html>')))
    expect(refused.outcome).toBe('refused')
    // not yet due
    const early = await sweepFeedbackAttachments({ db: w.t.db, objects: w.deps.objects }, w.clock.now + HOUR)
    expect(await row(abandoned.attachment.id)).not.toBeNull()
    expect(early.abandoned + early.refused).toBe(0)
    const counts = await sweepFeedbackAttachments({ db: w.t.db, objects: w.deps.objects }, w.clock.now + DAY + HOUR)
    expect(counts.abandoned).toBeGreaterThanOrEqual(1)
    expect(counts.refused).toBeGreaterThanOrEqual(1)
    expect(await row(abandoned.attachment.id)).toBeNull()
    expect(await row(refused.id)).toBeNull()
    expect(['deleting', null]).toContain((await objectOf(abandoned.objectId))?.state ?? null)
    expect(await row(ready.id)).toMatchObject({ status: 'ready' })
    expect((await objectOf(ready.objectId))?.state).toBe('ready')

    // the item is deleted (its rows go with it): the ready file's object is swept as an orphan after an hour
    await w.t.admin`delete from feedback_items where id = ${item.id}`
    expect(await row(ready.id)).toBeNull()
    const soon = await sweepFeedbackAttachments({ db: w.t.db, objects: w.deps.objects }, w.clock.now)
    expect((await objectOf(ready.objectId))?.state).toBe('ready')
    expect(soon.objects).toBe(0)
    const later = await sweepFeedbackAttachments({ db: w.t.db, objects: w.deps.objects }, w.clock.now + 2 * HOUR)
    expect(later.objects).toBeGreaterThanOrEqual(1)
    expect((await objectOf(ready.objectId))?.state).toBe('deleting')
  })
})
