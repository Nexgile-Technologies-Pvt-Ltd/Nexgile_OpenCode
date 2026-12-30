/**
 * AGT-9 on PostgreSQL: a message sent while an Ask the agent answer streams, queued or steered (queue.ts), from the
 * route to the fake runner (PLT-15's `createFakeRunnerCalls`, which plays `specs:agentChatSend`, `specs:agentChatSteer`
 * and `specs:agentChatCancel`) and back.
 *
 * Covers the issue's criteria and the corner cases: a queued message runs after the answer ends (done, failed, canceled,
 * stopped by the kill switch) in order, with the conversation in its prompt; a steer is delivered into the running turn
 * (the runner gets it in its tag), and the next turn's conversation has it before the answer that read it; a steer the
 * turn cannot take waits and starts after the answer (or at once, when the answer ended meanwhile); the fourth waiting
 * message is refused (422 `limit_reached`, also when two are sent at once); a queued message counts in the person's
 * answers of the day; a message that cannot start when the answer ends is `failed` with its reason and the next one is
 * tried; Remove (404 for another person, an answer or a started message's chat, 409 `not_queued` once started; its
 * files go back to the box); the kill switch `specs.agent_chat_queue`; a steer with anything but text; Cancel names the
 * answer it stops; a deleted chat starts nothing; the queue job of an instance that shuts down; the export and the
 * share copy; and no message text in a log line, an audit row or a job.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { AgentChatMessage, SentAgentChatMessage } from '@nexgile/platform-client'
import { AGENT_CHAT_STEER_NOTE } from '@nexgile/shared/specs/agent-chat-prompt'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { agentChatsPersonalPart } from '../privacy.ts'
import { AGENT_CHAT_QUEUE_JOB } from '../queue.ts'
import { finishTurn, type AgentChatEnv } from '../service.ts'
import { snapshotOf } from '../shares.ts'
import { readMessages } from '../store.ts'
import { agentChatTurns, agentChatTurnsIdle, registerAgentChatTurnJobs, type AgentChatTurnsDeps } from '../turns.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-agt9'
const MCP_URL = 'http://runner-reachable.test:4100/mcp'

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let runner: FakeRunnerCalls
let A = ''
let projectId = ''
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'editor' | 'viewer', Person>
const flags = { chat: true, queue: true, attachments: true, planFirst: true }
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: MCP_URL, chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

/** Texts that must never be in a log line, an audit row or a job. */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

/** A turn the fake runner holds: the test ends it. */
interface RunnerTurn {
  req: SpecAgentChatRequest
  push(event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>): void
  done(text?: string): void
}
const requests: SpecAgentChatRequest[] = []
const turns = new Map<string, RunnerTurn>()
const cancels: Array<{ chatId: string; messageId: string | undefined }> = []
const steers: Array<{ chatId: string; messageId: string; text: string }> = []
/** What the fake runner answers to a steer (the turn may also be ended first, as a turn that ended meanwhile). */
let steerAnswer: (s: { chatId: string; messageId: string }) => Promise<{ steered: boolean }> | { steered: boolean } = () => ({ steered: true })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'agt9')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Queued chats', key: 'AGQ', description: 'AGT-9', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  const ws = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${ws}, ${A}, ${`Queued chats agent ${ws.slice(-6)}`}, ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${ws} where id = ${projectId}`

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = args[1] as SpecAgentChatRequest
    requests.push(req)
    if (req.mcp) kept(req.mcp.token)
    let seq = 0
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    turns.set(req.messageId, {
      req,
      push,
      done: (text = `Answer to ${req.messageId}`) => push({ kind: 'done', text, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001, toolCalls: 0 }, toolsUnreachable: false }),
    })
    push({ kind: 'delta', text: 'Working' })
    return { sessionId: `session-${requests.length}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  // AGT-9: a stop names the answer it stops
  runner.onCall('specs:agentChatCancel', (args) => {
    const chatId = args[1] as string
    const messageId = args[2] as string | undefined
    cancels.push({ chatId, messageId })
    const t = messageId ? turns.get(messageId) : undefined
    if (t) setTimeout(() => t.push({ kind: 'error', error: 'canceled', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001, toolCalls: 0 } }), 5)
    return { stopped: Boolean(t) }
  })
  runner.onCall('specs:agentChatSteer', async (args) => {
    const s = args[1] as { chatId: string; messageId: string; text: string }
    steers.push(s)
    return steerAnswer(s)
  })

  api = w.app()
  apps.push(api)
  await shareAiConnection(api, P.owner, A)
  const deps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      async createAgentWorkspace() {
        throw new Error('the project has its agent workspace')
      },
      async setAgentWorkspaceRepositories() {
        return { added: [], removed: [] }
      },
    },
    toolFlag: (key) => key === 'specs.mcp',
    mcpUrl: MCP_URL,
    flushMs: 50,
    statusPollMs: 200,
    flagPollMs: 200,
  }
  const held = agentChatTurns(deps)
  env = {
    ...agentChatEnvOf(api.deps),
    config: cfg,
    now: () => Date.now(),
    flagEnabled: (key) =>
      key === 'specs.agent_chat_queue' ? flags.queue : key === 'specs.agent_chat_attachments' ? flags.attachments : key === 'specs.agent_chat' ? flags.chat : key === 'specs.agent_plan_first' ? flags.planFirst : true,
    startTurn: (t) => held.start(env, t),
    stopTurn: (t) => held.stop(env, t),
    steerTurn: (t) => held.steer(env, t),
  }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.agent_chat.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const payloads = ((await w.t.admin`select payload::text as t from jobs where kind like 'agent_chat.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = secretTexts.filter((s) => logs.includes(s) || audit.includes(s) || payloads.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

beforeEach(() => {
  api = w.app()
  apps.push(api)
  flags.chat = true
  flags.queue = true
  flags.attachments = true
  flags.planFirst = true
  cfg.orgDailyCostUsd = 1000
  cfg.chatTurnsPerPersonPerDay = 1000
  steerAnswer = () => ({ steered: true })
})

// ── helpers ─────────────────────────────────────────────────────────────────

const chatPath = (id: string) => `/api/v1/orgs/${A}/agent-chats/${id}`

async function newChat(who: Person = P.owner): Promise<string> {
  const res = await api.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.chat.id as string
}

async function send(who: Person, chatId: string, text: string, extra: Record<string, unknown> = {}): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  return api.call(who, 'POST', `${chatPath(chatId)}/messages`, { text: kept(text), ...extra })
}

async function sent(who: Person, chatId: string, text: string, extra: Record<string, unknown> = {}): Promise<SentAgentChatMessage> {
  const res = await send(who, chatId, text, extra)
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  return SentAgentChatMessage.parse(res.body)
}

async function chatMessages(chatId: string, who: Person = P.owner): Promise<AgentChatMessage[]> {
  const res = await api.call(who, 'GET', chatPath(chatId))
  if (res.status !== 200) throw new Error(`get answered ${res.status} ${res.text}`)
  return (res.body.messages as unknown[]).map((m) => AgentChatMessage.parse(m))
}

async function until<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, timeoutMs = 10_000, what = 'the condition'): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

async function statusOf(messageId: string): Promise<{ status: string; errorCode: string | null; createdAt: Date; finishedAt: Date | null }> {
  const [row] = (await w.t.admin`select status, error_code as "errorCode", created_at as "createdAt", finished_at as "finishedAt" from spec_agent_chat_messages where id = ${messageId}`) as Array<{ status: string; errorCode: string | null; createdAt: Date; finishedAt: Date | null }>
  if (!row) throw new Error('no such message')
  return row
}

/** The fake runner's turn of an answer, once the platform sent it. */
const turnOf = (answerId: string) => until(() => turns.get(answerId), (t) => t !== undefined, 10_000, 'the runner to get the turn') as Promise<RunnerTurn>
/** The answer the platform started for a question, once it did. */
async function answerAfter(chatId: string, questionId: string): Promise<AgentChatMessage> {
  return until(
    async () => {
      const all = await chatMessages(chatId)
      const at = all.findIndex((m) => m.id === questionId)
      return at >= 0 ? all[at + 1] : undefined
    },
    (m) => m !== undefined && m.role === 'agent',
    10_000,
    'the answer of the waiting message',
  ) as Promise<AgentChatMessage>
}
const endedAnswer = (id: string) => until(() => statusOf(id), (m) => m.status !== 'streaming', 10_000, 'the answer to end')

/** A chat with an answer streaming (the runner holds it until the test ends it). */
async function streamingChat(who: Person = P.owner): Promise<{ chatId: string; first: SentAgentChatMessage; turn: RunnerTurn }> {
  const chatId = await newChat(who)
  const first = await sent(who, chatId, 'Which pages need a sign-in?')
  expect(first.delivered).toBe('started')
  const turn = await turnOf(first.answer.id)
  return { chatId, first, turn }
}

/** A ready file of the person's chat that no question took (as an upload leaves it). */
async function readyFile(chatId: string, who: Person = P.owner): Promise<string> {
  const objectId = Bun.randomUUIDv7()
  const attachmentId = Bun.randomUUIDv7()
  const name = `queued-${attachmentId.slice(-6)}.png`
  const sha = createHash('sha256').update(name).digest('hex')
  await w.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
    values (${objectId}, ${A}, 'agent_chat_attachment', 'objects', ${`orgs/${A}/agent_chat_attachment/${objectId}`}, ${`agent_chat:${chatId}`},
            ${name}, 'image/png', 1024, decode(${sha}, 'hex'), 'ready', ${who.userId}, now())`
  await w.t.admin`
    insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, object_id, name, content_type, size_bytes, sha256, status, width, height, ready_at)
    values (${attachmentId}, ${A}, ${chatId}, ${who.userId}, ${objectId}, ${name}, 'image/png', 1024, ${sha}, 'ready', 10, 10, now())`
  return attachmentId
}

// ── queue ───────────────────────────────────────────────────────────────────

describe('Queue', () => {
  test('a message sent while the answer streams waits, then runs after the answer ends, with the conversation before it', async () => {
    const { chatId, first, turn } = await streamingChat()
    const queued = await sent(P.owner, chatId, 'And the admin pages?', { delivery: 'queue' })
    expect(queued.delivered).toBe('queued')
    expect(queued.messageId).toBe(first.answer.id)
    expect(queued.question).toMatchObject({ role: 'person', status: 'queued', delivery: 'queue' })
    expect(queued.question.queuedAt).toBeString()
    // so that a page on another device sees that it does not have them all
    expect([first.messageCount, queued.messageCount]).toEqual([2, 3])
    // the chat shows it after the answer, which still streams; nothing else went to the runner
    const before = await chatMessages(chatId)
    expect(before.map((m) => [m.role, m.status])).toEqual([
      ['person', 'done'],
      ['agent', 'streaming'],
      ['person', 'queued'],
    ])
    expect(requests.filter((r) => r.chatId === chatId)).toHaveLength(1)
    const list = await api.call(P.owner, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`)
    expect(list.body.items.find((x: { id: string }) => x.id === chatId)).toMatchObject({ streaming: true, needsInput: false })

    turn.done('Only the sign-in page.')
    const second = await answerAfter(chatId, queued.question.id)
    const req = (await until(() => requests.filter((r) => r.chatId === chatId), (r) => r.length === 2, 10_000, 'the second turn'))[1]!
    expect(req.messageId).toBe(second.id)
    // the waiting message is the question of the new turn, after the first question and its answer
    const prompt = JSON.stringify(req)
    expect(prompt).toContain('And the admin pages?')
    expect(prompt.indexOf('Which pages need a sign-in?')).toBeLessThan(prompt.indexOf('Only the sign-in page.'))
    expect(prompt.indexOf('Only the sign-in page.')).toBeLessThan(prompt.lastIndexOf('And the admin pages?'))
    const now = await chatMessages(chatId)
    expect(now.map((m) => [m.role, m.status])).toEqual([
      ['person', 'done'],
      ['agent', 'done'],
      ['person', 'done'],
      ['agent', 'streaming'],
    ])
    // it keeps how it was sent; its turn started after the answer before it ended
    expect(now[2]).toMatchObject({ delivery: 'queue' })
    expect(Date.parse(now[2]!.createdAt)).toBeGreaterThanOrEqual(Date.parse(now[1]!.finishedAt!))
    expect(Date.parse(now[2]!.queuedAt!)).toBeLessThan(Date.parse(now[1]!.finishedAt!))
    ;(await turnOf(second.id)).done()
    await endedAnswer(second.id)
  })

  test('several wait in order, each after the answer before it; the fourth is refused (422 limit_reached)', async () => {
    const { chatId, turn } = await streamingChat()
    const q = [] as SentAgentChatMessage[]
    for (const text of ['second question', 'third question', 'fourth question']) q.push(await sent(P.owner, chatId, text, { delivery: 'queue' }))
    const fourth = await send(P.owner, chatId, 'fifth question', { delivery: 'queue' })
    expect(fourth.status).toBe(422)
    expect(fourth.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'queued_messages', max: 3 } })
    // a steer counts too
    expect((await send(P.owner, chatId, 'a steer', { delivery: 'steer' })).status).toBe(422)
    turn.done()
    for (const message of q) {
      const answer = await answerAfter(chatId, message.question.id)
      // only one answer streams at a time: the next one waits
      const waiting = (await chatMessages(chatId)).filter((m) => m.status === 'queued')
      expect(waiting).toHaveLength(q.length - q.indexOf(message) - 1)
      ;(await turnOf(answer.id)).done()
      await endedAnswer(answer.id)
    }
    const all = await chatMessages(chatId)
    expect(all.filter((m) => m.role === 'person').map((m) => m.text)).toEqual(['Which pages need a sign-in?', 'second question', 'third question', 'fourth question'])
    expect(all.every((m) => m.status === 'done')).toBe(true)
  })

  test('two sends at the limit at once: one waits, the other is refused', async () => {
    const { chatId, turn } = await streamingChat()
    await sent(P.owner, chatId, 'the first of the limit', { delivery: 'queue' })
    await sent(P.owner, chatId, 'the second of the limit', { delivery: 'queue' })
    const both = await Promise.all([send(P.owner, chatId, 'the third at once, a', { delivery: 'queue' }), send(P.owner, chatId, 'the third at once, b', { delivery: 'queue' })])
    expect(both.map((r) => r.status).sort()).toEqual([202, 422])
    expect((await chatMessages(chatId)).filter((m) => m.status === 'queued')).toHaveLength(3)
    await w.t.admin`update spec_agent_chat_messages set status = 'failed', error_code = 'limit_reached', finished_at = now() where chat_id = ${chatId} and status = 'queued'`
    turn.done()
  })

  test('a queued message counts in the answers of the day (429), and nothing streaming means a send starts at once', async () => {
    const { chatId, turn } = await streamingChat()
    const [row] = (await w.t.admin`
      select count(*)::int as n from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id
      where c.user_id = ${P.owner.userId} and m.role = 'agent' and m.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`) as Array<{ n: number }>
    cfg.chatTurnsPerPersonPerDay = row!.n + 1
    await sent(P.owner, chatId, 'one more today', { delivery: 'queue' })
    const over = await send(P.owner, chatId, 'past the day', { delivery: 'queue' })
    expect(over.status).toBe(429)
    expect(over.body.error).toMatchObject({ code: 'rate_limited' })
    // a steer is not an answer: it is not counted
    steerAnswer = () => ({ steered: true })
    expect((await sent(P.owner, chatId, 'steer within the day', { delivery: 'steer' })).delivered).toBe('steered')
    cfg.chatTurnsPerPersonPerDay = 1000
    await w.t.admin`update spec_agent_chat_messages set status = 'failed', error_code = 'limit_reached', finished_at = now() where chat_id = ${chatId} and status = 'queued'`
    turn.done()
    await endedAnswer(turn.req.messageId)
    // nothing streams: a send with a delivery is a question as any other
    const now = await sent(P.owner, chatId, 'nothing streams now', { delivery: 'queue' })
    expect(now.delivered).toBe('started')
    expect(now.question).toMatchObject({ status: 'done' })
    expect(now.question).not.toHaveProperty('delivery')
    ;(await turnOf(now.answer.id)).done()
    await endedAnswer(now.answer.id)
  })

  test('without a delivery a send while the answer streams is 409 turn_in_progress, as before; answers cannot wait', async () => {
    const { chatId, turn } = await streamingChat()
    const plain = await send(P.owner, chatId, 'no delivery')
    expect(plain.status).toBe(409)
    expect(plain.body.error).toMatchObject({ code: 'turn_in_progress' })
    const answers = await api.call(P.owner, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: turn.req.messageId, skipped: true, answers: [] }, delivery: 'queue' })
    expect(answers.status).toBe(400)
    turn.done()
    await endedAnswer(turn.req.messageId)
  })

  test('the answer ends failed, canceled or by the kill switch: the waiting message still runs after it', async () => {
    // failed
    const one = await streamingChat()
    const q1 = await sent(P.owner, one.chatId, 'after a failure', { delivery: 'queue' })
    one.turn.push({ kind: 'error', error: 'turn_failed', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001, toolCalls: 0 } })
    const a1 = await answerAfter(one.chatId, q1.question.id)
    ;(await turnOf(a1.id)).done()
    await endedAnswer(a1.id)

    // canceled by the person: the stop names the canceled answer, and the waiting message starts after it
    const two = await streamingChat()
    const q2 = await sent(P.owner, two.chatId, 'after a cancel', { delivery: 'queue' })
    const canceled = await api.call(P.owner, 'POST', `${chatPath(two.chatId)}/cancel`)
    expect(canceled.status).toBe(200)
    const a2 = await answerAfter(two.chatId, q2.question.id)
    // (the instance that ended it and the one that held it both tell the runner; each names the canceled answer)
    const told = cancels.filter((x) => x.chatId === two.chatId)
    expect(told.length).toBeGreaterThan(0)
    expect(told.every((x) => x.messageId === two.first.answer.id)).toBe(true)
    const t2 = await turnOf(a2.id)
    // the cancel of the first answer did not stop the second turn
    await Bun.sleep(300)
    expect((await statusOf(a2.id)).status).toBe('streaming')
    t2.done()
    await endedAnswer(a2.id)
  })
})

// ── steer ───────────────────────────────────────────────────────────────────

describe('Steer', () => {
  test('delivered into the running turn: the runner gets it in its section, and the next turn has it before the answer that read it', async () => {
    const { chatId, first, turn } = await streamingChat()
    const steer = await sent(P.owner, chatId, 'Only the admin pages, please', { delivery: 'steer' })
    expect(steer.delivered).toBe('steered')
    expect(steer.messageId).toBe(first.answer.id)
    expect(steer.question).toMatchObject({ status: 'done', delivery: 'steer', steeredInto: first.answer.id })
    const got = steers.filter((s) => s.chatId === chatId)
    expect(got).toHaveLength(1)
    expect(got[0]!.messageId).toBe(first.answer.id)
    expect(got[0]!.text).toContain('## The person adds, while you answer')
    expect(got[0]!.text).toContain('Only the admin pages, please')
    turn.done('The admin pages: settings and members.')
    await endedAnswer(first.answer.id)
    // nothing waited: no turn starts after the answer
    await Bun.sleep(300)
    expect(requests.filter((r) => r.chatId === chatId)).toHaveLength(1)
    // a new session gets the steer right before the answer that read it, with its note
    const next = await sent(P.owner, chatId, 'Thanks')
    const req = await until(() => requests.find((r) => r.messageId === next.answer.id), (r) => r !== undefined, 10_000, 'the next turn')
    const prompt = JSON.stringify(req)
    const steerAt = prompt.indexOf('Only the admin pages, please')
    expect(steerAt).toBeGreaterThan(prompt.indexOf('Which pages need a sign-in?'))
    expect(steerAt).toBeLessThan(prompt.indexOf('The admin pages: settings and members.'))
    expect(prompt).toContain(AGENT_CHAT_STEER_NOTE.slice(1, 40))
    ;(await turnOf(next.answer.id)).done()
    await endedAnswer(next.answer.id)
  })

  test('a turn that cannot take it: the steer waits, and runs after the answer as a queued message does', async () => {
    const { chatId, turn } = await streamingChat()
    steerAnswer = () => ({ steered: false })
    const steer = await sent(P.owner, chatId, 'Too late for this part', { delivery: 'steer' })
    expect(steer.delivered).toBe('queued')
    expect(steer.question).toMatchObject({ status: 'queued', delivery: 'steer' })
    expect(steer.question).not.toHaveProperty('steeredInto')
    turn.done()
    const answer = await answerAfter(chatId, steer.question.id)
    ;(await turnOf(answer.id)).done()
    await endedAnswer(answer.id)
  })

  test('the runner cannot be reached: the steer waits', async () => {
    const { chatId, turn } = await streamingChat()
    steerAnswer = () => {
      throw new Error('runner gone')
    }
    const steer = await sent(P.owner, chatId, 'Is the runner there?', { delivery: 'steer' })
    expect(steer.delivered).toBe('queued')
    turn.done()
    const answer = await answerAfter(chatId, steer.question.id)
    ;(await turnOf(answer.id)).done()
    await endedAnswer(answer.id)
  })

  test('the answer ended while the runner was asked: the steer starts at once as its own question', async () => {
    const { chatId, first, turn } = await streamingChat()
    steerAnswer = async () => {
      turn.done('Ended before the steer.')
      await endedAnswer(first.answer.id)
      return { steered: false }
    }
    const steer = await sent(P.owner, chatId, 'Arrives after the end', { delivery: 'steer' })
    expect(steer.delivered).toBe('started')
    expect(steer.question).toMatchObject({ status: 'done', delivery: 'steer' })
    expect(steer.answer).toMatchObject({ role: 'agent', status: 'streaming' })
    expect(steer.messageId).toBe(steer.answer.id)
    ;(await turnOf(steer.answer.id)).done()
    await endedAnswer(steer.answer.id)
  })

  test('a steer is text only: references, files, a skill or a context are refused (400); so are answers', async () => {
    const { chatId, turn } = await streamingChat()
    const file = await readyFile(chatId)
    for (const extra of [
      { references: [{ kind: 'workItem', id: Bun.randomUUIDv7() }] },
      { attachmentIds: [file] },
      { skillId: Bun.randomUUIDv7() },
      { context: null },
    ]) {
      const res = await send(P.owner, chatId, 'steer with more', { delivery: 'steer', ...extra })
      expect(res.status).toBe(400)
      expect(res.body.error).toMatchObject({ code: 'validation_failed' })
    }
    expect((await send(P.owner, chatId, 'bad delivery', { delivery: 'later' })).status).toBe(400)
    expect((await send(P.owner, chatId, '   ', { delivery: 'steer' })).status).toBe(400)
    expect((await send(P.owner, chatId, 'x'.repeat(10_001), { delivery: 'steer' })).status).toBe(400)
    turn.done()
    await endedAnswer(turn.req.messageId)
  })
})

// ── refusals, removal and the kill switch ───────────────────────────────────

describe('when it cannot start, Remove, and the kill switch', () => {
  test("refused when the answer ends (the organisation's cost of the day): each waiting message is failed with limit_reached", async () => {
    const { chatId, turn } = await streamingChat()
    const a = await sent(P.owner, chatId, 'no money left', { delivery: 'queue' })
    const b = await sent(P.owner, chatId, 'none for me either', { delivery: 'queue' })
    cfg.orgDailyCostUsd = 0
    turn.done()
    await until(() => statusOf(b.question.id), (m) => m.status === 'failed', 10_000, 'both to fail')
    for (const m of [a, b]) expect(await statusOf(m.question.id)).toMatchObject({ status: 'failed', errorCode: 'limit_reached' })
    const all = await chatMessages(chatId)
    expect(all.at(-1)).toMatchObject({ status: 'failed', errorCode: 'limit_reached', delivery: 'queue' })
    expect(all.filter((m) => m.status === 'streaming')).toEqual([])
    expect(requests.filter((r) => r.chatId === chatId)).toHaveLength(1)
    // a failed one can be removed
    expect((await api.call(P.owner, 'DELETE', `${chatPath(chatId)}/queued/${a.question.id}`)).status).toBe(204)
  })

  test('the kill switch specs.agent_chat_queue: sending with a delivery while an answer streams is 403; one waiting fails with feature_disabled; Remove still works', async () => {
    const { chatId, turn } = await streamingChat()
    const waiting = await sent(P.owner, chatId, 'queued before the switch', { delivery: 'queue' })
    const other = await sent(P.owner, chatId, 'removed after the switch', { delivery: 'queue' })
    flags.queue = false
    const off = await send(P.owner, chatId, 'after the switch', { delivery: 'queue' })
    expect(off.status).toBe(403)
    expect(off.body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.agent_chat_queue' } })
    expect((await api.call(P.owner, 'DELETE', `${chatPath(chatId)}/queued/${other.question.id}`)).status).toBe(204)
    turn.done()
    await until(() => statusOf(waiting.question.id), (m) => m.status === 'failed', 10_000, 'the waiting message to fail')
    expect(await statusOf(waiting.question.id)).toMatchObject({ status: 'failed', errorCode: 'feature_disabled' })
    // the switch back on: a question starts as usual
    flags.queue = true
    const next = await sent(P.owner, chatId, 'switch back on')
    ;(await turnOf(next.answer.id)).done()
    await endedAnswer(next.answer.id)
  })

  test('GRN-7: a Plan first question waits as one and its turn reads only; with specs.agent_plan_first off by then it fails feature_disabled and the next one starts', async () => {
    const { chatId, turn } = await streamingChat()
    const plan = await sent(P.owner, chatId, 'Plan the admin pages.', { delivery: 'queue', planOnly: true })
    expect(plan.question).toMatchObject({ status: 'queued', planOnly: true })
    turn.done()
    const answer = await answerAfter(chatId, plan.question.id)
    expect(answer.planOnly).toBe(true)
    const req = (await turnOf(answer.id)).req
    expect(req.prompt).toContain('## Plan first')
    const [row] = (await w.t.admin`select t.scopes from oauth_tokens t where t.agent_chat_message_id = ${answer.id}`) as Array<{ scopes: string[] }>
    expect(row!.scopes).toEqual(['specs:read'])
    // the switch goes off while a Plan first question waits: it is failed, and the plain one after it starts
    const off = await sent(P.owner, chatId, 'Plan the reports.', { delivery: 'queue', planOnly: true })
    const plain = await sent(P.owner, chatId, 'Just list the reports.', { delivery: 'queue' })
    flags.planFirst = false
    const refused = await send(P.owner, chatId, 'Plan the exports.', { delivery: 'queue', planOnly: true })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.agent_plan_first' } })
    ;(await turnOf(answer.id)).done()
    expect(await until(() => statusOf(off.question.id), (m) => m.status === 'failed', 10_000, 'the Plan first message to fail')).toMatchObject({ errorCode: 'feature_disabled' })
    const next = await answerAfter(chatId, plain.question.id)
    expect(next.planOnly).toBeUndefined()
    ;(await turnOf(next.id)).done()
    await endedAnswer(next.id)
  })

  test("#1123: a button's request that waits keeps what it is for: its turn has a workflow's time; a steer has none", async () => {
    const { chatId, turn } = await streamingChat()
    const fill = await sent(P.owner, chatId, 'Fill the list for closing the old system.', { delivery: 'queue', task: 'propose_closing' })
    const plain = await sent(P.owner, chatId, 'And the next one?', { delivery: 'queue' })
    expect((await send(P.owner, chatId, 'Fill the list.', { delivery: 'steer', task: 'propose_closing' })).status).toBe(400)
    turn.done()
    const answer = await answerAfter(chatId, fill.question.id)
    const filling = await turnOf(answer.id)
    expect([filling.req.maxCostUsd, filling.req.timeoutMs]).toEqual([5, 900_000])
    filling.done()
    const after = await turnOf((await answerAfter(chatId, plain.question.id)).id)
    expect([after.req.maxCostUsd, after.req.timeoutMs]).toEqual([0.5, 60_000])
    after.done()
    await endedAnswer((await answerAfter(chatId, plain.question.id)).id)
  })

  test('the kill switch specs.agent_chat stops the answer: a waiting message is failed with feature_disabled, not started', async () => {
    const { chatId, first } = await streamingChat()
    const waiting = await sent(P.owner, chatId, 'queued before Ask the agent went off', { delivery: 'queue' })
    flags.chat = false
    await endedAnswer(first.answer.id)
    expect(await statusOf(first.answer.id)).toMatchObject({ status: 'canceled', errorCode: 'feature_disabled' })
    expect(await until(() => statusOf(waiting.question.id), (m) => m.status === 'failed', 10_000, 'the waiting message to fail')).toMatchObject({ errorCode: 'feature_disabled' })
    flags.chat = true
  })

  test('Remove: only the owner, only a message that waits; its files go back to the box', async () => {
    const { chatId, turn } = await streamingChat()
    const file = await readyFile(chatId)
    const queued = await sent(P.owner, chatId, 'with a file', { delivery: 'queue', attachmentIds: [file] })
    expect((queued.question.attachments ?? []).map((a) => a.id)).toEqual([file])
    const path = `${chatPath(chatId)}/queued/${queued.question.id}`
    // another person of the project, a viewer, and another organisation's owner do not find it
    for (const who of [P.editor, P.viewer, c.members.B.owner]) expect((await api.call(who, 'DELETE', path)).status).toBe(404)
    // the answer, the first question, and a message of another chat are not waiting messages of this chat
    expect((await api.call(P.owner, 'DELETE', `${chatPath(chatId)}/queued/${turn.req.messageId}`)).status).toBe(404)
    const firstQuestion = (await chatMessages(chatId))[0]!
    expect((await api.call(P.owner, 'DELETE', `${chatPath(chatId)}/queued/${firstQuestion.id}`)).status).toBe(404)
    const other = await newChat()
    expect((await api.call(P.owner, 'DELETE', `${chatPath(other)}/queued/${queued.question.id}`)).status).toBe(404)
    expect((await api.call(P.owner, 'DELETE', `${chatPath(chatId)}/queued/not-a-uuid`)).status).toBe(400)

    expect((await api.call(P.owner, 'DELETE', path)).status).toBe(204)
    expect((await chatMessages(chatId)).map((m) => m.id)).not.toContain(queued.question.id)
    expect((await api.call(P.owner, 'DELETE', path)).status).toBe(404)
    // the file is the box's again: the next question may take it
    const [att] = (await w.t.admin`select message_id as "messageId" from spec_agent_chat_attachments where id = ${file}`) as Array<{ messageId: string | null }>
    expect(att!.messageId).toBeNull()
    const again = await sent(P.owner, chatId, 'the file again', { delivery: 'queue', attachmentIds: [file] })
    turn.done()
    const answer = await answerAfter(chatId, again.question.id)
    // started: no longer removable
    const started = await api.call(P.owner, 'DELETE', `${chatPath(chatId)}/queued/${again.question.id}`)
    expect(started.status).toBe(409)
    expect(started.body.error).toMatchObject({ code: 'not_queued' })
    ;(await turnOf(answer.id)).done()
    await endedAnswer(answer.id)
  })

  test("another person's chat: a send with a delivery is 404, as any send", async () => {
    const { chatId, turn } = await streamingChat()
    expect((await send(P.editor, chatId, 'not my chat', { delivery: 'queue' })).status).toBe(404)
    expect((await send(c.members.B.owner, chatId, 'not my organisation', { delivery: 'steer' })).status).toBe(404)
    turn.done()
    await endedAnswer(turn.req.messageId)
  })

  test('a deleted chat starts nothing that waited', async () => {
    const { chatId, first } = await streamingChat()
    const waiting = await sent(P.owner, chatId, 'the chat goes', { delivery: 'queue' })
    expect((await api.call(P.owner, 'DELETE', chatPath(chatId))).status).toBe(204)
    await endedAnswer(first.answer.id)
    await Bun.sleep(300)
    expect(await statusOf(waiting.question.id)).toMatchObject({ status: 'queued' })
    expect(requests.filter((r) => r.chatId === chatId)).toHaveLength(1)
  })

  test('an instance that shuts down leaves the waiting message to the job, which starts it', async () => {
    const { chatId, first } = await streamingChat()
    const waiting = await sent(P.owner, chatId, 'the instance goes', { delivery: 'queue' })
    // as `stopAgentChatTurns` ends what it holds
    await finishTurn(env, { orgId: A, messageId: first.answer.id, status: 'failed', errorCode: 'lost', queue: 'later' })
    expect(await statusOf(waiting.question.id)).toMatchObject({ status: 'queued' })
    const [job] = (await w.t.admin`select id, payload from jobs where kind = ${AGENT_CHAT_QUEUE_JOB} and payload->>'chatId' = ${chatId}`) as Array<{ id: string; payload: { chatId: string } }>
    expect(job?.payload).toEqual({ chatId })
    const registry = new JobRegistry()
    registerAgentChatTurnJobs(registry)
    const ctx = { jobId: 'j', kind: AGENT_CHAT_QUEUE_JOB, orgId: A, attempt: 1, maxAttempts: 3, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue: {} as never, now: () => new Date() }
    await registry.get(AGENT_CHAT_QUEUE_JOB)!.handler({ chatId }, ctx)
    const answer = await answerAfter(chatId, waiting.question.id)
    ;(await turnOf(answer.id)).done()
    await endedAnswer(answer.id)
    // a second run finds nothing to start
    await registry.get(AGENT_CHAT_QUEUE_JOB)!.handler({ chatId }, ctx)
    expect(requests.filter((r) => r.chatId === chatId)).toHaveLength(2)
  })
})

// ── what the person keeps ───────────────────────────────────────────────────

describe('the export and the share copy', () => {
  test('the export has what still waits at the end, below the question asked before it', async () => {
    const { chatId, first, turn } = await streamingChat()
    const next = await sent(P.owner, chatId, 'Asked next', { delivery: 'queue' })
    const last = await sent(P.owner, chatId, 'Waits longer', { delivery: 'queue' })
    turn.done('The first answer.')
    await endedAnswer(first.answer.id)
    const second = await answerAfter(chatId, next.question.id)
    const text = String((await api.call(P.owner, 'GET', `${chatPath(chatId)}/export.md`)).text)
    expect(text.indexOf('The first answer.')).toBeLessThan(text.indexOf('Asked next'))
    expect(text.indexOf('Asked next')).toBeLessThan(text.indexOf('Waits longer'))
    for (const answer of [second, null]) {
      const id = (answer ?? (await answerAfter(chatId, last.question.id))).id
      ;(await turnOf(id)).done()
      await endedAnswer(id)
    }
  })

  test('the export says what waits and what a steer was; the share copy leaves waiting messages out and puts a steer before its answer', async () => {
    const { chatId, first, turn } = await streamingChat()
    await sent(P.owner, chatId, 'Read during the answer', { delivery: 'steer' })
    turn.done('The answer that read it.')
    await endedAnswer(first.answer.id)
    const second = await sent(P.owner, chatId, 'A second question')
    const waiting = await sent(P.owner, chatId, 'Still waiting', { delivery: 'queue' })
    const md = await api.call(P.owner, 'GET', `${chatPath(chatId)}/export.md`)
    expect(md.status).toBe(200)
    const text = String(md.text)
    expect(text).toContain('_Sent while the agent answered; the answer below read it._')
    expect(text.indexOf('Read during the answer')).toBeLessThan(text.indexOf('The answer that read it.'))
    expect(text).toContain('_Waiting for the answer before it to end when this file was made._')
    const rows = await w.t.db.withOrg(A, (tx) => readMessages(tx, chatId))
    const copy = snapshotOf(rows).messages
    expect(copy.map((m) => m.text)).toEqual(['Which pages need a sign-in?', 'Read during the answer', 'The answer that read it.'])
    expect(copy.map((m) => m.text)).not.toContain('Still waiting')
    expect(waiting.question.status).toBe('queued')
    // the personal export: each message with its delivery, the answer a steer went into and when it was sent
    const files: Record<string, unknown> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: P.owner.userId,
      db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(),
      deps: {},
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const exported = (files['agent-chats.json'] as Array<{ id: string; messages: Array<{ text: string; status: string; delivery: string | null; steeredInto: string | null; queuedAt: string | null }> }>).find((c) => c.id === chatId)!
    const byText = (t: string) => exported.messages.find((m) => m.text === t)!
    expect(byText('Read during the answer')).toMatchObject({ status: 'done', delivery: 'steer', steeredInto: first.answer.id })
    expect(byText('Read during the answer').queuedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(byText('Still waiting')).toMatchObject({ status: 'queued', delivery: 'queue', steeredInto: null })
    expect(byText('A second question')).toMatchObject({ delivery: null, steeredInto: null, queuedAt: null })
    ;(await turnOf(second.answer.id)).done()
    const answer = await answerAfter(chatId, waiting.question.id)
    ;(await turnOf(answer.id)).done()
    await endedAnswer(answer.id)
  })
})
