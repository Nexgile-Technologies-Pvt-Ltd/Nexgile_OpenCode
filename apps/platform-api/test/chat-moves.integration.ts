/**
 * Chats that move from a person's computer into a workspace (CLI-5) on PostgreSQL: the routes that the desktop app calls, the
 * job that asks a runner, and the internal route over which a runner reads the file. The runner itself is a stand-in here
 * (`createFakeRunnerCalls`); what the real one does with a file is in `apps/cloud-runner/src/__tests__/chat-moves.test.ts`.
 *
 * - The whole way: ask, begin, parts, finish, the job, the chat, and nothing of the file left in the storage.
 * - Who may: the owner and the editors of the workspace; a viewer 403; whoever is not on it, another organisation, and a colleague's move 404;
 *   the desktop app's sign-in, a person's API token with and without the scope, a service token.
 * - A line that breaks: only the missing parts are sent; a damaged, short, long or unknown part; everything asked twice, also at the same moment.
 * - The workspace: asleep, starting, too old, away, full, an answer that makes no sense; the job again after each of them; the right,
 *   the switch or the wish that goes away in the meantime.
 * - Stopping before, in and after the moment in which the workspace makes the chat. The sweep. The limits. The switch.
 *
 * Neither the file's bytes nor what the runner calls the chat reach a log line. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { CHAT_MOVE_LIMITS, ChatMoveAnswer, ChatMoveAskAnswer, type ChatMove } from '@nexgile/platform-client'
import { TRANSFER_PART_BYTES, TRANSFER_SIZE_HEADER } from '@nexgile/platform-client/internal'
import { CHAT_MOVE_MAX_BYTES } from '@nexgile/shared/chat-moves/types'
import { createAuditSink } from '../src/audit/sink.ts'
import { OWN_ROLES_FLAG } from '../src/authz/own-roles.ts'
import { testConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { CHAT_MOVES_SWEEP_JOB, registerChatMoveJobs, sweepChatMoves } from '../src/modules/chat-moves/jobs.ts'
import { CHAT_MOVES_FLAG, TAKE_ATTEMPTS, TAKE_JOB } from '../src/modules/chat-moves/service.ts'
import { MOVE_LIFETIME_MS } from '../src/modules/chat-moves/store.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { createRunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'
import { guestRows } from './helpers/guests.ts'

setDefaultTimeout(60_000)

const PART = CHAT_MOVE_LIMITS.partBytes
const HOUR = 3_600_000
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
/** In every file of this test: no log line and no row may hold it. */
const CONTENT = `the-chat-says-${randomBytes(6).toString('hex')}`
const file = (size: number) => {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i += 4096) bytes.set(new TextEncoder().encode(`${CONTENT}-${i}`).subarray(0, size - i), i)
  return bytes
}

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let runner: FakeRunnerCalls
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const registry = new JobRegistry()
const { rows, ...source } = staticFlagSource()
let flags: FlagService

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cli5')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`cli5-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  flags = new FlagService({ env: 'test', source, logger: w.deps.logger })
  rows.set(CHAT_MOVES_FLAG, { enabled: true, percent: 100 })
  await flags.start()
  runner = createFakeRunnerCalls()
  app = w.app({ deps: { flags, objectStore: w.deps.objectStore, runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
  registerChatMoveJobs(registry, () => ({ ...app.deps, logger: log.logger }))
}, 120_000)

afterAll(async () => {
  const lines = [...log.lines, ...w.lines, ...app.lines].join('\n')
  expect(lines).toContain('chat_moved')
  expect(lines).not.toContain(CONTENT)
  expect(JSON.stringify(await w.t.admin`select * from chat_moves`)).not.toContain(CONTENT)
  await w.close()
}, 60_000)

/** What the workspace does with the next chat. */
let take: (moveId: string) => unknown
beforeEach(async () => {
  rows.set(CHAT_MOVES_FLAG, { enabled: true, percent: 100 })
  await flags.refresh()
  // Each test begins with nobody's chat under way and nobody's hour used up
  w.clock.now += 2 * HOUR
  await w.t.admin`update chat_moves set state = 'dropped', failure = null, finished_at = now() where state in ('uploading', 'taking', 'failed')`
  await w.t.admin`delete from jobs where kind = ${TAKE_JOB}`
  runner.calls.length = 0
  runner.onCall('chatMoves:prepare', (args) => ({ has: (args[0] as { folders: unknown[] }).folders.map(() => []), known: (args[0] as { folders: unknown[] }).folders.map(() => true), sources: ['github'] }))
  take = (moveId) => ({ state: 'taken', chatId: `chat-${moveId.slice(-6)}`, branchRenamed: false, differs: 0 })
  runner.onCall('chatMoves:take', (args) => take((args[0] as { moveId: string }).moveId))
  runner.onCall('chatMoves:drop', () => ({ chatId: null }))
})

let n = 0
async function workspace(state = 'running'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, deleted_at)
    values (${id}, ${A}, ${`cli5-${++n}`}, ${P.owner.userId}, 'interactive', ${state === 'running' ? 'running' : 'stopped'}, ${state}, ${at}, 'fake', ${at}, ${null})`
  for (const [who, role] of [['owner', 'owner'], ['editor', 'editor'], ['viewer', 'viewer']] as const) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${P[who].userId}, ${role}, ${P.owner.userId}, ${at})`
  }
  return id
}

const path = (ws: string, rest = '', org = A) => `/api/v1/orgs/${org}/workspaces/${ws}/chat-moves${rest}`
const ask = (who: Person | null, ws: string, folders: unknown[] = [], org = A, via = app) => via.call(who, 'POST', path(ws, '/ask', org), { folders })
const begin = (who: Person | null, ws: string, id: string, sizeBytes: number, org = A, via = app) => via.call(who, 'POST', path(ws, '', org), { id, sizeBytes })
const finish = (who: Person | null, ws: string, id: string, org = A) => app.call(who, 'POST', path(ws, `/${id}/finish`, org))
const get = (who: Person | null, ws: string, id: string, org = A) => app.call(who, 'GET', path(ws, `/${id}`, org))
const drop = (who: Person | null, ws: string, id: string, org = A) => app.call(who, 'DELETE', path(ws, `/${id}`, org))
async function part(who: Person, ws: string, id: string, number: number, bytes: Uint8Array, more: { sha256?: string; org?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  const res = await app.fetch(`${BASE}${path(ws, `/${id}/parts/${number}`, more.org ?? A)}?sha256=${more.sha256 ?? sha(bytes)}`, {
    method: 'PUT', body: bytes as Uint8Array<ArrayBuffer>,
    headers: { ...authHeaders(who, new URL(BASE).origin), 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength), ...more.headers },
  })
  const text = await res.text()
  return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
}
const moveOf = (a: Answer): ChatMove => ChatMoveAnswer.parse(a.body).move
const reasonOf = (a: Answer) => a.body.error?.details?.reason

/** Everything but the workspace's turn. */
async function sent(who: Person, ws: string, bytes = file(1000)): Promise<string> {
  const id = Bun.randomUUIDv7()
  expect((await begin(who, ws, id, bytes.length)).status).toBe(200)
  for (let i = 0; i * PART < bytes.length; i++) expect((await part(who, ws, id, i + 1, bytes.subarray(i * PART, (i + 1) * PART))).status).toBe(200)
  const done = await finish(who, ws, id)
  expect([done.status, moveOf(done).state]).toEqual([200, 'taking'])
  return id
}

interface Queued { id: string; payload: { orgId: string; moveId: string }; max_attempts: number }
const queued = async (id: string) => (await w.t.admin`select id, payload, max_attempts from jobs where kind = ${TAKE_JOB} and payload ->> 'moveId' = ${id} order by created_at`) as Queued[]
/** The job of a move as a worker runs it, for the `attempt`th time. */
async function work(id: string, attempt = 1): Promise<void> {
  const job = (await queued(id)).at(-1)!
  const ctx = { id: job.id, kind: TAKE_JOB, attempt, maxAttempts: job.max_attempts, signal: new AbortController().signal, log: log.logger } as unknown as JobContext
  await registry.get(TAKE_JOB)!.handler(job.payload as never, ctx)
}
const row = async (id: string) => ((await w.t.admin`select * from chat_moves where id = ${id}`) as Array<Record<string, any>>)[0]
const objectOf = async (moveId: string) => ((await w.t.admin`select id, state from objects where owner_ref = ${`chat_move:${moveId}`}`) as Array<{ id: string; state: string }>)[0]
const audits = async (id: string) => ((await w.t.admin`select action, outcome, actor_type, actor_id, details from audit_events where target_id = ${id} and action like 'chat_move.%' order by occurred_at, id`) as Array<{ action: string; outcome: string; actor_type: string; actor_id: string; details: Record<string, unknown> }>)

describe('a chat goes into a workspace', () => {
  test('ask, begin, three parts, finish: the workspace makes the chat, and nothing of the file stays', async () => {
    const ws = await workspace()
    const bytes = file(2 * PART + 12_345)
    const asked = await ask(P.editor, ws, [{ name: 'shop', remotes: [{ name: 'origin', url: 'https://github.com/acme/shop.git' }], commits: ['a'.repeat(40)] }])
    expect([asked.status, ChatMoveAskAnswer.parse(asked.body)]).toEqual([200, { state: 'ready', has: [[]], known: [true], sources: ['github'] }])
    expect(runner.calls[0]).toMatchObject({ service: 'chat-moves', actingFor: { userId: P.editor.userId }, wake: true, target: { orgId: A, workspaceId: ws } })

    const id = Bun.randomUUIDv7()
    const begun = moveOf(await begin(P.editor, ws, id, bytes.length))
    expect(begun).toMatchObject({ id, state: 'uploading', parts: 3, partBytes: PART, arrived: [], chatId: null, failure: null })
    // In any order
    for (const number of [3, 1, 2]) expect((await part(P.editor, ws, id, number, bytes.subarray((number - 1) * PART, number * PART))).body).toEqual({ part: number, sizeBytes: number === 3 ? 12_345 : PART })
    expect(moveOf(await get(P.editor, ws, id)).arrived).toEqual([1, 2, 3])
    expect(moveOf(await finish(P.editor, ws, id)).state).toBe('taking')
    const object = (await objectOf(id))!
    expect(Buffer.from(await new Response(await app.deps.objects.read(A, object.id)).arrayBuffer()).equals(Buffer.from(bytes))).toBe(true)

    await work(id)
    const calls = runner.calls.slice(1)
    expect(calls.map((x) => x.channel)).toEqual(['chatMoves:prepare', 'chatMoves:take'])
    // The workspace gets the time to clone its repositories first
    expect(calls[0]).toMatchObject({ startingMs: 600_000, args: [{ folders: [] }], actingFor: { userId: P.editor.userId } })
    expect(calls[1]).toMatchObject({ args: [{ moveId: id, sizeBytes: bytes.length }], actingFor: { userId: P.editor.userId } })
    expect(moveOf(await get(P.editor, ws, id))).toMatchObject({ state: 'taken', chatId: `chat-${id.slice(-6)}`, branchRenamed: false, differs: 0, failure: null })
    expect((await objectOf(id))!.state).toBe('deleting')
    const told = await audits(id)
    expect(told.map((x) => [x.action, x.outcome, x.actor_id])).toEqual([['chat_move.begun', 'success', P.editor.userId], ['chat_move.taken', 'success', P.editor.userId]])
    expect(told[1]!.details).toEqual({ workspace_id: ws, size_bytes: bytes.length, chat_id: `chat-${id.slice(-6)}` })
    // The job once more, as after a worker that died: nothing happens
    await work(id, 2)
    expect(runner.calls).toHaveLength(3)
  })

  test('what the workspace says of the chat goes on: another branch name, files that differ', async () => {
    const ws = await workspace()
    take = () => ({ state: 'taken', chatId: 'renamed', branchRenamed: true, differs: 2 })
    const id = await sent(P.owner, ws)
    await work(id)
    expect(moveOf(await get(P.owner, ws, id))).toMatchObject({ state: 'taken', branchRenamed: true, differs: 2 })
  })

  test('the limits of the file are the ones that the desktop app packs by', () => {
    expect(CHAT_MOVE_LIMITS.bytes).toBe(CHAT_MOVE_MAX_BYTES)
  })
})

describe('where a chat can go', () => {
  const targets = (who: Person | null, remotes: string[], org = A, headers: Record<string, string> = {}) => app.call(who, 'POST', `/api/v1/orgs/${org}/chat-moves/targets`, { remotes }, headers)

  test('the workspaces of the person, those with the repository first; a repository that is connected; whether a new one can be made', async () => {
    const [installation, at] = [Bun.randomUUIDv7(), new Date(w.clock.now)]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${A}, 'github', '25375', 'cli5-shop', 'organization', 'selected', ${at}, ${at})`
    const repository = async (id: string, fullName: string, external: string, more: { url?: string; removed?: boolean } = {}) => {
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
        values (${id}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, 'https://github.com/x', ${more.url ?? `https://github.com/${fullName}.git`}, ${at}, ${more.removed ? at : null})`
    }
    const [shop, namesake, gone] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await repository(shop, 'cli5-shop/Shop-Demo', '26401')
    await repository(namesake, 'another/shop-demo', '26402')
    await repository(gone, 'cli5-shop/old', '26403', { removed: true })
    const [plain, holds, newer, left] = [await workspace(), await workspace('stopped'), await workspace(), await workspace()]
    await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${holds}, ${A}, ${shop}, 0), (${newer}, ${A}, ${namesake}, 0)`
    await w.t.admin`update workspaces set last_active_at = ${at} where id = ${newer}`
    await w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleting' where id = ${left}`

    // As it stands in the folder of a person who cloned over SSH
    const found = await targets(P.editor, ['git@github.com:cli5-shop/shop-demo.git', 'https://gitlab.acme.test/x/y.git'])
    expect(found.status).toBe(200)
    expect(found.body.repository).toEqual({ id: shop, fullName: 'cli5-shop/Shop-Demo' })
    expect(found.body.mayCreate).toBe(true)
    const ids = found.body.workspaces.map((x: { id: string }) => x.id) as string[]
    expect(ids.slice(0, 2)).toEqual([holds, newer])
    expect(ids).toContain(plain)
    expect(ids).not.toContain(left)
    expect(found.body.workspaces[0]).toEqual({ id: holds, name: expect.any(String), state: 'stopped', hasRepository: true })
    expect(found.body.workspaces.filter((x: { hasRepository: boolean }) => x.hasRepository)).toHaveLength(1)

    for (const remotes of [[], ['/home/ana/shop-demo'], ['https://github.com/cli5-shop/unknown.git'], ['https://github.com/cli5-shop/old.git']]) expect((await targets(P.editor, remotes)).body.repository).toBeNull()
    // A workspace that they only look at is none, and one that is not theirs neither
    expect((await targets(P.viewer, ['https://github.com/cli5-shop/shop-demo'])).body).toEqual({ workspaces: [], repository: null, mayCreate: false })
    expect((await targets(P.stranger, ['https://github.com/cli5-shop/shop-demo'])).body).toMatchObject({ workspaces: [], repository: { id: shop }, mayCreate: true })
  })

  test('nobody 401, another organisation 404, a body that is none 400, no new workspace while that is switched off, all of it off with the switch', async () => {
    expect((await targets(null, [])).status).toBe(401)
    expect((await targets(P.outsider, [])).status).toBe(404)
    for (const body of [{}, { remotes: 'x' }, { remotes: [''] }, { remotes: Array(51).fill('x') }, { remotes: [], more: 1 }]) expect((await app.call(P.editor, 'POST', `/api/v1/orgs/${A}/chat-moves/targets`, body)).status).toBe(400)
    const desktop = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['workspaces:connect'], resources: ['/api', '/gateway'], resource: '/api', now: new Date(w.clock.now) })
    expect((await targets(null, [], A, { authorization: `Bearer ${desktop.accessToken}` })).status).toBe(200)
    rows.set('cloud.workspace.create', { enabled: false })
    await flags.refresh()
    expect((await targets(P.editor, [])).body.mayCreate).toBe(false)
    rows.delete('cloud.workspace.create')
    rows.set(CHAT_MOVES_FLAG, { enabled: false })
    await flags.refresh()
    const off = await targets(P.editor, [])
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  })
})

describe('who may', () => {
  const everything = async (who: Person | null, ws: string, id: string, org = A) => [
    await ask(who, ws, [], org), await begin(who, ws, Bun.randomUUIDv7(), 1000, org), ...(who ? [await part(who, ws, id, 1, file(1000), { org })] : []),
    await finish(who, ws, id, org), await get(who, ws, id, org), await drop(who, ws, id, org),
  ].map((a) => a.status)

  test('a viewer 403; whoever is not on the workspace, an administrator too, and another organisation 404; nobody 401', async () => {
    const ws = await workspace()
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, 1000)
    expect(await everything(P.viewer, ws, id)).toEqual([403, 403, 403, 403, 403, 403])
    expect(await everything(P.admin, ws, id)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await everything(P.stranger, ws, id)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await everything(P.outsider, ws, id)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await everything(P.outsider, ws, id, c.orgB.id)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await everything(null, ws, id)).toEqual([401, 401, 401, 401, 401])
    expect(moveOf(await get(P.editor, ws, id))).toMatchObject({ state: 'uploading', arrived: [] })
    expect(runner.calls).toHaveLength(0)
  })

  test('whoever works in one workspace gets nothing of another one, and a guest of a project gets no workspace at all', async () => {
    const [theirs, other] = [await workspace(), await workspace()]
    const seenBy = (who: Person) => app.call(who, 'POST', `/api/v1/orgs/${A}/chat-moves/targets`, { remotes: [] })
    await w.t.admin`delete from workspace_access where workspace_id = ${other} and user_id = ${P.editor.userId}`
    const id = Bun.randomUUIDv7()
    await begin(P.owner, other, id, 1000)
    expect(await everything(P.editor, other, id)).toEqual([404, 404, 404, 404, 404, 404])
    expect((await seenBy(P.editor)).body.workspaces.map((x: { id: string }) => x.id)).not.toContain(other)
    expect(await everything(P.editor, theirs, id)).toEqual([200, 200, 404, 404, 404, 404])

    const email = `cli5-guest-${Date.now().toString(36)}@guests.test`
    const guest = await w.signIn(email)
    const projectId = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${projectId}, ${A}, 'CLIG', 'Guests', 'private', ${P.owner.userId})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${projectId}, ${A}, ${P.owner.userId}, 'owner')`
    })
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email, role: 'editor', now: w.clock.now })
    expect(await everything(guest, other, id)).toEqual([404, 404, 404, 404, 404, 404])
    expect((await seenBy(guest)).status).toBe(404)
  })

  test('a body that is not what the route takes: refused with the name of the field, and nothing is begun', async () => {
    const ws = await workspace()
    const send = async (rest: string, body: string | Uint8Array<ArrayBuffer>, type = 'application/json') => {
      const res = await app.fetch(`${BASE}${path(ws, rest)}`, { method: 'POST', body, headers: { ...authHeaders(P.editor, new URL(BASE).origin), 'content-type': type } })
      return { status: res.status, text: await res.text() }
    }
    const id = Bun.randomUUIDv7()
    const bad: Array<[rest: string, body: unknown, field: string]> = [
      ['', {}, 'sizeBytes'], ['', { id }, 'sizeBytes'], ['', { sizeBytes: 5 }, 'id'], ['', { id, sizeBytes: '5' }, 'sizeBytes'], ['', { id, sizeBytes: 5, workspace: ws }, 'workspace'],
      ['/ask', {}, 'folders'], ['/ask', { folders: 'x' }, 'folders'], ['/ask', { folders: [], more: 1 }, 'more'],
    ]
    for (const [rest, body, field] of bad) {
      const said = await send(rest, JSON.stringify(body))
      expect([rest, body, said.status]).toEqual([rest, body, 400])
      expect(said.text).toContain(field)
    }
    for (const rest of ['', '/ask']) {
      expect((await send(rest, '')).status).toBe(400)
      expect((await send(rest, '{"id":')).status).toBe(400)
      expect((await send(rest, new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]))).status).toBe(400)
      expect([400, 415]).toContain((await send(rest, 'id=1', 'application/x-www-form-urlencoded')).status)
      expect([400, 413]).toContain((await send(rest, JSON.stringify({ id, sizeBytes: 5, folders: 'x'.repeat(12 * 1024 * 1024) }))).status)
    }
    expect((await get(P.editor, ws, id)).status).toBe(404)
  })

  test('an own role: whoever may start threads and change files there brings chats in, with one of the two rights nobody does', async () => {
    const ws = await workspace()
    const home = 'https://github.com/cli5-shop/shop-demo'
    await w.t.admin`update workspace_access set role = 'editor' where workspace_id = ${ws} and user_id = ${P.viewer.userId}`
    const roleId = Bun.randomUUIDv7()
    const may = async (rights: string[]) => {
      await w.t.admin`delete from org_roles where org_id = ${A}`
      await w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A}, ${roleId}, 'Brings chats', ${rights}, ${rights})`
      await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A}, gen_random_uuid(), ${roleId}, ${P.viewer.userId})`
      const seen = (await app.call(P.viewer, 'POST', `/api/v1/orgs/${A}/chat-moves/targets`, { remotes: [home] })).body.workspaces.some((x: { id: string }) => x.id === ws)
      const id = Bun.randomUUIDv7()
      const begun = await begin(P.viewer, ws, id, 1000)
      if (begun.status === 200) await drop(P.viewer, ws, id)
      return [seen, begun.status, (await ask(P.viewer, ws)).status]
    }
    try {
      rows.set(OWN_ROLES_FLAG, { enabled: true, percent: 100 })
      await flags.refresh()
      expect(await may(['cowork.threads.start', 'cowork.files.change'])).toEqual([true, 200, 200])
      expect(await may(['cowork.threads.start'])).toEqual([false, 403, 403])
      expect(await may(['cowork.files.change'])).toEqual([false, 403, 403])
      expect(await may(['cowork.approve', 'cowork.merge'])).toEqual([false, 403, 403])
      rows.delete(OWN_ROLES_FLAG)
      await flags.refresh()
      expect(await may(['cowork.threads.start', 'cowork.files.change'])).toEqual([false, 403, 403])
    } finally {
      rows.delete(OWN_ROLES_FLAG)
      await flags.refresh()
      await w.t.admin`delete from org_roles where org_id = ${A}`
    }
  })

  test('a move is there only for the person who began it, and only at its workspace', async () => {
    const [ws, other] = [await workspace(), await workspace()]
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, 1000)
    for (const answer of [await get(P.owner, ws, id), await finish(P.owner, ws, id), await drop(P.owner, ws, id), await part(P.owner, ws, id, 1, file(1000)), await get(P.editor, other, id), await drop(P.editor, other, id)]) expect(answer.status).toBe(404)
    // Its number is not free either, and that says nothing about whose it is
    for (const answer of [await begin(P.owner, ws, id, 1000), await begin(P.editor, other, id, 1000), await begin(P.editor, ws, id, 1001)]) expect([answer.status, reasonOf(answer)]).toEqual([409, 'other_move'])
    // The same number in another organisation is another move
    expect((await row(id))!.org_id).toBe(A)
  })

  test("the desktop app's sign-in and a person's token may, a token without the scope and a service token may not", async () => {
    const ws = await workspace()
    const at = new Date(w.clock.now)
    const as = async (token: string, id = Bun.randomUUIDv7()) => app.call(null, 'POST', path(ws), { id, sizeBytes: 10 }, { authorization: `Bearer ${token}` })
    const desktop = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['workspaces:connect'], resources: ['/api', '/gateway'], resource: '/api', now: at })
    const id = Bun.randomUUIDv7()
    const first = await as(desktop.accessToken, id)
    expect([first.status, first.body.error]).toEqual([200, undefined])
    expect((await row(id))!.created_by).toBe(P.editor.userId)
    const reads = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['skills:read'], resources: ['/api'], now: at })
    expect((await as(reads.accessToken)).status).toBe(403)

    const send = async (scopes: string[], service?: 'editor') => {
      const token = await mintToken(w, A, P.editor, scopes, service ? { service } : {})
      return { token, answer: await callWith(app, token, 'POST', path(ws), { id: Bun.randomUUIDv7(), sizeBytes: 10 }) }
    }
    const good = await send(['workspaces:write'])
    expect(good.answer.status).toBe(200)
    expect((await audits(moveOf(good.answer).id))[0]).toMatchObject({ actor_type: 'api_token', actor_id: good.token.id })
    expect((await send(['workspaces:read'])).answer.status).toBe(403)
    const robot = (await send(['workspaces:write'], 'editor')).answer
    expect([robot.status, reasonOf(robot)]).toEqual([403, 'person_needed'])
  })

  test('a workspace that is deleted is not there', async () => {
    const ws = await workspace()
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, 1000)
    await w.t.admin`update workspaces set desired_state = 'deleted' where id = ${ws}`
    expect(await everything(P.editor, ws, id)).toEqual([404, 404, 404, 404, 404, 404])
  })
})

describe('the way there', () => {
  test('cut off in the middle: the same number answers what arrived, and the rest completes it', async () => {
    const ws = await workspace()
    const bytes = file(2 * PART + 7)
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, bytes.length)
    await part(P.editor, ws, id, 2, bytes.subarray(PART, 2 * PART))
    const early = await finish(P.editor, ws, id)
    expect([early.status, reasonOf(early), early.body.error.details.missing]).toEqual([409, 'parts_missing', [1, 3]])
    // The app starts again
    expect(moveOf(await begin(P.editor, ws, id, bytes.length))).toMatchObject({ state: 'uploading', arrived: [2] })
    // A part that arrived is sent once more, which changes nothing
    for (const number of [1, 2, 3]) expect((await part(P.editor, ws, id, number, bytes.subarray((number - 1) * PART, number * PART))).status).toBe(200)
    expect(moveOf(await get(P.editor, ws, id)).arrived).toEqual([1, 2, 3])
    expect(moveOf(await finish(P.editor, ws, id)).state).toBe('taking')
    expect(await audits(id)).toHaveLength(1)
  })

  test('a part that is damaged, too short, too long or not one of the move is refused and does not count', async () => {
    const ws = await workspace()
    const bytes = file(PART + 100)
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, bytes.length)
    const damaged = await part(P.editor, ws, id, 2, file(100), { sha256: 'b'.repeat(64) })
    expect([damaged.status, damaged.body.error.code]).toEqual([422, 'checksum_mismatch'])
    for (const wrong of [await part(P.editor, ws, id, 2, file(99)), await part(P.editor, ws, id, 2, file(101)), await part(P.editor, ws, id, 1, file(100))]) expect([wrong.status, reasonOf(wrong)]).toEqual([400, 'part_size'])
    const none = await part(P.editor, ws, id, 3, file(100))
    expect([none.status, reasonOf(none)]).toEqual([400, 'part_number'])
    expect((await part(P.editor, ws, id, 0, file(100))).status).toBe(400)
    expect((await part(P.editor, ws, id, 2, file(100), { sha256: 'no hash' })).status).toBe(400)
    expect(moveOf(await get(P.editor, ws, id)).arrived).toEqual([])
  })

  test('all of it twice at the same moment is one move, one job and one chat', async () => {
    const ws = await workspace()
    const bytes = file(PART + 5)
    const id = Bun.randomUUIDv7()
    const begun = await Promise.all([1, 2, 3].map(() => begin(P.editor, ws, id, bytes.length)))
    expect(begun.map((a) => a.status)).toEqual([200, 200, 200])
    await Promise.all([1, 2, 1, 2].map((number) => part(P.editor, ws, id, number, bytes.subarray((number - 1) * PART, number * PART))))
    expect(moveOf(await get(P.editor, ws, id)).arrived).toEqual([1, 2])
    const done = await Promise.all([1, 2, 3].map(() => finish(P.editor, ws, id)))
    expect(done.map((a) => [a.status, a.body.move?.state])).toEqual([[200, 'taking'], [200, 'taking'], [200, 'taking']])
    expect(await queued(id)).toHaveLength(1)
    await work(id)
    expect(moveOf(await finish(P.editor, ws, id)).state).toBe('taken')
    expect(await queued(id)).toHaveLength(1)
    expect((await audits(id)).map((x) => x.action)).toEqual(['chat_move.begun', 'chat_move.taken'])
  })

  test('finished twice, and both joined the parts before one of them was written down: both hear the same, and the file is there', async () => {
    const ws = await workspace()
    const bytes = file(700)
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, bytes.length)
    await part(P.editor, ws, id, 1, bytes)
    const store = w.deps.objectStore
    const join = store.completeMultipart
    let bothJoined = () => {}
    const joined = new Promise<void>((resolve) => { bothJoined = resolve })
    let first: ReturnType<typeof join> | undefined
    let calls = 0
    store.completeMultipart = async (...args) => {
      const answer = await (first ??= join.apply(store, args))
      if (++calls === 2) bothJoined()
      await joined
      return answer
    }
    try {
      const done = await Promise.all([finish(P.editor, ws, id), finish(P.editor, ws, id)])
      expect(done.map((a) => [a.status, a.body.move?.state])).toEqual([[200, 'taking'], [200, 'taking']])
    } finally {
      store.completeMultipart = join
    }
    expect(await queued(id)).toHaveLength(1)
    const { object_id } = (await row(id))!
    expect(new Uint8Array(await new Response(await app.deps.objects.read(A, object_id)).arrayBuffer())).toEqual(new Uint8Array(bytes))
    await work(id)
    expect(moveOf(await get(P.editor, ws, id)).state).toBe('taken')
  })

  test('finished twice, and the parts are joined while nobody wrote it down yet: the second call waits for the first', async () => {
    const ws = await workspace()
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, 700)
    await part(P.editor, ws, id, 1, file(700))
    const store = w.deps.objectStore
    const join = store.completeMultipart
    let isJoined = () => {}
    const joined = new Promise<void>((resolve) => { isJoined = resolve })
    store.completeMultipart = async (...args) => {
      const answer = await join.apply(store, args)
      isJoined()
      await Bun.sleep(500)
      return answer
    }
    try {
      const first = finish(P.editor, ws, id)
      await joined
      const second = await finish(P.editor, ws, id)
      expect([second.status, second.body.move?.state]).toEqual([200, 'taking'])
      expect((await first).body.move?.state).toBe('taking')
    } finally {
      store.completeMultipart = join
    }
    expect(await queued(id)).toHaveLength(1)
  })

  test('what was sent is gone from the storage: start again', async () => {
    const ws = await workspace()
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, 1000)
    const at = (await row(id))!
    await app.deps.objects.abortServerUpload({ orgId: A, class: 'chat_move', objectId: at.upload_object_id, uploadId: at.upload_id })
    const late = await part(P.editor, ws, id, 1, file(1000))
    expect([late.status, reasonOf(late)]).toEqual([409, 'upload_gone'])
  })

  test('too large, empty, and numbers that are none are refused before anything is stored', async () => {
    const ws = await workspace()
    for (const size of [0, -1, 1.5, CHAT_MOVE_LIMITS.bytes + 1]) expect((await begin(P.editor, ws, Bun.randomUUIDv7(), size)).status).toBe(400)
    expect((await begin(P.editor, ws, 'not-a-number', 10)).status).toBe(400)
    const big = moveOf(await begin(P.editor, ws, Bun.randomUUIDv7(), CHAT_MOVE_LIMITS.bytes))
    expect(big.parts).toBe(100)
  })
})

describe('the workspace', () => {
  const fails = (reason: ConstructorParameters<typeof RunnerCallError>[0], detail?: string) => () => {
    throw new RunnerCallError(reason, 'no', detail)
  }

  test('asked while it wakes up: "starting", and later its answer', async () => {
    const ws = await workspace('stopped')
    for (const [reason, detail] of [['timeout'], ['disconnected'], ['workspace_unavailable', 'timeout']] as const) {
      runner.onCall('chatMoves:prepare', fails(reason, detail))
      expect((await ask(P.editor, ws)).body).toEqual({ state: 'starting' })
    }
    runner.onCall('chatMoves:prepare', () => ({ has: [], known: [], sources: [] }))
    expect((await ask(P.editor, ws)).body.state).toBe('ready')
  })

  test('asked when it is too old, can not be started, breaks, or says something else', async () => {
    const ws = await workspace()
    const said = async (handler: () => unknown) => {
      runner.onCall('chatMoves:prepare', handler)
      const answer = await ask(P.editor, ws)
      return [answer.status, reasonOf(answer)]
    }
    expect(await said(fails('refused', 'CHANNEL_NOT_FOUND'))).toEqual([409, 'workspace_outdated'])
    expect(await said(fails('refused', 'handshake_refused'))).toEqual([409, 'workspace_outdated'])
    expect(await said(fails('refused', 'NOT_OFFERED_IN_CLOUD'))).toEqual([409, 'workspace_outdated'])
    expect(await said(fails('workspace_unavailable', 'failed'))).toEqual([409, 'workspace_unavailable'])
    expect(await said(fails('runner_error', 'HANDLER_ERROR'))).toEqual([503, 'runner_runner_error'])
    expect(await said(() => ({ has: [['x']], known: [true], sources: [] }))).toEqual([503, 'runner_answer_invalid'])
    expect(await said(() => 'ready')).toEqual([503, 'runner_answer_invalid'])
  })

  test('a question that is not one: too many folders, a commit that is none, more than the names of its folders', async () => {
    const ws = await workspace()
    const folder = { name: 'shop', remotes: [], commits: [] as string[] }
    for (const folders of [Array(51).fill(folder), [{ ...folder, commits: ['HEAD; rm -rf /'] }], [{ ...folder, secret: 'x' }], [{ ...folder, inside: 60 }]]) expect((await ask(P.editor, ws, folders)).status).toBe(400)
    expect(runner.calls).toHaveLength(0)
  })

  test('it breaks while it makes the chat: the job tries again, and one chat is there', async () => {
    const ws = await workspace()
    const id = await sent(P.editor, ws)
    expect((await queued(id))[0]!.max_attempts).toBe(TAKE_ATTEMPTS)
    for (const [attempt, reason] of [[1, 'disconnected'], [2, 'timeout'], [3, 'runner_error']] as const) {
      take = fails(reason)
      await expect(work(id, attempt)).rejects.toBeInstanceOf(RunnerCallError)
      expect(moveOf(await get(P.editor, ws, id)).state).toBe('taking')
    }
    take = () => ({ state: 'taken', chatId: 'there', branchRenamed: false, differs: 0 })
    await work(id, 4)
    expect(moveOf(await get(P.editor, ws, id))).toMatchObject({ state: 'taken', chatId: 'there' })
  })

  test('the last try fails: the file stays, "try again" makes the chat of it without sending anything', async () => {
    const ws = await workspace()
    const id = await sent(P.editor, ws)
    take = fails('disconnected')
    await work(id, TAKE_ATTEMPTS)
    expect(moveOf(await get(P.editor, ws, id))).toMatchObject({ state: 'failed', failure: 'failed' })
    expect((await objectOf(id))!.state).toBe('ready')
    expect((await audits(id)).at(-1)).toMatchObject({ action: 'chat_move.failed', outcome: 'failure', details: { workspace_id: ws, failure: 'failed' } })
    take = () => ({ state: 'taken', chatId: 'again', branchRenamed: false, differs: 0 })
    const again = await Promise.all([finish(P.editor, ws, id), finish(P.editor, ws, id)])
    expect(again.map((a) => moveOf(a).state)).toEqual(['taking', 'taking'])
    expect(await queued(id)).toHaveLength(2)
    await work(id)
    expect(moveOf(await get(P.editor, ws, id))).toMatchObject({ state: 'taken', chatId: 'again' })
    expect((await objectOf(id))!.state).toBe('deleting')
  })

  test('it can not be started, it is too old, its disk is full, the file is damaged: each is said, at once where trying again does not help', async () => {
    const ws = await workspace()
    const ended = async (attempt = 1) => {
      const id = await sent(P.editor, ws)
      await work(id, attempt)
      const { state, failure } = moveOf(await get(P.editor, ws, id))
      return [state, failure]
    }
    take = () => ({ state: 'failed', failure: 'no_room' })
    expect(await ended()).toEqual(['failed', 'no_room'])
    take = () => ({ state: 'failed', failure: 'damaged' })
    expect(await ended()).toEqual(['failed', 'damaged'])
    take = () => ({ state: 'taken' })
    expect(await ended()).toEqual(['failed', 'failed'])
    runner.onCall('chatMoves:prepare', fails('refused', 'handshake_refused'))
    expect(await ended()).toEqual(['failed', 'outdated'])
    runner.onCall('chatMoves:prepare', fails('workspace_unavailable', 'failed'))
    expect(await ended(TAKE_ATTEMPTS)).toEqual(['failed', 'workspace'])
  })

  test('whoever loses the right to the workspace on the way brings nothing into it', async () => {
    const ws = await workspace()
    const id = await sent(P.editor, ws)
    // While the workspace wakes up
    runner.onCall('chatMoves:prepare', async () => {
      await w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${ws} and user_id = ${P.editor.userId}`
      return { has: [], known: [], sources: [] }
    })
    await work(id)
    expect(runner.calls.map((x) => x.channel)).toEqual(['chatMoves:prepare'])
    expect(await row(id)).toMatchObject({ state: 'failed', failure: 'failed', handed_at: null })
    expect((await get(P.editor, ws, id)).status).toBe(403)
  })
})

describe('stopping', () => {
  test('while it is sent: what arrived is gone, and asked twice it is the same', async () => {
    const ws = await workspace()
    const id = Bun.randomUUIDv7()
    await begin(P.editor, ws, id, PART + 5)
    await part(P.editor, ws, id, 1, file(PART))
    const upload = (await row(id))!
    expect(moveOf(await drop(P.editor, ws, id)).state).toBe('dropped')
    expect(moveOf(await drop(P.editor, ws, id)).state).toBe('dropped')
    expect(await row(id)).toMatchObject({ upload_id: null, upload_object_id: null, object_id: null })
    await expect(app.deps.objects.putServerPart({ orgId: A, class: 'chat_move', objectId: upload.upload_object_id, uploadId: upload.upload_id }, 1, new Response(file(PART)).body!, PART)).rejects.toThrow()
    for (const answer of [await part(P.editor, ws, id, 2, file(5)), await finish(P.editor, ws, id)]) expect([answer.status, reasonOf(answer)]).toEqual([409, 'not_uploading'])
    expect(moveOf(await begin(P.editor, ws, id, PART + 5)).state).toBe('dropped')
    expect((await audits(id)).map((x) => [x.action, x.details])).toEqual([
      ['chat_move.begun', { workspace_id: ws, size_bytes: PART + 5 }], ['chat_move.dropped', { workspace_id: ws, arrived_parts: 1, parts: 2 }],
    ])
  })

  test('while the workspace wakes up: no chat, and no file', async () => {
    const ws = await workspace()
    const id = await sent(P.editor, ws)
    runner.onCall('chatMoves:prepare', async () => {
      expect(moveOf(await drop(P.editor, ws, id)).state).toBe('dropped')
      return { has: [], known: [], sources: [] }
    })
    await work(id)
    expect(runner.calls.map((x) => x.channel)).toEqual(['chatMoves:prepare'])
    expect((await objectOf(id))!.state).toBe('deleting')
    expect(moveOf(await get(P.editor, ws, id)).state).toBe('dropped')
  })

  test('once the workspace makes the chat it can not be stopped: "being_taken", then "chat_is_there" with the chat', async () => {
    const ws = await workspace()
    const id = await sent(P.editor, ws)
    take = async () => {
      const late = await drop(P.editor, ws, id)
      expect([late.status, reasonOf(late)]).toEqual([409, 'being_taken'])
      return { state: 'taken', chatId: 'made', branchRenamed: false, differs: 0 }
    }
    await work(id)
    const after = await drop(P.editor, ws, id)
    expect([after.status, reasonOf(after), after.body.error.details.chatId]).toEqual([409, 'chat_is_there', 'made'])
  })

  test('after a failure: the workspace is asked whether the chat is there after all', async () => {
    const ws = await workspace()
    const failed = async () => {
      const id = await sent(P.editor, ws)
      take = fails
      await work(id, TAKE_ATTEMPTS)
      expect(moveOf(await get(P.editor, ws, id)).state).toBe('failed')
      return id
    }
    const fails = () => {
      throw new RunnerCallError('disconnected', 'the line broke')
    }
    const there = await failed()
    runner.onCall('chatMoves:drop', (args) => ({ chatId: (args[0] as { moveId: string }).moveId === there ? 'it-was-made' : null }))
    const kept = await drop(P.editor, ws, there)
    expect([kept.status, reasonOf(kept), kept.body.error.details.chatId]).toEqual([409, 'chat_is_there', 'it-was-made'])
    // Trying again finds it
    take = () => ({ state: 'taken', chatId: 'it-was-made', branchRenamed: false, differs: 0 })
    await finish(P.editor, ws, there)
    await work(there)
    expect(moveOf(await get(P.editor, ws, there)).chatId).toBe('it-was-made')
    // Another one is not there, and one whose workspace sleeps goes as well
    const gone = await failed()
    expect(moveOf(await drop(P.editor, ws, gone)).state).toBe('dropped')
    expect((await objectOf(gone))!.state).toBe('deleting')
    const asleep = await failed()
    runner.onCall('chatMoves:drop', () => { throw new RunnerCallError('workspace_unavailable', 'it sleeps', 'stopped') })
    expect(moveOf(await drop(P.editor, ws, asleep)).state).toBe('dropped')
    expect(runner.calls.findLast((x) => x.channel === 'chatMoves:drop')).toMatchObject({ wake: false })
  })
})

describe('limits, the switch and what is left over', () => {
  test('three chats of one person at the same time, also when they begin at the same moment', async () => {
    const ws = await workspace()
    const ids = Array.from({ length: 5 }, () => Bun.randomUUIDv7())
    const answers = await Promise.all(ids.map((id) => begin(P.editor, ws, id, 10)))
    expect(answers.map((a) => a.status).toSorted()).toEqual([200, 200, 200, 429, 429])
    const refused = answers.find((a) => a.status === 429)!
    expect([reasonOf(refused), refused.headers.get('retry-after')]).toEqual(['too_many_under_way', '30'])
    // A colleague's do not count, and a stopped one makes room
    expect((await begin(P.owner, ws, Bun.randomUUIDv7(), 10)).status).toBe(200)
    await drop(P.editor, ws, ids[answers.findIndex((a) => a.status === 200)]!)
    expect((await begin(P.editor, ws, Bun.randomUUIDv7(), 10)).status).toBe(200)
  })

  test('thirty in an hour', async () => {
    const ws = await workspace()
    for (let i = 0; i < CHAT_MOVE_LIMITS.hourly; i++) {
      // not the limit of requests in a minute
      if (i % 20 === 19) w.clock.now += 61_000
      const id = Bun.randomUUIDv7()
      expect((await begin(P.editor, ws, id, 10)).status).toBe(200)
      expect((await drop(P.editor, ws, id)).status).toBe(200)
    }
    const more = await begin(P.editor, ws, Bun.randomUUIDv7(), 10)
    expect([more.status, reasonOf(more)]).toEqual([429, 'hourly'])
    w.clock.now += 2 * HOUR
    expect((await begin(P.editor, ws, Bun.randomUUIDv7(), 10)).status).toBe(200)
  })

  test('switched off: nothing goes in, the job makes no chat, and what was sent can be thrown away', async () => {
    const ws = await workspace()
    const [half, whole] = [Bun.randomUUIDv7(), await sent(P.editor, ws)]
    await begin(P.editor, ws, half, 10)
    rows.set(CHAT_MOVES_FLAG, { enabled: false })
    await flags.refresh()
    for (const answer of [await ask(P.editor, ws), await begin(P.editor, ws, Bun.randomUUIDv7(), 10), await part(P.editor, ws, half, 1, file(10)), await finish(P.editor, ws, half), await get(P.editor, ws, half)]) {
      expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
    }
    await work(whole)
    expect(runner.calls).toHaveLength(0)
    expect(await row(whole)).toMatchObject({ state: 'failed', failure: 'failed' })
    for (const id of [half, whole]) expect(moveOf(await drop(P.editor, ws, id)).state).toBe('dropped')
  })

  test('the sweep: after a day what was sent is gone, after 30 days that there was a move; a chat that is being made keeps its time', async () => {
    const ws = await workspace()
    const [half, whole, broken] = [Bun.randomUUIDv7(), await sent(P.editor, ws), await sent(P.owner, ws)]
    await begin(P.editor, ws, half, PART + 1)
    await part(P.editor, ws, half, 1, file(PART))
    take = () => ({ state: 'failed', failure: 'no_room' })
    await work(broken)
    const deps = { ...app.deps, logger: log.logger }
    w.clock.now += MOVE_LIFETIME_MS - 60_000
    expect((await sweepChatMoves(deps)).expired).toBe(0)
    w.clock.now += 120_000
    expect(await sweepChatMoves(deps)).toEqual({ expired: 2, deleted: 0 })
    expect(moveOf(await get(P.editor, ws, half)).state).toBe('expired')
    expect(moveOf(await get(P.editor, ws, whole)).state).toBe('taking')
    expect([(await objectOf(broken))!.state, (await objectOf(whole))!.state]).toEqual(['deleting', 'ready'])
    const again = await finish(P.owner, ws, broken)
    expect([again.status, reasonOf(again)]).toEqual([409, 'not_uploading'])
    w.clock.now += 4 * HOUR
    expect((await sweepChatMoves(deps)).expired).toBe(1)
    expect((await objectOf(whole))!.state).toBe('deleting')
    w.clock.now += 30 * 24 * HOUR
    expect(registry.get(CHAT_MOVES_SWEEP_JOB)!.schedule).toEqual({ everySeconds: 3600 })
    await sweepChatMoves(deps)
    for (const id of [half, whole, broken]) expect(await row(id)).toBeUndefined()
    // back to the time of the other tests
    w.clock.now -= 31 * 24 * HOUR + 4 * HOUR
  })
})

describe('what a runner reads', () => {
  test('its own move while it makes the chat, in pieces, and nothing else', async () => {
    const base = testConfig()
    const config = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
    const provider = new FakeRunnerProvider({ registers: true })
    const runners = createRunnerServices({
      config, db: w.t.db, logger: log.logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider, inProcess: false,
      activity: { openConnections: async () => 0, runnerBusy: async () => false },
    })
    const platform = w.app({ config: { runners: config.runners }, deps: { runners, flags, objectStore: w.deps.objectStore } })
    const [installation, repository, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${A}, 'github', '25374', 'cli5', 'organization', 'selected', ${at}, ${at})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${A}, ${installation}, 'github', '26374', 'cli5/shop', 'main', true, 'http://127.0.0.1:4110/cli5/shop', 'http://127.0.0.1:4110/cli5/shop.git', ${at})`
    const aRunner = async () => {
      const created = await platform.call(P.owner, 'POST', `/api/v1/orgs/${A}/workspaces`, { name: `cli5-runner-${++n}`, repositoryIds: [repository] })
      expect(created.status).toBe(201)
      const id = created.body.workspace.id as string
      for (let i = 0; i < 10 && provider.activeRunnerOf(id)?.phase !== 'running'; i++) {
        await runners.reconciler!.reconcileOne(A, id)
        w.clock.now += 1000
      }
      const registered = await platform.request('/internal/v1/runner/register', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${provider.bootstrapTokenOf(id)}`, 'content-type': 'application/json' }, body: JSON.stringify({ runnerVersion: '1.4.0-test', protocolVersion: 1 }) })
      expect(registered.status).toBe(200)
      const { sessionToken } = (await registered.json()) as { sessionToken: string }
      return { id, read: (moveId: string, offset = 0) => platform.request(`/internal/v1/runner/chat-moves/${moveId}/content?offset=${offset}`, { listener: 'internal', headers: { authorization: `Bearer ${sessionToken}` } }) }
    }
    try {
      const [own, other] = [await aRunner(), await aRunner()]
      const bytes = file(TRANSFER_PART_BYTES + 777)
      const id = await sent(P.owner, own.id, bytes)
      // Not before it is asked to make the chat
      expect((await own.read(id)).status).toBe(409)
      take = async () => {
        const pieces: Uint8Array[] = []
        for (let offset = 0; offset < bytes.length; offset += pieces.at(-1)!.length) {
          const piece = await own.read(id, offset)
          expect([piece.status, piece.headers.get(TRANSFER_SIZE_HEADER), piece.headers.get('cache-control')]).toEqual([200, String(bytes.length), 'no-store'])
          pieces.push(new Uint8Array(await piece.arrayBuffer()))
          expect(piece.headers.get('content-length')).toBe(String(pieces.at(-1)!.length))
        }
        expect(pieces.map((p) => p.length)).toEqual([TRANSFER_PART_BYTES, 777])
        expect(sha(Buffer.concat(pieces))).toBe(sha(bytes))
        expect((await own.read(id, bytes.length)).status).toBe(400)
        // Neither the runner of another workspace, nor a number that is none
        expect((await other.read(id)).status).toBe(404)
        expect((await own.read(Bun.randomUUIDv7())).status).toBe(404)
        return { state: 'taken', chatId: 'read', branchRenamed: false, differs: 0 }
      }
      await work(id)
      expect(moveOf(await get(P.owner, own.id, id)).chatId).toBe('read')
      expect((await own.read(id)).status).toBe(409)
      expect((await platform.request(`/internal/v1/runner/chat-moves/${id}/content`, { listener: 'internal' })).status).toBe(401)
      expect((await platform.request(`/internal/v1/runner/chat-moves/${id}/content`, { headers: authHeaders(P.owner, new URL(BASE).origin) })).status).toBe(404)
    } finally {
      provider.close()
    }
  })
})
