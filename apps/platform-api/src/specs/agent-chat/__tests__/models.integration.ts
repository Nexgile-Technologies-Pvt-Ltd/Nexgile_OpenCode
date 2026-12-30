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
 * Run by `bun run test:platform models` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AgentChat, AgentChatDetail, AgentModels, SentAgentChatMessage, type AgentChatModelChoice } from '@nexgile/platform-client'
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

/** Shares this app's flags store, so a flag changed here is seen by the routes and the chat environment at once. */
const sharedApp = () => w.app({ deps: { flags: w.deps.flags } })

beforeAll(async () => {
  w = await orgsWorld()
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
    toolFlag: () => false,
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

async function connection(slug: string, name: string, models: string[], defaultModel: string, workspaceIds?: string[]): Promise<void> {
  const res = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/ai-connections`, {
    slug,
    name,
    presetId: 'deepseek',
    providerType: 'pi',
    models,
    defaultModel,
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
  const got = await until(() => detail(who, chatId), (d) => d.messages.find((m) => m.id === sent.messageId)?.status === 'done', 10_000, 'the answer to end')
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
    const chats = files['agent-chats.json'] as Array<{ id: string; model: unknown; messages: Array<{ role: string; model: string | null; modelFallback: boolean }> }>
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
