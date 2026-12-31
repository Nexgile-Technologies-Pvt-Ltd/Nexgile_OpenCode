/**
 * Chats of a workspace that a person brings to their computer (CLI-6) on PostgreSQL: the routes that the desktop app calls, and the
 * internal ones over which a runner stores the file. The runner's part is a stand-in that asks those routes with the session of a real
 * registration; what the real one puts into the file is in `apps/cloud-runner/src/__tests__/chat-moves-out.test.ts`.
 *
 * - The whole way: look, out until the file is stored, read it in pieces, arrived; nothing of the file left, and the workspace told.
 * - Who may: the owner and the editors of the workspace, each their own move; everybody else 403, 404 or 401, on every route.
 * - The agent that ends its step, the workspace that starts, is too old, is away, is full or answers nonsense; the same number again.
 * - A runner that begins the file anew, sends a wrong part, asks twice, belongs to another workspace, or stores for somebody who lost the right.
 * - Stopping before and after; the limits that both ways share; the switch; the sweep.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { CHAT_MOVE_LIMITS, ChatMoveAnswer, ChatMoveArrivedAnswer, ChatMoveLookAnswer, ChatMoveOutAnswer, type ChatMoveOutLook } from '@nexgile/platform-client'
import type { ChatMovesGiveResult } from '@nexgile/platform-client/internal'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { sweepChatMoves } from '../src/modules/chat-moves/jobs.ts'
import { CHAT_MOVES_FLAG } from '../src/modules/chat-moves/service.ts'
import { MOVE_LIFETIME_MS } from '../src/modules/chat-moves/store.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { createRunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const PART = CHAT_MOVE_LIMITS.partBytes
const HOUR = 3_600_000
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
/** In every file and in the name of the chat: no log line and no row may hold it. */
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
let provider: FakeRunnerProvider
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const { rows, ...source } = staticFlagSource()
let flags: FlagService

type OfRunner = (method: string, rest: string, body?: Uint8Array | object) => Promise<{ status: number; body: any }>
interface Space { id: string; asks: OfRunner }
let own: Space
let other: Space

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cli6')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`cli6-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  flags = new FlagService({ env: 'test', source, logger: w.deps.logger })
  rows.set(CHAT_MOVES_FLAG, { enabled: true, percent: 100 })
  await flags.start()
  runner = createFakeRunnerCalls()
  const base = testConfig()
  const config = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  provider = new FakeRunnerProvider({ registers: true })
  const runners = createRunnerServices({
    config, db: w.t.db, logger: log.logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider, inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: async () => false },
  })
  app = w.app({ config: { runners: config.runners }, deps: { runners, flags, objectStore: w.deps.objectStore, runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
  const [installation, repository, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${A}, 'github', '25375', 'cli6', 'organization', 'all', ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A}, ${installation}, 'github', '26375', 'cli6/shop', 'main', true, 'http://127.0.0.1:4110/cli6/shop', 'http://127.0.0.1:4110/cli6/shop.git', ${at})`
  const space = async (name: string): Promise<Space> => {
    const created = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/workspaces`, { name, repositoryIds: [repository] })
    expect(created.status).toBe(201)
    const id = created.body.workspace.id as string
    for (let i = 0; i < 10 && provider.activeRunnerOf(id)?.phase !== 'running'; i++) {
      await runners.reconciler!.reconcileOne(A, id)
      w.clock.now += 1000
    }
    const registered = await app.request('/internal/v1/runner/register', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${provider.bootstrapTokenOf(id)}`, 'content-type': 'application/json' }, body: JSON.stringify({ runnerVersion: '1.4.0-test', protocolVersion: 1 }) })
    expect(registered.status).toBe(200)
    const { sessionToken } = (await registered.json()) as { sessionToken: string }
    for (const [who, role] of [['editor', 'editor'], ['viewer', 'viewer']] as const) {
      await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${P[who].userId}, ${role}, ${P.owner.userId}, ${at})`
    }
    return {
      id,
      asks: async (method, rest, body) => {
        const isRaw = body instanceof Uint8Array
        const res = await app.request(`/internal/v1/runner/chat-moves/${rest}`, {
          listener: 'internal', method, body: isRaw ? (body as Uint8Array<ArrayBuffer>) : body && JSON.stringify(body),
          headers: { authorization: `Bearer ${sessionToken}`, 'content-type': isRaw ? 'application/octet-stream' : 'application/json', ...(isRaw ? { 'content-length': String(body.length) } : {}) },
        })
        const text = await res.text()
        return { status: res.status, body: text ? JSON.parse(text) : {} }
      },
    }
  }
  own = await space('cli6-own')
  other = await space('cli6-other')
}, 120_000)

afterAll(async () => {
  provider.close()
  const lines = [...log.lines, ...w.lines, ...app.lines].join('\n')
  expect(lines).not.toContain(CONTENT)
  expect(JSON.stringify(await w.t.admin`select * from chat_moves`)).not.toContain(CONTENT)
  expect(JSON.stringify(await w.t.admin`select details from audit_events where action like 'chat_move.%'`)).not.toContain(CONTENT)
  await w.close()
}, 60_000)

const LOOK: ChatMoveOutLook = {
  chat: { id: 'calm-river', name: CONTENT, steps: 4, pictures: 0, files: 0, bytes: 900 }, stays: [], bytes: 1_900, isWorking: false, moves: [{ id: 'm1', lastMessageId: 'x' }],
  folders: [{ name: 'shop', folder: '/w/shop', kind: 'repository', branch: 'voucher', commit: 'abc1234', commits: 1, commitTitles: ['voucher'], files: [], fileCount: 0, ignored: ['.env'], ignoredCount: 1, hidden: [], nested: [], stashes: 0, bytes: 1_000 }],
  asks: [{ name: 'shop', remotes: [{ name: 'origin', url: 'https://github.com/acme/shop.git' }], commits: ['a'.repeat(40)] }],
}
const told: Array<{ moveId: string; chatId: string }> = []
let give: (moveId: string) => ChatMovesGiveResult | Promise<ChatMovesGiveResult>

beforeEach(async () => {
  rows.set(CHAT_MOVES_FLAG, { enabled: true, percent: 100 })
  await flags.refresh()
  // Nobody's hour is used up; the session of the runners holds for a day
  w.clock.now += HOUR + 60_000
  await w.t.admin`update chat_moves set state = 'dropped', failure = null, finished_at = now() where state in ('uploading', 'taking', 'failed', 'packing', 'ready')`
  runner.calls.length = 0
  told.length = 0
  give = () => ({ state: 'packing' })
  runner.onCall('chatMoves:look', args => ({ look: (args[0] as { chatId: string }).chatId === 'calm-river' ? LOOK : null }))
  runner.onCall('chatMoves:give', args => give((args[0] as { moveId: string }).moveId))
  runner.onCall('chatMoves:gone', args => {
    told.push(args[0] as (typeof told)[number])
    return { isTold: true }
  })
  runner.onCall('chatMoves:drop', () => ({ chatId: null }))
})

const path = (ws: string, rest: string, org = A) => `/api/v1/orgs/${org}/workspaces/${ws}/chat-moves${rest}`
const look = (who: Person | null, ws: string, chatId = 'calm-river', org = A) => app.call(who, 'POST', path(ws, '/look', org), { chatId })
const out = (who: Person | null, ws: string, id: string, more: Record<string, unknown> = {}, org = A) => app.call(who, 'POST', path(ws, '/out', org), { id, chatId: 'calm-river', has: [['a'.repeat(40)]], stop: 'after_step', ...more })
const get = (who: Person | null, ws: string, id: string, org = A) => app.call(who, 'GET', path(ws, `/${id}`, org))
const drop = (who: Person | null, ws: string, id: string, org = A) => app.call(who, 'DELETE', path(ws, `/${id}`, org))
const arrived = (who: Person | null, ws: string, id: string, chatId = 'bright-lake', org = A) => app.call(who, 'POST', path(ws, `/${id}/arrived`, org), { chatId })
const content = (who: Person | null, ws: string, id: string, offset = 0, org = A) =>
  app.fetch(`${BASE}${path(ws, `/${id}/content`, org)}?offset=${offset}`, { headers: who ? authHeaders(who, new URL(BASE).origin) : {} })
const outOf = (a: Answer) => ChatMoveOutAnswer.parse(a.body)
const moveOf = (a: Answer) => ChatMoveAnswer.parse(a.body).move
const reasonOf = (a: { body: any }) => a.body.error?.details?.reason
const row = async (id: string) => ((await w.t.admin`select * from chat_moves where id = ${id}`) as Array<Record<string, any>>)[0]
const objectOf = async (moveId: string) => ((await w.t.admin`select id, state from objects where owner_ref = ${`chat_move:${moveId}`}`) as Array<{ id: string; state: string }>)[0]
const audits = async (id: string) => (await w.t.admin`select action, outcome, actor_id, details from audit_events where target_id = ${id} and action like 'chat_move.%' order by occurred_at, id`) as Array<Record<string, any>>

const partsOf = (bytes: Uint8Array) => Array.from({ length: Math.ceil(bytes.length / PART) }, (_, i) => bytes.subarray(i * PART, (i + 1) * PART))
/** What the runner does with the file that it made. */
async function store(space: Space, id: string, bytes: Uint8Array): Promise<ChatMovesGiveResult> {
  expect(await space.asks('POST', `${id}/begin`, { sizeBytes: bytes.length })).toEqual({ status: 200, body: { partBytes: PART, parts: partsOf(bytes).length } })
  for (const [i, part] of partsOf(bytes).entries()) expect((await space.asks('PUT', `${id}/parts/${i + 1}?sha256=${sha(part)}`, part)).status).toBe(200)
  expect(await space.asks('POST', `${id}/finish`)).toEqual({ status: 200, body: { state: 'ready' } })
  return { state: 'stored' }
}
async function ready(who: Person, bytes = file(1000)): Promise<string> {
  const id = Bun.randomUUIDv7()
  give = moveId => store(own, moveId, bytes)
  const answer = await out(who, own.id, id)
  expect([answer.status, answer.body.error, answer.body.move?.state]).toEqual([200, undefined, 'ready'])
  return id
}

describe('a chat goes to a computer', () => {
  test('look, the agent ends its step, three parts, read in pieces, arrived: the workspace is told, and nothing of the file stays', async () => {
    const looked = await look(P.editor, own.id)
    expect([looked.status, ChatMoveLookAnswer.parse(looked.body)]).toEqual([200, { state: 'ready', look: LOOK }])
    const id = Bun.randomUUIDv7()
    give = () => ({ state: 'ending_step' })
    expect(outOf(await out(P.editor, own.id, id))).toMatchObject({ doing: 'ending_step', move: { id, state: 'packing', sizeBytes: 0, parts: 0, chatId: null, failure: null } })
    expect(runner.calls.at(-1)).toMatchObject({ service: 'chat-moves', actingFor: { userId: P.editor.userId }, wake: true, args: [{ moveId: id, chatId: 'calm-river', has: [['a'.repeat(40)]], stop: 'after_step' }] })
    give = () => ({ state: 'packing' })
    expect(outOf(await out(P.editor, own.id, id, { stop: 'now' })).doing).toBe('packing')
    expect(runner.calls.at(-1)!.args[0]).toMatchObject({ stop: 'now' })
    const early = await content(P.editor, own.id, id)
    expect([early.status, ((await early.json()) as any).error.details.reason]).toEqual([409, 'not_ready'])

    const bytes = file(2 * PART + 12_345)
    await store(own, id, bytes)
    // Its last answer was lost, and it asks once more
    expect((await own.asks('POST', `${id}/finish`)).body).toEqual({ state: 'ready' })
    expect(moveOf(await get(P.editor, own.id, id))).toMatchObject({ state: 'ready', sizeBytes: bytes.length, parts: 3 })
    const calls = runner.calls.length
    expect(outOf(await out(P.editor, own.id, id))).toMatchObject({ doing: null, move: { state: 'ready' } })
    expect(runner.calls).toHaveLength(calls)

    const pieces: Uint8Array[] = []
    for (let offset = 0; offset < bytes.length; offset += pieces.at(-1)!.length) {
      const piece = await content(P.editor, own.id, id, offset)
      expect([piece.status, piece.headers.get('cache-control'), piece.headers.get('content-type')]).toEqual([200, 'no-store', 'application/octet-stream'])
      pieces.push(new Uint8Array(await piece.arrayBuffer()))
    }
    expect(pieces.map(piece => piece.length)).toEqual([PART, PART, 12_345])
    expect(sha(Buffer.concat(pieces))).toBe(sha(bytes))
    expect((await content(P.editor, own.id, id, bytes.length)).status).toBe(400)

    expect(ChatMoveArrivedAnswer.parse((await arrived(P.editor, own.id, id)).body)).toMatchObject({ isTold: true, move: { state: 'taken', chatId: 'bright-lake' } })
    expect(told).toEqual([{ moveId: id, chatId: 'bright-lake' }])
    expect((await objectOf(id))!.state).toBe('deleting')
    expect((await content(P.editor, own.id, id)).status).toBe(409)
    const written = await audits(id)
    expect(written.map(x => [x.action, x.outcome, x.actor_id])).toEqual([['chat_move.out_begun', 'success', P.editor.userId], ['chat_move.out_taken', 'success', P.editor.userId]])
    expect(written[1]!.details).toEqual({ workspace_id: own.id, size_bytes: bytes.length, chat_id: 'calm-river' })
    // Said twice it is the same, with the chat of the first time
    expect(ChatMoveArrivedAnswer.parse((await arrived(P.editor, own.id, id, 'another')).body).move.chatId).toBe('bright-lake')
    expect(told.at(-1)).toEqual({ moveId: id, chatId: 'bright-lake' })
    expect(await audits(id)).toHaveLength(2)
    const late = await drop(P.editor, own.id, id)
    expect([late.status, reasonOf(late)]).toEqual([409, 'chat_is_there'])
  })

  test('arrived while the workspace does not answer: the move is over all the same, and it is told another time', async () => {
    const id = await ready(P.owner)
    runner.onCall('chatMoves:gone', () => { throw new RunnerCallError('disconnected', 'away') })
    expect((await arrived(P.owner, own.id, id)).body).toMatchObject({ isTold: false, move: { state: 'taken' } })
    runner.onCall('chatMoves:gone', () => ({ isTold: false }))
    // The chat is gone there meanwhile: nobody has to be told any more
    expect((await arrived(P.owner, own.id, id)).body.isTold).toBe(true)
  })

  test('a chat that is not there: 404 with the reason, and no move', async () => {
    const answer = await look(P.owner, own.id, 'nobody-knows')
    expect([answer.status, reasonOf(answer)]).toEqual([404, 'no_chat'])
    give = () => ({ state: 'failed', failure: 'no_chat' })
    const id = Bun.randomUUIDv7()
    expect(outOf(await out(P.owner, own.id, id, { chatId: 'nobody-knows' }))).toMatchObject({ doing: null, move: { state: 'failed', failure: 'no_chat' } })
    expect((await audits(id)).map(x => [x.action, x.outcome])).toEqual([['chat_move.out_begun', 'success'], ['chat_move.out_failed', 'failure']])
  })
})

describe('who may', () => {
  const everything = async (who: Person | null, id: string, org = A) => [
    (await look(who, own.id, 'calm-river', org)).status, (await out(who, own.id, Bun.randomUUIDv7(), {}, org)).status, (await get(who, own.id, id, org)).status,
    (await content(who, own.id, id, 0, org)).status, (await arrived(who, own.id, id, 'bright-lake', org)).status, (await drop(who, own.id, id, org)).status,
  ]

  test('a viewer 403; whoever is not on the workspace, an administrator too, and another organisation 404; nobody 401; no runner is asked', async () => {
    const id = await ready(P.editor)
    runner.calls.length = 0
    expect(await everything(P.viewer, id)).toEqual([403, 403, 403, 403, 403, 403])
    for (const who of [P.admin, P.stranger, P.outsider]) expect(await everything(who, id)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await everything(P.outsider, id, c.orgB.id)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await everything(null, id)).toEqual([401, 401, 401, 401, 401, 401])
    expect(runner.calls).toHaveLength(0)
    // The owner of the workspace has chats of their own to bring, and not this one
    expect((await everything(P.owner, id)).slice(2)).toEqual([404, 404, 404, 404])
    const theirs = await out(P.owner, own.id, id)
    expect([theirs.status, reasonOf(theirs)]).toEqual([409, 'other_move'])
    expect(runner.calls.filter(call => JSON.stringify(call).includes(id))).toHaveLength(0)
    // Not at another workspace either, and not by the routes of the other way
    expect((await get(P.editor, other.id, id)).status).toBe(404)
    expect((await app.call(P.editor, 'POST', path(own.id, `/${id}/finish`))).status).toBe(404)
    const taken = await app.call(P.editor, 'POST', path(own.id, ''), { id, sizeBytes: 1000 })
    expect([taken.status, reasonOf(taken)]).toEqual([409, 'other_move'])
    const wrong = await out(P.editor, own.id, id, { chatId: 'another-chat' })
    expect([wrong.status, reasonOf(wrong)]).toEqual([409, 'other_move'])
    expect(moveOf(await get(P.editor, own.id, id)).state).toBe('ready')
  })

  test("the desktop app's sign-in may, one that reads skills may not", async () => {
    const at = new Date(w.clock.now)
    const as = (token: string) => app.call(null, 'POST', path(own.id, '/look'), { chatId: 'calm-river' }, { authorization: `Bearer ${token}` })
    const desktop = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['workspaces:connect'], resources: ['/api', '/gateway'], resource: '/api', now: at })
    expect((await as(desktop.accessToken)).status).toBe(200)
    const reads = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['skills:read'], resources: ['/api'], now: at })
    expect((await as(reads.accessToken)).status).toBe(403)
  })

  test('whoever loses the right on the way gets nothing: the runner may not store it, and it can not be read', async () => {
    const id = Bun.randomUUIDv7()
    await out(P.editor, own.id, id)
    await own.asks('POST', `${id}/begin`, { sizeBytes: 1000 })
    const done = await ready(P.editor)
    await w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${own.id} and user_id = ${P.editor.userId}`
    try {
      const bytes = file(1000)
      for (const answer of [await own.asks('PUT', `${id}/parts/1?sha256=${sha(bytes)}`, bytes), await own.asks('POST', `${id}/finish`), await own.asks('POST', `${id}/begin`, { sizeBytes: 5 })]) {
        expect([answer.status, reasonOf(answer)]).toEqual([409, 'move_over'])
      }
      expect((await content(P.editor, own.id, done)).status).toBe(403)
      expect((await arrived(P.editor, own.id, done)).status).toBe(403)
    } finally {
      await w.t.admin`update workspace_access set role = 'editor' where workspace_id = ${own.id} and user_id = ${P.editor.userId}`
    }
  })
})

describe('the workspace', () => {
  test('it starts: "starting" until it answers', async () => {
    runner.onCall('chatMoves:look', () => { throw new RunnerCallError('workspace_unavailable', 'waking', 'starting') })
    expect((await look(P.owner, own.id)).body).toEqual({ state: 'starting' })
    const id = Bun.randomUUIDv7()
    give = () => { throw new RunnerCallError('timeout', 'slow') }
    expect(outOf(await out(P.owner, own.id, id))).toMatchObject({ doing: 'starting', move: { state: 'packing' } })
  })

  test('too old, not to be started, broken, nonsense: each is said, and "again" with the same number begins anew', async () => {
    const cases = [
      [() => { throw new RunnerCallError('refused', 'no channel', 'CHANNEL_NOT_FOUND') }, 'outdated', 409, 'workspace_outdated'],
      [() => { throw new RunnerCallError('refused', 'not offered', 'NOT_OFFERED_IN_CLOUD') }, 'outdated', 409, 'workspace_outdated'],
      [() => { throw new RunnerCallError('workspace_unavailable', 'no', 'failed') }, 'workspace', 409, 'workspace_unavailable'],
    ] as const
    for (const [breaks, failure, status, reason] of cases) {
      runner.onCall('chatMoves:look', breaks)
      const looked = await look(P.owner, own.id)
      expect([looked.status, reasonOf(looked)]).toEqual([status, reason])
      const id = Bun.randomUUIDv7()
      give = breaks
      expect(outOf(await out(P.owner, own.id, id)).move).toMatchObject({ state: 'failed', failure })
      give = () => ({ state: 'packing' })
      expect(outOf(await out(P.owner, own.id, id))).toMatchObject({ doing: 'packing', move: { state: 'packing', failure: null } })
      await drop(P.owner, own.id, id)
    }
    for (const breaks of [() => { throw new RunnerCallError('runner_error', 'x', 'HANDLER_ERROR') }, () => ({ state: 'gone fishing' }) as unknown as ChatMovesGiveResult]) {
      const id = Bun.randomUUIDv7()
      give = breaks
      runner.onCall('chatMoves:look', breaks)
      expect((await look(P.owner, own.id)).status).toBe(503)
      expect((await out(P.owner, own.id, id)).status).toBe(503)
      expect((await row(id))!.state).toBe('packing')
      await drop(P.owner, own.id, id)
    }
    give = () => ({ state: 'failed', failure: 'folder' })
    expect(outOf(await out(P.owner, own.id, Bun.randomUUIDv7())).move.failure).toBe('folder')
  })
})

describe('the file that a runner stores', () => {
  test('begun anew after a runner that died: only the second file counts', async () => {
    const id = Bun.randomUUIDv7()
    await out(P.owner, own.id, id)
    const first = file(2 * PART)
    await own.asks('POST', `${id}/begin`, { sizeBytes: first.length })
    await own.asks('PUT', `${id}/parts/1?sha256=${sha(first.subarray(0, PART))}`, first.subarray(0, PART))
    const second = file(PART + 5).reverse() as Uint8Array
    await store(own, id, second)
    expect((await row(id))!.size_bytes).toBe(String(second.length))
    const pieces = [await content(P.owner, own.id, id), await content(P.owner, own.id, id, PART)]
    expect(sha(Buffer.concat(await Promise.all(pieces.map(async piece => new Uint8Array(await piece.arrayBuffer())))))).toBe(sha(second))
  })

  test('a wrong part, one too few, too large a file, another runner, nobody, and a move of the other way', async () => {
    const id = Bun.randomUUIDv7()
    await out(P.owner, own.id, id)
    const bytes = file(1000)
    expect(reasonOf(await own.asks('PUT', `${id}/parts/1?sha256=${sha(bytes)}`, bytes))).toBe('not_uploading')
    expect((await own.asks('POST', `${id}/begin`, { sizeBytes: CHAT_MOVE_LIMITS.bytes + 1 })).status).toBe(400)
    await own.asks('POST', `${id}/begin`, { sizeBytes: 1000 })
    expect((await own.asks('PUT', `${id}/parts/1?sha256=${'0'.repeat(64)}`, bytes)).body.error.code).toBe('checksum_mismatch')
    expect(reasonOf(await own.asks('PUT', `${id}/parts/1?sha256=${sha(bytes)}`, bytes.subarray(1)))).toBe('part_size')
    expect(reasonOf(await own.asks('PUT', `${id}/parts/2?sha256=${sha(bytes)}`, bytes))).toBe('part_number')
    const early = await own.asks('POST', `${id}/finish`)
    expect([early.status, early.body.error.details]).toMatchObject([409, { reason: 'parts_missing', missing: [1] }])
    for (const answer of [await other.asks('POST', `${id}/begin`, { sizeBytes: 1000 }), await other.asks('PUT', `${id}/parts/1?sha256=${sha(bytes)}`, bytes), await other.asks('POST', `${id}/finish`)]) expect(answer.status).toBe(404)
    expect((await app.request(`/internal/v1/runner/chat-moves/${id}/begin`, { listener: 'internal', method: 'POST', body: '{"sizeBytes":1}', headers: { 'content-type': 'application/json' } })).status).toBe(401)
    const inwards = Bun.randomUUIDv7()
    expect((await app.call(P.owner, 'POST', path(own.id, ''), { id: inwards, sizeBytes: 1000 })).status).toBe(200)
    expect((await own.asks('POST', `${inwards}/begin`, { sizeBytes: 1000 })).status).toBe(404)
    // What goes out can not be read as something that comes in
    expect((await own.asks('GET', `${id}/content?offset=0`)).status).toBe(404)
  })
})

describe('stopping, limits, the switch and what is left over', () => {
  test('stopped while the agent ends its step, and once the file is there: nothing of it stays, and the workspace hears of the first', async () => {
    const id = Bun.randomUUIDv7()
    give = () => ({ state: 'ending_step' })
    await out(P.owner, own.id, id)
    expect(moveOf(await drop(P.owner, own.id, id)).state).toBe('dropped')
    expect(runner.calls.at(-1)).toMatchObject({ channel: 'chatMoves:drop', wake: false, args: [{ moveId: id }] })
    expect(moveOf(await drop(P.owner, own.id, id)).state).toBe('dropped')
    expect(reasonOf(await own.asks('POST', `${id}/begin`, { sizeBytes: 10 }))).toBe('move_over')
    expect((await audits(id)).map(x => x.action)).toEqual(['chat_move.out_begun', 'chat_move.out_dropped'])
    const done = await ready(P.owner)
    await drop(P.owner, own.id, done)
    expect((await objectOf(done))!.state).toBe('deleting')
    expect((await arrived(P.owner, own.id, done)).status).toBe(409)
  })

  test('three at the same time, whichever way they go; thirty in an hour', async () => {
    for (let i = 0; i < 2; i++) expect((await out(P.owner, own.id, Bun.randomUUIDv7())).status).toBe(200)
    expect((await app.call(P.owner, 'POST', path(own.id, ''), { id: Bun.randomUUIDv7(), sizeBytes: 10 })).status).toBe(200)
    const fourth = await out(P.owner, own.id, Bun.randomUUIDv7())
    expect([fourth.status, reasonOf(fourth)]).toEqual([429, 'too_many_under_way'])
    expect((await out(P.editor, own.id, Bun.randomUUIDv7())).status).toBe(200)
    w.clock.now += 2 * HOUR
    let last: Answer | null = null
    for (let i = 0; i <= CHAT_MOVE_LIMITS.hourly; i++) {
      await w.t.admin`update chat_moves set state = 'dropped' where created_by = ${P.owner.userId} and state in ('packing', 'uploading')`
      last = await out(P.owner, own.id, Bun.randomUUIDv7())
    }
    expect([last!.status, reasonOf(last!)]).toEqual([429, 'hourly'])
  })

  test('switched off: no look, no file, nothing to read, and the runner stores nothing; what is there can be stopped', async () => {
    const [half, whole] = [Bun.randomUUIDv7(), await ready(P.editor)]
    give = () => ({ state: 'packing' })
    await out(P.editor, own.id, half)
    rows.set(CHAT_MOVES_FLAG, { enabled: false, percent: 100 })
    await flags.refresh()
    const answers = [await look(P.editor, own.id), await out(P.editor, own.id, half), await get(P.editor, own.id, half)]
    expect(answers.map(answer => [answer.status, answer.body.error.code])).toEqual(Array(3).fill([403, 'feature_disabled']))
    expect((await content(P.editor, own.id, whole)).status).toBe(403)
    expect(reasonOf(await own.asks('POST', `${half}/begin`, { sizeBytes: 10 }))).toBe('move_over')
    for (const id of [half, whole]) expect(moveOf(await drop(P.editor, own.id, id)).state).toBe('dropped')
  })

  test('nobody comes for it: after a day the file is gone', async () => {
    const [half, whole] = [Bun.randomUUIDv7(), await ready(P.owner)]
    give = () => ({ state: 'packing' })
    await out(P.owner, own.id, half)
    await own.asks('POST', `${half}/begin`, { sizeBytes: 10 })
    w.clock.now += MOVE_LIFETIME_MS + 60_000
    expect((await sweepChatMoves({ ...app.deps, logger: log.logger })).expired).toBe(2)
    expect((await objectOf(whole))!.state).toBe('deleting')
    for (const id of [half, whole]) expect((await row(id))!.state).toBe('expired')
    expect((await arrived(P.owner, own.id, whole)).status).toBe(409)
    expect(outOf(await out(P.owner, own.id, half)).move.state).toBe('expired')
  })
})
