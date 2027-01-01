/**
 * WEB-14's file transfers against PostgreSQL, with the `fs` object storage driver (its signed URLs answered by the
 * development route) and PLT-07's fake runner provider, whose runner the test plays through PLT-15's internal routes
 * with a real session token (register, then the routes of the runner):
 *
 * - an upload from the create route to the workspace: the browser's signed PUT, `complete`, storage.verify making the
 *   transfer `stored`, the runner's content GET (Content-Length, X-Content-Sha256, the same bytes), `claimed` (the
 *   object deleted, the audit row with the person as the actor), and the same claim again;
 * - every refusal of the create route (401, 403 viewer, 404 for an admin who is not on the workspace and for another
 *   organisation, 403 CSRF and Origin, 413, 409 stopped workspace, 429 in flight and per workspace, the kill switch),
 *   and Idempotency-Key (one row; another body 409);
 * - a byte changed in the stored object before `complete`: storage.verify rejects it and the import never starts;
 * - downloads: the runner's create (a member of any role; anyone else 403; over 2 GiB 413), its streamed PUT (longer
 *   than declared 413 and nothing kept, shorter 400 and the object deleted, twice 409), the requester's download link
 *   and another person's 404;
 * - a runner credential of another workspace or organisation gets 404 from every internal route of a transfer;
 * - file_transfers.sweep (expired, 30 days, deleted workspaces);
 * - the memory bound: a real platform-api process (the fs driver, the same database) stays under its baseline plus
 *   64 MB while 4 imports and 4 exports of 90 MB stream through it at once.
 *
 * No file name reaches a log line, a metric or an audit row. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CreateFileTransferResponse, FileTransferSummary, OBJECT_PART_BYTES, WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { RunnerTransferCompleteResponse, RunnerTransferCreateResponse, TRANSFER_PART_BYTES } from '@nexgile/platform-client/internal'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { registerFileTransferJobs, TRANSFER_SWEEP_JOB } from '../src/modules/file-transfers/jobs.ts'
import { sweepTransfers, TRANSFER_ROW_RETENTION_MS } from '../src/modules/file-transfers/store.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { OBJECT_CLASSES } from '../src/modules/storage/classes.ts'
import { sweepStorage } from '../src/modules/storage/lifecycle.ts'
import { createFsStore, type DevObjectStore } from '../src/modules/storage/local-stores.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { withOnly } from './helpers/own-role.ts'
import { spawnOnDb } from './helpers/platform-db.ts'
import { acceptLegalDocuments, authHeaders } from './helpers/sign-in.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const MiB = 1024 * 1024
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const bytes = (n: number, seed = 1) => {
  const out = new Uint8Array(n)
  let x = seed
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x & 0xff
  }
  return out
}
/** A file name no log line, metric or audit row may carry. */
const SECRET_NAME = 'quarterly-salaries-do-not-leak.csv'

let w: OrgsWorld
let ctx: TwoOrgContext
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let cfg: PlatformConfig
let store: DevObjectStore
let dir: string
let metrics: ReturnType<typeof createHttpMetrics>
let captured: ReturnType<typeof createCapturingLogger>
let n = 0
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
const extraApps: WorldApp[] = []

function newApp(over: Parameters<OrgsWorld['app']>[0] = {}): WorldApp {
  const a = w.app({ ...over, config: { runners: cfg.runners, ...over.config }, deps: { runners, metrics, objectStore: store, ...over.deps } })
  extraApps.push(a)
  return a
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'ft')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  captured = createCapturingLogger({ env: 'test', version: 'test' })
  metrics = createHttpMetrics()
  fake = new FakeRunnerProvider({ registers: true })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, () => w.clock.now) },
  })
  dir = mkdtempSync(join(tmpdir(), 'nexgile-transfers-'))
  store = createFsStore(dir, { baseUrl: BASE, now: () => w.clock.now })
  app = newApp()
})

afterAll(async () => {
  fake?.close()
  if (w) {
    // No file name in any log line, metric or audit row of this file.
    const texts = [...captured.lines, ...w.lines, ...extraApps.flatMap((a) => a.lines), metrics.registry.render()]
    const audit = (await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>
    for (const r of audit) texts.push(r.t)
    const leaks = texts.filter((t) => t.includes(SECRET_NAME) || t.includes('/api/v1/dev/objects/'))
    await w.close()
    expect(leaks).toEqual([])
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

beforeEach(async () => {
  if (!w) return
  w.clock.now += 61_000
  // Each test starts with nobody's upload in flight (the limit of 4 counts a person's uploads in every workspace).
  await w.t.admin`update file_transfers set state = 'failed', finished_at = ${new Date(w.clock.now)} where direction = 'upload' and state in ('awaiting_upload', 'stored')`
})

// ---- helpers ----

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(25_000_000 + k)}, ${`ft-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(26_000_000 + k)}, ${`ft-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/ft-${k}/repo`}, ${`http://127.0.0.1:4110/ft-${k}/repo.git`}, ${now})`
  return [id]
}

async function settle(id: string, orgId: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') return
    w.clock.now += 1000
  }
}

/** A call on the internal listener with a runner token (`raw` keeps the response for streaming checks). */
async function rcRaw(method: 'GET' | 'POST' | 'PUT', route: string, token: string | null, init: { body?: Uint8Array | string; headers?: Record<string, string> } = {}): Promise<Response> {
  const headers: Record<string, string> = { ...init.headers }
  if (token !== null) headers.authorization = `Bearer ${token}`
  return app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers, ...(init.body !== undefined ? { body: init.body } : {}) })
}

async function rc(method: 'GET' | 'POST' | 'PUT', route: string, token: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await rcRaw(method, route, token, { ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } } : { headers }) })
  const text = await res.text()
  let parsed: any = {}
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = {}
  }
  return { status: res.status, body: parsed, text, headers: res.headers }
}

interface Running {
  id: string
  orgId: string
  session: string
}

/** A workspace of `orgId` owned by `owner`, its runner registered (a session token), `running`. */
async function runningWorkspace(orgId = A(), owner: Person = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner): Promise<Running> {
  const res = await newApp().call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `ft-${++n}`, repositoryIds: await repositories(orgId) })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  for (let i = 0; i < 10; i++) {
    await runners.reconciler!.reconcileOne(orgId, id)
    if (fake.activeRunnerOf(id)?.phase === 'running') break
    w.clock.now += 1000
  }
  await runners.reconciler!.reconcileOne(orgId, id)
  const reg = await rc('POST', 'register', fake.bootstrapTokenOf(id), { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  await settle(id, orgId)
  const [row] = (await w.t.admin`select state from workspaces where id = ${id}`) as Array<{ state: string }>
  expect(row?.state).toBe('running')
  return { id, orgId, session: reg.body.sessionToken as string }
}

async function grant(ws: Running, person: Person, role: 'editor' | 'viewer'): Promise<void> {
  await w.t.admin`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    values (${ws.id}, ${ws.orgId}, ${person.userId}, ${role}, ${null}, ${new Date(w.clock.now)})
    on conflict (workspace_id, user_id) do update set role = excluded.role`
}

const createPath = (ws: Pick<Running, 'id' | 'orgId'>, orgId = ws.orgId) => `/api/v1/orgs/${orgId}/workspaces/${ws.id}/file-transfers`

function createBody(body: Uint8Array, over: Record<string, unknown> = {}) {
  return { fileName: SECRET_NAME, contentType: 'text/csv', sizeBytes: body.byteLength, sha256: sha(body), ...over }
}

const create = (who: Person | null, ws: Pick<Running, 'id' | 'orgId'>, body: Record<string, unknown>, headers: Record<string, string> = {}, via: WorldApp = app) =>
  via.call(who, 'POST', createPath(ws), body, headers)

/** The browser's PUT to the signed URL (the development route of the app). */
const put = (upload: { url: string; headers: Record<string, string> }, body: Uint8Array) => app.fetch(upload.url, { method: 'PUT', headers: upload.headers, body })

async function transferRow(id: string): Promise<Record<string, any> | undefined> {
  const [r] = (await w.t.admin`select id, state, object_id, workspace_path, file_name, size_bytes::text as size_bytes, encode(sha256, 'hex') as sha256, finished_at, upload_object_id, upload_id from file_transfers where id = ${id}`) as Array<Record<string, any>>
  return r
}

async function objectRow(id: string): Promise<Record<string, any> | undefined> {
  const [r] = (await w.t.admin`select id, class, state, reject_reason, key, created_by, workspace_id, owner_ref from objects where id = ${id}`) as Array<Record<string, any>>
  return r
}

/** Every stored file under the fs driver's folder (temporary files too). */
function storedFiles(): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const name of existsSync(d) ? readdirSync(d) : []) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else out.push(p)
    }
  }
  walk(join(dir, 'exports'))
  return out
}

interface Uploaded {
  transferId: string
  objectId: string
  body: Uint8Array
}

/** An upload by `who` taken to `stored`: create, PUT, complete, storage.verify. */
async function storedUpload(who: Person, ws: Running, body = bytes(64 * 1024, ++n)): Promise<Uploaded> {
  const c = await create(who, ws, createBody(body))
  expect(c.status).toBe(201)
  const r = CreateFileTransferResponse.parse(c.body)
  expect((await put(r.upload, body)).status).toBe(200)
  expect((await app.call(who, 'POST', `/api/v1/orgs/${ws.orgId}/objects/${r.objectId}/complete`)).status).toBe(200)
  expect(await app.deps.objects.verify(ws.orgId, r.objectId)).toEqual({ state: 'ready' })
  return { transferId: r.transfer.id, objectId: r.objectId, body }
}

const getTransfer = (who: Person, ws: Pick<Running, 'id' | 'orgId'>, id: string) => app.call(who, 'GET', `${createPath(ws)}/${id}`)

async function auditRows(action: string, targetId: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select actor_type, actor_id, target_type, target_id, details, org_id from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at`) as Array<Record<string, any>>
}

const metric = (name: string) =>
  metrics.registry
    .render()
    .split('\n')
    .filter((l) => l.startsWith(name))

// ---- tests ----

let ws: Running
beforeAll(async () => {
  ws = await runningWorkspace()
  await grant(ws, ctx.members.A.editor, 'editor')
  await grant(ws, ctx.members.A.viewer, 'viewer')
})

describe('an upload from the browser into the workspace', () => {
  test('create, PUT, complete, verify: stored; the runner reads the bytes, claims them, and the object is deleted', async () => {
    const editor = ctx.members.A.editor
    // Larger than a part: the runner reads it in two pieces.
    const body = bytes(TRANSFER_PART_BYTES + 3 * MiB + 17, 7)
    const c = await create(editor, ws, createBody(body))
    expect(c.status).toBe(201)
    const r = CreateFileTransferResponse.parse(c.body)
    expect(r.transfer.state).toBe('awaiting_upload')
    expect(r.upload.method).toBe('PUT')
    expect(r.upload.headers).toEqual({ 'Content-Type': 'text/csv' })
    expect(Date.parse(r.upload.expiresAt) - w.clock.now).toBe(900_000)
    expect(await objectRow(r.objectId)).toMatchObject({ class: 'workspace_upload', state: 'pending', created_by: editor.userId, workspace_id: ws.id, owner_ref: `file_transfer:${r.transfer.id}` })
    expect((await objectRow(r.objectId))?.key).toStartWith(`orgs/${A()}/workspace_upload/`)
    expect(await transferRow(r.transfer.id)).toMatchObject({ state: 'awaiting_upload', object_id: r.objectId, file_name: SECRET_NAME, size_bytes: String(body.length), sha256: sha(body) })

    // The read answers the person who asked; the runner may not read it before it is stored.
    expect(FileTransferSummary.parse((await getTransfer(editor, ws, r.transfer.id)).body)).toMatchObject({ direction: 'upload', state: 'awaiting_upload', workspacePath: null })
    expect((await rc('GET', `file-transfers/${r.transfer.id}/content`, ws.session)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'transfer_not_ready' } })

    expect((await put(r.upload, body)).status).toBe(200)
    expect((await app.call(editor, 'POST', `/api/v1/orgs/${A()}/objects/${r.objectId}/complete`)).status).toBe(200)
    expect(await app.deps.objects.verify(A(), r.objectId)).toEqual({ state: 'ready' })
    expect((await transferRow(r.transfer.id))?.state).toBe('stored')
    expect((await getTransfer(editor, ws, r.transfer.id)).body.state).toBe('stored')

    const content = await rcRaw('GET', `file-transfers/${r.transfer.id}/content`, ws.session)
    expect(content.status).toBe(200)
    expect(content.headers.get('content-type')).toBe('application/octet-stream')
    expect(content.headers.get('x-content-sha256')).toBe(sha(body))
    expect(content.headers.get('x-transfer-size')).toBe(String(body.length))
    expect(decodeURIComponent(content.headers.get('x-transfer-name') ?? '')).toBe(SECRET_NAME)
    expect(content.headers.get('content-length')).toBe(String(TRANSFER_PART_BYTES))
    expect(content.headers.get('cache-control')).toBe('no-store')
    expect(content.headers.get('content-disposition')).toBeNull()
    const first = new Uint8Array(await content.arrayBuffer())
    expect(first.length).toBe(TRANSFER_PART_BYTES)
    const rest = await rcRaw('GET', `file-transfers/${r.transfer.id}/content?offset=${TRANSFER_PART_BYTES}`, ws.session)
    expect([rest.status, rest.headers.get('content-length')]).toEqual([200, String(body.length - TRANSFER_PART_BYTES)])
    const got = new Uint8Array(body.length)
    got.set(first)
    got.set(new Uint8Array(await rest.arrayBuffer()), TRANSFER_PART_BYTES)
    expect(sha(got)).toBe(sha(body))
    // Any offset inside the file works; past the end is 400.
    const middle = await rcRaw('GET', `file-transfers/${r.transfer.id}/content?offset=1000`, ws.session)
    expect(sha(new Uint8Array(await middle.arrayBuffer()))).toBe(sha(body.subarray(1000, 1000 + TRANSFER_PART_BYTES)))
    expect((await rc('GET', `file-transfers/${r.transfer.id}/content?offset=${body.length}`, ws.session)).body.error?.details?.reason).toBe('offset_out_of_range')
    expect((await rc('GET', `file-transfers/${r.transfer.id}/content?offset=-1`, ws.session)).status).toBe(400)

    const path = `/workspace/.nexgile/uploads/${crypto.randomUUID()}/${SECRET_NAME}`
    // Another hash than the declared one: 422, the transfer stays stored and its object kept.
    const wrong = await rc('POST', `file-transfers/${r.transfer.id}/claimed`, ws.session, { workspacePath: path, sha256: sha(bytes(5)) })
    expect([wrong.status, wrong.body.error?.code]).toEqual([422, 'checksum_mismatch'])
    expect((await transferRow(r.transfer.id))?.state).toBe('stored')

    const claimed = await rc('POST', `file-transfers/${r.transfer.id}/claimed`, ws.session, { workspacePath: path, sha256: sha(body) })
    expect([claimed.status, claimed.body]).toEqual([200, { id: r.transfer.id, state: 'claimed' }])
    expect(await transferRow(r.transfer.id)).toMatchObject({ state: 'claimed', workspace_path: path })
    expect((await transferRow(r.transfer.id))?.finished_at).not.toBeNull()
    expect((await objectRow(r.objectId))?.state).toBe('deleting')
    // The same claim again (a lost answer) answers the same; another path is refused.
    expect((await rc('POST', `file-transfers/${r.transfer.id}/claimed`, ws.session, { workspacePath: path, sha256: sha(body) })).status).toBe(200)
    expect((await rc('POST', `file-transfers/${r.transfer.id}/claimed`, ws.session, { workspacePath: `${path}.2`, sha256: sha(body) })).body.error?.details?.reason).toBe('transfer_claimed')
    // The content is no longer served once claimed.
    expect((await rc('GET', `file-transfers/${r.transfer.id}/content`, ws.session)).body.error?.details?.reason).toBe('transfer_claimed')

    // storage.delete removes the stored file and the row; the transfer keeps its state without an object.
    await app.deps.objects.purge(A(), r.objectId)
    expect(await objectRow(r.objectId)).toBeUndefined()
    expect(storedFiles().filter((f) => f.includes(r.objectId))).toEqual([])
    const after = FileTransferSummary.parse((await getTransfer(editor, ws, r.transfer.id)).body)
    expect(after).toEqual({ id: r.transfer.id, direction: 'upload', state: 'claimed', objectId: null, fileName: SECRET_NAME, sizeBytes: body.length, workspacePath: path })

    const audit = await auditRows('workspace.file_uploaded', ws.id)
    const mine = audit.filter((a) => a.details.transfer_id === r.transfer.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ actor_type: 'user', actor_id: editor.userId, target_type: 'workspace', org_id: A(), details: { transfer_id: r.transfer.id, size_bytes: body.length, sha256: sha(body) } })
    expect(metric('file_transfers_total{direction="upload",outcome="claimed"}')).not.toEqual([])
    expect(metric('file_transfer_bytes_total{direction="upload"}')).not.toEqual([])
    expect(app.logs().filter((e) => e.event === 'file_transfer_claimed').map((e) => e.transfer_id)).toContain(r.transfer.id)
  }, 30_000)

  test('the owner uploads too; another person reading the transfer gets 404', async () => {
    const up = await storedUpload(ctx.members.A.owner, ws)
    expect((await getTransfer(ctx.members.A.owner, ws, up.transferId)).status).toBe(200)
    for (const other of [ctx.members.A.editor, ctx.members.A.viewer, ctx.members.A.admin, ctx.members.B.owner]) {
      expect([other.email, (await getTransfer(other, ws, up.transferId)).status]).toEqual([other.email, 404])
    }
    // Another person's download link for the same object: 404 (the class's read rule is the creator).
    expect((await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/objects/${up.objectId}/download-url`)).status).toBe(404)
    expect((await app.call(ctx.members.A.owner, 'GET', `/api/v1/orgs/${A()}/objects/${up.objectId}/download-url`)).status).toBe(200)
  })
})

describe('the create route refuses', () => {
  const body = bytes(1024, 3)

  test('no session 401; a viewer 403; an admin who is not on the workspace 404; another organisation 404', async () => {
    expect((await create(null, ws, createBody(body))).status).toBe(401)
    const viewer = await create(ctx.members.A.viewer, ws, createBody(body))
    expect([viewer.status, viewer.body.error?.code]).toEqual([403, 'forbidden'])
    const denied = (await w.t.admin`select details from audit_events where action = 'authz.denied' and actor_id = ${ctx.members.A.viewer.userId} order by occurred_at desc limit 1`) as Array<{ details: any }>
    expect(denied[0]?.details).toMatchObject({ action: 'workspace.connect', reason: 'workspace_viewer' })
    expect(viewer.body.error?.message).toBe('Viewers cannot add files to this workspace.')
    // whoever works here and lost the rights in the organisation hears that, and not that they are a viewer; one of the two is enough
    const { editor } = ctx.members.A
    const without = await withOnly(w, A(), editor.userId, ['cowork.terminal'], () => create(editor, ws, createBody(body)))
    expect([without.status, without.body.error?.message]).toEqual([403, 'Your roles in the organisation have neither the right "Change files" nor "Start threads", and adding a file needs one of them.'])
    for (const right of ['cowork.files.change', 'cowork.threads.start']) expect((await withOnly(w, A(), editor.userId, [right], () => create(editor, ws, createBody(body)))).status).toBe(201)
    const admin = await create(ctx.members.A.admin, ws, createBody(body))
    expect([admin.status, admin.body.error?.code]).toEqual([404, 'not_found'])
    for (const other of [ctx.members.B.owner, ctx.members.B.admin]) {
      expect((await create(other, ws, createBody(body))).status).toBe(404)
      // B's organisation in the path with A's workspace: 404 too.
      expect((await app.call(other, 'POST', createPath(ws, B()), createBody(body))).status).toBe(404)
    }
    expect(JSON.stringify(admin.body)).not.toContain(ws.id)
  })

  test('a missing or wrong CSRF token 403 csrf_invalid; a foreign Origin 403', async () => {
    const editor = ctx.members.A.editor
    const send = (headers: Record<string, string>) =>
      app.fetch(`${BASE}${createPath(ws)}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: editor.cookie, ...headers }, body: JSON.stringify(createBody(body)) })
    const noToken = await send({ origin: new URL(BASE).origin })
    expect([noToken.status, ((await noToken.json()) as any).error.code]).toEqual([403, 'csrf_invalid'])
    const wrongToken = await send({ origin: new URL(BASE).origin, 'x-csrf-token': 'not-the-token' })
    expect([wrongToken.status, ((await wrongToken.json()) as any).error.code]).toEqual([403, 'csrf_invalid'])
    const foreign = await send({ origin: 'https://attacker.example', 'x-csrf-token': editor.csrfToken })
    expect(foreign.status).toBe(403)
  })

  test('over 1 GiB 413 with the limit; a bad body 400; a stopped workspace 409 workspace_not_running', async () => {
    const big = await create(ctx.members.A.editor, ws, createBody(body, { sizeBytes: WORKSPACE_UPLOAD_MAX_BYTES + 1 }))
    expect([big.status, big.body.error?.code, big.body.error?.details]).toEqual([413, 'payload_too_large', { maxBytes: WORKSPACE_UPLOAD_MAX_BYTES }])
    expect((await create(ctx.members.A.editor, ws, createBody(body, { sizeBytes: WORKSPACE_UPLOAD_MAX_BYTES })))).toMatchObject({ status: 201 })
    expect((await create(ctx.members.A.editor, ws, createBody(body, { contentType: 'text/csv; charset=utf-8' }))).status).toBe(400)
    expect((await create(ctx.members.A.editor, ws, createBody(body, { sha256: 'nope' }))).status).toBe(400)

    const stopped = await runningWorkspace()
    await grant(stopped, ctx.members.A.editor, 'editor')
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where id = ${stopped.id}`
    const refused = await create(ctx.members.A.editor, stopped, createBody(body))
    expect([refused.status, refused.body.error?.code, refused.body.error?.details]).toEqual([409, 'conflict', { reason: 'workspace_not_running', state: 'stopped' }])
    expect((await w.t.admin`select count(*)::int as n from file_transfers where workspace_id = ${stopped.id}`)[0].n).toBe(0)
  })

  test('the 5th upload in flight of one person: 429 too_many_in_flight with retryAfterSeconds; a claim frees a place', async () => {
    const own = await runningWorkspace()
    const owner = ctx.members.A.owner
    const ids: string[] = []
    for (let i = 0; i < 4; i++) {
      const c = await create(owner, own, createBody(bytes(10, i)))
      expect(c.status).toBe(201)
      ids.push(c.body.transfer.id)
    }
    const fifth = await create(owner, own, createBody(body))
    expect([fifth.status, fifth.body.error?.code, fifth.body.error?.details]).toEqual([429, 'rate_limited', { retryAfterSeconds: 30, reason: 'too_many_in_flight' }])
    expect(fifth.headers.get('retry-after')).toBe('30')
    // Another person of the same workspace still may.
    await grant(own, ctx.members.A.editor, 'editor')
    expect((await create(ctx.members.A.editor, own, createBody(body))).status).toBe(201)
    // One finished (claimed) frees a place; an hour later none counts any more.
    await w.t.admin`update file_transfers set state = 'claimed' where id = ${ids[0]!}`
    expect((await create(owner, own, createBody(body))).status).toBe(201)
    expect((await create(owner, own, createBody(body))).status).toBe(429)
    w.clock.now += 3_600_000 + 1000
    expect((await create(owner, own, createBody(body))).status).toBe(201)
  })

  test('the 61st upload of one workspace in an hour: 429 workspace_hourly', async () => {
    const busy = await runningWorkspace()
    const owner = ctx.members.A.owner
    const fresh = newApp()
    for (let i = 0; i < 60; i++) {
      const c = await create(owner, busy, createBody(bytes(8, i)), {}, fresh)
      expect([i, c.status]).toEqual([i, 201])
      // Finished at once, so the person's in-flight limit never decides.
      await w.t.admin`update file_transfers set state = 'failed' where id = ${c.body.transfer.id as string}`
    }
    const over = await create(owner, busy, createBody(body), {}, fresh)
    expect([over.status, over.body.error?.details?.reason]).toEqual([429, 'workspace_hourly'])
    expect(over.body.error.details.retryAfterSeconds).toBeGreaterThan(0)
    // The sliding window counts the 60 of this clock hour into the next one, and the 61st fits 1/60 of an hour into
    // it: up to 3,661 s right at the start of an hour (rounded up), 3645 in Cloud CI run 49439409732, 15 s past it
    expect(over.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(3600 + 61)
  })

  test('cloud.uploads off: 403 feature_disabled with the flag; the read and the runner routes keep working', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.uploads', { enabled: false }]])), logger: captured.logger })
    await flags.start()
    try {
      const off = newApp({ deps: { flags } })
      const up = await storedUpload(ctx.members.A.owner, ws)
      const refused = await create(ctx.members.A.editor, ws, createBody(body), {}, off)
      expect([refused.status, refused.body.error?.code, refused.body.error?.details]).toEqual([403, 'feature_disabled', { flag: 'cloud.uploads' }])
      expect((await off.call(ctx.members.A.owner, 'GET', `${createPath(ws)}/${up.transferId}`)).status).toBe(200)
    } finally {
      await flags.stop()
    }
  })
})

describe('the limit of one file (SHW-8)', () => {
  const body = bytes(10)
  const limitPath = () => `/api/v1/orgs/${A()}/settings/file-limit`
  const setLimit = (mb: number | null, was: number | null) => app.call(ctx.members.A.owner, 'PUT', limitPath(), { mb, was })

  test('an organisation that chose less: exactly its limit goes, one byte more is refused with the number; an upload that began before goes on', async () => {
    const editor = ctx.members.A.editor
    const before = await create(editor, ws, createBody(body, { sizeBytes: 11 * MiB }))
    expect(before.status).toBe(201)
    expect((await setLimit(10, null)).body).toEqual({ mb: 10, mostMb: 1024 })
    try {
      expect((await create(editor, ws, createBody(body, { sizeBytes: 10 * MiB }))).status).toBe(201)
      const over = await create(editor, ws, createBody(body, { sizeBytes: 10 * MiB + 1 }))
      expect([over.status, over.body.error?.code, over.body.error?.details]).toEqual([413, 'payload_too_large', { maxBytes: 10 * MiB }])
      const piece = bytes(OBJECT_PART_BYTES)
      expect((await putPart(editor, before.body.objectId, 1, piece)).status).toBe(200)
      // The other organisation keeps its own
      expect((await app.call(ctx.members.B.owner, 'GET', `/api/v1/orgs/${B()}/settings/file-limit`)).body).toEqual({ mb: null, mostMb: 1024 })
    } finally {
      expect((await setLimit(null, 10)).status).toBe(200)
    }
  })

  test('an installation that allows less: nobody gets more, whatever the organisation chose before', async () => {
    const small = newApp({ config: { fileTransfers: { uploadMaxMb: 5 } } })
    expect((await setLimit(700, null)).status).toBe(200)
    try {
      const over = await create(ctx.members.A.editor, ws, createBody(body, { sizeBytes: 5 * MiB + 1 }), {}, small)
      expect([over.status, over.body.error?.details]).toEqual([413, { maxBytes: 5 * MiB }])
      expect((await create(ctx.members.A.editor, ws, createBody(body, { sizeBytes: 5 * MiB }), {}, small)).status).toBe(201)
    } finally {
      expect((await setLimit(null, 700)).status).toBe(200)
    }
  })
})

/** One part of an upload, as the page sends it. */
async function putPart(who: Person, objectId: string, part: number, piece: Uint8Array) {
  const { origin } = new URL(BASE)
  const res = await app.fetch(`${origin}/api/v1/orgs/${A()}/objects/${objectId}/parts/${part}?sha256=${sha(piece)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(piece.byteLength), ...authHeaders(who, origin) },
    body: piece as Uint8Array<ArrayBuffer>,
  })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

const partsOf = async (who: Person, objectId: string) => app.call(who, 'GET', `/api/v1/orgs/${A()}/objects/${objectId}/parts`)
const file = bytes(2 * OBJECT_PART_BYTES + 5, 3)
const piece = (n: number) => file.slice((n - 1) * OBJECT_PART_BYTES, n * OBJECT_PART_BYTES)

describe('an upload in parts (SHW-8)', () => {
  const editor = () => ctx.members.A.editor

  test('a right that ends on the way: the next part, the question which are there, and complete are refused', async () => {
    const own = await runningWorkspace()
    await grant(own, editor(), 'editor')
    const { objectId } = (await create(editor(), own, createBody(file))).body
    expect((await putPart(editor(), objectId, 1, piece(1))).status).toBe(200)
    await grant(own, editor(), 'viewer')
    const refused = await putPart(editor(), objectId, 2, piece(2))
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'forbidden'])
    expect((await partsOf(editor(), objectId)).status).toBe(403)
    expect((await app.call(editor(), 'POST', `/api/v1/orgs/${A()}/objects/${objectId}/complete`)).status).toBe(403)
    await w.t.admin`delete from workspace_access where workspace_id = ${own.id} and user_id = ${editor().userId}`
    expect((await putPart(editor(), objectId, 2, piece(2))).status).toBe(404)
    // With the right again it goes on
    await grant(own, editor(), 'editor')
    expect((await partsOf(editor(), objectId)).body.here).toEqual([1])
    expect((await putPart(editor(), objectId, 2, piece(2))).status).toBe(200)
  }, 30_000)

  test('nobody else sends or reads a part of it', async () => {
    const { objectId } = (await create(editor(), ws, createBody(file))).body
    for (const who of [ctx.members.A.owner, ctx.members.A.viewer, ctx.members.B.owner]) {
      expect((await putPart(who, objectId, 1, piece(1))).status).toBe(404)
      expect((await partsOf(who, objectId)).status).toBe(404)
    }
  })

  test('cancelled, it takes no part any more', async () => {
    const { objectId, transfer } = (await create(editor(), ws, createBody(file))).body
    expect((await putPart(editor(), objectId, 1, piece(1))).status).toBe(200)
    expect((await app.call(editor(), 'POST', `${createPath(ws)}/${transfer.id}/cancel`)).status).toBe(200)
    expect((await putPart(editor(), objectId, 2, piece(2))).status).toBe(404)
  })
})

describe('Idempotency-Key', () => {
  test('two creates with one key and the same body: the same transfer and URL, one row; another size 409', async () => {
    const editor = ctx.members.A.editor
    const body = bytes(2048, 11)
    const key = crypto.randomUUID()
    const first = await create(editor, ws, createBody(body), { 'idempotency-key': key })
    const second = await create(editor, ws, createBody(body), { 'idempotency-key': key })
    expect([first.status, second.status]).toEqual([201, 201])
    expect(second.body).toEqual(first.body)
    expect(second.headers.get('idempotent-replayed')).toBe('true')
    expect((await w.t.admin`select count(*)::int as n from file_transfers where id = ${first.body.transfer.id as string}`)[0].n).toBe(1)
    expect((await w.t.admin`select count(*)::int as n from objects where owner_ref = ${`file_transfer:${first.body.transfer.id}`}`)[0].n).toBe(1)
    const other = await create(editor, ws, createBody(body, { sizeBytes: 2049 }), { 'idempotency-key': key })
    expect([other.status, other.body.error?.details?.reason]).toEqual([409, 'idempotency_key_reused'])
    // A new key is a new transfer.
    const third = await create(editor, ws, createBody(body), { 'idempotency-key': crypto.randomUUID() })
    expect(third.body.transfer.id).not.toBe(first.body.transfer.id)
  })
})

describe('a changed byte in storage', () => {
  test('storage.verify rejects the object; the transfer reads failed and the runner never gets the bytes', async () => {
    const editor = ctx.members.A.editor
    const body = bytes(256 * 1024, 21)
    const c = await create(editor, ws, createBody(body))
    const r = CreateFileTransferResponse.parse(c.body)
    expect((await put(r.upload, body)).status).toBe(200)
    // One byte changed in the stored file itself (the fs driver's file), as a tampered bucket would hold it.
    const key = (await objectRow(r.objectId))!.key as string
    const file = join(dir, 'exports', ...key.split('/'))
    const handle = await open(file, 'r+')
    await handle.write(new Uint8Array([body[1000]! ^ 0xff]), 0, 1, 1000)
    await handle.close()
    expect((await app.call(editor, 'POST', `/api/v1/orgs/${A()}/objects/${r.objectId}/complete`)).status).toBe(200)
    expect(await app.deps.objects.verify(A(), r.objectId)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
    // The rejection fails the transfer in the same transaction, so it no longer holds one of the person's places.
    const row = await transferRow(r.transfer.id)
    expect(row?.state).toBe('failed')
    expect(row?.finished_at).not.toBeNull()
    expect((await getTransfer(editor, ws, r.transfer.id)).body.state).toBe('failed')
    const refused = await rc('GET', `file-transfers/${r.transfer.id}/content`, ws.session)
    expect([refused.status, refused.body.error?.details?.reason]).toEqual([409, 'transfer_failed'])
    expect((await rc('POST', `file-transfers/${r.transfer.id}/claimed`, ws.session, { workspacePath: '/x', sha256: sha(body) })).status).toBe(409)
    expect(existsSync(file)).toBe(false)
  })

  test('a PUT longer or shorter than signed is refused and nothing is kept', async () => {
    const editor = ctx.members.A.editor
    const body = bytes(4096, 31)
    const r = CreateFileTransferResponse.parse((await create(editor, ws, createBody(body))).body)
    const before = storedFiles().length
    expect((await app.fetch(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: bytes(4097, 31) })).status).toBe(403)
    expect((await app.fetch(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: bytes(4095, 31) })).status).toBe(403)
    // A streamed body without Content-Length that runs past the signed size.
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes(4000, 1))
        c.enqueue(bytes(4000, 2))
        c.close()
      },
    })
    expect((await store.handleSigned(new Request(r.upload.url, { method: 'PUT', headers: r.upload.headers, body: stream, duplex: 'half' } as RequestInit))).status).toBe(403)
    expect(storedFiles().length).toBe(before)
    expect(storedFiles().filter((f) => f.includes('.tmp-'))).toEqual([])
  })
})

const cancel = (who: Person | null, ws: Pick<Running, 'id' | 'orgId'>, id: string, orgId = ws.orgId, via: WorldApp = app) =>
  via.call(who, 'POST', `${createPath(ws, orgId)}/${id}/cancel`)

describe('cancelling an upload', () => {
  test('before its PUT: failed, the object deleted, and the place in flight freed at once; cancelling again answers the same', async () => {
    const own = await runningWorkspace()
    const owner = ctx.members.A.owner
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push(CreateFileTransferResponse.parse((await create(owner, own, createBody(bytes(10, 100 + i)))).body).transfer.id)
    expect((await create(owner, own, createBody(bytes(10, 104)))).status).toBe(429)
    const objectId = (await transferRow(ids[0]!))!.object_id as string
    const before = metric('file_transfers_total{direction="upload",outcome="cancelled"}')
    const logsBefore = app.lines.length
    const c = await cancel(owner, own, ids[0]!)
    expect([c.status, c.body]).toEqual([200, { id: ids[0]!, state: 'failed' }])
    expect(await transferRow(ids[0]!)).toMatchObject({ state: 'failed', finished_at: new Date(w.clock.now) })
    expect((await objectRow(objectId))?.state).toBe('deleting')
    expect((await getTransfer(owner, own, ids[0]!)).body.state).toBe('failed')
    expect((await create(owner, own, createBody(bytes(10, 105)))).status).toBe(201)
    // Again: the same answer, nothing more happens.
    expect([(await cancel(owner, own, ids[0]!)).status, (await cancel(owner, own, ids[0]!)).body]).toEqual([200, { id: ids[0]!, state: 'failed' }])
    expect(metric('file_transfers_total{direction="upload",outcome="cancelled"}')).not.toEqual(before)
    const logged = app.lines.slice(logsBefore).join('\n')
    expect(logged).toContain('file_transfer_cancelled')
    expect(logged).not.toContain(SECRET_NAME)
  })

  test('while the runner imports it: its next piece and its claim are refused, the object is deleted', async () => {
    const owner = ctx.members.A.owner
    const up = await storedUpload(owner, ws, bytes(TRANSFER_PART_BYTES + 1024, 41))
    expect((await rcRaw('GET', `file-transfers/${up.transferId}/content?offset=0`, ws.session)).status).toBe(200)
    expect((await cancel(owner, ws, up.transferId)).body).toEqual({ id: up.transferId, state: 'failed' })
    const piece = await rc('GET', `file-transfers/${up.transferId}/content?offset=${TRANSFER_PART_BYTES}`, ws.session)
    expect([piece.status, piece.body.error?.details?.reason]).toEqual([409, 'transfer_failed'])
    const claim = await rc('POST', `file-transfers/${up.transferId}/claimed`, ws.session, { workspacePath: '/data/w/.nexgile/uploads/x/f.csv', sha256: sha(up.body) })
    expect([claim.status, claim.body.error?.details?.reason]).toEqual([409, 'transfer_failed'])
    expect((await objectRow(up.objectId))?.state).toBe('deleting')
    expect(await auditRows('workspace.file_uploaded', ws.id).then((rows) => rows.filter((r) => r.details?.transfer_id === up.transferId))).toEqual([])
  })

  test('a claimed upload stays claimed; a cancel and a claim at once: one wins, and the two agree', async () => {
    const owner = ctx.members.A.owner
    const claimed = await storedUpload(owner, ws)
    expect((await rc('POST', `file-transfers/${claimed.transferId}/claimed`, ws.session, { workspacePath: '/data/w/a.csv', sha256: sha(claimed.body) })).status).toBe(200)
    expect((await cancel(owner, ws, claimed.transferId)).body).toEqual({ id: claimed.transferId, state: 'claimed' })
    expect((await transferRow(claimed.transferId))?.state).toBe('claimed')
    for (let i = 0; i < 5; i++) {
      const up = await storedUpload(owner, ws)
      const [c, k] = await Promise.all([
        cancel(owner, ws, up.transferId),
        rc('POST', `file-transfers/${up.transferId}/claimed`, ws.session, { workspacePath: `/data/w/race-${i}.csv`, sha256: sha(up.body) }),
      ])
      const state = (await transferRow(up.transferId))?.state
      expect(c.status).toBe(200)
      if (k.status === 200) expect([c.body.state, state]).toEqual(['claimed', 'claimed'])
      else expect([k.status, c.body.state, state]).toEqual([409, 'failed', 'failed'])
    }
  })

  test("only the person who asked: another member, an admin and another organisation get 404; no session 401; a download 409; it works with cloud.uploads off", async () => {
    const owner = ctx.members.A.owner
    const up = CreateFileTransferResponse.parse((await create(owner, ws, createBody(bytes(10, 120)))).body)
    for (const [who, orgId] of [
      [ctx.members.A.editor, A()],
      [ctx.members.A.viewer, A()],
      [ctx.members.B.owner, A()],
      [ctx.members.B.owner, B()],
    ] as const) {
      const r = await cancel(who, ws, up.transfer.id, orgId)
      expect([r.status, r.text.includes(SECRET_NAME)]).toEqual([404, false])
    }
    expect((await cancel(null, ws, up.transfer.id)).status).toBe(401)
    expect((await transferRow(up.transfer.id))?.state).toBe('awaiting_upload')
    const d = await createDownload(ws.session, owner, 10)
    const refused = await cancel(owner, ws, d.id)
    expect([refused.status, refused.body.error?.details?.reason]).toEqual([409, 'transfer_not_cancellable'])
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.uploads', { enabled: false }]])), logger: captured.logger })
    await flags.start()
    try {
      expect((await cancel(owner, ws, up.transfer.id, A(), newApp({ deps: { flags } }))).body).toEqual({ id: up.transfer.id, state: 'failed' })
    } finally {
      await flags.stop()
    }
  })
})

const PART = TRANSFER_PART_BYTES
const octet = { 'content-type': 'application/octet-stream' }

/** A part of a download as the runner sends it: its bytes and their SHA-256. */
const sendPart = (session: string, id: string, n: number, part: Uint8Array, headers: Record<string, string> = {}) =>
  rcRaw('PUT', `file-transfers/${id}/parts/${n}`, session, { body: part, headers: { ...octet, 'x-content-sha256': sha(part), ...headers } })

const partOf = (body: Uint8Array, n: number) => body.subarray((n - 1) * PART, Math.min(n * PART, body.length))

const createDownload = async (session: string, requestedBy: Person, size: number, name = 'x.bin') => {
  const r = await rc('POST', 'file-transfers', session, { direction: 'download', fileName: name, sizeBytes: size, requestedBy: requestedBy.userId })
  expect(r.status).toBe(201)
  return RunnerTransferCreateResponse.parse(r.body)
}

describe('downloads', () => {
  test('the runner creates a download for a viewer and sends it in parts; the viewer downloads it; anyone else gets 404', async () => {
    const viewer = ctx.members.A.viewer
    const body = bytes(2 * PART + 5, 41)
    const key = crypto.randomUUID()
    const created = await rc('POST', 'file-transfers', ws.session, { direction: 'download', fileName: SECRET_NAME, sizeBytes: body.length, requestedBy: viewer.userId }, { 'idempotency-key': key })
    expect(created.status).toBe(201)
    const again = await rc('POST', 'file-transfers', ws.session, { direction: 'download', fileName: SECRET_NAME, sizeBytes: body.length, requestedBy: viewer.userId }, { 'idempotency-key': key })
    expect(again.body).toEqual(created.body)
    const { id, partBytes, partCount } = RunnerTransferCreateResponse.parse(created.body)
    expect([partBytes, partCount]).toEqual([PART, 3])
    const row = await transferRow(id)
    expect(row).toMatchObject({ state: 'awaiting_upload', object_id: null })
    expect(row?.upload_object_id).toBeString()
    expect(row?.upload_id).toBeString()

    // Any order; a part sent again replaces it.
    for (const n of [3, 1, 2, 2]) {
      const res = await sendPart(ws.session, id, n, partOf(body, n))
      expect([n, res.status, await res.json()]).toEqual([n, 200, { partNumber: n, sizeBytes: partOf(body, n).length }])
    }
    // Nothing is visible before complete.
    expect(await objectRow(row!.upload_object_id)).toBeUndefined()
    const done = await rc('POST', `file-transfers/${id}/complete`, ws.session, { sha256: sha(body) })
    expect(done.status).toBe(200)
    const { objectId } = RunnerTransferCompleteResponse.parse(done.body)
    expect(objectId).toBe(row!.upload_object_id)
    expect(await objectRow(objectId)).toMatchObject({ class: 'workspace_download', state: 'ready', created_by: viewer.userId, workspace_id: ws.id, owner_ref: `file_transfer:${id}` })
    expect(await transferRow(id)).toMatchObject({ state: 'stored', object_id: objectId, sha256: sha(body), upload_id: null, upload_object_id: null })
    expect((await getTransfer(viewer, ws, id)).body).toMatchObject({ direction: 'download', state: 'stored', objectId })
    expect(existsSync(join(dir, '.multipart', row!.upload_id))).toBe(false)

    const link = await app.call(viewer, 'GET', `/api/v1/orgs/${A()}/objects/${objectId}/download-url`)
    expect(link.status).toBe(200)
    const file = await app.fetch(link.body.url)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-disposition')).toStartWith('attachment;')
    expect(file.headers.get('content-length')).toBe(String(body.length))
    expect(sha(new Uint8Array(await file.arrayBuffer()))).toBe(sha(body))
    for (const other of [ctx.members.A.owner, ctx.members.A.editor, ctx.members.B.owner]) {
      expect([other.email, (await app.call(other, 'GET', `/api/v1/orgs/${A()}/objects/${objectId}/download-url`)).status]).toEqual([other.email, 404])
    }
    const audit = (await auditRows('workspace.file_downloaded', ws.id)).filter((a) => a.details.transfer_id === id)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actor_type: 'user', actor_id: viewer.userId, details: { transfer_id: id, size_bytes: body.length } })
    expect(metric('file_transfers_total{direction="download",outcome="stored"}')).not.toEqual([])

    // complete again (a lost answer) answers the same; a part after it, or another hash, is 409.
    expect((await rc('POST', `file-transfers/${id}/complete`, ws.session, { sha256: sha(body) })).body).toEqual(done.body)
    expect((await rc('POST', `file-transfers/${id}/complete`, ws.session, { sha256: sha(bytes(3)) })).body.error?.details?.reason).toBe('transfer_stored')
    const late = await sendPart(ws.session, id, 1, partOf(body, 1))
    expect([late.status, ((await late.json()) as { error: { details: { reason: string } } }).error.details.reason]).toEqual([409, 'transfer_stored'])
  }, 30_000)

  test('every part is checked on arrival: number, exact length, SHA-256, type; complete wants them all', async () => {
    const owner = ctx.members.A.owner
    const body = bytes(PART + 1000, 43)
    const { id } = await createDownload(ws.session, owner, body.length)
    const reason = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string; details?: { reason?: string } } }).error.details?.reason ?? null]

    expect(await reason(await sendPart(ws.session, id, 3, bytes(10)))).toEqual([400, 'part_out_of_range'])
    expect((await sendPart(ws.session, id, 0, bytes(10))).status).toBe(400)
    // Part 1 must be PART long, the last part exactly the rest.
    expect(await reason(await sendPart(ws.session, id, 1, partOf(body, 1).subarray(1)))).toEqual([400, 'part_size'])
    expect(await reason(await sendPart(ws.session, id, 2, bytes(1001)))).toEqual([400, 'part_size'])
    // Longer than a part at all: the binder cuts it off.
    expect((await sendPart(ws.session, id, 1, bytes(PART + 1))).status).toBe(413)
    // The part's own hash must come with it.
    expect(await reason(await sendPart(ws.session, id, 2, partOf(body, 2), { 'x-content-sha256': '' }))).toEqual([400, 'part_sha256_missing'])
    expect((await sendPart(ws.session, id, 2, partOf(body, 2), { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await transferRow(id))?.state).toBe('awaiting_upload')

    // complete without part 1: 409, nothing joined, and the part can still come.
    expect((await sendPart(ws.session, id, 2, partOf(body, 2))).status).toBe(200)
    const early = await rc('POST', `file-transfers/${id}/complete`, ws.session, { sha256: sha(body) })
    expect([early.status, early.body.error?.details]).toEqual([409, { reason: 'parts_missing', partCount: 2 }])
    expect((await transferRow(id))?.state).toBe('awaiting_upload')
    expect((await sendPart(ws.session, id, 1, partOf(body, 1))).status).toBe(200)
    expect((await rc('POST', `file-transfers/${id}/complete`, ws.session, { sha256: sha(body) })).status).toBe(200)
    expect(storedFiles().filter((f) => f.includes('.tmp-'))).toEqual([])
  }, 30_000)

  test('a part whose bytes are not the SHA-256 it names ends the download: 422, failed, its parts dropped', async () => {
    const body = bytes(PART + 10, 47)
    const { id } = await createDownload(ws.session, ctx.members.A.owner, body.length)
    expect((await sendPart(ws.session, id, 1, partOf(body, 1))).status).toBe(200)
    const uploadId = (await transferRow(id))?.upload_id as string
    expect(existsSync(join(dir, '.multipart', uploadId, '1'))).toBe(true)
    const tampered = await sendPart(ws.session, id, 2, partOf(body, 2), { 'x-content-sha256': sha(bytes(10)) })
    expect([tampered.status, ((await tampered.json()) as { error: { code: string } }).error.code]).toEqual([422, 'checksum_mismatch'])
    expect(await transferRow(id)).toMatchObject({ state: 'failed', upload_id: null })
    expect(existsSync(join(dir, '.multipart', uploadId))).toBe(false)
    expect((await sendPart(ws.session, id, 2, partOf(body, 2))).status).toBe(409)
    expect((await rc('POST', `file-transfers/${id}/complete`, ws.session, { sha256: sha(body) })).body.error?.details?.reason).toBe('transfer_failed')
    expect(app.logs().some((e) => e.event === 'file_transfer_failed' && e.transfer_id === id && e.reason === 'part_checksum_mismatch')).toBe(true)
  })

  test('an empty file is one empty part; two completes at once store it once', async () => {
    const owner = ctx.members.A.owner
    const empty = await createDownload(ws.session, owner, 0)
    expect(empty.partCount).toBe(1)
    expect((await sendPart(ws.session, empty.id, 1, new Uint8Array(0))).status).toBe(200)
    const both = await Promise.all([1, 2].map(() => rc('POST', `file-transfers/${empty.id}/complete`, ws.session, { sha256: sha(new Uint8Array(0)) })))
    const statuses = both.map((r) => r.status).sort()
    // One joins the parts; the other either finds it joined (200) or still joining (409 transfer_completing).
    expect(statuses[0]).toBe(200)
    expect([200, 409]).toContain(statuses[1]!)
    expect(await transferRow(empty.id)).toMatchObject({ state: 'stored', size_bytes: '0', sha256: sha(new Uint8Array(0)) })
    const objects = (await w.t.admin`select count(*)::int as n from objects where owner_ref = ${`file_transfer:${empty.id}`}`) as Array<{ n: number }>
    expect(objects[0]?.n).toBe(1)
  })

  test('a person not on the workspace 403; over 2 GiB 413; the parts of an upload transfer 404', async () => {
    const notMember = await rc('POST', 'file-transfers', ws.session, { direction: 'download', fileName: 'x', sizeBytes: 1, requestedBy: ctx.members.A.admin.userId })
    expect([notMember.status, notMember.body.error?.code]).toEqual([403, 'forbidden'])
    const outsider = await rc('POST', 'file-transfers', ws.session, { direction: 'download', fileName: 'x', sizeBytes: 1, requestedBy: ctx.members.B.owner.userId })
    expect(outsider.status).toBe(403)
    const huge = await rc('POST', 'file-transfers', ws.session, { direction: 'download', fileName: 'x', sizeBytes: WORKSPACE_DOWNLOAD_MAX_BYTES + 1, requestedBy: ctx.members.A.viewer.userId })
    expect([huge.status, huge.body.error?.details]).toEqual([413, { maxBytes: WORKSPACE_DOWNLOAD_MAX_BYTES }])
    const up = await storedUpload(ctx.members.A.owner, ws)
    expect((await sendPart(ws.session, up.transferId, 1, bytes(1))).status).toBe(404)
    expect((await rc('POST', `file-transfers/${up.transferId}/complete`, ws.session, { sha256: sha(bytes(1)) })).status).toBe(404)
    // And the content of a download is not a route of the runner.
    const down = await createDownload(ws.session, ctx.members.A.owner, 1)
    expect((await rc('GET', `file-transfers/${down.id}/content`, ws.session)).status).toBe(404)
  })
})

describe('runner credentials of another workspace', () => {
  test('a runner of another workspace of A, and one of B, get 404 from every route of a transfer; no token 401', async () => {
    const up = await storedUpload(ctx.members.A.owner, ws)
    const down = (await rc('POST', 'file-transfers', ws.session, { direction: 'download', fileName: 'x.bin', sizeBytes: 3, requestedBy: ctx.members.A.owner.userId })).body.id as string
    const sibling = await runningWorkspace()
    const foreign = await runningWorkspace(B())
    for (const other of [sibling, foreign]) {
      expect((await rc('GET', `file-transfers/${up.transferId}/content`, other.session)).status).toBe(404)
      expect((await rc('POST', `file-transfers/${up.transferId}/claimed`, other.session, { workspacePath: '/x', sha256: sha(up.body) })).status).toBe(404)
      expect((await sendPart(other.session, down, 1, bytes(3))).status).toBe(404)
      expect((await rc('POST', `file-transfers/${down}/complete`, other.session, { sha256: sha(bytes(3)) })).status).toBe(404)
      // A download for a person of the other workspace's list only: A's owner is not on B's workspace.
      if (other === foreign) {
        expect((await rc('POST', 'file-transfers', other.session, { direction: 'download', fileName: 'x', sizeBytes: 1, requestedBy: ctx.members.A.owner.userId })).status).toBe(403)
      }
    }
    expect((await transferRow(up.transferId))?.state).toBe('stored')
    for (const [method, route] of [['GET', `file-transfers/${up.transferId}/content`], ['POST', `file-transfers/${up.transferId}/claimed`], ['POST', 'file-transfers'], ['POST', `file-transfers/${down}/complete`]] as const) {
      expect([route, (await rc(method, route, null, method === 'GET' ? undefined : {})).status]).toEqual([route, 401])
    }
    const anonymousPut = await rcRaw('PUT', `file-transfers/${down}/parts/1`, null, { body: bytes(3), headers: octet })
    expect(anonymousPut.status).toBe(401)
    // The public listener has none of them.
    const pub = await app.request(`/internal/v1/runner/file-transfers/${up.transferId}/content`, { listener: 'public', headers: { authorization: `Bearer ${ws.session}` } })
    expect(pub.status).toBe(404)
  })
})

describe('the machine of a thread (MCH-2)', () => {
  test('brings and fetches files for the people of its workspace, and for nobody else', async () => {
    const { viewer, owner, admin } = ctx.members.A
    const machine = await runningWorkspace()
    await w.t.admin`update workspaces set kind = 'thread', thread_of = ${ws.id} where id = ${machine.id}`
    await w.t.admin`insert into thread_machines (workspace_id, org_id, parent_id, thread_id, created_at) values (${machine.id}, ${A()}, ${ws.id}, 'thr_1', ${new Date(w.clock.now)})`
    const body = bytes(700, 77)
    const created = await rc('POST', 'file-transfers', machine.session, { direction: 'download', fileName: SECRET_NAME, sizeBytes: body.length, requestedBy: viewer.userId })
    expect(created.status).toBe(201)
    const { id } = RunnerTransferCreateResponse.parse(created.body)
    expect((await sendPart(machine.session, id, 1, body)).status).toBe(200)
    expect((await rc('POST', `file-transfers/${id}/complete`, machine.session, { sha256: sha(body) })).status).toBe(200)
    // The page of the workspace finds it there
    const { body: seen } = await getTransfer(viewer, ws, id)
    const link = await app.call(viewer, 'GET', `/api/v1/orgs/${A()}/objects/${seen.objectId}/download-url`)
    expect(sha(new Uint8Array(await (await app.fetch(link.body.url)).arrayBuffer()))).toBe(sha(body))
    expect((await getTransfer(viewer, machine, id)).status).toBe(404)
    // Not on the list of the workspace
    expect((await rc('POST', 'file-transfers', machine.session, { direction: 'download', fileName: 'x', sizeBytes: 1, requestedBy: admin.userId })).status).toBe(403)

    const up = await storedUpload(owner, ws)
    const got = await rcRaw('GET', `file-transfers/${up.transferId}/content`, machine.session)
    expect([got.status, sha(new Uint8Array(await got.arrayBuffer()))]).toEqual([200, sha(up.body)])
    expect((await rc('POST', `file-transfers/${up.transferId}/claimed`, machine.session, { workspacePath: '/data/workspace/x', sha256: sha(up.body) })).status).toBe(200)
    expect((await auditRows('workspace.file_uploaded', ws.id)).some((a) => a.details.transfer_id === up.transferId)).toBe(true)
  })
})

describe('file_transfers.sweep', () => {
  test('unfinished transfers past their day expire; rows go after 30 days and with a deleted workspace', async () => {
    const sweepWs = await runningWorkspace()
    const up = await storedUpload(ctx.members.A.owner, sweepWs)
    const pending = CreateFileTransferResponse.parse((await create(ctx.members.A.owner, sweepWs, createBody(bytes(10)))).body)
    const done = await storedUpload(ctx.members.A.owner, sweepWs)
    await w.t.admin`update file_transfers set state = 'claimed' where id = ${done.transferId}`
    const sweep = (at: number) => w.t.db.system('file_transfers.sweep', (tx) => sweepTransfers(tx, new Date(at)))

    const early = await sweep(w.clock.now + 3_600_000)
    expect((await transferRow(up.transferId))?.state).toBe('stored')
    expect(early.expired).toBe(0)
    await sweep(w.clock.now + 86_400_000 + 1000)
    expect((await transferRow(up.transferId))?.state).toBe('expired')
    expect((await transferRow(pending.transfer.id))?.state).toBe('expired')
    expect((await transferRow(done.transferId))?.state).toBe('claimed')

    await sweep(w.clock.now + TRANSFER_ROW_RETENTION_MS + 86_400_000)
    expect(await transferRow(up.transferId)).toBeUndefined()
    expect(await transferRow(done.transferId)).toBeUndefined()

    // The job: a download left half-sent expires, and its parts are dropped from storage.
    const half = await createDownload(sweepWs.session, ctx.members.A.owner, PART + 10)
    expect((await sendPart(sweepWs.session, half.id, 1, bytes(PART, 3))).status).toBe(200)
    const uploadId = (await transferRow(half.id))?.upload_id as string
    expect(existsSync(join(dir, '.multipart', uploadId, '1'))).toBe(true)
    const registry = new JobRegistry()
    registerFileTransferJobs(registry, app.deps.objects)
    const jobLog = createCapturingLogger({ env: 'test', version: 'test' })
    const at = new Date(w.clock.now + 86_400_000 + 2000)
    await registry.get(TRANSFER_SWEEP_JOB)!.handler({}, { jobId: 'j', kind: TRANSFER_SWEEP_JOB, orgId: null, attempt: 1, maxAttempts: 3, log: jobLog.logger, signal: new AbortController().signal, db: w.t.db, queue: undefined as never, now: () => at })
    expect(await transferRow(half.id)).toMatchObject({ state: 'expired', upload_id: null })
    expect(existsSync(join(dir, '.multipart', uploadId))).toBe(false)
    expect(jobLog.entries().find((e) => e.event === 'file_transfers_sweep')).toMatchObject({ parts_dropped: 1 })

    const gone = await storedUpload(ctx.members.A.owner, sweepWs)
    await w.t.admin`update file_transfers set state = 'claimed' where id = ${gone.transferId}`
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = ${sweepWs.id}`
    await sweep(w.clock.now)
    expect(await transferRow(gone.transferId)).toBeUndefined()
  })
})

// ---- the memory bound, in a real platform-api process ----

/** VmRSS of a process, in bytes (Linux). */
function rssOf(pid: number): number {
  const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))
  return m ? Number(m[1]) * 1024 : 0
}

// After everything that needs the runner's session: it moves the clock by two days
describe('an upload in parts, a day long (SHW-8)', () => {
  const editor = () => ctx.members.A.editor

  test('goes on hours later where it was, also with more than an hour between two parts, and is whole; after a day it is over', async () => {
    const c = await create(editor(), ws, createBody(file))
    const { objectId, transfer } = c.body
    expect((await putPart(editor(), objectId, 2, piece(2))).status).toBe(200)
    const began = w.clock.now
    // The sweep of every few minutes, 23 hours after the page was closed
    w.clock.now += 23 * 3_600_000
    await sweepStorage({ db: w.t.db, store, classes: OBJECT_CLASSES, replica: null, auditSink: w.deps.auditSink }, { now: new Date(w.clock.now) })
    await w.t.db.system('file_transfers.sweep', (tx) => sweepTransfers(tx, new Date(w.clock.now)))
    expect((await partsOf(editor(), objectId)).body).toEqual({ partBytes: OBJECT_PART_BYTES, parts: 3, here: [2] })
    expect((await getTransfer(editor(), ws, transfer.id)).body.state).toBe('awaiting_upload')
    for (const n of [1, 3]) expect((await putPart(editor(), objectId, n, piece(n))).status).toBe(200)
    expect((await app.call(editor(), 'POST', `/api/v1/orgs/${A()}/objects/${objectId}/complete`)).status).toBe(200)
    expect(await app.deps.objects.verify(A(), objectId)).toEqual({ state: 'ready' })
    expect((await getTransfer(editor(), ws, transfer.id)).body.state).toBe('stored')

    const left = await create(editor(), ws, createBody(file))
    expect((await putPart(editor(), left.body.objectId, 1, piece(1))).status).toBe(200)
    w.clock.now += 24 * 3_600_000 + 1000
    await sweepStorage({ db: w.t.db, store, classes: OBJECT_CLASSES, replica: null, auditSink: w.deps.auditSink }, { now: new Date(w.clock.now) })
    expect((await partsOf(editor(), left.body.objectId)).status).toBe(404)
    expect(w.clock.now - began).toBeGreaterThan(24 * 3_600_000)
  }, 30_000)
})

describe('platform-api memory with 4 imports and 4 exports of 90 MB at once', () => {
  test.skipIf(process.platform !== 'linux')(
    'the process stays under its baseline plus 64 MB, and every byte arrives with its hash',
    async () => {
      const SIZE = 90 * MiB
      const work = mkdtempSync(join(tmpdir(), 'nexgile-transfers-mem-'))
      const objectsDir = join(work, 'objects')
      const source = join(work, 'source.bin')
      // 90 MB of pseudo-random bytes, written in 1 MiB pieces.
      const out = await open(source, 'w')
      const hash = createHash('sha256')
      for (let i = 0; i < 90; i++) {
        const chunk = bytes(MiB, i + 1)
        hash.update(chunk)
        await out.write(chunk)
      }
      await out.close()
      const sourceSha = hash.digest('hex')
      writeFileSync(join(work, '.keep'), '')

      const p = spawnOnDb(w.t.url, {
        OBJECT_STORAGE_DRIVER: 'fs',
        OBJECT_STORAGE_FS_DIR: objectsDir,
        PLATFORM_PUBLIC_URL: BASE,
        PLATFORM_ROLE: 'api',
      })
      const memWs = await runningWorkspace()
      await grant(memWs, ctx.members.A.editor, 'editor')
      try {
        const { publicPort, internalPort } = await p.waitForListening(30_000)
        const pub = `http://127.0.0.1:${publicPort}`
        const internal = `http://127.0.0.1:${internalPort}`
        const local = (url: string) => url.replace(new URL(BASE).origin, pub)
        const origin = new URL(BASE).origin
        // The fixture route runs a full collection first; the sampler reads the same figure from /proc.
        const memory = async () => ((await (await fetch(`${pub}/api/v1/test/memory`)).json()) as { rssBytes: number }).rssBytes
        const asPerson = (who: Person) => ({ cookie: who.cookie, origin, 'x-csrf-token': who.csrfToken })
        // The verify job runs in the test (the process has no worker role), over the same folder.
        const verifier = newApp({ deps: { objectStore: createFsStore(objectsDir, { baseUrl: BASE }) } })
        // OPS-14: the world's app lets everyone through; this process has main.ts's legal gate, so they accept first
        for (const who of [ctx.members.A.owner, ctx.members.A.editor]) await acceptLegalDocuments(pub, who.cookie, { headers: { origin } })

        // Four uploads (two people, two each), stored through the process.
        const uploads: Array<{ transferId: string; objectId: string; who: Person; put: { url: string; headers: Record<string, string> } }> = []
        for (const who of [ctx.members.A.owner, ctx.members.A.owner, ctx.members.A.editor, ctx.members.A.editor]) {
          const res = await fetch(`${pub}${createPath(memWs)}`, {
            method: 'POST',
            headers: { ...asPerson(who), 'content-type': 'application/json' },
            body: JSON.stringify({ fileName: 'big.bin', contentType: 'application/octet-stream', sizeBytes: SIZE, sha256: sourceSha }),
          })
          expect(res.status).toBe(201)
          const r = CreateFileTransferResponse.parse(await res.json())
          uploads.push({ transferId: r.transfer.id, objectId: r.objectId, who, put: { url: r.upload.url, headers: r.upload.headers } })
        }
        // The browsers' PUTs go to the storage service in production; here the fs driver's development route takes
        // them, before the measured window.
        const puts = await Promise.all(uploads.map((u) => fetch(local(u.put.url), { method: 'PUT', headers: u.put.headers, body: Bun.file(source) })))
        expect(puts.map((r) => r.status)).toEqual([200, 200, 200, 200])
        for (const u of uploads) {
          const done = await fetch(`${pub}/api/v1/orgs/${A()}/objects/${u.objectId}/complete`, { method: 'POST', headers: asPerson(u.who) })
          expect(done.status).toBe(200)
          expect(await verifier.deps.objects.verify(A(), u.objectId)).toEqual({ state: 'ready' })
        }

        const runner = { authorization: `Bearer ${memWs.session}` }
        const file = Bun.file(source)

        /** 4 imports (the runner reads piece by piece, as fast as it can) and 4 exports (part after part), at once. */
        const round = async () => {
          const downloads: Array<{ id: string; partCount: number }> = []
          for (let i = 0; i < 4; i++) {
            const res = await fetch(`${internal}/internal/v1/runner/file-transfers`, {
              method: 'POST',
              headers: { ...runner, 'content-type': 'application/json' },
              body: JSON.stringify({ direction: 'download', fileName: 'build.bin', sizeBytes: SIZE, requestedBy: ctx.members.A.owner.userId }),
            })
            expect(res.status).toBe(201)
            downloads.push(RunnerTransferCreateResponse.parse(await res.json()))
          }
          const imports = uploads.map(async (u) => {
            const h = createHash('sha256')
            let size = 0
            for (let offset = 0; ; ) {
              const res = await fetch(`${internal}/internal/v1/runner/file-transfers/${u.transferId}/content?offset=${offset}`, { headers: runner })
              expect(res.status).toBe(200)
              const total = Number(res.headers.get('x-transfer-size'))
              for await (const chunk of res.body as ReadableStream<Uint8Array>) {
                h.update(chunk)
                size += chunk.byteLength
              }
              offset = size
              if (offset >= total) break
            }
            return { size, sha: h.digest('hex') }
          })
          const exports = downloads.map(async (d) => {
            const whole = createHash('sha256')
            for (let n = 1; n <= d.partCount; n++) {
              const part = await file.slice((n - 1) * TRANSFER_PART_BYTES, Math.min(n * TRANSFER_PART_BYTES, SIZE)).bytes()
              whole.update(part)
              const res = await fetch(`${internal}/internal/v1/runner/file-transfers/${d.id}/parts/${n}`, {
                method: 'PUT',
                headers: { ...runner, 'content-type': 'application/octet-stream', 'x-content-sha256': sha(part) },
                body: part,
              })
              expect([n, res.status]).toEqual([n, 200])
            }
            const res = await fetch(`${internal}/internal/v1/runner/file-transfers/${d.id}/complete`, {
              method: 'POST',
              headers: { ...runner, 'content-type': 'application/json' },
              body: JSON.stringify({ sha256: whole.digest('hex') }),
            })
            return res.status
          })
          const [read, written] = await Promise.all([Promise.all(imports), Promise.all(exports)])
          expect(read).toEqual(Array.from({ length: 4 }, () => ({ size: SIZE, sha: sourceSha })))
          expect(written).toEqual([200, 200, 200, 200])
          return downloads
        }

        // A first round, unmeasured: it is when the allocator takes the pages it then keeps and reuses (an idle
        // process that has moved files before is the baseline that matters for a server that runs for weeks).
        const coldBaseline = await memory()
        let peak = 0
        let sampling = true
        const sampler = (async () => {
          while (sampling) {
            peak = Math.max(peak, rssOf(p.proc.pid))
            await Bun.sleep(20)
          }
        })()
        await round()
        const coldPeak = peak
        Bun.gc(true)
        await Bun.sleep(200)
        const baseline = Math.max(await memory(), rssOf(p.proc.pid))
        peak = 0
        const downloads = await round()
        sampling = false
        await sampler
        console.info(`[memory] first round: platform-api from ${(coldBaseline / MiB).toFixed(1)} MiB to a peak of ${(coldPeak / MiB).toFixed(1)} MiB (+${((coldPeak - coldBaseline) / MiB).toFixed(1)} MiB)`)
        for (const d of downloads) expect((await transferRow(d.id))?.sha256).toBe(sourceSha)
        // What the storage service holds is the file, byte for byte.
        for (const d of downloads) {
          const objectId = (await transferRow(d.id))?.object_id as string
          const stored = await verifier.deps.objects.read(A(), objectId)
          const h = createHash('sha256')
          for await (const chunk of stored as ReadableStream<Uint8Array>) h.update(chunk)
          expect(h.digest('hex')).toBe(sourceSha)
        }

        const growth = peak - baseline
        console.info(`[memory] platform-api baseline ${(baseline / MiB).toFixed(1)} MiB, peak ${(peak / MiB).toFixed(1)} MiB, growth ${(growth / MiB).toFixed(1)} MiB (8 × 90 MB)`)
        expect(growth).toBeLessThan(64 * MiB)
      } catch (err) {
        console.error(`[memory] platform-api output:\n${p.lines.slice(-40).join('\n')}`)
        throw err
      } finally {
        p.kill('SIGKILL')
        await p.exited
        rmSync(work, { recursive: true, force: true })
      }
    },
    240_000,
  )
})
