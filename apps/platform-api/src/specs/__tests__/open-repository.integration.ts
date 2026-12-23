/**
 * RPO-5.1 (#975) on PostgreSQL through platform-api's routes, the Ask the agent turns and `/mcp`: a project with twelve
 * repositories, whose agent keeps five checked out and opens the others when a question needs one. The agent
 * workspace's runner is PLT-15's `createFakeRunnerCalls` with a small model of the runner's own state (the clone, the
 * index and the disk are tested with real repositories in apps/cloud-runner's reading.test.ts).
 *
 * - Which are main: the first five connected, unless one is set to be opened when it is needed; the kill switch.
 * - `specs.repositories.update`: project admins only; activity and audit once per change; the 201st repository.
 * - `specs.codeRepositories.get`: what the chat shows before a question, live and kept.
 * - A question about the ninth repository: the turn's prompt names it, the agent opens it, reads its code and cites it;
 *   the progress reaches the open page; the answer says which repositories it opened.
 * - `open_repository`: by name, id or the end of the name; refusals, failures, limits, the ended answer.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { AgentChatDeltaEvent, AgentChatDetail, CODE_REPOSITORIES_OPENED_MAX, CODE_REPOSITORY_ERRORS, CodeRepositories, PROJECT_REPOSITORIES_MAX, type AgentChatCodeRead, type AgentChatMessage } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { CODE_READING_ERROR_MESSAGES, type CodeReadingRepository } from '@nexgile/shared/protocol'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { openForTurn, OPEN_REPOSITORY_OFF } from '../../mcp/tools/open-repository.ts'
import { issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { agentChatEnvOf, configureAgentChat } from '../agent-chat/env.ts'
import type { AgentChatEnv } from '../agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle } from '../agent-chat/turns.ts'
import { projectRunnerFacts } from '../agent-jobs/dispatcher.ts'
import { forgetRunnerWorkspace } from '../agent-jobs/runner-workspace.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-rpo5'
const COMMIT = (n: number) => n.toString(16).padStart(40, 'c')

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let runner: FakeRunnerCalls
let A = ''
let project = { id: '', ws: '' }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
let sctx: SpecsContext

interface Repo {
  id: string
  fullName: string
}
/** The project's twelve repositories, in the order they were connected. */
let repos: Repo[] = []

/** The fake runner's repositories opened on demand, by id. */
const onRunner = new Map<string, { state: CodeReadingRepository['state']; percent: number | null; commit: string | null; files: number | null; filesTotal?: number; ms: number | null; error?: CodeReadingRepository['error']; mine: string[] }>()
/** What `codeReading:open` does with a repository: the states it goes through, one per question about it. */
let plan: (id: string) => CodeReadingRepository['state'][] = () => ['open']
const steps = new Map<string, CodeReadingRepository['state'][]>()
let closed: string | null = null
let refuse: (() => never) | null = null

const nameOf = (id: string) => repos.find((r) => r.id === id)?.fullName ?? 'unknown/unknown'
const view = (id: string, session?: string): CodeReadingRepository => {
  const r = onRunner.get(id) ?? { state: 'on_demand' as const, percent: null, commit: null, files: null, ms: null, mine: [] }
  return { repositoryId: id, repository: nameOf(id), state: r.state, percent: r.percent, ms: r.ms, lastMs: null, commit: r.commit, files: r.files, ...(r.filesTotal !== undefined ? { filesTotal: r.filesTotal } : {}), bytes: r.commit ? 1_000_000 : null, mine: session ? r.mine.includes(session) : false, ...(r.error ? { error: r.error } : {}) }
}
function step(id: string, session: string): void {
  const left = steps.get(id) ?? []
  const state = left.shift() ?? onRunner.get(id)?.state ?? 'open'
  steps.set(id, left)
  const n = repos.findIndex((r) => r.id === id)
  onRunner.set(id, {
    state,
    percent: state === 'cloning' ? 42 : null,
    commit: state === 'open' || state === 'kept' || state === 'indexing' ? COMMIT(n) : null,
    files: state === 'open' ? 100 + n : null,
    ms: 1_234,
    mine: [session],
    ...(state === 'failed' ? { error: { code: 'too_large', message: CODE_READING_ERROR_MESSAGES.too_large } } : {}),
  })
}

/** What the fake agent does in a turn: its answer, after it called what it wants. */
type Script = (t: { req: SpecAgentChatRequest; tool: (name: string, args: Record<string, unknown>) => Promise<ToolResult> }) => Promise<{ text: string; commits?: Record<string, string> }>
let script: Script = async () => ({ text: 'An answer.' })
const requests: SpecAgentChatRequest[] = []

type ToolResult = { isError?: boolean; structuredContent?: Record<string, any>; content: Array<{ type: string; text?: string }> }
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')

async function withClient<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'rpo-5-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => api.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

const org = () => `/api/v1/orgs/${A}`
const projectPath = (tail: string, id = project.id) => `${org()}/spec-projects/${id}/${tail}`

async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

let made = 0
async function newRepository(over: { removed?: boolean } = {}): Promise<Repo> {
  const [inst] = (await w.t.admin`select id from git_installations where org_id = ${A} limit 1`) as Array<{ id: string }>
  const id = Bun.randomUUIDv7()
  const n = ++made
  const fullName = `rpo-org/service-${String(n).padStart(2, '0')}`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
    values (${id}, ${A}, ${inst!.id}, 'github', ${`rpo5-${id}`}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, now(), ${over.removed ? new Date() : null})`
  return { id, fullName }
}

const facts = (onDemand = true, id = project.id) => w.t.db.withOrg(A, (tx) => projectRunnerFacts(tx, id, onDemand))

async function setFlag(on: boolean, key = 'specs.open_repository'): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `RPO-5 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

/** A project with `n` new repositories, its people, and its agent workspace running (with no repositories yet). */
async function newProject(key: string, n: number): Promise<{ id: string; ws: string; repos: Repo[] }> {
  const list: Repo[] = []
  for (let i = 0; i < n; i++) list.push(await newRepository())
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Repositories ${key}`, key, description: 'RPO-5', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      for (const r of list) {
        w.clock.now += 1000
        await connectRepository(tx, sctx, actor, p.id, { gitRepositoryId: r.id })
      }
      return p.id
    },
    { userId: P.owner.userId },
  )
  const ws = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${ws}, ${A}, ${`Project agent ${key}`}, ${P.owner.userId}, 'specs_agent', ${id}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${ws} where id = ${id}`
  return { id, ws, repos: list }
}

async function newChat(who: Person, projectId = project.id): Promise<string> {
  const res = await api.call(who, 'POST', projectPath('agent-chats', projectId), {})
  expect(res.status).toBe(201)
  return res.body.chat.id as string
}
async function send(who: Person, chatId: string, text: string): Promise<string> {
  const res = await api.call(who, 'POST', `${org()}/agent-chats/${chatId}/messages`, { text })
  expect([res.status, res.text.slice(0, 200)]).toEqual([202, expect.anything()])
  return res.body.answer.id as string
}
async function answerOf(who: Person, chatId: string, messageId: string): Promise<AgentChatMessage> {
  const res = await api.call(who, 'GET', `${org()}/agent-chats/${chatId}`)
  expect(res.status).toBe(200)
  return AgentChatDetail.parse(res.body).messages.find((m) => m.id === messageId)!
}
const ended = (who: Person, chatId: string, messageId: string) => until(() => answerOf(who, chatId, messageId), (m) => m.status !== 'streaming', 'the answer to end')

/** A turn that waits for the test: its token, and `end` to let it answer. */
async function heldTurn(who: Person, projectId = project.id) {
  let end: (v: { text: string; commits?: Record<string, string> }) => void = () => {}
  const answer = new Promise<{ text: string; commits?: Record<string, string> }>((r) => (end = r))
  script = () => answer
  const chatId = await newChat(who, projectId)
  const messageId = await send(who, chatId, 'Hold on.')
  const req = await until(() => requests.find((r) => r.messageId === messageId), Boolean, 'the runner to be asked')
  return { chatId, messageId, token: req!.mcp!.token, req: req!, end: async (v: { text: string; commits?: Record<string, string> } = { text: 'Done.' }) => (end(v), ended(who, chatId, messageId)) }
}
const call = (token: string, name: string, args: Record<string, unknown>) => withClient(token, async (client) => (await client.callTool({ name, arguments: args })) as ToolResult)
const opensAsked = () => runner.calls.filter((x) => x.channel === 'codeReading:open')

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rpo5')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection)
    values (${Bun.randomUUIDv7()}, ${A}, 'github', ${`rpo5-${Date.now()}`}, 'rpo-org', 'organization', 'selected')`
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/ws' }])
  runner.onCall('codebaseIndex:status', () => repos.slice(0, 5).map((r, i) => ({ repository: r.fullName, state: i === 4 ? 'indexing' : 'ready', fileCount: 10 + i, chunkCount: 1, symbolCount: 1, truncated: false, commit: COMMIT(i), updatedAt: Date.now(), lastError: null })))
  runner.onCall('codeReading:open', (args) => {
    if (refuse) refuse()
    const { repositoryId, session } = args[1] as { repositoryId: string; session: string }
    const now = onRunner.get(repositoryId)
    if (!now || now.state === 'failed' || now.state === 'on_demand' || now.state === 'kept') {
      steps.set(repositoryId, [...plan(repositoryId)])
      step(repositoryId, session)
    }
    return { repository: view(repositoryId, session), closed }
  })
  runner.onCall('codeReading:status', (args) => {
    if (refuse) refuse()
    const { session } = (args[1] ?? {}) as { session?: string }
    if (session) for (const [id, r] of onRunner) if (r.mine.includes(session) && (steps.get(id)?.length ?? 0) > 0) step(id, session)
    return { repositories: repos.slice(5).map((r) => view(r.id, session)), bytes: 0, limitBytes: 1, freeBytes: 1 }
  })
  runner.onCall('specs:agentChatCancel', () => ({ stopped: true }))
  runner.onCall('specs:agentChatSend', (args) => {
    const req = args[1] as SpecAgentChatRequest
    requests.push(req)
    let seq = 0
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    const mine = script
    setTimeout(() => {
      void mine({ req, tool: (name, a) => call(req.mcp!.token, name, a) }).then(
        (r) => push({ kind: 'done', text: r.text, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001, model: 'deepseek-chat', toolCalls: 1 }, toolsUnreachable: false, ...(r.commits ? { commits: r.commits } : {}) }),
        (err: unknown) => push({ kind: 'done', text: `SCRIPT FAILED: ${err instanceof Error ? err.message : String(err)}`, toolsUnreachable: false }),
      )
    }, 5)
    return { sessionId: `s-${requests.length}`, continued: false, toolsReachable: true }
  })
  api = w.app({ deps: { flags: w.deps.flags, runnerCalls: { ...runner.deps, openConnections: () => 0, close: () => {} } } })
  await shareAiConnection(api, P.owner, A)
  const turns = agentChatTurns({
    runnerCalls: runner.deps,
    runners: api.deps.runners,
    toolFlag: (key, who) => w.deps.flags.isEnabled(key, who),
    mcpUrl: 'http://runner-reachable.test:4100/mcp',
    flushMs: 50,
    statusPollMs: 200,
    flagPollMs: 200,
  })
  env = { ...agentChatEnvOf(api.deps), now: () => Date.now(), startTurn: (t) => turns.start(env, t), stopTurn: (t) => turns.stop(env, t) }
  configureAgentChat(env)
  const made12 = await newProject('RPF', 12)
  project = { id: made12.id, ws: made12.ws }
  repos = made12.repos
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  forgetRunnerWorkspace()
  const logs = [...(w?.lines ?? []), ...(api?.lines ?? [])].join('\n')
  await w?.close()
  // the names of the repositories a question opened are not logged
  expect(logs.includes('specs.agent_chat.repository_opened')).toBe(true)
  expect(logs.split('\n').filter((l) => l.includes('repository_opened') && l.includes('rpo-org/'))).toEqual([])
}, 60_000)

beforeEach(() => {
  onRunner.clear()
  steps.clear()
  plan = () => ['open']
  closed = null
  refuse = null
  script = async () => ({ text: 'An answer.' })
})

describe('which repositories are kept checked out', () => {
  test('the first five connected; one set to be opened when needed gives its place to the next; with the switch off the others are not read; a removed one is in neither', async () => {
    const ids = repos.map((r) => r.id)
    const all = await facts()
    expect([all.repositoryIds, all.readingIds, all.unreadNames]).toEqual([ids.slice(0, 5), ids.slice(5), []])
    expect(all.readingNames).toEqual(repos.slice(5).map((r) => r.fullName))
    const off = await facts(false)
    expect([off.repositoryIds, off.readingIds, off.unreadNames]).toEqual([ids.slice(0, 5), [], repos.slice(5).map((r) => r.fullName)])

    await w.t.admin`update spec_project_repositories set agent_reads = 'when_needed' where project_id = ${project.id} and git_repository_id in (${ids[1]!}, ${ids[3]!})`
    await w.t.admin`update repositories set removed_at = now() where id = ${ids[5]!}`
    const chosen = await facts()
    expect(chosen.repositoryIds).toEqual([ids[0]!, ids[2]!, ids[4]!, ids[6]!, ids[7]!])
    expect(chosen.readingIds).toEqual([ids[1]!, ids[3]!, ...ids.slice(8)])
    // one chosen to be kept open comes before the ones nobody chose for; the order stays the one of connecting
    await w.t.admin`update spec_project_repositories set agent_reads = 'kept_open' where project_id = ${project.id} and git_repository_id = ${ids[10]!}`
    const pinned = await facts()
    expect(pinned.repositoryIds).toEqual([ids[0]!, ids[2]!, ids[4]!, ids[6]!, ids[10]!])
    expect(pinned.readingIds).toEqual([ids[1]!, ids[3]!, ids[7]!, ids[8]!, ids[9]!, ids[11]!])
    // the settings page's list says the same of each, page by page
    const listed = [...(await api.call(P.viewer, 'GET', projectPath('repositories?limit=7'))).body.items, ...(await api.call(P.viewer, 'GET', projectPath('repositories?limit=100'))).body.items.slice(7)] as Array<{ gitRepositoryId: string; agentReads: string; agentReadsChosen: boolean; removed: boolean }>
    expect(listed.filter((r) => r.agentReads === 'kept_open' && !r.removed).map((r) => r.gitRepositoryId)).toEqual(pinned.repositoryIds)
    expect(listed.filter((r) => r.agentReads === 'when_needed' && !r.removed).map((r) => r.gitRepositoryId)).toEqual(pinned.readingIds)
    expect(listed.filter((r) => r.agentReadsChosen).map((r) => r.gitRepositoryId)).toEqual([ids[1]!, ids[3]!, ids[10]!])
    await w.t.admin`update spec_project_repositories set agent_reads = null where project_id = ${project.id}`
    await w.t.admin`update repositories set removed_at = null where id = ${ids[5]!}`

    // DBR-1.2: an imported database never takes the place of a repository people work in, connected first or not
    await w.t.admin`update repositories set provider = 'import' where id = ${ids[0]!}`
    try {
      const imported = await facts()
      expect([imported.repositoryIds, imported.readingIds]).toEqual([ids.slice(1, 6), [...ids.slice(6), ids[0]!]])
      const shown = (await api.call(P.viewer, 'GET', projectPath('repositories?limit=100'))).body.items as Array<{ gitRepositoryId: string; agentReads: string }>
      expect(shown.filter((r) => r.agentReads === 'kept_open').map((r) => r.gitRepositoryId)).toEqual(ids.slice(1, 6))
    } finally {
      await w.t.admin`update repositories set provider = 'github' where id = ${ids[0]!}`
    }
  })

  test('a project of five or fewer is as before: nothing to open, no word about it in the prompt or the answer', async () => {
    const small = await newProject('RPS', 5)
    expect(await facts(true, small.id)).toMatchObject({ repositoryIds: small.repos.map((r) => r.id), readingIds: [], unreadNames: [] })
    const chatId = await newChat(P.editor, small.id)
    const messageId = await send(P.editor, chatId, 'What is this?')
    const answer = await ended(P.editor, chatId, messageId)
    expect(answer.status).toBe('done')
    expect(answer).not.toHaveProperty('codeRead')
    const req = requests.find((r) => r.messageId === messageId)!
    expect(req.repositories).toEqual(small.repos.map((r) => r.fullName))
    expect(req.prompt).not.toContain('open_repository')
    expect(opensAsked()).toEqual([])
  })
})

describe('specs.repositories.update', () => {
  test('a project admin sets it; the same again writes nothing; editors, viewers, another organisation and signed out are refused', async () => {
    const own = await newProject('RPU', 6)
    const listed = await api.call(P.viewer, 'GET', projectPath('repositories?limit=100', own.id))
    expect(listed.status).toBe(200)
    const items = listed.body.items as Array<{ id: string; gitRepositoryId: string; agentReads: string; agentReadsChosen: boolean }>
    expect(items.map((r) => [r.agentReads, r.agentReadsChosen])).toEqual([...Array(5).fill(['kept_open', false]), ['when_needed', false]])
    const first = items.find((r) => r.gitRepositoryId === own.repos[0]!.id)!
    const path = projectPath(`repositories/${first.id}`, own.id)
    for (const [who, status] of [
      [P.editor, 403],
      [P.viewer, 403],
      [P.outsider, 404],
      [null, 401],
    ] as const) {
      expect([status, (await api.call(who, 'PATCH', path, { agentReads: 'when_needed' })).status]).toEqual([status, status])
    }
    for (const body of [{}, { agentReads: 'yes' }, { agentReads: null }, { agentReads: 'when_needed', steeringRoot: 'x' }]) expect((await api.call(P.admin, 'PATCH', path, body)).status).toBe(400)
    expect((await api.call(P.admin, 'PATCH', projectPath(`repositories/${Bun.randomUUIDv7()}`, own.id), { agentReads: 'when_needed' })).status).toBe(404)
    // a connection of another project is not this project's
    expect((await api.call(P.admin, 'PATCH', projectPath(`repositories/${first.id}`), { agentReads: 'when_needed' })).status).toBe(404)

    const set = await api.call(P.admin, 'PATCH', path, { agentReads: 'when_needed' })
    expect([set.status, set.body.id, set.body.agentReads, set.body.agentReadsChosen]).toEqual([200, first.id, 'when_needed', true])
    expect((await api.call(P.admin, 'PATCH', path, { agentReads: 'when_needed' })).body.agentReads).toBe('when_needed')
    expect((await facts(true, own.id)).repositoryIds).toEqual(own.repos.slice(1).map((r) => r.id))
    const audit = (await w.t.admin`select actor_id, details from audit_events where action = 'specs.repository.reading_changed' and target_id = ${first.id}`) as Array<{ actor_id: string; details: unknown }>
    expect(audit).toEqual([{ actor_id: P.admin.userId, details: { project_id: own.id, git_repository_id: own.repos[0]!.id, agent_reads: 'when_needed' } }])
    const activity = await api.call(P.viewer, 'GET', projectPath('activity?limit=5', own.id))
    expect((activity.body.items as Array<{ verb: string }>).filter((x) => x.verb === 'specs.repository.reading_changed')).toHaveLength(1)
    // two people at once: one change each way, no error
    const both = await Promise.all([api.call(P.admin, 'PATCH', path, { agentReads: 'kept_open' }), api.call(P.owner, 'PATCH', path, { agentReads: 'kept_open' })])
    expect(both.map((r) => [r.status, r.body.agentReads])).toEqual([[200, 'kept_open'], [200, 'kept_open']])
    // five chosen to be kept open: the sixth is refused with the reason until one of them gives its place up
    const at = (i: number) => projectPath(`repositories/${items[i]!.id}`, own.id)
    for (const i of [2, 3, 4, 5]) expect((await api.call(P.admin, 'PATCH', at(i), { agentReads: 'kept_open' })).status).toBe(200)
    expect((await facts(true, own.id)).repositoryIds).toEqual([0, 2, 3, 4, 5].map((i) => own.repos[i]!.id))
    const sixth = await api.call(P.admin, 'PATCH', at(1), { agentReads: 'kept_open' })
    expect([sixth.status, sixth.body.error.code, sixth.body.error.details]).toEqual([409, 'conflict', { reason: 'five_kept_open' }])
    expect((await api.call(P.admin, 'PATCH', at(0), { agentReads: 'when_needed' })).status).toBe(200)
    expect((await api.call(P.admin, 'PATCH', at(1), { agentReads: 'kept_open' })).body).toMatchObject({ agentReads: 'kept_open', agentReadsChosen: true })
  })

  test('a project takes 200 repositories; the 201st is refused with the limit, one it has with "connected already"', async () => {
    const own = await newProject('RPL', 1)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      select gen_random_uuid(), ${A}, (select id from git_installations where org_id = ${A} limit 1), 'github', 'rpo5-many-' || i, 'many/repo-' || i, 'main', true, 'https://github.com/many/repo-' || i, 'https://github.com/many/repo-' || i || '.git', now()
      from generate_series(1, ${PROJECT_REPOSITORIES_MAX - 1}::int) i`
    await w.t.admin`
      insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_by, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${own.id}, r.id, '.nexgile/specs', '.nexgile/steering', ${P.owner.userId}, now(), now() from repositories r where r.org_id = ${A} and r.full_name like 'many/repo-%'`
    const more = await newRepository()
    const refused = await api.call(P.admin, 'POST', projectPath('repositories', own.id), { gitRepositoryId: more.id })
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([422, 'limit_reached', { limit: 'repositories_per_project', max: PROJECT_REPOSITORIES_MAX }])
    const again = await api.call(P.admin, 'POST', projectPath('repositories', own.id), { gitRepositoryId: own.repos[0]!.id })
    expect([again.status, again.body.error.details.reason]).toEqual([409, 'repository_connected'])
    const all = await facts(true, own.id)
    expect([all.repositoryIds.length, all.readingIds.length]).toEqual([5, PROJECT_REPOSITORIES_MAX - 5])
    // the chat's prompt names a hundred of them and counts the rest
    const chatId = await newChat(P.editor, own.id)
    const messageId = await send(P.editor, chatId, 'How many repositories?')
    expect((await ended(P.editor, chatId, messageId)).codeRead).toEqual({ main: 5, onDemand: 195, opened: [] })
    expect(requests.find((r) => r.messageId === messageId)!.prompt).toContain(' and 95 more (get_code_index_status names them)')
    const listed = CodeRepositories.parse((await api.call(P.viewer, 'GET', projectPath('code-repositories', own.id))).body)
    expect(listed.repositories).toHaveLength(PROJECT_REPOSITORIES_MAX)
  })
})

describe('specs.codeRepositories.get', () => {
  const read = async (who: Person | null, id = project.id) => api.call(who, 'GET', projectPath('code-repositories', id))
  const shown = async (id = project.id) => CodeRepositories.parse((await read(P.viewer, id)).body)

  test('before a question: the five kept checked out and their index, the seven opened when needed, live from the runner; the last known while the workspace is stopped or does not answer', async () => {
    // the workspace takes the project's repositories at the first question
    const chatId = await newChat(P.viewer)
    await ended(P.viewer, chatId, await send(P.viewer, chatId, 'Hello?'))
    onRunner.set(repos[6]!.id, { state: 'cloning', percent: 61, commit: null, files: null, ms: 900, mine: ['chat:x'] })
    onRunner.set(repos[7]!.id, { state: 'open', percent: null, commit: COMMIT(7), files: 107, ms: 5_000, mine: ['chat:x'] })
    onRunner.set(repos[8]!.id, { state: 'kept', percent: null, commit: COMMIT(8), files: 108, ms: 4_000, mine: [] })
    onRunner.set(repos[9]!.id, { state: 'failed', percent: null, commit: null, files: null, ms: 10, mine: [], error: { code: 'auth_failed', message: 'x' } })
    const live = await shown()
    expect(live.cached).toBe(false)
    expect(live.repositories.map((r) => [r.fullName, r.place, r.state])).toEqual([
      ...[0, 1, 2, 3].map((i) => [repos[i]!.fullName, 'main', 'ready']),
      [repos[4]!.fullName, 'main', 'indexing'],
      [repos[5]!.fullName, 'on_demand', 'on_demand'],
      [repos[6]!.fullName, 'on_demand', 'opening'],
      [repos[7]!.fullName, 'on_demand', 'open'],
      [repos[8]!.fullName, 'on_demand', 'kept'],
      [repos[9]!.fullName, 'on_demand', 'failed'],
      [repos[10]!.fullName, 'on_demand', 'on_demand'],
      [repos[11]!.fullName, 'on_demand', 'on_demand'],
    ])
    expect(live.repositories[6]).toMatchObject({ step: 'cloning', percent: 61 })
    expect(live.repositories[7]).toMatchObject({ commit: COMMIT(7), files: 107, openMs: 5_000, bytes: 1_000_000 })
    expect(live.repositories[9]).toMatchObject({ error: 'auth_failed' })

    // the runner is silent: what was kept
    refuse = () => {
      throw new RunnerCallError('timeout', 'no answer', 'TIMEOUT')
    }
    const silent = await shown()
    expect(silent.cached).toBe(true)
    expect(silent.repositories.map((r) => r.state)).toEqual(live.repositories.map((r) => r.state))
    // stopped: nothing is open or opening any more, and the workspace is not started for a look
    refuse = null
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where id = ${project.ws}`
    const before = runner.calls.length
    const stopped = await shown()
    expect(stopped.cached).toBe(true)
    expect(stopped.repositories.slice(6, 10).map((r) => [r.state, r.step])).toEqual([['on_demand', null], ['kept', null], ['kept', null], ['failed', null]])
    expect(runner.calls.length).toBe(before)
    await w.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${project.ws}`
  })

  test('the switch off, a removed repository, a project whose agent never ran; another organisation and signed out see nothing', async () => {
    await setFlag(false)
    try {
      expect((await shown()).repositories.slice(5).map((r) => [r.place, r.state, r.reason])).toEqual(Array(7).fill(['not_read', 'not_read', 'turned_off']))
    } finally {
      await setFlag(true)
    }
    await w.t.admin`update repositories set removed_at = now() where id = ${repos[0]!.id}`
    const removed = await shown()
    expect(removed.repositories[0]).toMatchObject({ place: 'not_read', reason: 'removed' })
    // its place is taken by the next one, which the workspace does not have checked out yet
    expect(removed.repositories[5]).toMatchObject({ place: 'main', state: 'not_indexed', files: null })
    await w.t.admin`update repositories set removed_at = null where id = ${repos[0]!.id}`

    const fresh = await newProject('RPN', 6)
    await w.t.admin`update spec_projects set agent_workspace_id = null where id = ${fresh.id}`
    const none = await shown(fresh.id)
    expect(none.cached).toBe(true)
    expect(none.repositories.map((r) => r.state)).toEqual(['not_indexed', 'not_indexed', 'not_indexed', 'not_indexed', 'not_indexed', 'on_demand'])
    const empty = await newProject('RPE', 0)
    expect((await shown(empty.id)).repositories).toEqual([])
    expect((await read(P.outsider)).status).toBe(404)
    expect((await read(null)).status).toBe(401)
  })
})

describe('a question about the ninth of twelve repositories', () => {
  test('the prompt says what is there and what can be opened; the agent opens it, its progress reaches the open page, the answer cites the code at the commit it read and says what was opened', async () => {
    const ninth = repos[8]!
    plan = () => ['waiting', 'cloning', 'indexing', 'open']
    const chatId = await newChat(P.editor)
    const events: Array<{ event: string; data: string }> = []
    const res = await api.fetch(`${BASE}${org()}/agent-chats/${chatId}/events`, { headers: { cookie: P.editor.cookie, accept: 'text/event-stream' } })
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    void (async () => {
      let buffer = ''
      const decoder = new TextDecoder()
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (done) return
        buffer += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, i)
          buffer = buffer.slice(i + 2)
          const event = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (event && data) events.push({ event, data })
        }
      }
    })()
    let opened: ToolResult | null = null
    let again: ToolResult | null = null
    script = async ({ tool }) => {
      opened = await tool('open_repository', { repository: ninth.fullName })
      again = await tool('open_repository', { repository: ninth.fullName })
      return { text: `It retries three times [code:${ninth.fullName}/src/retry.ts:12]. The first keeps none [code:${repos[0]!.fullName}/src/a.ts:1].`, commits: { [repos[0]!.fullName]: COMMIT(0), [ninth.fullName]: COMMIT(8) } }
    }
    const messageId = await send(P.editor, chatId, `How often does ${ninth.fullName} retry?`)
    const answer = await ended(P.editor, chatId, messageId)
    await until(() => events, (e) => e.some((x) => x.event === 'done'), 'the page to get the answer')
    await reader.cancel()

    const req = requests.find((r) => r.messageId === messageId)!
    expect(req.repositories).toEqual(repos.slice(0, 5).map((r) => r.fullName))
    expect(req.prompt).toContain(`The code of ${repos.slice(0, 5).map((r) => r.fullName).join(', ')}, checked out in your working folder`)
    expect(req.prompt).toContain(`The code of ${repos.slice(5).map((r) => r.fullName).join(', ')}: connected too, but not in your working folder yet.`)
    // without the Specs tools nothing can be opened, and the prompt says so
    expect(req.promptWithoutTools).toContain(`Not for this answer: the code of ${repos.slice(5).map((r) => r.fullName).join(', ')}.`)
    // the workspace was given all twelve, by kind
    expect(((await w.t.admin`select repository_id::text as id, reading from workspace_repositories where workspace_id = ${project.ws} order by position`) as Array<{ id: string; reading: boolean }>).map((r) => [r.id, r.reading])).toEqual(repos.map((r, i) => [r.id, i >= 5]))

    expect(opened!.structuredContent).toEqual({ repository: { id: ninth.id, fullName: ninth.fullName }, state: 'open', folder: ninth.fullName, commit: COMMIT(8), files: 108, step: null, percent: null, closed: null, error: null })
    expect(textOf(opened!)).toBe(`\`${ninth.fullName}\` is open at ${COMMIT(8).slice(0, 7)}, 108 files indexed: read it in the folder \`${ninth.fullName}\` of your working folder.`)
    expect(again!.structuredContent!.state).toBe('open')
    const asked = opensAsked().at(-1)!
    expect([asked.target, asked.service, asked.actingFor, asked.wake, asked.args]).toEqual([{ orgId: A, workspaceId: project.ws }, 'specs-agent', { userId: P.editor.userId }, false, [ENGINE_WS, { repositoryId: ninth.id, session: `chat:${chatId}` }]])

    // each step once, in order, on the page that watches the answer
    const seen = events.filter((e) => e.event === 'delta').map((e) => AgentChatDeltaEvent.parse(JSON.parse(e.data))).flatMap((d) => (d.codeRead ? [d.codeRead] : []))
    const states = seen.map((r) => r.opened.map((o) => `${o.state} ${o.step ?? '-'} ${o.percent ?? '-'}`).join()).filter((x, i, all) => x !== all[i - 1])
    expect(states).toEqual(['opening waiting -', 'opening cloning 42', 'opening indexing -', 'open - -'])
    expect(answer.status).toBe('done')
    expect(answer.codeRead).toEqual({ main: 5, onDemand: 7, opened: [{ id: ninth.id, fullName: ninth.fullName, state: 'open', step: null, percent: null, error: null }] })
    expect(answer.citations).toEqual([
      expect.objectContaining({ kind: 'code', repository: ninth.fullName, url: `https://github.com/${ninth.fullName}/blob/${COMMIT(8)}/src/retry.ts#L12` }),
      expect.objectContaining({ kind: 'code', repository: repos[0]!.fullName }),
    ])
    // the next question of the chat still has it open: the answer says that it read it, without opening it again
    const before = opensAsked().length
    script = async () => ({ text: 'As I said.', commits: { [repos[0]!.fullName]: COMMIT(0), [ninth.fullName]: COMMIT(8) } })
    const next = await ended(P.editor, chatId, await send(P.editor, chatId, 'Are you sure?'))
    expect(next.codeRead!.opened.map((o) => [o.fullName, o.state])).toEqual([[ninth.fullName, 'open']])
    expect(opensAsked().length).toBe(before)
  })

  test('with the switch off the prompt names the seven as not read, the tool is not listed and a call says why; the workspace gives them up', async () => {
    await setFlag(false)
    try {
      const t = await heldTurn(P.editor)
      expect(t.req.prompt).toContain(`Not read: the code of ${repos.slice(5).map((r) => r.fullName).join(', ')}.`)
      expect(t.req.prompt).not.toContain('open_repository')
      const listed = await withClient(t.token, async (client) => (await client.listTools()).tools.map((x) => x.name))
      expect(listed).not.toContain('open_repository')
      const refused = await call(t.token, 'open_repository', { repository: repos[8]!.fullName })
      expect([refused.isError, refused.structuredContent]).toEqual([true, { code: 'feature_disabled', message: OPEN_REPOSITORY_OFF }])
      expect(await t.end()).not.toHaveProperty('codeRead')
      expect(((await w.t.admin`select count(*)::int as n from workspace_repositories where workspace_id = ${project.ws}`) as Array<{ n: number }>)[0]!.n).toBe(5)
    } finally {
      await setFlag(true)
    }
  })
})

describe('open_repository', () => {
  test('finds the repository by name in any case, by id and by the end of its name; one that is checked out already answers at once; an unknown one names what is connected', async () => {
    const t = await heldTurn(P.viewer)
    const listed = await withClient(t.token, async (client) => (await client.listTools()).tools.map((x) => x.name))
    expect(listed).toContain('open_repository')
    const target = repos[10]!
    for (const ref of [target.fullName.toUpperCase(), target.id, target.fullName.split('/')[1]!, `  ${target.fullName}  `]) {
      expect([ref, (await call(t.token, 'open_repository', { repository: ref })).structuredContent?.folder]).toEqual([ref, target.fullName])
    }
    const asked = opensAsked().length
    const main = await call(t.token, 'open_repository', { repository: repos[2]!.fullName })
    expect(main.structuredContent).toMatchObject({ state: 'open', folder: repos[2]!.fullName, commit: null, files: null })
    expect(textOf(main)).toContain('in your working folder already')
    for (const ref of ['rpo-org/nothing', Bun.randomUUIDv7(), 'other/service-01', '../../etc', 'ü 🎉']) {
      const unknown = await call(t.token, 'open_repository', { repository: ref })
      expect([ref, unknown.structuredContent?.code]).toEqual([ref, 'not_found'])
      expect(textOf(unknown)).toContain(repos[0]!.fullName)
    }
    for (const bad of ['', '   ', 'a\nb', 'x'.repeat(513)]) expect((await call(t.token, 'open_repository', { repository: bad })).structuredContent?.code).toBe('invalid_input')
    expect(opensAsked().length).toBe(asked)
    expect((await t.end()).codeRead!.opened.map((o) => o.fullName)).toEqual([target.fullName])
  })

  test('a slow one answers how far it is, and the next call waits on; a failed one says why and what to tell the person, and may be tried again', async () => {
    const t = await heldTurn(P.editor)
    const slow = repos[7]!
    plan = () => ['cloning', 'cloning', 'cloning', 'open']
    const turn = { orgId: A, chatId: t.chatId, messageId: t.messageId }
    const at = { workspaceId: project.ws, repository: slow }
    // the call's wait ends before the clone does
    expect((await openForTurn(api.deps, turn, P.editor.userId, at, { waitMs: 0, pollMs: 1 })).reading).toMatchObject({ state: 'cloning', percent: 42 })
    expect((await answerOf(P.editor, t.chatId, t.messageId)).codeRead!.opened).toEqual([{ id: slow.id, fullName: slow.fullName, state: 'opening', step: 'cloning', percent: 42, error: null }])
    expect((await openForTurn(api.deps, turn, P.editor.userId, at, { waitMs: 5_000, pollMs: 1 })).reading).toMatchObject({ state: 'open', files: 107 })
    // it was started once: the waits only ask how far it is
    expect(steps.get(slow.id)).toEqual([])

    plan = () => ['cloning', 'failed']
    const failed = await call(t.token, 'open_repository', { repository: repos[9]!.fullName })
    expect(failed.isError).toBeFalsy()
    expect(failed.structuredContent).toMatchObject({ state: 'failed', folder: null, commit: null, error: { code: 'too_large', message: CODE_READING_ERROR_MESSAGES.too_large } })
    expect(textOf(failed)).toContain('Tell the person that you could not read it and why')
    plan = () => ['open']
    closed = slow.fullName
    const retried = await call(t.token, 'open_repository', { repository: repos[9]!.fullName })
    expect(retried.structuredContent).toMatchObject({ state: 'open', closed: slow.fullName })
    expect(textOf(retried)).toContain(`\`${slow.fullName}\` was closed to make room`)
    const answer = await t.end()
    expect(answer.codeRead!.opened.map((o) => [o.fullName, o.state])).toEqual([[slow.fullName, 'open'], [repos[9]!.fullName, 'open']])
  })

  test('a runner that does not answer, or does not have the repository yet, says so; what it says of a repository is checked', async () => {
    const t = await heldTurn(P.editor)
    refuse = () => {
      throw new RunnerCallError('workspace_unavailable', 'stopped', 'stopped')
    }
    const down = await call(t.token, 'open_repository', { repository: repos[6]!.fullName })
    expect(down.structuredContent?.code).toBe('unavailable')
    expect(textOf(down)).toContain('never guess its code')
    refuse = () => {
      throw new RunnerCallError('runner_error', 'codeReading:open ended with an error: unknown_repository: no', undefined, { cause: { data: { reason: 'unknown_repository' } } })
    }
    const missing = await call(t.token, 'open_repository', { repository: repos[6]!.fullName })
    expect([missing.structuredContent?.code, textOf(missing).includes('does not have this repository yet')]).toEqual(['unavailable', true])
    refuse = null
    plan = () => ['haunted' as CodeReadingRepository['state']]
    expect((await call(t.token, 'open_repository', { repository: repos[6]!.fullName })).structuredContent?.code).toBe('unavailable')
    expect((await t.end()).codeRead!.opened).toEqual([])
  })

  test('an ended answer, a person taken off the project, no turn and another client are refused', async () => {
    const t = await heldTurn(P.editor)
    await t.end()
    // the turn's token ends with it: one bound to the ended answer is refused by the tool too
    const late = (await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId: project.id, scopes: ['specs:read'], ttlSeconds: 600, now: new Date(), turn: { chatId: t.chatId, messageId: t.messageId } })).accessToken
    const ended = await call(late, 'open_repository', { repository: repos[6]!.fullName })
    expect([ended.structuredContent?.code, textOf(ended)]).toEqual(['forbidden', expect.stringContaining('This answer has ended')])
    const unbound = (await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId: project.id, scopes: ['specs:read'], ttlSeconds: 600, now: new Date() })).accessToken
    expect(await withClient(unbound, async (client) => (await client.listTools()).tools.map((x) => x.name))).not.toContain('open_repository')
    const grant = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['specs:read'], resources: ['/mcp'] })
    expect(await withClient(grant.accessToken, async (client) => (await client.listTools()).tools.map((x) => x.name))).not.toContain('open_repository')

    const held = await heldTurn(P.viewer)
    await w.t.admin`delete from spec_project_members where project_id = ${project.id} and user_id = ${P.viewer.userId}`
    const gone = await call(held.token, 'open_repository', { repository: repos[6]!.fullName })
    expect(gone.structuredContent?.code).toBe('forbidden')
    await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${project.id}, ${P.viewer.userId}, 'viewer')`
    await held.end()
    expect(opensAsked().filter((x) => (x.args[1] as { repositoryId: string }).repositoryId === repos[6]!.id && x.actingFor && (x.actingFor as { userId?: string }).userId === P.viewer.userId)).toEqual([])
  })

  test('where the agent reads only what the person can open on the Git host (BRN-4): a private one is refused to a person without a linked account, a public one opens; the list says so before asking', async () => {
    await w.t.admin`update repositories set private = false where id <> ${repos[8]!.id} and id <> ${repos[2]!.id} and id in ${w.t.admin(repos.map((r) => r.id))}`
    const t = await heldTurn(P.editor)
    const setting = (on: boolean) => api.call(P.admin, 'PUT', `${org()}/git/settings`, { agentReadsPersonAccess: on })
    expect((await setting(true)).status).toBe(200)
    try {
      const asked = opensAsked().length
      for (const r of [repos[8]!, repos[2]!]) {
        const hidden = await call(t.token, 'open_repository', { repository: r.fullName })
        expect([hidden.isError, hidden.structuredContent?.code]).toEqual([true, 'forbidden'])
        expect(textOf(hidden)).toContain('has not linked their GitHub account')
      }
      expect(opensAsked().length).toBe(asked)
      expect((await call(t.token, 'open_repository', { repository: repos[9]!.fullName })).structuredContent?.state).toBe('open')
      const list = CodeRepositories.parse((await api.call(P.editor, 'GET', projectPath('code-repositories'))).body)
      expect(list.repositories.filter((r) => r.place === 'not_read').map((r) => [r.fullName, r.reason])).toEqual([[repos[2]!.fullName, 'not_linked'], [repos[8]!.fullName, 'not_linked']])
    } finally {
      expect((await setting(false)).status).toBe(200)
      await w.t.admin`update repositories set private = true where id in ${w.t.admin(repos.map((r) => r.id))}`
      await t.end()
    }
  })

  test('an answer opens at most 20 repositories; one it opened already may be opened again', async () => {
    const t = await heldTurn(P.editor)
    const full: AgentChatCodeRead = { main: 5, onDemand: 7, opened: [{ id: repos[11]!.id, fullName: repos[11]!.fullName, state: 'open', step: null, percent: null, error: null }, ...Array.from({ length: CODE_REPOSITORIES_OPENED_MAX - 1 }, (_, i) => ({ id: Bun.randomUUIDv7(), fullName: `gone/repo-${i}`, state: 'failed' as const, step: null, percent: null, error: 'git_error' as const }))] }
    await w.t.admin`update spec_agent_chat_messages set code_read = ${JSON.stringify(full)}::text::jsonb where id = ${t.messageId}`
    const over = await call(t.token, 'open_repository', { repository: repos[6]!.fullName })
    expect(over.structuredContent?.code).toBe('limit_reached')
    expect((await call(t.token, 'open_repository', { repository: repos[11]!.fullName })).structuredContent?.state).toBe('open')
    await t.end()
  })

  test('get_code_index_status in a turn names the five and the seven, and is ready without the seven', async () => {
    const t = await heldTurn(P.editor)
    onRunner.set(repos[6]!.id, { state: 'cloning', percent: 3, commit: null, files: null, ms: 1, mine: ['chat:z'] })
    onRunner.set(repos[7]!.id, { state: 'open', percent: null, commit: COMMIT(7), files: 107, ms: 1, mine: ['chat:z'] })
    onRunner.set(repos[8]!.id, { state: 'failed', percent: null, commit: null, files: null, ms: 1, mine: [], error: { code: 'low_disk', message: 'x' } })
    const args = { project: 'RPF', organisation: c.orgA.slug }
    const status = await call(t.token, 'get_code_index_status', args)
    const list = status.structuredContent!.repositories as Array<Record<string, unknown>>
    expect(list.map((r) => [r.onDemand, r.state])).toEqual([[false, 'ready'], [false, 'ready'], [false, 'ready'], [false, 'ready'], [false, 'indexing'], [true, 'on_demand'], [true, 'indexing'], [true, 'ready'], [true, 'error'], [true, 'on_demand'], [true, 'on_demand'], [true, 'on_demand']])
    expect(status.structuredContent!.ready).toBe(false)
    expect(textOf(status)).toContain(`Not ready: \`${repos[4]!.fullName}\`.`)
    expect(textOf(status)).toContain(`\`${repos[5]!.fullName}\`: opened on demand: open_repository opens it when its code is needed.`)
    // the fifth is opened when needed too: the sixth takes its place, which is not indexed yet
    await w.t.admin`update workspace_repositories set index_status = ${JSON.stringify({ state: 'ready', fileCount: 3 })}::text::jsonb where workspace_id = ${project.ws} and not reading`
    runner.onCall('codebaseIndex:status', () => repos.slice(0, 5).map((r, i) => ({ repository: r.fullName, state: 'ready', fileCount: 10 + i, chunkCount: 1, symbolCount: 1, truncated: false, commit: COMMIT(i), updatedAt: Date.now(), lastError: null })))
    const ready = await call(t.token, 'get_code_index_status', args)
    expect(ready.structuredContent!.ready).toBe(true)
    // RPO-6: one with more files than the index has room for says so here and when it is opened
    onRunner.set(repos[7]!.id, { state: 'open', percent: null, commit: COMMIT(7), files: 20_000, filesTotal: 90_000, ms: 1, mine: ['chat:z'] })
    const partly = await call(t.token, 'get_code_index_status', args)
    expect((partly.structuredContent!.repositories as Array<Record<string, unknown>>)[7]).toMatchObject({ filesIndexed: 20_000, filesTotal: 90_000, truncated: true })
    expect(textOf(partly)).toContain('20,000 of 90,000 files indexed at ')
    const opened = await call(t.token, 'open_repository', { repository: repos[7]!.fullName })
    expect(opened.structuredContent).toMatchObject({ state: 'open', files: 20_000 })
    expect(textOf(opened)).toContain('20,000 of 90,000 files indexed: read it in the folder')
    expect(textOf(opened)).toContain('never take a search without a result as proof that something is not there.')
    expect(textOf(ready)).toContain('Every repository that is kept checked out is indexed; the others are opened one by one when their code is needed.')
    await t.end()
  })
})

test("the codes of a failed opening are the runner's, and the tool's description fits", () => {
  expect([...CODE_REPOSITORY_ERRORS].sort()).toEqual((Object.keys(CODE_READING_ERROR_MESSAGES) as string[]).sort() as never)
  expect(SPECS_MCP_TOOLS.open_repository.description.length).toBeLessThanOrEqual(500)
})
