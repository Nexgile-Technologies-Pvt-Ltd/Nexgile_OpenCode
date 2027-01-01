/**
 * TIM-1 on PostgreSQL, from the route to the runner and back: a request to write that takes more than one turn. The runner is PLT-15's
 * `createFakeRunnerCalls`, and a scripted model writes with the real tools of `/mcp`, with the token of its turn.
 *
 * - One answer goes on in parts until all that was planned is there: one card with the whole page, one text, the cost of all parts.
 * - What was handed in stays, however a part ends: its time, its money, an error, a server that is gone, thirty ends chosen at random.
 * - It ends where it has to: the hour, the money of the request and of the day, rights that were taken away, a sign-out everywhere, nothing new
 *   twice, Stop. It says why, and what the rest will cost.
 * - A page on a card grows with `goesOn`, also in a later answer of the chat, with its sources and its ids; two pieces at the same moment both arrive.
 * - Whoever did not see the end is told of it, once.
 * - With `specs.full_depth` off, or without the right to write, an answer is one turn as before.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { AgentChatDeltaEvent, AgentChatDoneEvent, SentAgentChatMessage, type AgentChatMessage } from '@nexgile/platform-client'
import { checkSpecAgentChatRequest, type SpecAgentChatEvent, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab } from '../../collab/index.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { casesFor, putProjectCases, readCaseList, resetProjectCases } from '../../requirement-cases/list.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { AGENT_CHAT_WATCHDOG_JOB, type AgentChatEnv } from '../service.ts'
import { agentChatTurns, agentChatTurnsIdle, registerAgentChatTurnJobs, type AgentChatTurnsDeps } from '../turns.ts'
import { AGENT_CHAT_WORK_NOTICE_JOB, registerAgentChatWorkNoticeJob } from '../work-notice.ts'
import type { StoredWork } from '../work.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-tim1'
const DEFAULTS = {
  jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 50, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000,
  chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30,
  chatCommentsPerTurn: 20,
}

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
/** The app that the people of a test use: with its own count of requests. */
let front: WorldApp
let env: AgentChatEnv
let runner: FakeRunnerCalls
let sctx: SpecsContext
let cfg: SpecsAgentConfig
let A = ''
let projectId = ''
let requirementsId = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'second', Person>
const apps: WorldApp[] = []
let collab: Awaited<ReturnType<typeof startCollab>> | null = null
/** How far the chat's clock is ahead. */
let ahead = 0
/** The server that would hold the next part is gone the moment it has it. */
let nobodyHolds = false
const registry = new JobRegistry()

/** Texts that must never be in a log line, an audit row or a job. */
const secrets: string[] = []
const kept = (text: string) => (secrets.push(text), text)

// ── the scripted model ──────────────────────────────────────────────────────

interface ToolAnswer {
  isError: boolean
  text: string
  result: Record<string, unknown>
}
interface Turn {
  req: SpecAgentChatRequest
  part: number
  call(name: string, args: Record<string, unknown>): Promise<ToolAnswer>
  push(event: Partial<SpecAgentChatEvent> & Pick<SpecAgentChatEvent, 'kind'>): void
  say(text: string): void
  /** The part ends because its time is over. */
  over(costUsd?: number, text?: string): void
  done(text: string, costUsd?: number): void
  fail(error: NonNullable<SpecAgentChatEvent['error']>, costUsd?: number): void
}
type Model = (t: Turn) => Promise<void> | void
const models = new Map<string, Model>()
const requests: SpecAgentChatRequest[] = []
const cancels: Array<{ chatId: string; messageId: string }> = []

async function mcpCall(token: string, name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: Record<string, unknown> }
    return { isError: r.isError === true, text: r.content.map((x) => x.text ?? '').join('\n'), result: r.structuredContent ?? {} }
  } finally {
    await client.close()
  }
}

function play(req: SpecAgentChatRequest): void {
  let seq = 0
  let said = ''
  const push: Turn['push'] = (event) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, ...(req.part === undefined ? {} : { part: req.part }), seq: ++seq, ...event }])
  const usage = (costUsd: number) => ({ inputTokens: 1000, outputTokens: 100, costUsd, model: 'deepseek-chat', toolCalls: 2 })
  const t: Turn = {
    req,
    part: req.part ?? 1,
    call: (name, args) => mcpCall(req.mcp!.token, name, args),
    push,
    say(text) {
      said += text
      push({ kind: 'delta', text })
    },
    over: (costUsd = 0.1, text = said) => push({ kind: 'done', text, partOver: true, usage: usage(costUsd) }),
    done: (text, costUsd = 0.1) => push({ kind: 'done', text, usage: usage(costUsd) }),
    fail: (error, costUsd = 0.1) => push({ kind: 'error', error, usage: usage(costUsd) }),
  }
  const model = models.get(req.chatId) ?? ((turn: Turn) => turn.done('Here is the answer.'))
  void Promise.resolve()
    .then(async () => {
      // the rules of a kind of page are read once in an answer, whatever part it is
      if (t.part === 1 && req.mcp) for (const name of ['requirements-writing-rules']) await t.call('read_skill', { project: 'TIM', skill: name })
      await model(t)
    })
    .catch((err: unknown) => {
      failures.push(err)
      t.fail('turn_failed')
    })
}
/** What went wrong in a script: shown by `ended`. */
const failures: unknown[] = []

const requirement = (n: number, title: string, words = 'the system SHALL do it at once') => `### Requirement ${n}: ${title}\n\n**User story:** As a clerk, I want ${title.toLowerCase()}, so that I am quick.\n\n#### Acceptance criteria\n\n1. WHEN a clerk asks for it, ${words}.`
const TITLES = ['Match an invoice', 'Match in part', 'Say what differs', 'Hold a payment', 'Release a payment', 'Ask the buyer', 'Close the month', 'Show the history', 'Export the list', 'Warn of a duplicate', 'Set a tolerance', 'Read a scan', 'Undo a match', 'Tell the supplier']
const pieceOf = (from: number, to: number) => `## Requirements\n\n${TITLES.slice(from, to).map((title, i) => requirement(from + i + 1, title)).join('\n\n')}`
const page = (title: string, markdown: string, more: Record<string, unknown> = {}) => ({ type: 'spec', title, markdown, summary: 'What the matching of invoices does', ...more })

// ── the world ───────────────────────────────────────────────────────────────

const flip = async (on: boolean) => {
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'TIM-1 test' })
  await Promise.all([w.deps.flags.refresh(), api.deps.flags.refresh(), front?.deps.flags.refresh()])
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tim')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.second = await w.signIn(`tim-second-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.second, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const installationId = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const repo = `Acme-${Date.now().toString(36)}/App`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${String(Date.now() + 1)}, ${repo}, 'main', true, ${`https://github.test/${repo}`}, ${`https://github.test/${repo}.git`}, ${now}, ${now})`
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Longer work', key: 'TIM', description: 'TIM-1', visibility: 'private' })).id
      for (const p of [P.editor, P.second]) await putMember(tx, sctx, actor, projectId, p.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, projectId, { name: 'Payments', type: 'feature', markdown: { requirements: `# Requirements Document: Payments\n\n## Requirements\n\n${requirement(1, 'Pay an invoice')}\n` } })
      requirementsId = made.documents.find((d) => d.kind === 'requirements')!.id
      await connectRepository(tx, sctx, actor, projectId, { gitRepositoryId })
    },
    { userId: P.owner.userId },
  )
  const workspaceId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${workspaceId}, ${A}, 'Longer work agent', ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${workspaceId} where id = ${projectId}`

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codebaseIndex:status', () => [{ repository: repo, state: 'ready', fileCount: 1, fileTotal: 1, commit: 'c'.repeat(40) }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = checkSpecAgentChatRequest(args[1])
    requests.push(req)
    if (req.mcp) kept(req.mcp.token)
    play(req)
    return { sessionId: `session-${req.chatId}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  runner.onCall('specs:agentChatCancel', (args) => {
    cancels.push({ chatId: String(args[1]), messageId: String(args[2]) })
    return { stopped: false }
  })

  api = w.app()
  apps.push(api)
  await shareAiConnection(api, P.owner, A)
  await flip(true)
  // the settings of a server, with the values that these tests change
  cfg = { ...agentChatEnvOf(api.deps).config, ...DEFAULTS }
  const deps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      async createAgentWorkspace() {
        throw new Error('the project has its workspace')
      },
      async setAgentWorkspaceRepositories() {
        return { added: [], removed: [] }
      },
    },
    toolFlag: (key) => (key === 'specs.full_depth' ? api.deps.flags.isEnabled(key, { orgId: A }) : key !== 'specs.agent_helpers'),
    mcpUrl: DEFAULTS.mcpUrl,
    flushMs: 20,
    statusPollMs: 100,
    flagPollMs: 100,
    busyRetryMs: 50,
  }
  const turns = agentChatTurns(deps)
  env = {
    ...agentChatEnvOf(api.deps),
    config: cfg,
    now: () => Date.now() + ahead,
    flagEnabled: (key) => (key === 'specs.full_depth' ? api.deps.flags.isEnabled(key, { orgId: A }) : true),
    startTurn: (t) => void (nobodyHolds ? undefined : turns.start(env, t)),
    stopTurn: (t) => turns.stop(env, t),
  }
  configureAgentChat(env)
  registerAgentChatTurnJobs(registry)
  registerAgentChatWorkNoticeJob(registry, () => createSpecsNotifier(api.deps.notifier))
  // the co-editing service places the suggestions (SPC-02)
  collab = await startCollab({
    db: w.t.db,
    config: { ...api.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 },
    logger: w.deps.logger,
    authenticator: api.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => Date.now(),
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  await collab?.close()
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.agent_chat.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const payloads = ((await w.t.admin`select payload::text as t from jobs where kind like 'agent_chat.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = secrets.filter((s) => logs.includes(s) || audit.includes(s) || payloads.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

beforeEach(async () => {
  front = w.app()
  apps.push(front)
  await front.deps.flags.refresh()
  Object.assign(cfg, DEFAULTS)
  ahead = 0
  nobodyHolds = false
  failures.length = 0
})

// ── helpers ─────────────────────────────────────────────────────────────────

const chatPath = (id: string) => `/api/v1/orgs/${A}/agent-chats/${id}`

async function newChat(who: Person, model?: Model): Promise<string> {
  const res = await front.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  if (model) models.set(res.body.chat.id as string, model)
  return res.body.chat.id as string
}

async function sent(who: Person, chatId: string, text: string, extra: Record<string, unknown> = {}): Promise<string> {
  let res = await front.call(who, 'POST', `${chatPath(chatId)}/messages`, { text: kept(text), ...extra })
  while (res.status === 429) {
    await Bun.sleep(1000 * Number(res.body.error.details.retryAfterSeconds))
    res = await front.call(who, 'POST', `${chatPath(chatId)}/messages`, { text, ...extra })
  }
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  return SentAgentChatMessage.parse(res.body).messageId
}

/** A chat of its own, a request to write, and the model that answers it. */
async function asked(who: Person, model: Model, text = 'Write a complete requirements document for the matching of invoices'): Promise<{ chatId: string; messageId: string }> {
  const chatId = await newChat(who, model)
  return { chatId, messageId: await sent(who, chatId, text) }
}

interface Row {
  status: string
  text: string
  errorCode: string | null
  costUsd: string | null
  maxCostUsd: string | null
  work: StoredWork | null
}
async function row(messageId: string): Promise<Row> {
  const [r] = (await w.t.admin`select status, text, error_code as "errorCode", cost_usd::text as "costUsd", max_cost_usd::text as "maxCostUsd", work from spec_agent_chat_messages where id = ${messageId}`) as Row[]
  if (!r) throw new Error('no such message')
  return r
}

async function until<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, what: string, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v)?.slice(0, 600)}; ${failures.map(String).join('; ')}`)
    await Bun.sleep(20)
  }
}

/** The answer as its person reads it, once it ended. */
async function ended(who: Person, { chatId, messageId }: { chatId: string; messageId: string }, timeoutMs = 20_000): Promise<AgentChatMessage> {
  await until(() => row(messageId), (r) => r.status !== 'streaming', 'the answer to end', timeoutMs)
  expect(failures).toEqual([])
  return shown(who, { chatId, messageId })
}
async function shown(who: Person, { chatId, messageId }: { chatId: string; messageId: string }): Promise<AgentChatMessage> {
  const res = await front.call(who, 'GET', chatPath(chatId))
  if (res.status !== 200) throw new Error(`read answered ${res.status} ${res.text}`)
  return (res.body.messages as AgentChatMessage[]).find((m) => m.id === messageId)!
}
const partsOf = (messageId: string) => requests.filter((r) => r.messageId === messageId)
const cards = (m: AgentChatMessage) => m.proposals.flatMap((p) => (p.kind === 'document' ? [p] : []))
const titlesOf = (markdown: string) => [...markdown.matchAll(/^### Requirement \d+: (.+)$/gm)].map((m) => m[1]!)

/** The watchdog's looks at the answer that are due at the chat's clock, as the worker runs them. */
async function look(messageId: string): Promise<void> {
  const due = (await w.t.admin`
    delete from jobs where kind = ${AGENT_CHAT_WATCHDOG_JOB} and payload ->> 'messageId' = ${messageId} and run_at <= ${new Date(Date.now() + ahead)} returning payload`) as Array<{ payload: Record<string, unknown> }>
  const ctx = { jobId: 'j', kind: AGENT_CHAT_WATCHDOG_JOB, orgId: A, attempt: 1, maxAttempts: 3, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue: { enqueue: async () => ({ id: 'j', deduped: false }) } as never, now: () => new Date(Date.now() + ahead) }
  for (const { payload } of due) await registry.get(AGENT_CHAT_WATCHDOG_JOB)!.handler(payload, ctx)
}

/** DPH-5: how often somebody is asked to look whether the pages of an answer are complete. */
const looksAt = async ({ messageId }: { messageId: string }) => ((await w.t.admin`select count(*)::int as n from jobs where kind = 'specs.depth_check.start' and payload ->> 'messageId' = ${messageId}`) as Array<{ n: number }>)[0]!.n

const metric = (outcome: string) => Number(api.deps.metrics.registry.render().split('\n').find((l) => l.startsWith(`specs_agent_chat_writing_total{outcome="${outcome}"}`))?.split(' ').at(-1) ?? 0)

// ── the tests ───────────────────────────────────────────────────────────────

describe('a request to write goes on until all is written', () => {
  test('a page of nine requirements in four parts is one answer with one card, one text and the cost of all of it', async () => {
    const written = metric('written')
    const a = await asked(P.editor, async (t) => {
      const from = (t.part - 1) * 3
      if (t.part === 1) t.say('I write the page.')
      if (t.part <= 3) {
        const made = await t.call('propose_document', page('Invoice matching', pieceOf(from, from + 3), t.part === 1 ? { outline: TITLES.slice(0, 9) } : { goesOn: true }))
        expect(made.isError, made.text).toBe(false)
        expect(made.result).toEqual({ proposal: { id: 'p1', kind: 'document' } })
        if (t.part < 3) expect(made.text).toContain(`Still to write of your outline: "${TITLES[from + 3]}"`)
        else expect(made.text).not.toContain('Still to write')
        return t.over(0.5)
      }
      t.done('Nine requirements are on the card. Look at the tolerance first.', 0.25)
    })
    const m = await ended(P.editor, a)
    expect(m.status).toBe('done')
    expect(m.text).toBe('I write the page.\n\nNine requirements are on the card. Look at the tolerance first.')
    expect(m.costUsd).toBe(1.75)
    expect(cards(m)).toHaveLength(1)
    expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 9))
    expect(m.work).toMatchObject({ part: 4, endedWhy: 'done', costUsd: 1.75, maxCostUsd: 10, pages: [{ title: 'Invoice matching', proposalId: 'p1', unit: 'requirements', written: 9, planned: 9, left: [] }] })
    expect(partsOf(a.messageId).map((r) => r.part)).toEqual([1, 2, 3, 4])
    // each part is told what is there, and what is left
    const second = partsOf(a.messageId)[1]!
    for (const prompt of [second.prompt, second.followUp]) {
      expect(prompt).toContain('## The work goes on (part 2)')
      expect(prompt).toContain('there are 3 requirements: Match an invoice; Match in part; Say what differs.')
      expect(prompt).toContain('Still to write: Hold a payment; Release a payment')
    }
    expect(partsOf(a.messageId)[0]!.prompt).not.toContain('The work goes on')
    expect(metric('written')).toBe(written + 1)
    const [audit] = (await w.t.admin`select details from audit_events where action = 'specs.agent_chat.turn_finished' and target_id = ${a.chatId}`) as Array<{ details: Record<string, unknown> }>
    expect(audit?.details).toMatchObject({ parts: 4, work_ended: 'done' })
    // a second agent looks at the page once all of it is there
    expect(await looksAt(a)).toBe(1)
  })

  test('the page of its person hears of the cost, of the card and of what is written while it runs, and at the end the same as a page that is opened then', async () => {
    let go: () => void = () => {}
    const opened = new Promise<void>((r) => (go = r))
    const a = await asked(P.editor, async (t) => {
      if (t.part === 1) await opened
      const n = t.part - 1
      t.push({ kind: 'usage', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.2, toolCalls: 1 } })
      await Bun.sleep(150)
      const made = await t.call('propose_document', page('Watched', pieceOf(n, n + 1), n === 0 ? { outline: TITLES.slice(0, 3) } : { goesOn: true }))
      expect(made.isError, made.text).toBe(false)
      await Bun.sleep(150)
      if (n < 2) return t.over(0.3)
      t.done('Three requirements.', 0.3)
    })
    const res = await front.fetch(`${BASE}${chatPath(a.chatId)}/events`, { headers: { cookie: P.editor.cookie, accept: 'text/event-stream' } })
    expect(res.status).toBe(200)
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    go()
    let text = ''
    const decoder = new TextDecoder()
    while (!text.includes('event: done')) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    await until(() => row(a.messageId), (r) => r.status !== 'streaming', 'the end')
    await reader.cancel().catch(() => undefined)
    const events = text.split('\n\n').flatMap((block) => {
      const data = /^data: (.*)$/m.exec(block)?.[1]
      return data ? [{ event: /^event: (.*)$/m.exec(block)![1]!, data: JSON.parse(data) as unknown }] : []
    })
    const deltas = events.filter((e) => e.event === 'delta').map((e) => AgentChatDeltaEvent.parse(e.data))
    expect(deltas.map((d) => d.seq)).toEqual(deltas.map((d) => d.seq).toSorted((x, y) => x - y))
    const works = deltas.flatMap((d) => (d.work ? [d.work] : []))
    expect([...new Set(works.map((x) => x.costUsd))]).toEqual([0, 0.2, 0.3, 0.5, 0.6, 0.8])
    expect([...new Set(works.map((x) => x.pages[0]?.written ?? 0))]).toEqual([0, 1, 2, 3])
    // a card comes only when it changed
    expect(deltas.flatMap((d) => (d.proposals ? [cards({ proposals: d.proposals } as AgentChatMessage).map((p) => titlesOf(p.markdown).length)] : []))).toEqual([[], [1], [2], [3]])
    const last = AgentChatDoneEvent.parse(events.at(-1)!.data).message
    expect(last).toEqual(await shown(P.editor, a))
    expect(failures).toEqual([])
  })

  test('words that ask to write are told to the agent as such, unless the person said in another way how to work', async () => {
    const TOLD = '## The person asks you to write'
    const once: Model = async (t) => {
      await t.call('propose_document', page('Told how to work', pieceOf(0, 1), { outline: TITLES.slice(0, 1) }))
      t.done('It is there.', 0.01)
    }
    const a = await asked(P.editor, once)
    await ended(P.editor, a)
    expect(partsOf(a.messageId)[0]!.prompt).toContain(TOLD)
    expect(partsOf(a.messageId)[0]!.prompt.indexOf(TOLD)).toBeLessThan(partsOf(a.messageId)[0]!.prompt.indexOf('## The question'))
    for (const [text, extra] of [['What does the matching of invoices do?', {}], ['Write a page about the matching of invoices', { planOnly: true }]] as const) {
      const chatId = await newChat(P.editor, async (t) => t.done('An answer.', 0.01))
      const messageId = await sent(P.editor, chatId, text, extra)
      await ended(P.editor, { chatId, messageId })
      expect(partsOf(messageId)[0]!.prompt).not.toContain(TOLD)
    }
  })

  test('two pieces at the same moment both arrive, and a piece that comes twice is there once', async () => {
    const a = await asked(P.editor, async (t) => {
      const first = await t.call('propose_document', page('Parallel pieces', pieceOf(0, 2), { outline: TITLES.slice(0, 8) }))
      expect(first.isError, first.text).toBe(false)
      const answers = await Promise.all([[2, 4], [4, 6], [6, 8], [2, 4]].map(([from, to]) => t.call('propose_document', page('Parallel pieces', pieceOf(from!, to!), { goesOn: true }))))
      expect(answers.map((r) => r.isError)).toEqual([false, false, false, false])
      t.done('All eight are there.')
    })
    const m = await ended(P.editor, a)
    expect(cards(m)).toHaveLength(1)
    expect(titlesOf(cards(m)[0]!.markdown).toSorted()).toEqual(TITLES.slice(0, 8).toSorted())
    expect(m.work?.pages[0]).toMatchObject({ written: 8, planned: 8, left: [] })
  })

  test('a later piece without goesOn joins the page; the whole page again takes its place; goesOn: false does so with any text', async () => {
    const a = await asked(P.editor, async (t) => {
      await t.call('propose_document', page('Forgotten word', pieceOf(0, 3)))
      const joined = await t.call('propose_document', page('Forgotten word', pieceOf(3, 5)))
      expect(joined.text).toContain('The page was not replaced')
      expect(joined.text).toContain('now has 5 requirements')
      const again = await t.call('propose_document', page('Forgotten word', `${pieceOf(0, 5)}\n\n## Open points\n\n- Who pays?`))
      expect(again.text).not.toContain('The page was not replaced')
      const other = await t.call('propose_document', page('Another page', pieceOf(5, 9)))
      expect(other.result).toEqual({ proposal: { id: 'p2', kind: 'document' } })
      const replaced = await t.call('propose_document', page('Another page', pieceOf(9, 10), { goesOn: false }))
      expect(replaced.result).toEqual({ proposal: { id: 'p2', kind: 'document' } })
      const unknown = await t.call('propose_document', page('A third page', pieceOf(9, 10), { goesOn: true }))
      expect(unknown.isError).toBe(true)
      expect(unknown.text).toContain('Proposed and not created yet: "Forgotten word", "Another page"')
      t.done('Two pages.')
    })
    const m = await ended(P.editor, a)
    expect(cards(m).map((p) => [p.id, p.title, titlesOf(p.markdown).length])).toEqual([['p1', 'Forgotten word', 5], ['p2', 'Another page', 1]])
    expect(cards(m)[0]!.markdown).toContain('- Who pays?')
  })

  // #2288: seen with a real model, which hands in the whole page with each requirement it adds
  test('the whole page again as a next piece: its sentence on the card and what it leaves out are the new ones, once', async () => {
    const asks = (n: number, title: string) => `### REQ-ML-00${n}: ${title}\n\n**User Story:** As a member, I want it, so that I keep the tool.\n\n#### Acceptance Criteria\n\n1. WHEN I ask THEN THE system SHALL move the day.`
    const loan = (requirements: string[], outside: string, more: Record<string, unknown>) => ({
      type: 'feature', title: 'Make a loan longer', name: 'make-a-loan-longer', markdown: `# Make a loan longer\n\n## Requirements\n\n${requirements.join('\n\n')}\n\n## Not part of this\n\n${outside}\n`, ...more,
    })
    const a = await asked(P.editor, async (t) => {
      const both = [asks(1, 'My own loan'), asks(2, 'At the counter')]
      await t.call('propose_document', loan([both[0]!], 'A volunteer doing it for a member; an email to the member.', { summary: 'A member makes a loan longer once.' }))
      await t.call('propose_document', loan(both, 'An email to the member; a third time.', { goesOn: true, summary: 'A loan is made longer twice in all, also at the counter.' }))
      const next = await t.call('propose_document', loan([asks(3, 'Take it back')], 'An email to the member; a fourth time.', { goesOn: true, summary: 'Only the third requirement.' }))
      expect(next.text).toContain('now has 3 requirements')
      t.done('One page.')
    })
    const [card, ...others] = cards(await ended(P.editor, a))
    expect(others).toEqual([])
    expect(card).toMatchObject({ id: 'p1', summary: 'A loan is made longer twice in all, also at the counter.' })
    expect(card!.markdown.match(/^### REQ-ML-/gm)).toHaveLength(3)
    expect(card!.markdown.split('## Not part of this')[1]!.trim()).toBe('An email to the member; a fourth time.')
  })

  test('thirty requests that are interrupted at random moments and in random ways lose nothing', async () => {
    // a generator of its own, so that a run that fails can be repeated
    const seed = Number(process.env.TIM1_SEED ?? Date.now() % 1e9)
    let state = seed
    const random = () => ((state = (state * 48_271) % 2_147_483_647) / 2_147_483_647)
    const handed = new Map<string, Set<string>>()
    const model = (n: number): Model => async (t) => {
      const has = handed.get(t.req.chatId) ?? new Set<string>()
      handed.set(t.req.chatId, has)
      // a new part is told what is there, and a model reads that
      const told = /there are \d+ requirements: (.*)\.$/m.exec(t.req.prompt)?.[1]
      if (t.part > 1 && told) for (const x of told.split('; ')) has.add(x)
      const title = `Random page ${n}`
      const count = 5 + (n % 10)
      for (;;) {
        const next = TITLES.slice(0, count).findIndex((x) => !has.has(x))
        if (next < 0) return t.done('All of it is there.', 0.01)
        const size = 1 + Math.floor(random() * 3)
        const to = Math.min(count, next + size)
        t.push({ kind: 'usage', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01, toolCalls: 1 } })
        const made = await t.call('propose_document', page(title, pieceOf(next, to), next === 0 ? { outline: TITLES.slice(0, count) } : { goesOn: true }))
        expect(made.isError, made.text).toBe(false)
        const chance = random()
        // cut off after the piece arrived and before the model heard of it: it hands it in again
        if (chance > 0.15) for (const x of TITLES.slice(next, to)) has.add(x)
        if (chance < 0.5) continue
        if (chance < 0.7) return t.over(0.02)
        if (chance < 0.8) return t.fail('timeout', 0.02)
        if (chance < 0.9) return t.fail('cost_limit', 0.02)
        return t.fail('turn_failed', 0.02)
      }
    }
    const all = await Promise.all(Array.from({ length: 30 }, (_, n) => asked([P.editor, P.second, P.owner][n % 3]!, model(n), `Write the requirements of the feature number ${n}`).then((a) => ({ ...a, n }))))
    // an error of the model waits before the next part: the clock goes on, and the watchdog starts it
    const open = new Set(all.map((a) => a.messageId))
    await until(
      async () => {
        for (const id of [...open]) {
          const r = await row(id)
          if (r.status !== 'streaming') open.delete(id)
          else if (r.work?.waitsUntil) {
            ahead = Math.max(ahead, Date.parse(r.work.waitsUntil) - Date.now() + 1)
            await look(id)
          }
        }
        return open.size
      },
      (n) => n === 0,
      `the thirty answers (seed ${seed})`,
      50_000,
    )
    for (const a of all) {
      const m = await shown([P.editor, P.second, P.owner][a.n % 3]!, a)
      const count = 5 + (a.n % 10)
      expect([seed, a.n, m.status, m.work?.endedWhy]).toEqual([seed, a.n, 'done', 'done'])
      expect(cards(m), `seed ${seed}, request ${a.n}`).toHaveLength(1)
      expect(titlesOf(cards(m)[0]!.markdown), `seed ${seed}, request ${a.n}`).toEqual(TITLES.slice(0, count))
      expect(m.work?.pages[0]).toMatchObject({ written: count, planned: count, left: [] })
    }
  }, 60_000)
})

describe('where it ends, and what it says then', () => {
  /** Writes one requirement in each part and is stopped by its time. */
  const oneEach = (title: string, planned: number, costUsd: number): Model => async (t) => {
    const n = t.part - 1
    // as the runner does: a part ends within its money
    const cost = Math.min(costUsd, t.req.maxCostUsd)
    if (n >= planned) return t.done('All of it is there.', cost)
    const made = await t.call('propose_document', page(title, pieceOf(n, n + 1), n === 0 ? { outline: TITLES.slice(0, planned) } : { goesOn: true }))
    expect(made.isError, made.text).toBe(false)
    t.over(cost)
  }

  test('the money of one request: it stops within it, keeps what is written, and says what the rest will cost', async () => {
    cfg.chatRequestMaxCostUsd = 1
    const a = await asked(P.editor, oneEach('Money of a request', 10, 0.3))
    const m = await ended(P.editor, a)
    expect(m).toMatchObject({ status: 'done', costUsd: 1 })
    const n = titlesOf(cards(m)[0]!.markdown).length
    expect(n).toBe(4)
    expect(m.work).toMatchObject({ endedWhy: 'cost', maxCostUsd: 1, needsUsd: 1.5, pages: [{ written: 4, planned: 10, left: TITLES.slice(4, 10) }] })
    // no part was given more than was left
    expect(partsOf(a.messageId).map((r) => r.maxCostUsd)).toEqual([1, 0.7, 0.4, 0.1])
  })

  test("the day's money of the organisation", async () => {
    const [spent] = (await w.t.admin`select coalesce(sum(greatest(cost_usd, case when status = 'streaming' then max_cost_usd else 0 end)), 0)::float8 as usd from spec_agent_chat_messages where org_id = ${A}`) as Array<{ usd: number }>
    cfg.orgDailyCostUsd = Math.round((spent!.usd + 1.2) * 100) / 100
    const a = await asked(P.editor, oneEach('Money of a day', 10, 0.45))
    const m = await ended(P.editor, a)
    expect(m.work).toMatchObject({ endedWhy: 'day' })
    expect(m.work!.pages[0]!.written).toBeGreaterThanOrEqual(2)
    expect(m.costUsd!).toBeLessThanOrEqual(1.2)
  })

  test('ten requests of ten people at the same moment never cost more than the day', async () => {
    const people: Person[] = []
    // one after another: ten sign-ins at once wait longer for a connection than a sign-in may
    for (let i = 0; i < 10; i++) {
      const who = await w.signIn(`tim-ten-${i}-${Date.now().toString(36)}@a.test`)
      people.push(who)
      await addMember(w, A, who, 'editor')
      await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, who.userId, 'editor'), { userId: P.owner.userId })
    }
    const total = async () => ((await w.t.admin`select coalesce(sum(greatest(cost_usd, case when status = 'streaming' then max_cost_usd else 0 end)), 0)::float8 as usd from spec_agent_chat_messages where org_id = ${A}`) as Array<{ usd: number }>)[0]!.usd
    const before = await total()
    cfg.orgDailyCostUsd = Math.round((before + 3) * 100) / 100
    // each of them would cost 3 dollars; every part uses all that it was given
    const held: string[] = []
    const asks = await Promise.all(people.map((who, i) => asked(who, async (t) => {
      const n = t.part - 1
      await t.call('propose_document', page(`Ten at once ${i}`, pieceOf(n, n + 1), n === 0 ? { outline: TITLES.slice(0, 10) } : { goesOn: true }))
      await Bun.sleep(30)
      t.over(Math.min(0.3, t.req.maxCostUsd))
    }).then((a) => ({ who, ...a }), (error: Error) => void held.push(error.message))))
    const began = asks.flatMap((a) => (a ? [a] : []))
    const messages = await Promise.all(began.map((a) => ended(a.who, a, 60_000)))
    // who got no part any more was told before anything began, and why
    expect(began.length).toBeGreaterThanOrEqual(3)
    for (const message of held) expect(message).toContain('"held":true')
    expect(await total()).toBeLessThanOrEqual(cfg.orgDailyCostUsd + 1e-6)
    // nobody ends in silence, and everybody has what was written for them
    for (const m of messages) {
      expect(m.work).toMatchObject({ endedWhy: 'day' })
      expect(titlesOf(cards(m)[0]!.markdown).length).toBe(m.work!.pages[0]!.written)
      expect(m.work!.pages[0]!.written).toBeGreaterThanOrEqual(1)
    }
  }, 90_000)

  test('the longest time of one request', async () => {
    cfg.chatWorkflowTimeoutMs = 2000
    cfg.chatTimeoutMs = 1000
    cfg.chatRequestTimeoutMs = 3000
    const a = await asked(P.editor, async (t) => {
      const n = t.part - 1
      await t.call('propose_document', page('An hour', pieceOf(n, n + 1), n === 0 ? { outline: TITLES } : { goesOn: true }))
      await Bun.sleep(900)
      t.over(0.01)
    })
    const m = await ended(P.editor, a)
    expect(m.work).toMatchObject({ endedWhy: 'time' })
    expect(titlesOf(cards(m)[0]!.markdown).length).toBe(m.work!.pages[0]!.written)
    expect(m.work!.pages[0]!.written).toBeGreaterThanOrEqual(2)
  })

  test('#2417: calls that fail again and again: once more from a new beginning after a part that wrote something, and then it says so', async () => {
    const parts: number[] = []
    const mistakes = (t: Turn) => t.push({ kind: 'error', error: 'turn_failed', detail: 'mistakes', usage: { inputTokens: 1000, outputTokens: 100, costUsd: 0.05, model: 'deepseek-chat', toolCalls: 20 } })
    const m = await ended(P.editor, await asked(P.editor, async (t) => {
      parts.push(t.part)
      if (t.part === 1) await t.call('propose_document', page('Twenty mistakes', pieceOf(0, 2), { outline: TITLES.slice(0, 5) }))
      mistakes(t)
    }))
    expect(parts).toEqual([1, 2])
    expect(m).toMatchObject({ status: 'failed', errorCode: 'mistakes', work: { part: 2, endedWhy: 'mistakes', pages: [{ written: 2, planned: 5 }] } })
    // what it wrote stays, to go on with
    expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 2))

    const nothing = await ended(P.editor, await asked(P.editor, (t) => (parts.push(t.part), mistakes(t))))
    expect(parts).toEqual([1, 2, 1])
    expect(nothing).toMatchObject({ status: 'failed', errorCode: 'mistakes', work: { part: 1, endedWhy: 'mistakes', pages: [] } })
  })

  test('nothing new in two parts one after the other', async () => {
    const a = await asked(P.editor, async (t) => {
      if (t.part === 1) await t.call('propose_document', page('Stuck', pieceOf(0, 1), { outline: TITLES.slice(0, 5) }))
      t.over(0.01)
    })
    const m = await ended(P.editor, a)
    expect(m.work).toMatchObject({ part: 3, endedWhy: 'stuck', pages: [{ written: 1, planned: 5 }] })
    expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 1))
  })

  test('the person may not write in the project any more: no part begins, and what is there stays', async () => {
    const who = await w.signIn(`tim-leaves-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, who, 'editor')
    const member = (role: 'editor' | 'viewer') => w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, who.userId, role), { userId: P.owner.userId })
    await member('editor')
    const a = await asked(who, async (t) => {
      const n = t.part - 1
      await t.call('propose_document', page('Rights', pieceOf(n, n + 1), n === 0 ? { outline: TITLES.slice(0, 5) } : { goesOn: true }))
      if (t.part === 2) await member('viewer')
      t.over(0.01)
    })
    const m = await ended(who, a)
    expect(m.work).toMatchObject({ endedWhy: 'rights', pages: [{ written: 2, planned: 5 }] })
    expect(partsOf(a.messageId)).toHaveLength(2)
  })

  test('the person signs out everywhere: the part that runs is stopped at once; a browser that was only closed ends nothing', async () => {
    const who = await w.signIn(`tim-out-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, who, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, who.userId, 'editor'), { userId: P.owner.userId })
    const a = await asked(who, async (t) => {
      const n = t.part - 1
      await t.call('propose_document', page('Signed out', pieceOf(n, n + 1), n === 0 ? { outline: TITLES.slice(0, 5) } : { goesOn: true }))
      if (t.part < 2) return t.over(0.01)
      await w.t.admin`update user_sessions set revoked_at = now() where user_id = ${who.userId}`
      // the part would run for ever
    })
    await until(() => row(a.messageId), (r) => r.status !== 'streaming', 'the answer to end')
    const r = await row(a.messageId)
    expect(r.work).toMatchObject({ endedWhy: 'signed_out', part: 2 })
    expect(cancels.some((x) => x.chatId === a.chatId)).toBe(true)
  })

  test('Stop ends all of it, and the page stays on its card', async () => {
    const a = await asked(P.editor, async (t) => {
      const n = t.part - 1
      await t.call('propose_document', page('Stopped', pieceOf(n, n + 1), n === 0 ? { outline: TITLES.slice(0, 5) } : { goesOn: true }))
      if (t.part < 3) t.over(0.01)
    })
    await until(() => row(a.messageId), (r) => r.work?.part === 3, 'the third part')
    const res = await front.call(P.editor, 'POST', `${chatPath(a.chatId)}/cancel`, {})
    expect(res.status, res.text).toBeLessThan(300)
    const m = await ended(P.editor, a)
    expect(m.status).toBe('canceled')
    expect(m.work).toMatchObject({ endedWhy: 'stopped' })
    expect(titlesOf(cards(m)[0]!.markdown).length).toBeGreaterThanOrEqual(2)
    await Bun.sleep(200)
    expect((await row(a.messageId)).work?.part).toBe(3)
    // whoever stops the writing wants nothing more to be spent on it
    expect(await looksAt(a)).toBe(0)
  })

  test('the first draft of a new change has the time of longer work, also after the questions before it, and its card does not', async () => {
    const TITLE = 'Send an invoice back'
    const LONG = DEFAULTS.chatWorkflowTimeoutMs
    let goes: Model = async (t) => {
      const made = await t.call('propose_document', { type: 'spec', title: TITLE, markdown: '', summary: 'An invoice goes back to its supplier', change: { why: 'No page is about it.' } })
      expect(made.isError, made.text).toBe(false)
      t.done('Here is the card.', 0.01)
    }
    const chatId = await newChat(P.editor, (t) => goes(t))
    const send = async (body: Record<string, unknown>) => {
      const res = await front.call(P.editor, 'POST', `${chatPath(chatId)}/messages`, body)
      expect([res.status, res.body?.error ?? null]).toEqual([202, null])
      const { messageId } = SentAgentChatMessage.parse(res.body)
      return { messageId, m: await ended(P.editor, { chatId, messageId }), part: partsOf(messageId)[0]! }
    }
    const card = await send({ task: 'new_change', text: 'Write how a clerk sends an invoice back to its supplier.' })
    expect(card.part.timeoutMs).toBeLessThan(LONG)
    const agreed = await front.call(P.editor, 'POST', `${chatPath(chatId)}/messages/${card.messageId}/apply`, { proposalId: cards(card.m)[0]!.id })
    expect([agreed.status, agreed.body?.error ?? null]).toEqual([200, null])
    const { id } = agreed.body.proposal.applied.created as { id: string }

    // it reads and thinks, and asks before it writes a line: nothing of this turn says that a page is written
    goes = async (t) => {
      const q = await t.call('ask_questions', { questions: [{ question: 'Who may send an invoice back?', options: ['The clerk', 'The head of finance'] }] })
      expect(q.isError, q.text).toBe(false)
      t.done('I need one answer from you.', 0.01)
    }
    const first = await send({ task: 'new_change', text: 'Yes. Please write the first draft of this page from what I said. Ask me first what you need to know.', context: { kind: 'document', documentId: id } })
    expect(first.part.timeoutMs).toBe(LONG)
    expect(first.m).toMatchObject({ status: 'done', work: { part: 1, endedWhy: 'done' } })
    // the lines of a new change say when to ask; those of another request to write say to ask at the end
    expect(first.part.prompt).toContain('## A new change')
    expect(first.part.prompt).not.toContain('## The person asks you to write')

    goes = async (t) => {
      if (t.part === 1) return t.over(0.02)
      const written = await t.call('suggest_spec_change', { document: id, kind: 'insert', quote: { exact: TITLE }, text: `\n\n${pieceOf(0, 1)}`, note: 'The first draft' })
      expect(written.isError, written.text).toBe(false)
      t.done('The first draft is there.', 0.02)
    }
    const draft = await send({ answers: { messageId: first.messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
    expect(draft.part.timeoutMs).toBe(LONG)
    expect(draft.m).toMatchObject({ status: 'done', work: { part: 2, endedWhy: 'done' }, text: expect.stringContaining('The first draft is there.') })

    await flip(false)
    try {
      goes = async (t) => t.done('Nothing more.', 0.01)
      expect((await send({ task: 'new_change', text: 'Please write the first draft of this page.', context: { kind: 'document', documentId: id } })).part.timeoutMs).toBeLessThan(LONG)
    } finally {
      await flip(true)
    }
  })

  test('questions to the person end it: they answer, and it is no part that waits', async () => {
    const a = await asked(P.editor, async (t) => {
      await t.call('propose_document', page('Questions', pieceOf(0, 1), { outline: TITLES.slice(0, 5) }))
      const q = await t.call('ask_questions', { questions: [{ question: 'Who may release a payment?', options: ['The clerk', 'The head of finance'] }] })
      expect(q.isError, q.text).toBe(false)
      t.done('I need one answer from you.')
    })
    const m = await ended(P.editor, a)
    expect(m).toMatchObject({ status: 'done', work: { part: 1, endedWhy: 'done' } })
    expect(partsOf(a.messageId)).toHaveLength(1)
  })
})

describe('something does not answer', () => {
  test('the model fails in the middle: the next part begins after a while, up to five times, and then it says so', async () => {
    const waits: number[] = []
    const a = await asked(P.editor, async (t) => {
      if (t.part === 1) await t.call('propose_document', page('Model is away', pieceOf(0, 2), { outline: TITLES.slice(0, 5) }))
      t.fail('turn_failed', 0.01)
    })
    for (let n = 0; n < 5; n++) {
      const r = await until(() => row(a.messageId), (x) => x.work?.waitsUntil !== undefined || x.status !== 'streaming', `wait ${n + 1}`)
      expect(r).toMatchObject({ status: 'streaming' })
      const at = Date.parse(r.work!.waitsUntil!)
      waits.push(Math.round((at - Date.now() - ahead) / 1000))
      expect((await shown(P.editor, a)).work?.waitsUntil).toBe(r.work!.waitsUntil!)
      // a look before its time does nothing
      await look(a.messageId)
      expect((await row(a.messageId)).work?.waitsUntil).toBe(r.work!.waitsUntil!)
      ahead = at - Date.now() + 1
      await look(a.messageId)
    }
    const m = await ended(P.editor, a)
    expect(waits.map((s) => [15, 30, 60, 120, 240].findIndex((x) => Math.abs(x - s) <= 2))).toEqual([0, 1, 2, 3, 4])
    expect(m).toMatchObject({ status: 'failed', work: { endedWhy: 'failed', pages: [{ written: 2, planned: 5 }] } })
    expect(titlesOf(cards(m)[0]!.markdown)).toHaveLength(2)
  })

  test('what never began says so at once', async () => {
    const a = await asked(P.editor, (t) => t.fail('turn_failed', 0))
    const r = await until(() => row(a.messageId), (x) => x.status !== 'streaming' || x.work?.waitsUntil !== undefined, 'the end')
    expect(r.status).toBe('failed')
    expect(partsOf(a.messageId)).toHaveLength(1)
  })

  test('the server that held a part is gone: another one takes it over within two minutes, and stops what still runs', async () => {
    let late: Turn | null = null
    const a = await asked(P.editor, async (t) => {
      if (t.part === 1) {
        await t.call('propose_document', page('Server is gone', pieceOf(0, 2), { outline: TITLES.slice(0, 4) }))
        nobodyHolds = true
        return t.over(0.05)
      }
      late = t
      const made = await t.call('propose_document', page('Server is gone', pieceOf(2, 4), { goesOn: true }))
      expect(made.isError, made.text).toBe(false)
      t.done('All four are there.', 0.05)
    })
    await until(() => row(a.messageId), (r) => r.work?.part === 2, 'the second part')
    nobodyHolds = false
    // somebody looks, and it is too early to say that nobody holds it
    ahead = 46_000
    await look(a.messageId)
    expect((await row(a.messageId)).work?.part).toBe(2)
    ahead = 95_000
    await look(a.messageId)
    const m = await ended(P.editor, a)
    expect(late).not.toBeNull()
    expect(m).toMatchObject({ status: 'done', work: { part: 3, endedWhy: 'done', pages: [{ written: 4, planned: 4 }] } })
    expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 4))
    expect(cancels.filter((x) => x.chatId === a.chatId)).toHaveLength(1)
    expect(partsOf(a.messageId).at(-1)!.prompt).toContain('Your last turn was cut off in the middle')
  })

  test('the server is gone before the first word: another one asks again, and the person waits for the same answer', async () => {
    let begun = false
    const a = await asked(P.editor, async (t) => {
      if (t.part === 1) {
        begun = true
        return
      }
      await t.call('propose_document', page('Gone at once', pieceOf(0, 2), { outline: TITLES.slice(0, 2) }))
      t.done('Both are there.', 0.05)
    })
    // not while it still reads the rules: the next part counts on what this one read
    await until(() => begun, Boolean, 'the first part to begin')
    ahead = 95_000
    await look(a.messageId)
    const m = await ended(P.editor, a)
    expect(m).toMatchObject({ status: 'done', work: { part: 2, endedWhy: 'done', pages: [{ written: 2, planned: 2 }] } })
    expect(partsOf(a.messageId)).toHaveLength(2)
  })

  test('a word of a part that is over changes nothing', async () => {
    const turns: Turn[] = []
    const a = await asked(P.editor, async (t) => {
      turns.push(t)
      if (t.part === 1) {
        t.say('The first part.')
        await t.call('propose_document', page('Late words', pieceOf(0, 2), { outline: TITLES.slice(0, 4) }))
        return t.over(0.05)
      }
      turns[0]!.say(' A word that comes late.')
      turns[0]!.done('A late end.', 5)
      await Bun.sleep(100)
      await t.call('propose_document', page('Late words', pieceOf(2, 4), { goesOn: true }))
      t.done('All four are there, and two of them are new.', 0.05)
    })
    const m = await ended(P.editor, a)
    expect(m.text).toBe('The first part.\n\nAll four are there, and two of them are new.')
    expect(m.costUsd).toBe(0.1)
    expect(m.work).toMatchObject({ part: 2, endedWhy: 'done' })
  })
})

describe('a page that goes on in a later answer', () => {
  test('its card moves to the later answer with what it had; one that was created meanwhile is named', async () => {
    let step = 0
    const model: Model = async (t) => {
      step++
      if (step === 1) {
        await t.call('propose_document', page('Two answers', pieceOf(0, 3), { outline: TITLES.slice(0, 5) }))
        return t.done('Three of five.')
      }
      if (step === 2) {
        const more = await t.call('propose_document', page('two answers', pieceOf(3, 5), { goesOn: true, summary: 'Only the last two' }))
        expect(more.isError, more.text).toBe(false)
        return t.done('All five.')
      }
      const gone = await t.call('propose_document', page('Two answers', pieceOf(5, 6), { goesOn: true }))
      expect(gone.isError).toBe(true)
      expect(gone.text).toContain('the person created "Two answers" from your card meanwhile')
      t.done('It is a page by now.')
    }
    // questions, so that nothing goes on by itself
    const chatId = await newChat(P.editor, model)
    const first = { chatId, messageId: await sent(P.editor, chatId, 'What would the requirements for the matching look like?') }
    await ended(P.editor, first)
    const second = { chatId, messageId: await sent(P.editor, chatId, 'And the last two of them?') }
    const m = await ended(P.editor, second)
    expect(cards(m)).toHaveLength(1)
    expect(cards(m)[0]).toMatchObject({ title: 'Two answers', summary: 'What the matching of invoices does' })
    expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 5))
    expect(cards(await shown(P.editor, first))).toHaveLength(0)
    const applied = await front.call(P.editor, 'POST', `${chatPath(chatId)}/messages/${second.messageId}/apply`, { proposalId: cards(m)[0]!.id })
    expect(applied.status, applied.text).toBe(200)
    await ended(P.editor, { chatId, messageId: await sent(P.editor, chatId, 'What else could be in it?') })
  })

  test('Create makes a page of sixty requirements that came in fifteen pieces, with each of them once and what it rests on', async () => {
    const many = Array.from({ length: 60 }, (_, i) => `Rule number ${i + 1}`)
    const piece = (n: number) => `## Requirements\n\n${many.slice(n * 4, n * 4 + 4).map((title, i) => requirement(n * 4 + i + 1, title, `the system SHALL do ${'what the rule of the month says '.repeat(40)}`)).join('\n\n')}`
    const a = await asked(P.editor, async (t) => {
      for (let n = 0; n < 15; n++) {
        const made = await t.call('propose_document', page('Sixty rules', piece(n), { ...(n === 0 ? { outline: many } : { goesOn: true }),}))
        expect(made.isError, made.text).toBe(false)
      }
      t.done('Sixty rules are on the card.')
    })
    const m = await ended(P.editor, a)
    expect(cards(m)[0]!.markdown.length).toBeGreaterThan(66_000)
    const applied = await front.call(P.editor, 'POST', `${chatPath(a.chatId)}/messages/${a.messageId}/apply`, { proposalId: 'p1' })
    expect(applied.status, applied.text).toBe(200)
    const card = cards(applied.body.message as AgentChatMessage)[0]!
    expect(card.applied).toMatchObject({ skipped: 0 })
    // BIG-2: the page has its text at once; the parts of a page whose text comes as suggestions are in work.test.ts
    expect(card.applied).toMatchObject({ withText: true })
    expect(card.applied!.suggestionIds).toBeUndefined()
    const [{ text: all }] = (await w.t.admin`select markdown as text from spec_documents where id = ${card.applied!.created!.id}`) as [{ text: string }]
    expect(many.map((_, i) => all.match(new RegExp(`Requirement ${i + 1}: `, 'g'))?.length)).toEqual(many.map(() => 1))
  })
})

describe('in a page that exists', () => {
  test('its suggestions are counted by the outline, and a small change is no page that it writes', async () => {
    const a = await asked(P.editor, async (t) => {
      const n = t.part - 1
      if (n >= 3) return t.done('Three more requirements wait for you in Payments.', 0.02)
      const made = await t.call('suggest_spec_change', { document: requirementsId, kind: 'insert', at: 'end', text: requirement(n + 2, TITLES[n]!), note: 'One more', ...(n === 0 ? { outline: TITLES.slice(0, 3) } : {}) })
      expect(made.isError, made.text).toBe(false)
      if (n < 2) expect(made.text).toContain(`Still to write of your outline: "${TITLES[n + 1]}"`)
      t.over(0.02)
    }, 'Write three more requirements into the document Payments')
    const m = await ended(P.editor, a)
    expect(m).toMatchObject({ status: 'done', work: { endedWhy: 'done', pages: [{ title: 'Payments', documentId: requirementsId, proposalId: null, unit: 'requirements', written: 3, planned: 3, left: [] }] } })
    const small = await asked(P.editor, async (t) => {
      const made = await t.call('suggest_spec_change', { document: requirementsId, kind: 'replace', quote: { exact: 'I want pay an invoice' }, text: 'I want to pay an invoice', note: 'Plain words' })
      expect(made.isError, made.text).toBe(false)
      t.done('One change waits for you.')
    }, 'Write the story in plain words')
    expect((await ended(P.editor, small)).work?.pages).toEqual([])
  })
})

describe('requirements that say too little (DPH-4)', () => {
  const criteria = (n: number, of: string) => Array.from({ length: n }, (_, i) => `${i + 1}. WHEN step ${i + 1} of ${of} ends THEN THE product SHALL write line ${i + 1}.`).join('\n')
  const block = (id: string, title: string, n: number) => `### ${id}: ${title}\n\n**User Story:** As a clerk, I want ${title.toLowerCase()}, so that I am quick.\n\n#### Acceptance Criteria\n\n${criteria(n, title)}`
  const feature = (title: string, markdown: string, more: Record<string, unknown> = {}) => ({ type: 'feature', title, name: title.toLowerCase().replaceAll(' ', '-'), markdown, summary: 'What the matching of invoices does', ...more })
  const NOT_DEEP = 'This page is not in full depth yet.'

  test('the answer of the call names each once, with the cases of the project; the deeper one takes its place, and a page that is deep is praised for nothing', async () => {
    const a = await asked(P.editor, async (t) => {
      const thin = await t.call('propose_document', feature('Compare invoices', `# Compare invoices\n\n## Requirements\n\n${block('REQ-CMP-001', 'Compare', 4)}\n\n${block('REQ-CMP-002', 'Send', 9)}\n`))
      expect(thin.isError, thin.text).toBe(false)
      expect(thin.text).toContain(`${NOT_DEEP} "Compare" has 4 criteria; 8 to 15 are usual.`)
      expect(thin.text).toMatch(/through all \d+ cases of the project: "[^"]+", "/)
      expect(thin.text).toContain('with goesOn: true and the same type and title')
      const deeper = await t.call('propose_document', feature('Compare invoices', `## Requirements\n\n${block('REQ-CMP-001', 'Compare', 10)}`, { goesOn: true }))
      expect(deeper.isError, deeper.text).toBe(false)
      expect(deeper.text).not.toContain(NOT_DEEP)
      // one that stays short was named already; a new one is not
      const more = await t.call('propose_document', feature('Compare invoices', `## Requirements\n\n${block('REQ-CMP-002', 'Send', 5)}\n\n${block('REQ-CMP-003', 'Decide', 2)}`, { goesOn: true }))
      expect(more.text).toContain(`${NOT_DEEP} "Decide" has 2 criteria;`)
      expect(more.text).not.toContain('"Send" has')
      const lines = await t.call('propose_document', feature('Keep invoices', `# Keep invoices\n\n## Requirements\n\n${block('REQ-KEP-001', 'Keep', 9)}\n\n## Rules\n\n- REQ-KEP-002: The picture is kept for 10 years.\n`))
      expect(lines.text).toContain('This rule stands as a line of its own: "The picture is kept for 10 years.".')
      expect(lines.text).toContain('goesOn: false')
      const older = await t.call('propose_document', feature('Old form', '# Old form\n\n## Rules\n\n- REQ-OLD-001: The picture is kept for 10 years.\n'))
      expect(older.isError, older.text).toBe(false)
      expect(older.text).not.toContain(NOT_DEEP)
      t.done('Three pages.')
    })
    const m = await ended(P.editor, a)
    expect(cards(m).map((p) => p.title)).toEqual(['Compare invoices', 'Keep invoices', 'Old form'])
    const [first] = cards(m)
    expect(first!.markdown.match(/^### /gm)).toHaveLength(3)
    expect(first!.markdown.match(/of Compare ends/g)).toHaveLength(10)
  })

  test('what the agent says of the cases counts: what nothing answers is named, a short requirement with an answer to each case is left alone, and one that is short for many reasons is looked at once more', async () => {
    const { cases } = await w.t.db.withOrg(A, (tx) => casesFor(tx, projectId), { userId: P.owner.userId })
    const said = (reasons: number) => Object.fromEntries(cases.map((c, i) => [c.id, i === 0 ? '1' : i <= reasons ? 'it cannot come up here' : '?']))
    const all = said(3)
    const a = await asked(P.editor, async (t) => {
      const text = (n: number) => `# Pay invoices\n\n## Requirements\n\n${block('REQ-PAY-001', 'Pay', n)}\n`
      const some = await t.call('propose_document', feature('Pay invoices', text(4), { cases: { Pay: { ...all, taken_back: '9', no_right: null } } }))
      expect(some.isError, some.text).toBe(false)
      const [right, back] = ['no_right', 'taken_back'].map((id) => cases.find((c) => c.id === id)!.name)
      expect(some.text).toContain(`${NOT_DEEP} Nothing answers these cases: of "Pay" "${right}" and "${back}".`)
      expect(some.text).not.toContain('are usual')
      // a question that nobody can answer, because it stands nowhere
      expect(some.text).toContain('You say that a question asks these cases, and none stands there: of "Pay" "')
      const flags = [{ at: 'REQ-KEP-001', kind: 'missing', says: 'Nobody says it.', question: 'How long is an invoice kept?' }]
      const whole = await t.call('propose_document', feature('Keep invoices', `# Keep invoices\n\n## Requirements\n\n${block('REQ-KEP-001', 'Keep', 2)}\n`, { cases: { 'REQ-KEP-001: Keep': all }, flags }))
      expect(whole.isError, whole.text).toBe(false)
      expect(whole.text).not.toContain(NOT_DEEP)
      // the short way out: half of the cases left out for a reason; what it still leaves out then stays out
      const short = () => t.call('propose_document', feature('Sort invoices', `# Sort invoices\n\n## Requirements\n\n${block('REQ-SRT-001', 'Sort', 2)}\n`, { cases: { Sort: said(7) }, goesOn: true }))
      const excused = await t.call('propose_document', feature('Sort invoices', `# Sort invoices\n\n## Requirements\n\n${block('REQ-SRT-001', 'Sort', 2)}\n`, { cases: { Sort: said(7) } }))
      expect(excused.text).toContain(`${NOT_DEEP} You left out as not needed: of "Sort", which has 2 criteria, "${cases[1]!.name}", "`)
      expect(excused.text).toContain('Look at each of them once more')
      expect((await short()).text).not.toContain(NOT_DEEP)
      // a page is not lost over how the cases are written down, and a page of another kind has none
      for (const odd of [{ Send: 'all' }, { Send: { normal_way: ['1'], limits: { a: 1 } } }, { Send: [1, 2] }]) {
        const made = await t.call('propose_document', feature('Send invoices', `# Send invoices\n\n## Requirements\n\n${block('REQ-SND-001', 'Send', 9)}\n`, { cases: odd }))
        expect(made.isError, made.text).toBe(false)
      }
      const note = await t.call('propose_document', { type: 'note', title: 'The shop', markdown: '# The shop\n\n## Parts\n\nOne part.', summary: 'One part', cases: { Parts: {} } })
      expect(note.isError, note.text).toBe(false)
      expect(note.text).not.toContain(NOT_DEEP)
      t.done('Four pages and a note.')
    })
    const m = await ended(P.editor, a)
    expect(cards(m).map((p) => p.title)).toEqual(['Pay invoices', 'Keep invoices', 'Sort invoices', 'Send invoices', 'The shop'])
    // what it said of the cases is no part of the card
    expect(JSON.stringify(cards(m))).not.toContain('it cannot come up here')
  })

  test('in a page that exists it is said of a requirement that is new, and not of a line that is changed', async () => {
    const a = await asked(P.editor, async (t) => {
      const added = await t.call('suggest_spec_change', { document: requirementsId, kind: 'insert', at: 'end', text: requirement(21, 'Send a reminder'), note: 'One more' })
      expect(added.isError, added.text).toBe(false)
      expect(added.text).toContain(`${NOT_DEEP} "Send a reminder" has 1 criterion;`)
      expect(added.text).toContain('name this suggestion in insteadOf')
      const line = await t.call('suggest_spec_change', { document: requirementsId, kind: 'insert', at: 'end', text: 'The clerk hears of it on the same day.', note: 'A sentence' })
      expect(line.isError, line.text).toBe(false)
      expect(line.text).not.toContain(NOT_DEEP)
      t.done('Two changes wait for you.')
    }, 'Write one more requirement into the document Payments')
    await ended(P.editor, a)
  })

  const emptyPage = async (name: string, title: string): Promise<{ id: string; markdown: string }> => {
    const made = await front.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title })
    expect([made.status, made.body?.error ?? null]).toEqual([201, null])
    const [row] = await w.t.admin<Array<{ markdown: string }>>`select markdown from spec_documents where id = ${made.body.id}`
    return { id: made.body.id, markdown: row!.markdown }
  }
  const idOf = (text: string) => /suggestion=([0-9a-f-]{36})/.exec(text)![1]!
  const accepted = async (documentId: string): Promise<string> => {
    const waiting = await w.t.admin<Array<{ id: string }>>`select id from spec_suggestions where document_id = ${documentId} and status = 'pending' order by created_at, id`
    for (const { id } of waiting) expect((await front.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/accept`)).status).toBe(200)
    const [row] = await w.t.admin<Array<{ markdown: string }>>`select markdown from spec_documents where id = ${documentId}`
    return row!.markdown
  }

  test('beside an open page that has only its template: the number that the template shows is free, its parts count as written, and a new requirement that is too short is named', async () => {
    const page = await emptyPage('sort-invoices-by-day', 'Sort invoices by day')
    const { cases } = await w.t.db.withOrg(A, (tx) => casesFor(tx, projectId), { userId: P.owner.userId })
    const answered = { Sort: Object.fromEntries(cases.map((c, i) => [c.id, i === 0 ? '1' : '?'])) }
    const id = /REQ-[A-Z0-9]+-001/.exec(page.markdown)![0]
    const a = await asked(P.editor, async (t) => {
      const change = (args: Record<string, unknown>) => t.call('suggest_spec_change', { document: page.id, note: 'The page', ...args })
      const overview = await change({ kind: 'replace', quote: { exact: '_Who uses it, what for, and where it starts._' }, text: 'Clerks sort the invoices of a day.', outline: ['Overview', 'Words', `${id}: Sort`] })
      expect(overview.text).toContain(`Still to write of your outline: "Words", "${id}: Sort".`)
      // a text that begins with a heading stands on lines of its own, and its first requirement has the number of the example
      const thin = await change({ kind: 'insert', quote: { exact: '## Requirements' }, text: block(id, 'Sort', 3) })
      expect(thin.isError, thin.text).toBe(false)
      expect(thin.text).toContain('Still to write of your outline: "Words".')
      expect(thin.text).toContain(`${NOT_DEEP} "Sort" has 3 criteria; 8 to 15 are usual.`)
      // the same requirement once more: the one that waits is named, and with it given the requirement keeps its number
      const twice = await change({ kind: 'insert', quote: { exact: '## Requirements' }, text: block(id, 'Sort', 9) })
      expect([twice.isError, twice.text]).toEqual([true, expect.stringContaining(`${id} waits in your suggestion ${idOf(thin.text)} already.`)])
      const deeper = await change({ kind: 'insert', quote: { exact: '## Requirements' }, text: block(id, 'Sort', 9), cases: answered, insteadOf: [idOf(thin.text)] })
      expect(deeper.isError, deeper.text).toBe(false)
      expect(deeper.text).not.toContain(NOT_DEEP)
      const words = await change({ kind: 'replace', quote: { exact: '_Terms that a reader could take another way._' }, text: '- **Day**: the day on which an invoice arrived.' })
      expect(words.isError, words.text).toBe(false)
      expect(words.text).not.toContain('Still to write')
      t.done('The page waits for you.')
    }, 'Write the page for sorting invoices by day')
    await ended(P.editor, a)
    const text = await accepted(page.id)
    expect(text).toContain('## Overview\n\nClerks sort the invoices of a day.')
    expect(text.split(`### ${id}: Sort`)).toHaveLength(2)
    expect(text.match(/of Sort ends/g)).toHaveLength(9)
    // the number was given now, so a further page of the same letters goes on after it
    expect((await emptyPage('sort-invoices-by-date', 'Sort invoices by date')).markdown).not.toContain(`### ${id}: `)
  })

  test('beside an open page the agent says of the cases what it says for a new page, and hears of the same gaps', async () => {
    const { cases } = await w.t.db.withOrg(A, (tx) => casesFor(tx, projectId), { userId: P.owner.userId })
    const all = Object.fromEntries(cases.map((c, i) => [c.id, i === 0 ? '1' : '?']))
    const nameOf = (id: string) => cases.find((c) => c.id === id)!.name
    const page = await emptyPage('refuse-an-invoice', 'Refuse an invoice')
    const a = await asked(P.editor, async (t) => {
      const suggested = async (title: string, n: number, more: Record<string, unknown>) => {
        const made = await t.call('suggest_spec_change', { document: page.id, kind: 'insert', at: 'end', text: `## Requirements\n\n${block('REQ-RFS-001', title, n)}`, note: 'The first draft', ...more })
        expect(made.isError, made.text).toBe(false)
        return made.text
      }
      const some = await suggested('Refuse', 4, { cases: { Refuse: { ...all, taken_back: '9', no_right: null } } })
      expect(some).toContain(`${NOT_DEEP} Nothing answers these cases: of "Refuse" "${nameOf('no_right')}" and "${nameOf('taken_back')}".`)
      expect(some).toContain('say in cases why it cannot happen')
      expect(some).toContain('name this suggestion in insteadOf')
      // each is named once, also when it is suggested again and still leaves a case out; another one that comes with it is named
      const again = await suggested('Refuse', 4, { cases: { Refuse: { ...all, no_right: null } }, insteadOf: [idOf(some)] })
      expect(again).not.toContain(NOT_DEEP)
      const excuses = Object.fromEntries(cases.map((c, i) => [c.id, i === 0 ? '1' : 'it cannot come up here']))
      const two = `## Requirements\n\n${block('REQ-RFS-001', 'Refuse', 4)}\n\n${block('REQ-RFS-002', 'Take back a refusal', 3)}`
      const more = await suggested('Refuse', 4, { text: two, cases: { 'REQ-RFS-001': all, 'REQ-RFS-002': excuses }, insteadOf: [idOf(again)] })
      expect(more).toContain(`${NOT_DEEP} You left out as not needed: of "Take back a refusal", which has 3 criteria`)
      expect(more).not.toContain('"Refuse"')
      // whoever says at once what answers each case hears nothing
      const third = await suggested('Refuse', 4, { text: block('REQ-RFS-003', 'Tell the supplier', 3), cases: { 'REQ-RFS-003': all } })
      expect(third).not.toContain(NOT_DEEP)
      t.done('One requirement waits for you.')
    }, 'Write the requirements of the page Refuse an invoice')
    await ended(P.editor, a)
    // what it said of the cases is kept nowhere
    const kept = await w.t.admin`select 1 from spec_suggestions where document_id = ${page.id} and spec_suggestions::text like '%it cannot come up here%'`
    expect(kept).toHaveLength(0)
  })

  test('beside an open page: new requirements behind further criteria of the first one are looked at as well, and one that stands in the place of the example', async () => {
    const page = await emptyPage('print-invoices', 'Print invoices')
    const id = /REQ-[A-Z0-9]+-001/.exec(page.markdown)![0]
    const next = (n: number) => id.replace(/1$/, String(n))
    const a = await asked(P.editor, async (t) => {
      const change = (args: Record<string, unknown>) => t.call('suggest_spec_change', { document: page.id, note: 'The page', ...args })
      const two = await change({ kind: 'insert', quote: { exact: '#### Acceptance Criteria' }, text: `\n2. WHEN a page is full THEN THE product SHALL begin another.\n\n${block(next(2), 'Print', 4)}\n\n${block(next(3), 'Send', 9)}` })
      expect(two.isError, two.text).toBe(false)
      expect(two.text).toContain(`${NOT_DEEP} "Print" has 4 criteria; 8 to 15 are usual.`)
      expect(two.text).not.toContain('"Send" has')
      const example = await change({ kind: 'replace', quote: { exact: /^### .*$/m.exec(page.markdown)![0] }, text: block(id, 'Choose', 3) })
      expect(example.isError, example.text).toBe(false)
      expect(example.text).toContain(`${NOT_DEEP} "Choose" has 3 criteria;`)
      t.done('The page waits for you.')
    }, 'Write the page for printing invoices')
    await ended(P.editor, a)
  })

  test('a page without any heading is written in parts, though nobody has accepted the first yet; what is taken back and then refused is said to be gone', async () => {
    const page = await emptyPage('match-by-hand', 'Match by hand')
    // as a page that a card made: its title alone
    const a = await asked(P.editor, async (t) => {
      const change = (args: Record<string, unknown>) => t.call('suggest_spec_change', { document: page.id, note: 'The page', ...args })
      const all = page.markdown.slice(page.markdown.indexOf('## Overview')).trim()
      const gone = await change({ kind: 'delete', quote: { exact: all } })
      expect(gone.isError, gone.text).toBe(false)
      t.done('The template goes.')
    }, 'Take the template away')
    await ended(P.editor, a)
    expect((await accepted(page.id)).trim()).toBe('# Match by hand')
    const b = await asked(P.editor, async (t) => {
      const change = (args: Record<string, unknown>) => t.call('suggest_spec_change', { document: page.id, note: 'The page', kind: 'insert', at: 'end', ...args })
      const first = await change({ text: `## Overview\n\nA clerk matches by hand.\n\n## Requirements\n\n${block('REQ-MBH-001', 'Match', 9)}` })
      expect(first.isError, first.text).toBe(false)
      const next = await change({ text: block('REQ-MBH-002', 'Undo', 2) })
      expect(next.isError, next.text).toBe(false)
      expect(next.text).toContain(`${NOT_DEEP} "Undo" has 2 criteria;`)
      // refused after the earlier one was taken back: it says so, and the number is still the requirement's
      const refused = await change({ text: `${block('REQ-MBH-002', 'Undo', 9)}\n\n${block('REQ-MBH-002', 'Undo again', 9)}`, insteadOf: [idOf(next.text)] })
      expect([refused.isError, refused.text]).toEqual([true, expect.stringContaining('is withdrawn already: call again with the same ids')])
      const again = await change({ text: block('REQ-MBH-002', 'Undo', 9) })
      expect(again.isError, again.text).toBe(false)
      t.done('Two requirements wait for you.')
    }, 'Write the page for matching by hand')
    await ended(P.editor, b)
    const text = await accepted(page.id)
    expect(text.match(/^#{1,3} .*$/gm)).toEqual(['# Match by hand', '## Overview', '## Requirements', '### REQ-MBH-001: Match', '### REQ-MBH-002: Undo'])
    expect(text.match(/of Undo ends/g)).toHaveLength(9)
  })

  test('with the switch off the number of a replaced suggestion is not free, as before', async () => {
    const page = await emptyPage('pay-by-hand', 'Pay by hand')
    await flip(false)
    try {
      const a = await asked(P.editor, async (t) => {
        const change = (args: Record<string, unknown>) => t.call('suggest_spec_change', { document: page.id, note: 'The page', kind: 'insert', at: 'end', ...args })
        const first = await change({ text: '## Behaviour and rules\n\n- REQ-PBH-001: The clerk pays.' })
        expect(first.isError, first.text).toBe(false)
        const again = await change({ text: '## Behaviour and rules\n\n- REQ-PBH-001: A clerk pays.', insteadOf: [idOf(first.text)] })
        expect([again.isError, again.text]).toEqual([true, expect.stringContaining('was given to another rule before')])
        t.done('One rule waits for you.')
      }, 'Write the rule for paying by hand')
      await ended(P.editor, a)
    } finally {
      await flip(true)
    }
  })

  test('nothing is said where the project asks for no case, nor with the switch off', async () => {
    const says = async () => {
      let said = ''
      const a = await asked(P.editor, async (t) => {
        const made = await t.call('propose_document', page('Short page', pieceOf(0, 1)))
        expect(made.isError, made.text).toBe(false)
        said = made.text
        t.done('One page.')
      })
      await ended(P.editor, a)
      return said
    }
    expect(await says()).toContain(NOT_DEEP)
    await flip(false)
    try {
      expect(await says()).not.toContain(NOT_DEEP)
    } finally {
      await flip(true)
    }
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, async (tx) => {
      const { version, cases } = await readCaseList(tx, projectId, true)
      await putProjectCases(tx, sctx, actor, projectId, { version, cases: cases.map(({ id }) => ({ id, on: false })) })
    }, { userId: P.owner.userId })
    try {
      expect(await says()).not.toContain(NOT_DEEP)
    } finally {
      await w.t.db.withOrg(A, (tx) => resetProjectCases(tx, sctx, actor, projectId), { userId: P.owner.userId })
    }
  })
})

describe('the message at the end', () => {
  /** The job as the worker runs it, at its time. */
  async function noticed(messageId: string): Promise<{ after: number; told: Array<Record<string, unknown>> }> {
    const [job] = (await w.t.admin`
      delete from jobs where kind = ${AGENT_CHAT_WORK_NOTICE_JOB} and payload ->> 'messageId' = ${messageId}
      returning payload, extract(epoch from run_at - (select finished_at from spec_agent_chat_messages where id = ${messageId}))::float8 as after`) as Array<{ payload: Record<string, unknown>; after: number }>
    const ctx = { jobId: 'j', kind: AGENT_CHAT_WORK_NOTICE_JOB, orgId: A, attempt: 1, maxAttempts: 5, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date() }
    // twice, as a worker that was killed after the first time
    if (job) for (let i = 0; i < 2; i++) await registry.get(AGENT_CHAT_WORK_NOTICE_JOB)!.handler(job.payload, ctx)
    const [{ chatId }] = (await w.t.admin`select chat_id::text as "chatId" from spec_agent_chat_messages where id = ${messageId}`) as [{ chatId: string }]
    const rows = (await w.t.admin`select user_id::text as "userId", type, payload from notifications where payload ->> 'chatId' = ${chatId}`) as Array<{ userId: string; type: string; payload: Record<string, unknown> }>
    return { after: job ? Math.round(job.after) : -1, told: rows.map(({ userId, type, payload: { projectId: _p, projectKey, chatId: _c, ...rest } }) => ({ to: userId, type, projectKey, ...rest })) }
  }
  const type = 'specs.agent_work.ended'
  const writes: Model = async (t) => {
    await t.call('propose_document', page(`Told ${t.req.chatId.slice(-6)}`, pieceOf(0, 2), { outline: TITLES.slice(0, 3) }))
    t.over(0.5)
  }
  beforeEach(() => void (cfg.chatRequestMaxCostUsd = 0.5))

  test('whoever closed the page is told once: how it ended, how much is there and what is left', async () => {
    const stopped = await asked(P.editor, writes)
    await ended(P.editor, stopped)
    expect(await noticed(stopped.messageId)).toEqual({ after: 60, told: [{ to: P.editor.userId, type, projectKey: 'TIM', why: 'cost', pages: 1, written: 2, left: 1, waiting: 1 }] })

    const done = await asked(P.editor, async (t) => {
      ahead += 200_000
      await t.call('propose_document', page('Told and done', pieceOf(0, 2)))
      t.done('Two requirements wait on the card.')
    })
    await ended(P.editor, done)
    expect(await noticed(done.messageId)).toEqual({ after: 20, told: [{ to: P.editor.userId, type, projectKey: 'TIM', why: 'done', pages: 1, written: 2, left: 0, waiting: 1 }] })

    const asks = await asked(P.editor, async (t) => {
      const made = await t.call('ask_questions', { questions: [{ question: 'Which of the two tolerances counts?', options: ['Two percent', 'Five euros'] }] })
      expect(made.isError, made.text).toBe(false)
      t.done('One question first.')
    })
    await ended(P.editor, asks)
    expect((await noticed(asks.messageId)).told).toEqual([{ to: P.editor.userId, type, projectKey: 'TIM', why: 'asks', pages: 0, written: 0, left: 0, waiting: 0 }])
  })

  test('nobody is told who saw it, wrote again, stopped it, may not see the project any more, or only asked a question', async () => {
    const seen = await asked(P.editor, writes)
    await ended(P.editor, seen)
    expect((await front.call(P.editor, 'POST', `${chatPath(seen.chatId)}/read`)).status).toBe(204)
    expect((await noticed(seen.messageId)).told).toEqual([])

    const wrote = await asked(P.editor, writes)
    await ended(P.editor, wrote)
    models.set(wrote.chatId, (t) => t.done('Yes.'))
    await sent(P.editor, wrote.chatId, 'Is this all?')
    expect((await noticed(wrote.messageId)).told).toEqual([])

    const stop = await asked(P.editor, (t) => t.say('I begin.'))
    await until(() => row(stop.messageId), (r) => r.text !== '', 'its first words')
    expect((await front.call(P.editor, 'POST', `${chatPath(stop.chatId)}/cancel`, {})).status).toBe(200)
    await until(() => row(stop.messageId), (r) => r.status !== 'streaming', 'the stop')
    expect(await noticed(stop.messageId)).toEqual({ after: -1, told: [] })

    const question = await asked(P.editor, (t) => t.done('It matches them.'), 'What does the matching of invoices do?')
    await ended(P.editor, question)
    expect(await noticed(question.messageId)).toEqual({ after: -1, told: [] })

    const gone = await asked(P.second, writes)
    await ended(P.second, gone)
    await w.t.admin`delete from spec_project_members where project_id = ${projectId} and user_id = ${P.second.userId}`
    try {
      expect((await noticed(gone.messageId)).told).toEqual([])
    } finally {
      await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, P.second.userId, 'editor'), { userId: P.owner.userId })
    }
  })
})

describe('without it', () => {
  test('switched off while it works: the part that runs is the last one, and what it wrote stays', async () => {
    const a = await asked(P.editor, async (t) => {
      const made = await t.call('propose_document', page('Switched off', pieceOf(0, 2), { outline: TITLES.slice(0, 6) }))
      expect(made.isError, made.text).toBe(false)
      await flip(false)
      t.over(0.1, 'Two so far.')
    })
    try {
      const m = await ended(P.editor, a)
      expect(m).toMatchObject({ status: 'done', text: 'Two so far.', work: { part: 1, endedWhy: 'time', pages: [{ written: 2, planned: 6 }] } })
      expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 2))
    } finally {
      await flip(true)
    }
  })

  test('a question to the strong model has more time, and when its agent begins to write it goes on over several parts like any other (TIM-2)', async () => {
    runner.onCall('specs:agentChatLimits', () => ({ set: true }))
    const write: Model = async (t) => {
      const [from, to] = t.part === 1 ? [0, 2] : [2, 3]
      if (t.part === 1) {
        t.push({ kind: 'step', step: { id: 's1', state: 'running', tool: 'propose_document' } })
        await until(() => row(t.req.messageId), (r) => r.work !== null, 'the time of longer work')
      }
      const made = await t.call('propose_document', page('From a question', pieceOf(from, to), t.part === 1 ? { outline: TITLES.slice(0, 3) } : { goesOn: true }))
      expect(made.isError, made.text).toBe(false)
      if (t.part === 1) return t.over(0.2)
      t.done('All three are on the card.', 0.1)
    }
    const chatId = await newChat(P.editor, write)
    await w.t.admin`update spec_agent_chats set model_word = 'strong' where id = ${chatId}`
    const messageId = await sent(P.editor, chatId, 'What does the matching of invoices do?')
    const m = await ended(P.editor, { chatId, messageId })
    expect(m).toMatchObject({ status: 'done', text: expect.stringContaining('All three are on the card.'), costUsd: 0.3 })
    expect(m.work).toMatchObject({ part: 2, endedWhy: 'done' })
    expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 3))
    // it began as a question with twice the time of one, and the second part has the time of longer work
    expect(partsOf(messageId).map((r) => r.timeoutMs)).toEqual([2 * DEFAULTS.chatTimeoutMs, DEFAULTS.chatWorkflowTimeoutMs])
  })

  test('a question, a person who may not write, and the switch off: one turn, as before', async () => {
    const once: Model = async (t) => {
      t.say('So far.')
      t.push({ kind: 'done', text: 'So far.', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01, toolCalls: 0 } })
    }
    const question = await asked(P.editor, once, 'What does the matching of invoices do?')
    expect((await ended(P.editor, question)).work).toBeUndefined()
    expect(await looksAt(question)).toBe(0)
    const viewer = await asked(P.viewer, once)
    expect((await ended(P.viewer, viewer)).work).toBeUndefined()
    await flip(false)
    try {
      const off = await asked(P.editor, async (t) => {
        await t.call('propose_document', page('Without the switch', pieceOf(0, 2), { outline: TITLES.slice(0, 4) }))
        const more = await t.call('propose_document', page('Without the switch', pieceOf(2, 4), { goesOn: true }))
        expect(more.isError, more.text).toBe(false)
        t.fail('timeout', 0.01)
      })
      const m = await ended(P.editor, off)
      expect(m).toMatchObject({ status: 'failed', errorCode: 'timeout' })
      expect(m.work).toBeUndefined()
      expect(partsOf(off.messageId)).toHaveLength(1)
      expect(partsOf(off.messageId)[0]!.part).toBeUndefined()
      expect(partsOf(off.messageId)[0]!.prompt).not.toContain('goesOn')
      expect(titlesOf(cards(m)[0]!.markdown)).toEqual(TITLES.slice(0, 4))
      expect(await looksAt(off)).toBe(0)
    } finally {
      await flip(true)
    }
  })
})
