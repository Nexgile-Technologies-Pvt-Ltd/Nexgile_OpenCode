/**
 * AGT-7 (#655) on PostgreSQL: the model of an Ask the agent chat, from the routes to the runner's request.
 *
 * - `GET …/spec-projects/:projectId/agent-models`: the models of every shared AI connection that reaches the project's
 *   agent workspace (scope `all`, or `selected` with that workspace), filtered by the organisation's Allowed models,
 *   by connection name; the default (the default connection's default model when allowed, else its first allowed
 *   one, else none). A project without an agent workspace yet lists no `selected` connection. Anyone who may read the
 *   project reads it (a viewer too), but a guest is told of no connection and chooses no model; a member outside the private project, a person of another organisation and a
 *   project of another organisation get 404; signed out 401.
 * - Starting and updating a chat take an offered model or null (the default); a model of another connection, of a
 *   connection that does not reach the workspace, of no connection, or outside Allowed models is refused 400
 *   `validation_failed` at `body.model`, and nothing else of the update is written.
 * - A turn names the chat's connection (`org-<slug>`) and model to the runner; a chat on the default names none. A
 *   model no longer offered (the policy changed, the model removed from its connection, the connection deleted) gives
 *   way to the default and the answer says so (`modelFallback`), while the chat keeps its choice: once offered again,
 *   the next turn uses it.
 * - The kill switch `specs.agent_chat_models`: the list and a model on create or update answer 403
 *   `feature_disabled`, starting without one and renaming go on, and every turn uses the default without a note.
 * - The personal export carries the chat's model and the answers' fallback mark.
 * - CWK-7: what an admin put behind Recommended, Strong and Quick is the model of short work, of an automation's chat and of an answer
 *   that follows a skill, each only where nobody chose a model; with nothing set, or `specs.model_words` off, all is as before.
 *
 * - TIM-2, with `specs.full_depth`: a chat keeps a word, and each of its answers takes the model that stands behind it then, by the work that is
 *   asked for; the answer says what the word stood for, who stood in, and which one it was before. `GET …/model-words?for=…` has the prices.
 *
 * Run by `bun run test:platform models` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AgentChat, AgentChatDetail, AgentModels, ProjectModelWords, SentAgentChatMessage, type AgentChatModelChoice, type ModelWord, type ModelWordsFor } from '@nexgile/platform-client'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { setDefaultAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { changeFlag } from '../../../flags/store.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import type { WorkspaceRow } from '../../../modules/runners/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { MODEL_NOT_ALLOWED, modelByWord, modelOfAutomation, quickModelOf } from '../models.ts'
import { agentChatsPersonalPart } from '../privacy.ts'
import type { AgentChatEnv } from '../service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../turns.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-agt7'
const FLAG = 'specs.agent_chat_models'
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let runner: FakeRunnerCalls
let A = ''
let B = ''
let projectId = ''
let bareProjectId = ''
let otherOrgProjectId = ''
let workspaceId = ''
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsideProject' | 'outsider', Person>
const requests: SpecAgentChatRequest[] = []
/** The connections, by slug: their ids and versions for a PATCH or DELETE. */
const connections = new Map<string, { id: string; version: number }>()

const MAIN = 'main'
const FAST = 'fast'
const PICKED = 'picked'
const ELSEWHERE = 'elsewhere'
/** Whether an answer may have helpers now. */
let helpersOn = false

/** Shares this app's flags store, so a flag changed here is seen by the routes and the chat environment at once. */
const sharedApp = () => w.app({ deps: { flags: w.deps.flags } })

beforeAll(async () => {
  w = await orgsWorld({ closed: ['specs.full_depth'] })
  c = await twoOrgs(w, 'agm')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.outsideProject = await w.signIn(`agm-outside-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.outsideProject, 'editor')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Models', key: 'AGM', description: 'AGT-7', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      const bare = await createProject(tx, sctx, actor, { name: 'No agent yet', key: 'AGN', description: 'AGT-7', visibility: 'private' })
      bareProjectId = bare.id
      await putMember(tx, sctx, actor, bare.id, P.editor.userId, 'editor')
    },
    { userId: P.owner.userId },
  )
  await w.t.db.withOrg(
    B,
    async (tx) => {
      otherOrgProjectId = (await createProject(tx, sctx, { userId: P.outsider.userId, source: 'person' }, { name: 'Globex', key: 'GLB', description: 'AGT-7', visibility: 'private' })).id
    },
    { userId: P.outsider.userId },
  )
  workspaceId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${workspaceId}, ${A}, ${`Models agent ${workspaceId.slice(-6)}`}, ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${workspaceId} where id = ${projectId}`
  // a person's own workspace: Elsewhere is shared with it only, never with a project's agent
  const personal = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider)
    values (${personal}, ${A}, ${`Personal ${personal.slice(-6)}`}, ${P.owner.userId}, 'interactive', 'stopped', 'stopped', 'fake')`

  api = sharedApp()
  apps.push(api)
  await connection(MAIN, 'Main', ['claude-main', 'claude-small'], 'claude-main')
  await connection(FAST, 'Fast 快', ['deepseek-chat', 'deepseek-reasoner'], 'deepseek-chat')
  await connection(PICKED, 'Picked', ['picked-1'], 'picked-1', [workspaceId])
  await connection(ELSEWHERE, 'Elsewhere', ['nowhere-1'], 'nowhere-1', [personal])
  await setDefaultAiConnection(api, P.owner, A, MAIN)

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = args[1] as SpecAgentChatRequest
    requests.push(req)
    let seq = 0
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) =>
      void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    // the runner reports the model it answered with: the chat's, or the default connection's
    setTimeout(() => push({ kind: 'done', text: 'Answered.', usage: { inputTokens: 10, outputTokens: 2, costUsd: 0.001, model: req.model ?? 'claude-main', toolCalls: 0 }, toolsUnreachable: false }), 5)
    return { sessionId: `session-${requests.length}`, continued: false, toolsReachable: false }
  })
  const deps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      // a guest reads no code, so their answers have a workspace of their own (BRN-4)
      async createAgentWorkspace({ accessKey }) {
        if (accessKey) return { id: workspaceId } as WorkspaceRow
        throw new Error('the projects of this test have their agent workspace')
      },
      async setAgentWorkspaceRepositories() {
        return { added: [], removed: [] }
      },
    },
    toolFlag: (key) => helpersOn && (key === 'specs.mcp' || key === 'specs.agent_helpers'),
    mcpUrl: cfg.mcpUrl,
    flushMs: 50,
    statusPollMs: 200,
    flagPollMs: 200,
    graceMs: 30_000,
  }
  const turns = agentChatTurns(deps)
  env = {
    ...agentChatEnvOf(api.deps),
    config: cfg,
    now: () => Date.now(),
    startTurn: (t) => turns.start(env, t),
    stopTurn: (t) => turns.stop(env, t),
  }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  await w?.close()
}, 60_000)

// each test its own app: the route rules count only its own requests
beforeEach(async () => {
  api = sharedApp()
  apps.push(api)
  await policy(null)
})

// ── helpers ─────────────────────────────────────────────────────────────────

const modelsPath = (project = projectId, org = A) => `/api/v1/orgs/${org}/spec-projects/${project}/agent-models`
const chatsPath = (project = projectId) => `/api/v1/orgs/${A}/spec-projects/${project}/agent-chats`
const chatPath = (id: string) => `/api/v1/orgs/${A}/agent-chats/${id}`
const choice = (connection: string, model: string): AgentChatModelChoice => ({ connection, model })

async function connection(slug: string, name: string, models: string[], defaultModel: string | null, workspaceIds?: string[]): Promise<void> {
  const res = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/ai-connections`, {
    slug,
    name,
    presetId: 'deepseek',
    providerType: 'pi',
    models,
    ...(defaultModel ? { defaultModel } : {}),
    apiKey: guardedValue(),
    workspaceScope: workspaceIds ? 'selected' : 'all',
    ...(workspaceIds ? { workspaceIds } : {}),
  })
  if (res.status !== 201) throw new Error(`creating ${slug} answered ${res.status} ${res.text}`)
  connections.set(slug, { id: res.body.connection.id as string, version: res.body.connection.version as number })
}

async function changeConnection(slug: string, body: Record<string, unknown>): Promise<void> {
  const known = connections.get(slug)!
  const res = await api.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/ai-connections/${known.id}`, { expectedVersion: known.version, ...body })
  if (res.status !== 200) throw new Error(`changing ${slug} answered ${res.status} ${res.text}`)
  connections.set(slug, { id: known.id, version: res.body.connection.version as number })
}

/** Sets the organisation's Allowed models (null: not managed), keeping the rest of the policy. */
async function policy(allowedModels: string[] | null): Promise<void> {
  const path = `/api/v1/orgs/${A}/ai-policy`
  const { version, updatedAt: _updatedAt, ...rest } = (await api.call(P.owner, 'GET', path)).body.policy
  if (JSON.stringify(rest.allowedModels) === JSON.stringify(allowedModels)) return
  const res = await api.call(P.owner, 'PUT', path, { ...rest, expectedVersion: version, allowedModels })
  if (res.status !== 200) throw new Error(`saving the policy answered ${res.status} ${res.text}`)
}

async function setFlag(on: boolean, flag: 'specs.agent_chat_models' | 'specs.model_words' = FLAG): Promise<void> {
  await changeFlag(
    w.t.db,
    flag,
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `AGT-7 test: ${flag} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

async function models(who: Person, project = projectId): Promise<AgentModels> {
  const res = await api.call(who, 'GET', modelsPath(project))
  if (res.status !== 200) throw new Error(`models answered ${res.status} ${res.text}`)
  return AgentModels.parse(res.body)
}

const listed = (m: AgentModels) => m.models.map((o) => `${o.connection}/${o.model}`)

async function newChat(who: Person, model?: AgentChatModelChoice | null, project = projectId): Promise<AgentChat> {
  const res = await api.call(who, 'POST', chatsPath(project), model === undefined ? {} : { model })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return AgentChat.parse(res.body.chat)
}

async function detail(who: Person, chatId: string): Promise<AgentChatDetail> {
  const res = await api.call(who, 'GET', chatPath(chatId))
  if (res.status !== 200) throw new Error(`get answered ${res.status} ${res.text}`)
  return AgentChatDetail.parse(res.body)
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

/** Asks in the chat and waits for the answer to end; returns the runner's request and the answer as the chat shows it. */
async function turn(who: Person, chatId: string, text = 'Which model answers?') {
  const before = requests.length
  const res = await api.call(who, 'POST', `${chatPath(chatId)}/messages`, { text })
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  const sent = SentAgentChatMessage.parse(res.body)
  const got = await until(() => detail(who, chatId), (d) => d.messages.find((m) => m.id === sent.messageId)?.status !== 'streaming', 10_000, 'the answer to end')
  const ended = got.messages.find((m) => m.id === sent.messageId)!
  expect([ended.status, ended.errorCode]).toEqual(['done', null])
  expect(requests.length).toBe(before + 1)
  const req = requests.at(-1)!
  return { req: { llmConnection: req.llmConnection ?? null, model: req.model ?? null }, answer: got.messages.find((m) => m.id === sent.messageId)!, chat: got.chat }
}

const errorOf = (res: { status: number; body: { error?: { code?: string; details?: unknown } } }) => [res.status, res.body.error?.code, res.body.error?.details]
const notAllowed = [400, 'validation_failed', [{ path: 'body.model', message: MODEL_NOT_ALLOWED }]]

// ── the list ────────────────────────────────────────────────────────────────

describe('the models of a project', () => {
  test("every shared connection that reaches the project's agent, by name, the default first; Elsewhere (shared with a person's workspace only) is left out", async () => {
    const m = await models(P.editor)
    expect(m.default).toEqual({ connection: MAIN, connectionName: 'Main', model: 'claude-main' })
    expect(listed(m)).toEqual([`${FAST}/deepseek-chat`, `${FAST}/deepseek-reasoner`, `${MAIN}/claude-main`, `${MAIN}/claude-small`, `${PICKED}/picked-1`])
    expect(m.models[0]!.connectionName).toBe('Fast 快')
    expect(JSON.stringify(m)).not.toContain('apiKey')
  })

  test('Allowed models filter the list; the default falls back to its first allowed model, then to none', async () => {
    await policy(['deepseek-*', 'claude-small'])
    let m = await models(P.editor)
    expect(listed(m)).toEqual([`${FAST}/deepseek-chat`, `${FAST}/deepseek-reasoner`, `${MAIN}/claude-small`])
    expect(m.default).toEqual({ connection: MAIN, connectionName: 'Main', model: 'claude-small' })
    await policy(['deepseek-chat'])
    m = await models(P.editor)
    expect(listed(m)).toEqual([`${FAST}/deepseek-chat`])
    expect(m.default).toEqual({ connection: MAIN, connectionName: 'Main', model: null })
    await policy([])
    m = await models(P.editor)
    expect(m).toEqual({ default: { connection: MAIN, connectionName: 'Main', model: null }, models: [] })
  })

  test('a connection that was made with a key alone has the models that are known of its provider, as far as the policy allows them', async () => {
    const before = await models(P.editor)
    await connection('org-key-alone', 'Key alone', [], null)
    try {
      const all = await models(P.editor)
      const own = all.models.filter((m) => m.connection === 'org-key-alone').map((m) => m.model)
      expect(own.length).toBeGreaterThan(1)
      for (const name of own) expect(name).toMatch(/^deepseek-/)
      expect(all.models.filter((m) => m.connection !== 'org-key-alone')).toEqual(before.models)
      expect(all.default).toEqual(before.default)
      // a chat may name one of them, and one that the provider does not have is refused as before
      expect((await newChat(P.editor, choice('org-key-alone', own[1]!))).model).toEqual(choice('org-key-alone', own[1]!))
      await policy([own[0]!])
      expect(listed(await models(P.editor))).toEqual([`org-key-alone/${own[0]}`])
    } finally {
      await policy(null)
      const { id } = connections.get('org-key-alone')!
      const gone = await api.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${id}`)
      if (gone.status >= 300) throw new Error(`deleting the connection answered ${gone.status} ${gone.text}`)
    }
  })

  test('a project without an agent workspace yet lists no connection shared with selected workspaces', async () => {
    const m = await models(P.editor, bareProjectId)
    expect(listed(m)).toEqual([`${FAST}/deepseek-chat`, `${FAST}/deepseek-reasoner`, `${MAIN}/claude-main`, `${MAIN}/claude-small`])
  })

  test('with no default connection there is no default; the list stays', async () => {
    await setDefaultAiConnection(api, P.owner, A, null)
    try {
      const m = await models(P.viewer)
      expect(m.default).toBeNull()
      expect(m.models.length).toBe(5)
    } finally {
      await setDefaultAiConnection(api, P.owner, A, MAIN)
    }
  })

  test('who reads it: owner, admin, editor and viewer of the project; 404 outside the project and for another organisation; 401 signed out', async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect((await api.call(who, 'GET', modelsPath())).status).toBe(200)
    expect((await api.call(P.outsideProject, 'GET', modelsPath())).status).toBe(404)
    expect((await api.call(P.outsider, 'GET', modelsPath())).status).toBe(404)
    expect((await api.call(P.outsider, 'GET', modelsPath(projectId, B))).status).toBe(404)
    expect((await api.call(P.owner, 'GET', modelsPath(otherOrgProjectId))).status).toBe(404)
    expect((await api.call(P.editor, 'GET', modelsPath(Bun.randomUUIDv7()))).status).toBe(404)
    expect((await api.call(null, 'GET', modelsPath())).status).toBe(401)
    expect((await api.call(P.editor, 'GET', modelsPath('not-an-id'))).status).toBe(400)
  })
})

// ── create and update ───────────────────────────────────────────────────────

describe('choosing the model of a chat', () => {
  test('a chat starts with an offered model or the default; any other is refused at body.model', async () => {
    expect((await newChat(P.editor, choice(FAST, 'deepseek-reasoner'))).model).toEqual(choice(FAST, 'deepseek-reasoner'))
    expect((await newChat(P.editor, choice(PICKED, 'picked-1'))).model).toEqual(choice(PICKED, 'picked-1'))
    expect((await newChat(P.editor, null)).model).toBeNull()
    expect((await newChat(P.editor)).model).toBeNull()
    const refused = async (model: AgentChatModelChoice) => errorOf(await api.call(P.editor, 'POST', chatsPath(), { model }))
    expect(await refused(choice(FAST, 'claude-main'))).toEqual(notAllowed) // another connection's model
    expect(await refused(choice(ELSEWHERE, 'nowhere-1'))).toEqual(notAllowed) // does not reach the workspace
    expect(await refused(choice('nope', 'deepseek-chat'))).toEqual(notAllowed) // no such connection
    expect(await refused(choice(FAST, 'DEEPSEEK-CHAT'))).toEqual(notAllowed) // model ids are matched exactly
    expect(await refused(choice(`org-${FAST}`, 'deepseek-chat'))).toEqual(notAllowed) // the runner's name is not the slug
    expect(await refused(choice(PICKED, 'picked-2'))).toEqual(notAllowed) // a model the connection does not list
    await policy(['deepseek-chat'])
    expect(await refused(choice(FAST, 'deepseek-reasoner'))).toEqual(notAllowed) // outside Allowed models
    expect((await newChat(P.editor, choice(FAST, 'deepseek-chat'))).model).toEqual(choice(FAST, 'deepseek-chat'))
  })

  test("a project without an agent workspace refuses a connection shared with selected workspaces", async () => {
    expect(errorOf(await api.call(P.editor, 'POST', chatsPath(bareProjectId), { model: choice(PICKED, 'picked-1') }))).toEqual(notAllowed)
    expect((await newChat(P.editor, choice(FAST, 'deepseek-chat'), bareProjectId)).model).toEqual(choice(FAST, 'deepseek-chat'))
  })

  test('a malformed choice is refused by the schema before anything is read', async () => {
    for (const model of [{ connection: FAST }, { connection: FAST, model: '' }, { connection: FAST, model: 'two words' }, { connection: 'Fast', model: 'x' }, 'deepseek-chat', { connection: FAST, model: 'deepseek-chat', reasoning: 'high' }]) {
      const res = await api.call(P.editor, 'POST', chatsPath(), { model })
      expect([model, res.status, res.body.error?.code]).toEqual([model, 400, 'validation_failed'])
    }
  })

  test('Change model: to an offered model, back to the default; a refused change writes nothing else of the update', async () => {
    const chat = await newChat(P.editor)
    const patch = (body: Record<string, unknown>, who = P.editor) => api.call(who, 'PATCH', chatPath(chat.id), body)
    let res = await patch({ model: choice(MAIN, 'claude-small') })
    expect([res.status, res.body.chat.model]).toEqual([200, choice(MAIN, 'claude-small')])
    expect(res.body.chat.updatedAt).toBe(chat.updatedAt) // choosing a model does not move the chat
    res = await patch({ model: choice(MAIN, 'claude-small') }) // the same again: nothing to write
    expect([res.status, res.body.chat.model]).toEqual([200, choice(MAIN, 'claude-small')])
    res = await patch({ model: choice(FAST, 'claude-small'), title: 'Renamed with a bad model' })
    expect(errorOf(res)).toEqual(notAllowed)
    let now = (await detail(P.editor, chat.id)).chat
    expect([now.title, now.model]).toEqual([chat.title, choice(MAIN, 'claude-small')])
    res = await patch({ model: null, title: 'Back to the default 默认 😀' })
    expect([res.status, res.body.chat.model, res.body.chat.title]).toEqual([200, null, 'Back to the default 默认 😀'])
    now = (await detail(P.editor, chat.id)).chat
    expect(now.model).toBeNull()
  })

  test("another person's chat: 404 for its project's viewer, an admin and another organisation, whatever the model", async () => {
    const chat = await newChat(P.editor)
    for (const who of [P.viewer, P.admin, P.owner, P.outsider]) {
      expect((await api.call(who, 'PATCH', chatPath(chat.id), { model: choice(FAST, 'deepseek-chat') })).status).toBe(404)
      expect((await api.call(who, 'PATCH', chatPath(chat.id), { model: choice('nope', 'x') })).status).toBe(404)
    }
    expect((await detail(P.editor, chat.id)).chat.model).toBeNull()
  })

  test('SGN-10: a guest of the project learns of no connection, chooses no model, and is answered by the default, also in a chat that names one from before', async () => {
    const guest = await w.signIn(`agm-guest-${Date.now().toString(36)}@client.test`)
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    await w.t.admin`insert into org_guest_settings (org_id, enabled, ai_enabled, ai_answers, updated_at) values (${A}, true, true, 5, now())
      on conflict (org_id) do update set enabled = true, ai_enabled = true, ai_answers = 5`
    try {
      expect(await models(guest)).toEqual({ default: null, models: [] })
      for (const model of [choice(FAST, 'deepseek-chat'), choice(MAIN, 'claude-main'), choice('nope', 'x')]) expect(errorOf(await api.call(guest, 'POST', chatsPath(), { model }))).toEqual(notAllowed)
      const chat = await newChat(guest)
      expect(errorOf(await api.call(guest, 'PATCH', chatPath(chat.id), { model: choice(FAST, 'deepseek-chat'), title: 'Not written' }))).toEqual(notAllowed)
      expect((await detail(guest, chat.id)).chat).toMatchObject({ model: null, title: chat.title })
      let t = await turn(guest, chat.id)
      expect([t.req, t.answer.modelFallback]).toEqual([{ llmConnection: null, model: null }, undefined])

      await w.t.admin`update spec_agent_chats set model_connection = ${FAST}, model_id = 'deepseek-chat' where id = ${chat.id}`
      t = await turn(guest, chat.id, 'And now?')
      expect([t.req, t.answer.modelFallback]).toEqual([{ llmConnection: null, model: null }, true])
      // a member of the same project still chooses
      expect(listed(await models(P.viewer))).toContain(`${FAST}/deepseek-chat`)
    } finally {
      await w.t.admin`delete from org_guest_settings where org_id = ${A}`
      await w.t.admin`delete from org_guests where org_id = ${A} and user_id = ${guest.userId}`
    }
  })

  test('two changes at once: both answer 200 and the chat holds one of them', async () => {
    const chat = await newChat(P.editor)
    const [a, b] = await Promise.all([
      api.call(P.editor, 'PATCH', chatPath(chat.id), { model: choice(FAST, 'deepseek-chat') }),
      api.call(P.editor, 'PATCH', chatPath(chat.id), { model: choice(MAIN, 'claude-main') }),
    ])
    expect([a.status, b.status]).toEqual([200, 200])
    expect([JSON.stringify(choice(FAST, 'deepseek-chat')), JSON.stringify(choice(MAIN, 'claude-main'))]).toContain(JSON.stringify((await detail(P.editor, chat.id)).chat.model))
  })
})

// ── the turn ────────────────────────────────────────────────────────────────

describe('the model of a turn', () => {
  test("a chat with a model names its connection and model to the runner; the answer shows the model; a chat on the default names none", async () => {
    const chosen = await newChat(P.editor, choice(FAST, 'deepseek-reasoner'))
    let t = await turn(P.editor, chosen.id)
    expect(t.req).toEqual({ llmConnection: `org-${FAST}`, model: 'deepseek-reasoner' })
    expect([t.answer.model, t.answer.modelFallback]).toEqual(['deepseek-reasoner', undefined])
    const onDefault = await newChat(P.editor)
    t = await turn(P.editor, onDefault.id)
    expect(t.req).toEqual({ llmConnection: null, model: null })
    expect([t.answer.model, t.answer.modelFallback]).toEqual(['claude-main', undefined])
  })

  test('a model changed between two questions: the next turn uses the new one', async () => {
    const chat = await newChat(P.editor, choice(FAST, 'deepseek-chat'))
    expect((await turn(P.editor, chat.id, 'First')).req).toEqual({ llmConnection: `org-${FAST}`, model: 'deepseek-chat' })
    expect((await api.call(P.editor, 'PATCH', chatPath(chat.id), { model: choice(MAIN, 'claude-small') })).status).toBe(200)
    expect((await turn(P.editor, chat.id, 'Second')).req).toEqual({ llmConnection: `org-${MAIN}`, model: 'claude-small' })
    expect((await api.call(P.editor, 'PATCH', chatPath(chat.id), { model: null })).status).toBe(200)
    expect((await turn(P.editor, chat.id, 'Third')).req).toEqual({ llmConnection: null, model: null })
  })

  test('a model no longer allowed: the default answers and says so; the chat keeps its choice and uses it once allowed again', async () => {
    const chat = await newChat(P.editor, choice(FAST, 'deepseek-reasoner'))
    await policy(['deepseek-chat', 'claude-*'])
    let t = await turn(P.editor, chat.id, 'After the policy changed')
    expect(t.req).toEqual({ llmConnection: null, model: null })
    expect([t.answer.model, t.answer.modelFallback]).toEqual(['claude-main', true])
    expect(t.chat.model).toEqual(choice(FAST, 'deepseek-reasoner'))
    await policy(null)
    t = await turn(P.editor, chat.id, 'Allowed again')
    expect(t.req).toEqual({ llmConnection: `org-${FAST}`, model: 'deepseek-reasoner' })
    expect(t.answer.modelFallback).toBeUndefined()
    // the earlier answer keeps its note
    expect((await detail(P.editor, chat.id)).messages.filter((m) => m.role === 'agent').map((m) => m.modelFallback ?? false)).toEqual([true, false])
  })

  test('a model removed from its connection, or its connection deleted: the default answers with the note', async () => {
    const removed = await newChat(P.editor, choice(MAIN, 'claude-small'))
    await changeConnection(MAIN, { models: ['claude-main'] })
    try {
      const t = await turn(P.editor, removed.id)
      expect([t.req.llmConnection, t.answer.modelFallback]).toEqual([null, true])
    } finally {
      await changeConnection(MAIN, { models: ['claude-main', 'claude-small'] })
    }
    const deleted = await newChat(P.editor, choice(PICKED, 'picked-1'))
    expect((await api.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${connections.get(PICKED)!.id}`)).status).toBe(204)
    try {
      const t = await turn(P.editor, deleted.id)
      expect([t.req.llmConnection, t.answer.modelFallback]).toEqual([null, true])
      expect(listed(await models(P.editor))).not.toContain(`${PICKED}/picked-1`)
    } finally {
      await connection(PICKED, 'Picked', ['picked-1'], 'picked-1', [workspaceId])
    }
    // shared again under the same slug: the choice is offered again
    expect((await turn(P.editor, deleted.id, 'Again')).req).toEqual({ llmConnection: `org-${PICKED}`, model: 'picked-1' })
  })
})

// ── the kill switch ─────────────────────────────────────────────────────────

describe('the kill switch specs.agent_chat_models', () => {
  test('off: the list and a model on create or update answer 403; starting on the default and renaming go on; turns use the default without a note', async () => {
    const chosen = await newChat(P.editor, choice(FAST, 'deepseek-chat'))
    await setFlag(false)
    try {
      api = sharedApp()
      apps.push(api)
      const off = [403, 'feature_disabled', { flag: FLAG }]
      expect(errorOf(await api.call(P.editor, 'GET', modelsPath()))).toEqual(off)
      expect(errorOf(await api.call(P.editor, 'POST', chatsPath(), { model: choice(FAST, 'deepseek-chat') }))).toEqual(off)
      expect(errorOf(await api.call(P.editor, 'PATCH', chatPath(chosen.id), { model: null }))).toEqual(off)
      expect((await newChat(P.editor, null)).model).toBeNull()
      const renamed = await api.call(P.editor, 'PATCH', chatPath(chosen.id), { title: 'Still renamed' })
      expect([renamed.status, renamed.body.chat.model]).toEqual([200, choice(FAST, 'deepseek-chat')])
      const t = await turn(P.editor, chosen.id)
      expect(t.req).toEqual({ llmConnection: null, model: null })
      expect(t.answer.modelFallback).toBeUndefined()
    } finally {
      await setFlag(true)
    }
    api = sharedApp()
    apps.push(api)
    expect((await turn(P.editor, chosen.id, 'On again')).req).toEqual({ llmConnection: `org-${FAST}`, model: 'deepseek-chat' })
  })
})

// ── the personal export ─────────────────────────────────────────────────────

interface ExportedChat { id: string; model: unknown; modelWord?: unknown; messages: Array<{ role: string; model: string | null; modelFallback: boolean; answerModel?: unknown }> }
async function personalExport(person: Person): Promise<ExportedChat[]> {
  const files: Record<string, unknown> = {}
  const ctx = {
    exportId: Bun.randomUUIDv7(),
    kind: 'personal',
    orgId: null,
    userId: person.userId,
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
  return files['agent-chats.json'] as ExportedChat[]
}

describe('the personal export', () => {
  test("carries the chat's model and the answers' fallback mark", async () => {
    const person = await w.signIn(`agm-export-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, person, 'editor')
    const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, person.userId, 'editor'), { userId: P.owner.userId })
    const chat = await newChat(person, choice(FAST, 'deepseek-reasoner'))
    await turn(person, chat.id, 'Before')
    await policy(['claude-*'])
    await turn(person, chat.id, 'After')
    const chats = await personalExport(person)
    const got = chats.find((x) => x.id === chat.id)!
    expect(got.model).toEqual(choice(FAST, 'deepseek-reasoner'))
    expect(got.messages.filter((m) => m.role === 'agent').map((m) => [m.model, m.modelFallback])).toEqual([
      ['deepseek-reasoner', false],
      ['claude-main', true],
    ])
  })
})

// ── CWK-7: the words ────────────────────────────────────────────────────────

describe('what stands behind Recommended, Strong and Quick', () => {
  const STRONG = choice(MAIN, 'claude-main')
  const MIDDLE = choice(FAST, 'deepseek-reasoner')
  const QUICK = choice(FAST, 'deepseek-chat')
  const onRunner = (one: AgentChatModelChoice) => ({ llmConnection: `org-${one.connection}`, model: one.model })
  const inA = <T>(work: (tx: Parameters<typeof quickModelOf>[0]) => Promise<T>) => w.t.db.withOrg(A, work, { userId: P.editor.userId })

  async function setWords(models: { strong: AgentChatModelChoice; recommended: AgentChatModelChoice; quick: AgentChatModelChoice } | null): Promise<void> {
    const path = `/api/v1/orgs/${A}/ai-model-words`
    const { version } = (await api.call(P.owner, 'GET', path)).body
    const res = await api.call(P.owner, 'PUT', path, { expectedVersion: version, models })
    if (res.status !== 200) throw new Error(`saving the words answered ${res.status} ${res.text}`)
  }
  const automation = (word: 'recommended' | 'strong' | 'quick', work: 'sort' | 'other', wordsOn = true) => inA((tx) => modelOfAutomation(tx, projectId, { word, work }, wordsOn))

  beforeEach(() => setWords({ strong: STRONG, recommended: MIDDLE, quick: QUICK }))
  afterAll(() => setWords(null))

  test('short work takes Quick; an automation takes its word, and by its work where it says Recommended', async () => {
    expect(await inA((tx) => quickModelOf(tx, projectId, true))).toEqual(onRunner(QUICK))
    expect([await automation('strong', 'other'), await automation('quick', 'other'), await automation('recommended', 'other'), await automation('recommended', 'sort'), await automation('strong', 'sort')]).toEqual([STRONG, QUICK, MIDDLE, QUICK, STRONG])
    expect(await inA((tx) => modelByWord(tx, projectId, { word: 'recommended', work: 'check' }))).toEqual(onRunner(STRONG))
  })

  test('nothing set: Recommended names no model, short work takes a small one of the default connection as before, Strong and Quick take what fits', async () => {
    await setWords(null)
    expect(await automation('recommended', 'other')).toBeNull()
    expect(await inA((tx) => modelByWord(tx, projectId, { word: 'recommended', work: 'build' }))).toBeNull()
    const before = await inA((tx) => quickModelOf(tx, projectId, false))
    expect(await inA((tx) => quickModelOf(tx, projectId, true))).toEqual(before)
    expect(await automation('recommended', 'sort')).toEqual(before && { connection: before.llmConnection.slice('org-'.length), model: before.model })
    for (const word of ['strong', 'quick'] as const) expect((await models(P.editor)).models).toContainEqual(expect.objectContaining((await automation(word, 'other'))!))
  })

  test('with the switch off no word names a model', async () => {
    expect([await automation('strong', 'other', false), await automation('quick', 'other', false)]).toEqual([null, null])
  })

  test('a model that is no longer allowed: the next one that fits, and only one that the chat may name', async () => {
    await policy(['claude-*'])
    const job = (word: 'recommended' | 'strong' | 'quick') => inA((tx) => modelByWord(tx, projectId, { word, work: 'other' }))
    for (const word of ['strong', 'quick', 'recommended'] as const) {
      expect((await automation(word, 'other'))!.connection).toBe(MAIN)
      expect((await job(word))!.model).toStartWith('claude-')
    }
    // a connection that does not reach the project's agent is never named
    await policy(['nowhere-1'])
    expect(await automation('strong', 'other')).toBeNull()
    expect(await job('strong')).toBeNull()
  })

  test("an answer that follows a skill takes the skill's word; a chat whose person chose a model keeps it; with the switch off it is the default", async () => {
    const markdown = '---\nname: sort-feedback\ndescription: Use when feedback has to be sorted.\nmodel_word: quick\n---\n\n# Sort feedback\n\nSay in one line what each one wants.\n'
    const made = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/documents`, { kind: 'skill', name: 'sort-feedback', title: 'Sort feedback', markdown })
    expect([made.status, made.text]).toEqual([201, made.text])
    const skillId = (made.body.document?.id ?? made.body.id) as string
    const ask = async (chatId: string, withSkill: boolean) => {
      const before = requests.length
      const res = await api.call(P.editor, 'POST', `${chatPath(chatId)}/messages`, { text: 'What came in?', ...(withSkill ? { skillId } : {}) })
      expect([res.status, res.text]).toEqual([202, res.text])
      const { messageId } = SentAgentChatMessage.parse(res.body)
      await until(() => detail(P.editor, chatId), (d) => d.messages.find((m) => m.id === messageId)?.status === 'done', 10_000, 'the answer to end')
      const { llmConnection, model } = requests[before]!
      return { llmConnection: llmConnection ?? null, model: model ?? null }
    }
    const nothing = { llmConnection: null, model: null }
    const chat = await newChat(P.editor)
    expect(await ask(chat.id, true)).toEqual(onRunner(QUICK))
    // the next question without it is the chat's own again
    expect(await ask(chat.id, false)).toEqual(nothing)
    const chosen = await newChat(P.editor, STRONG)
    expect(await ask(chosen.id, true)).toEqual(onRunner(STRONG))
    await setFlag(false, 'specs.model_words')
    try {
      expect(await ask((await newChat(P.editor)).id, true)).toEqual(nothing)
    } finally {
      await setFlag(true, 'specs.model_words')
    }
  })
})

describe('a word in place of a name (TIM-2)', () => {
  const STRONG = choice(MAIN, 'claude-main')
  const MIDDLE = choice(FAST, 'deepseek-reasoner')
  const QUICK = choice(FAST, 'deepseek-chat')
  const OTHER = choice(MAIN, 'claude-small')
  const onRunner = (one: AgentChatModelChoice | null) => ({ llmConnection: one && `org-${one.connection}`, model: one && one.model })
  const WRITE = 'Write the page about failed payments.'
  const FIND = 'Where is the retry of a payment described?'
  const ASK = 'Why does the shop keep the order?'

  async function deep(on: boolean): Promise<void> {
    await changeFlag(w.t.db, 'specs.full_depth', () => (on ? { enabled: true, allowOrgs: [A] } : { enabled: false }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'TIM-2 test' })
    await w.deps.flags.refresh()
  }
  async function setWords(models: Record<ModelWord, AgentChatModelChoice> | null): Promise<void> {
    const path = `/api/v1/orgs/${A}/ai-model-words`
    const { version } = (await api.call(P.owner, 'GET', path)).body
    const res = await api.call(P.owner, 'PUT', path, { expectedVersion: version, models })
    if (res.status !== 200) throw new Error(`saving the words answered ${res.status} ${res.text}`)
  }
  const wordsPath = (of?: ModelWordsFor, project = projectId, org = A) => `/api/v1/orgs/${org}/spec-projects/${project}/model-words${of ? `?for=${of}` : ''}`
  async function words(who: Person, of?: ModelWordsFor): Promise<ProjectModelWords> {
    const res = await api.call(who, 'GET', wordsPath(of))
    if (res.status !== 200) throw new Error(`the words answered ${res.status} ${res.text}`)
    return ProjectModelWords.parse(res.body)
  }
  async function chatWith(who: Person, modelWord?: ModelWord): Promise<AgentChat> {
    const res = await api.call(who, 'POST', chatsPath(), modelWord ? { modelWord } : {})
    if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
    return AgentChat.parse(res.body.chat)
  }

  beforeAll(() => deep(true))
  beforeEach(() => setWords({ strong: STRONG, recommended: MIDDLE, quick: QUICK }))
  afterAll(async () => {
    await setWords(null)
    await deep(false)
  })

  test('Strong for one chat and Quick for another: both keep it, and the word is what is stored', async () => {
    const [one, two] = [await chatWith(P.editor, 'strong'), await chatWith(P.editor, 'quick')]
    for (const text of [FIND, WRITE]) {
      expect((await turn(P.editor, one.id, text)).req).toEqual(onRunner(STRONG))
      expect((await turn(P.editor, two.id, text)).req).toEqual(onRunner(QUICK))
    }
    expect([(await detail(P.editor, one.id)).chat, (await detail(P.editor, two.id)).chat].map((c) => [c.modelWord, c.model])).toEqual([['strong', null], ['quick', null]])
    const [row] = await w.t.admin`select model_word, model_connection, model_id from spec_agent_chats where id = ${one.id}`
    expect({ ...row }).toEqual({ model_word: 'strong', model_connection: null, model_id: null })
  })

  test('Recommended decides by the work: strong to write and to check, quick to find and to sort, and the one between them for the rest; so does a chat without a choice', async () => {
    for (const chat of [await chatWith(P.editor, 'recommended'), await chatWith(P.editor)]) {
      for (const [text, model] of [[WRITE, STRONG], ['Check this page for contradictions', STRONG], [FIND, QUICK], ['Sort these requests by theme', QUICK], [ASK, MIDDLE]] as const) {
        const { req, answer } = await turn(P.editor, chat.id, text)
        expect([text, req]).toEqual([text, onRunner(model)])
        expect(answer.answerModel).toMatchObject({ word: 'recommended', model: model.model })
      }
    }
  })

  test('a question to the strong model may take twice as long, for the same money; it stays a question, and nothing else gets that time', async () => {
    const limits = async (chatId: string, text: string) => {
      const { answer } = await turn(P.editor, chatId, text)
      const { timeoutMs, maxCostUsd } = requests.at(-1)!
      const [job] = await w.t.admin`select payload ->> 'timeoutMs' as ms from jobs where kind = 'agent_chat.watchdog' and payload ->> 'messageId' = ${answer.id}`
      return [timeoutMs, maxCostUsd, job ? Number(job.ms) : null]
    }
    const [short, long] = [[60_000, 0.5, 60_000], [120_000, 0.5, 120_000]]
    const strong = await chatWith(P.editor, 'strong')
    expect([await limits(strong.id, FIND), await limits(strong.id, ASK)]).toEqual([long, long])
    const quick = await chatWith(P.editor, 'quick')
    expect([await limits(quick.id, FIND), await limits(quick.id, 'Check this page for contradictions')]).toEqual([short, short])
    // Recommended takes the strong model to check, also where the chat has no word at all
    for (const chat of [await chatWith(P.editor, 'recommended'), await chatWith(P.editor)]) {
      expect([await limits(chat.id, FIND), await limits(chat.id, ASK), await limits(chat.id, 'Check this page for contradictions')]).toEqual([short, short, long])
    }
    // what it writes has the time of longer work, as with every model
    expect((await limits(strong.id, WRITE))[0]).toBe(cfg.chatWorkflowTimeoutMs)
    // a name is no word
    expect(await limits((await newChat(P.editor, STRONG)).id, FIND)).toEqual(short)
    await deep(false)
    try {
      expect(await limits(strong.id, FIND)).toEqual(short)
    } finally {
      await deep(true)
    }
  })

  test('nobody said what stands behind the words: what fits does the work', async () => {
    await setWords(null)
    const now = await words(P.editor, 'agent')
    expect([now.canChoose, now.isSet]).toEqual([true, true])
    const chat = await chatWith(P.editor)
    expect((await turn(P.editor, chat.id, WRITE)).req.model).toBe(now.words!.strong.model)
    expect((await turn(P.editor, chat.id, FIND)).req.model).toBe(now.words!.quick.model)
    // for a run in a cloud workspace Recommended is what it was
    expect((await words(P.editor, 'run')).isSet).toBe(false)
  })

  test('an admin puts another model behind Strong: the next answer uses it, and says so once', async () => {
    const chat = await chatWith(P.editor, 'strong')
    expect((await turn(P.editor, chat.id, WRITE)).answer.answerModel).toEqual({ word: 'strong', kind: 'strong', model: 'claude-main' })
    await setWords({ strong: OTHER, recommended: MIDDLE, quick: QUICK })
    const next = await turn(P.editor, chat.id, WRITE)
    expect([next.req, next.answer.answerModel, next.chat.modelWord]).toEqual([onRunner(OTHER), { word: 'strong', kind: 'strong', model: 'claude-small', before: 'claude-main' }, 'strong'])
    expect((await turn(P.editor, chat.id, WRITE)).answer.answerModel).toEqual({ word: 'strong', kind: 'strong', model: 'claude-small' })
  })

  test('the model behind a word is no longer allowed: another one stands in, and the answer names both', async () => {
    const chat = await chatWith(P.editor, 'strong')
    await policy(['deepseek-*'])
    const { req, answer } = await turn(P.editor, chat.id, ASK)
    expect(req.model).toStartWith('deepseek-')
    expect(answer.answerModel).toMatchObject({ word: 'strong', model: req.model!, insteadOf: 'claude-main' })
    expect(answer.modelFallback).toBeUndefined()
    // nothing is left that is allowed: the default does it, as without a word
    await policy(['nowhere-*'])
    expect((await words(P.editor, 'agent')).canChoose).toBe(false)
  })

  test('a chat that has a named model keeps it; when that one is gone, Recommended answers and it says so', async () => {
    const chat = await newChat(P.editor, STRONG)
    const { req, answer } = await turn(P.editor, chat.id, FIND)
    expect([req, answer.answerModel]).toEqual([onRunner(STRONG), undefined])
    await policy(['deepseek-*'])
    const gone = await turn(P.editor, chat.id, FIND)
    expect([gone.req, gone.answer.modelFallback, gone.chat.model]).toEqual([onRunner(QUICK), true, STRONG])
  })

  test('a chat has a word or a name: each takes the place of the other, both at once are refused, and nothing else of that change is written', async () => {
    const chat = await chatWith(P.editor, 'quick')
    const change = async (body: unknown) => api.call(P.editor, 'PATCH', chatPath(chat.id), body)
    const now = async () => (({ model, modelWord = null }) => [model, modelWord])((await detail(P.editor, chat.id)).chat)
    expect((await change({ model: STRONG })).status).toBe(200)
    expect(await now()).toEqual([STRONG, null])
    expect((await change({ modelWord: 'strong' })).status).toBe(200)
    expect(await now()).toEqual([null, 'strong'])
    for (const body of [{ model: QUICK, modelWord: 'quick', title: 'No' }, { modelWord: 'best', title: 'No' }, { modelWord: 5 }, { modelWord: 'STRONG' }, { word: 'quick' }]) {
      const res = await change(body)
      expect([res.status, res.body.error.code]).toEqual([400, 'validation_failed'])
    }
    expect(errorOf(await change({ model: QUICK, modelWord: 'quick' }))[2]).toEqual([expect.objectContaining({ path: 'body.modelWord' })])
    expect([await now(), (await detail(P.editor, chat.id)).chat.title]).toEqual([[null, 'strong'], ''])
    expect((await change({ modelWord: null })).status).toBe(200)
    expect(await now()).toEqual([null, null])
    expect((await api.call(P.editor, 'POST', chatsPath(), { model: QUICK, modelWord: 'quick' })).status).toBe(400)
  })

  test('two changes at the same moment: the chat has one of them, whole', async () => {
    const chat = await chatWith(P.editor)
    const all = await Promise.all([{ modelWord: 'strong' }, { model: QUICK }, { modelWord: 'quick' }].map((body) => api.call(P.editor, 'PATCH', chatPath(chat.id), body)))
    expect(all.map((res) => res.status)).toEqual([200, 200, 200])
    const { model, modelWord = null } = (await detail(P.editor, chat.id)).chat
    expect<unknown[]>([[null, 'strong'], [QUICK, null], [null, 'quick']]).toContainEqual([model, modelWord])
  })

  test('a helper reads with the quick model while Recommended writes; the answer says so only where it may have helpers', async () => {
    // both words have models of one connection, which may have the same sources
    await setWords({ strong: MIDDLE, recommended: MIDDLE, quick: QUICK })
    const asked = async (word?: 'strong') => {
      const { answer } = await turn(P.editor, (await chatWith(P.editor, word)).id, WRITE)
      const { helpers } = requests.at(-1)!
      return [helpers ? [helpers.llmConnection, helpers.model] : null, answer.answerModel?.helpers]
    }
    expect(await asked()).toEqual([null, undefined])
    helpersOn = true
    try {
      expect(await asked()).toEqual([[`org-${FAST}`, 'deepseek-chat'], 'deepseek-chat'])
      // Strong is strong for all of it
      expect(await asked('strong')).toEqual([[undefined, undefined], undefined])
      // another connection may have other rules about who reads what: the helpers stay with the answer's own
      await setWords({ strong: STRONG, recommended: MIDDLE, quick: QUICK })
      expect(await asked()).toEqual([[undefined, undefined], undefined])
    } finally {
      helpersOn = false
    }
  })

  test('what each word costs is said by the work, never as 0, and as not known where nobody knows a price', async () => {
    // two models whose provider publishes a price, and one that nobody knows a price of
    await connection('priced', 'Priced', ['deepseek-flash', 'deepseek-v4-pro', 'made-up-1'], 'deepseek-flash')
    const [FLASH, PRO, UNKNOWN] = ['deepseek-flash', 'deepseek-v4-pro', 'made-up-1'].map((model) => choice('priced', model)) as [AgentChatModelChoice, AgentChatModelChoice, AgentChatModelChoice]
    await setWords({ strong: UNKNOWN, recommended: PRO, quick: FLASH })
    const { prices } = await words(P.viewer, 'agent')
    expect(Object.keys(prices!).sort()).toEqual(['build', 'check', 'other', 'read'])
    for (const by of Object.values(prices!)) for (const usd of Object.values(by!)) expect(usd === null || usd > 0).toBe(true)
    expect(prices!.build!.strong).toBeNull()
    expect(prices!.build!.recommended).toBeNull()
    expect(prices!.build!.quick!).toBeGreaterThan(prices!.read!.quick!)
    expect(prices!.other!.recommended!).toBeGreaterThan(prices!.other!.quick!)
    await setWords({ strong: PRO, recommended: PRO, quick: FLASH })
    const known = (await words(P.viewer, 'agent')).prices!.build!
    // its helpers read with the quick one, so Recommended costs a little less than Strong
    expect([known.quick! < known.recommended!, known.recommended! < known.strong!]).toEqual([true, true])
    expect(Object.keys((await words(P.viewer, 'run')).prices!)).toEqual(['build'])
    // asked as before, it is as before
    expect(await words(P.viewer)).not.toHaveProperty('prices')
    await setWords(null)
    expect((await api.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${connections.get('priced')!.id}`)).status).toBeLessThan(300)
  })

  test('what the first answers of such chats did cost says it better, from the third chat on', async () => {
    await connection('learned', 'Learned', ['deepseek-v4-pro'], 'deepseek-v4-pro')
    await setWords({ strong: STRONG, recommended: MIDDLE, quick: choice('learned', 'deepseek-v4-pro') })
    const named = async () => (await words(P.editor, 'agent')).prices!.build!.quick!
    const before = await named()
    for (let i = 0; i < 3; i++) {
      expect(await named()).toBe(before)
      const chat = await chatWith(P.editor, 'quick')
      for (let n = 0; n < 3; n++) await turn(P.editor, chat.id, WRITE)
      // the further ones know what the first one read: they say nothing about the next chat
      await w.t.admin`
        update spec_agent_chat_messages m set cost_usd = case when exists (select 1 from spec_agent_chat_messages b where b.chat_id = m.chat_id and b.role = 'agent' and (b.created_at, b.id) < (m.created_at, m.id)) then 0.001 else 0.42 end
        where chat_id = ${chat.id} and role = 'agent'`
    }
    expect(before).not.toBeCloseTo(0.42, 2)
    expect(await named()).toBeCloseTo(0.42, 4)
    await setWords(null)
    expect((await api.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${connections.get('learned')!.id}`)).status).toBeLessThan(300)
  })

  test('a guest is told what the words stand for in no other way than before, and no price', async () => {
    const guest = await w.signIn(`agm-word-guest-${Date.now().toString(36)}@a.test`)
    await w.t.admin.begin(async (tx) => {
      await guestRows(tx, { orgId: A, by: P.owner.userId, now: w.clock.now, projectId, userId: guest.userId, role: 'viewer', email: guest.email })
    })
    const res = await api.call(guest, 'GET', wordsPath('agent'))
    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty('prices')
    expect(res.text).not.toContain(FAST)
  })

  test("Grace's organisation, and who is outside the project, get 404 everywhere; a malformed question is refused", async () => {
    for (const who of [P.outsider, P.outsideProject]) for (const of of ['agent', 'run', undefined] as const) expect((await api.call(who, 'GET', wordsPath(of))).status).toBe(404)
    expect((await api.call(P.outsider, 'GET', wordsPath('agent', projectId, B))).status).toBe(404)
    expect((await api.call(null, 'GET', wordsPath('agent'))).status).toBe(401)
    expect((await api.call(P.editor, 'GET', `${wordsPath()}?for=everything`)).status).toBe(400)
    const chat = await chatWith(P.editor, 'quick')
    for (const who of [P.outsider, P.viewer, P.owner]) expect((await api.call(who, 'PATCH', chatPath(chat.id), { modelWord: 'strong' })).status).toBe(404)
    expect((await detail(P.editor, chat.id)).chat.modelWord).toBe('quick')
  })

  test('the personal export has the word, and what it stood for', async () => {
    const chat = await chatWith(P.viewer, 'strong')
    await turn(P.viewer, chat.id, ASK)
    const got = (await personalExport(P.viewer)).find((x) => x.id === chat.id)!
    expect([got.modelWord, got.messages.at(-1)!.answerModel]).toEqual(['strong', expect.objectContaining({ word: 'strong', model: 'claude-main' })])
    // what the routes say has neither the connection nor the kind of work
    expect((await detail(P.viewer, chat.id)).messages.at(-1)!.answerModel).toEqual({ word: 'strong', kind: 'strong', model: 'claude-main' })
  })

  test('with the switch off a word is refused, a chat that has one runs on the default, and all is as before', async () => {
    const chat = await chatWith(P.editor, 'strong')
    await deep(false)
    try {
      for (const res of [await api.call(P.editor, 'POST', chatsPath(), { modelWord: 'quick' }), await api.call(P.editor, 'PATCH', chatPath(chat.id), { modelWord: 'quick', title: 'No' })])
        expect(errorOf(res)).toEqual([403, 'feature_disabled', { flag: 'specs.full_depth' }])
      const { req, answer } = await turn(P.editor, chat.id, WRITE)
      expect([req, answer.answerModel, answer.modelFallback]).toEqual([onRunner(null), undefined, undefined])
      expect(await words(P.editor, 'agent')).toEqual(await words(P.editor))
      expect((await words(P.editor, 'agent')).prices).toBeUndefined()
    } finally {
      await deep(true)
    }
    expect((await turn(P.editor, chat.id, WRITE)).req).toEqual(onRunner(STRONG))
  })
})
