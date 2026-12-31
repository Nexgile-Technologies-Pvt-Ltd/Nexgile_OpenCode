/**
 * SGN-7 on PostgreSQL: the agent, and the tools of the MCP server, for somebody with a role on a part of a project (docs/specs/areas.md).
 *
 * - every tool of the server with the token of a supplier: those of `mcp/area-tools.ts` answer their part and nothing of the
 *   other, any other tool does not know the project;
 * - a turn of the supplier's chat lists only those tools, gets no repository and an agent workspace of its own, and its prompt
 *   holds nothing of the other part, whatever the question is about;
 * - a question whose answer is outside the part: what the agent looks up with the turn's token finds nothing of it;
 * - with the kill switch off the supplier's token finds no project.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { checkSpecAgentChatRequest, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { AREA_TOOLS } from '../../../mcp/area-tools.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { ensureInternalAgentClient } from '../../../modules/oauth/internal-agent.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import type { AgentChatEnv } from '../../agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../../agent-chat/turns.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { followGoalsInTx } from '../../goals/follow.ts'
import { goalsNote } from '../../goals/note.ts'
import { connectRepository } from '../../store.ts'
import { areasOff, areaWorld, OURS, SECRET, SHARED, traces, type AreaWorld, type Part } from './world.ts'

setDefaultTimeout(60_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

const ENGINE_WS = 'engine-ws-sgn7'
let s: AreaWorld
let app: WorldApp
let off: Awaited<ReturnType<typeof areasOff>>
let runner: FakeRunnerCalls
let collab: CollabService
let env: AgentChatEnv
const requests: SpecAgentChatRequest[] = []
const workspaces: Array<Parameters<AgentChatTurnsDeps['runners']['createAgentWorkspace']>[0]> = []
/** What the agent of a turn does before it answers, with the turn's token. */
let work: (req: SpecAgentChatRequest) => Promise<string> = async () => 'Nothing to say.'
const token = {} as Record<'sue' | 'whole', string>

beforeAll(async () => {
  s = await areaWorld()
  const { w, A, P } = s
  app = w.app()
  off = await areasOff(w)
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  await ensureInternalAgentClient(w.t.db)
  for (const who of ['sue', 'whole'] as const) {
    const at = new Date(w.clock.now)
    const made = await w.t.db.withOrg(A, (tx) =>
      insertToken(tx, { kind: 'personal', userId: P[who].userId, name: `Tools of ${who}`, scopes: ['org:read', 'specs:read', 'specs:write'], serviceRole: null, createdBy: P[who].userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * 86_400_000) }),
    )
    token[who] = made.token
  }
  // a repository of the project, which its agent reads for people with a role on all of it
  const [installation, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const name = `acme-${Date.now().toString(36)}/${SECRET}-shop`
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by) values
    (${installation}, ${A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at) values
    (${repository}, ${A}, ${installation}, 'github', ${String(Date.now() + 1)}, ${name}, 'main', true, ${`https://github.test/${name}`}, ${`https://github.test/${name}.git`}, now(), now())`
  await w.t.db.withOrg(A, (tx) => connectRepository(tx, s.sctx, { userId: P.lead.userId, source: 'person' }, s.project.id, { gitRepositoryId: repository }), { userId: P.lead.userId })

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = checkSpecAgentChatRequest(args[1])
    requests.push(req)
    void work(req).then((text) =>
      runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: 1, kind: 'done', text, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001, model: 'test', toolCalls: 1 }, toolsUnreachable: false }]),
    )
    return { sessionId: `session-${requests.length}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  await shareAiConnection(app, P.owner, A)
  const deps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      async createAgentWorkspace(input) {
        workspaces.push(input)
        const id = Bun.randomUUIDv7()
        await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider, spec_access_key)
          values (${id}, ${A}, ${`Agent ${id.slice(-6)}`}, ${P.owner.userId}, 'specs_agent', ${input.specProjectId}, 'running', 'running', 'fake', ${input.accessKey ?? null})`
        return { id } as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>
      },
      setAgentWorkspaceRepositories: async (_org, _ws, ids) => ({ added: [...ids], removed: [] }),
    },
    toolFlag: () => true,
    mcpUrl: 'http://runner-reachable.test:4100/mcp',
    flushMs: 20,
    statusPollMs: 100,
    flagPollMs: 100,
    busyRetryMs: 20,
    graceMs: 30_000,
  }
  const turns = agentChatTurns(deps)
  env = { ...agentChatEnvOf(app.deps), now: () => Date.now(), startTurn: (t) => turns.start(env, t), stopTurn: (t) => turns.stop(env, t) }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  await collab?.close()
  const logs = [...(app?.lines ?? []), ...(s?.w.lines ?? [])].join('\n')
  for (const t of [SECRET, OURS, SHARED, ...Object.values(token)]) expect({ t: t.slice(0, 12), inLogs: logs.includes(t) }).toEqual({ t: t.slice(0, 12), inLogs: false })
  await s?.w.close()
}, 60_000)

async function withTools<T>(bearer: string, fn: (c: Client) => Promise<T>, via: Pick<WorldApp, 'fetch'> = app, name = 'claude-code'): Promise<T> {
  const client = new Client({ name, version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}
const call = async (c: Client, name: string, args: Record<string, unknown>): Promise<ToolResult> => (await c.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string => (r.isError ? (r.structuredContent as { code: string }).code : 'ok')

const KEY = 'SHOP'
/** How each tool asks about a part: what it names is there for people who see it. */
const about = (p: Part): Record<string, Record<string, unknown>> => ({
  get_work_item: { item: p.itemKey },
  read_spec_document: { document: p.docs.requirements },
  list_document_comments: { document: p.docs.requirements },
  get_document_changes: { document: p.docs.requirements },
  list_backlinks: { document: p.docs.requirements },
  read_knowledge_outline: { fileId: p.fileId },
  read_knowledge_file: { fileId: p.fileId },
  get_test_case: { project: KEY, case: p.caseKey },
  read_shared_chats: { item: p.itemKey },
  comment_on_document: { document: p.docs.requirements, body: 'Seen' },
  add_comment: { item: p.itemKey, body: 'Seen' },
  create_work_item: { project: KEY, spec: p.slug, title: 'One more by the agent' },
  update_work_item: { item: p.itemKey, priority: 'low' },
  update_work_item_status: { item: p.itemKey, status: 'in_progress' },
  suggest_spec_change: { document: p.docs.requirements, kind: 'replace', quote: { exact: 'a parcel leaves' }, text: 'a parcel is sent', note: 'Said in the brief' },
})
/** Tools that ask across the project: the answer has what the person sees. */
const across: Record<string, Record<string, unknown>> = {
  whoami: {},
  list_projects: {},
  list_work_items: { project: KEY, assignee: 'anyone' },
  list_done_work_items: { project: KEY, from: '2020-01-01' },
  list_spec_documents: { project: KEY },
  read_spec_index: { project: KEY, headings: true },
  search_specs: { query: SECRET },
  search_knowledge: { project: KEY, query: SECRET },
  list_test_cases: { project: KEY },
  list_linked_documents: { project: KEY },
  get_next_work_item: { project: KEY },
  start_next_work_item: { project: KEY },
}
/** Of a part, but not to be asked with these rows (a picture, a wireframe, the web, a skill): what they read is a table with the policy, or nothing of the project. */
const elsewhere = ['view_knowledge_image', 'read_wireframe', 'read_skill', 'search_web', 'read_web_page']
/** Only a turn of the chat has them: see the turn below. */
const ofTurn = ['list_skills', 'read_chat_attachment', 'propose_work_items', 'propose_work_item_changes', 'ask_questions', 'read_what_waits']
/** For people with a role on the whole project: somebody with a part is told that the project is not there. */
const closed: Record<string, Record<string, unknown>> = {
  list_knowledge_folders: { project: KEY },
  list_terms: { project: KEY },
  list_quality_questions: { project: KEY, system: 'web_shop' },
  list_parity: { project: KEY },
  // it said that the project has no places, whether it has some or not
  list_live_features: { project: KEY },
  list_tracker_items: { project: KEY },
  list_repository_templates: { project: KEY },
  // WIS-3: it belongs to repositories, not to a project, and its switch is off here (wiki/__tests__/agents.integration.ts has it on)
  read_repository_wiki: {},
  list_open_points: { project: KEY },
  list_change_requests: { project: KEY },
  list_feedback_themes: { project: KEY },
  get_code_coverage: { project: KEY },
  get_code_index_status: { project: KEY },
  submit_feedback: { project: KEY, title: 'Mine', body: 'Mine' },
  create_knowledge_note: { project: KEY, name: 'mine', markdown: '# Mine' },
  create_feedback_theme: { project: KEY, title: 'Mine' },
}

describe('the tools with the token of somebody who has a part', () => {
  test('each tool of a part answers about theirs, and does not know what is outside', async () => {
    const seen: Record<string, string> = {}
    const told: Record<string, unknown> = {}
    await withTools(token.sue, async (c) => {
      for (const [name, args] of Object.entries(about(s.shipping))) seen[name] = codeOf(await call(c, name, args))
      for (const p of [s.pricing, s.loose]) {
        for (const [name, args] of Object.entries(about(p))) {
          const r = await call(c, name, args)
          const hit = traces(s, JSON.stringify(r), JSON.stringify(args))
          if (!r.isError || hit.length > 0) told[name] = { code: codeOf(r), hit, text: JSON.stringify(r).slice(0, 300) }
        }
      }
    })
    expect(seen).toEqual(Object.fromEntries(Object.keys(about(s.shipping)).map((name) => [name, 'ok'])))
    expect(told).toEqual({})
  })

  test('a list or a search across the project has their part only', async () => {
    const told: Record<string, unknown> = {}
    const loud: string[] = []
    for (const who of ['sue', 'whole'] as const) {
      await withTools(token[who], async (c) => {
        for (const [name, args] of Object.entries(across)) {
          const r = await call(c, name, args)
          expect({ who, name, code: codeOf(r) }).toEqual({ who, name, code: 'ok' })
          const hit = traces(s, JSON.stringify(r), JSON.stringify(args))
          if (who === 'sue' && hit.length > 0) told[name] = hit
          if (who === 'whole' && hit.length > 0) loud.push(name)
        }
      })
    }
    expect(told).toEqual({})
    // the same calls do tell somebody with a role on the project of it
    expect(loud).toEqual(['list_work_items', 'list_spec_documents', 'read_spec_index', 'search_specs', 'search_knowledge', 'list_test_cases', 'get_next_work_item', 'start_next_work_item'])
  })

  test('any other tool does not know the project', async () => {
    const answers: Record<string, string> = {}
    await withTools(token.sue, async (c) => {
      for (const [name, args] of Object.entries(closed)) {
        const r = await call(c, name, args)
        answers[name] = codeOf(r)
        expect(traces(s, JSON.stringify(r), JSON.stringify(args))).toEqual([])
      }
    })
    expect(answers).toEqual(Object.fromEntries(Object.keys(closed).map((name) => [name, name === 'read_repository_wiki' ? 'feature_disabled' : 'not_found'])))
    // the arguments are right ones: they are refused for the person, not for what was asked
    await withTools(token.whole, async (c) => {
      for (const [name, args] of Object.entries(closed)) expect({ name, code: ['invalid_input', 'not_found'].includes(codeOf(await call(c, name, args))) }).toEqual({ name, code: false })
    })
  })

  test('each tool of the list is looked at here', () => {
    const looked = [...Object.keys(about(s.shipping)), ...Object.keys(across), ...elsewhere, ...ofTurn]
    expect([...AREA_TOOLS].filter((n) => !looked.includes(n))).toEqual([])
    expect(looked.filter((n) => !AREA_TOOLS.has(n))).toEqual([])
    expect([...AREA_TOOLS].filter((n) => !(n in SPECS_MCP_TOOLS))).toEqual([])
    expect(Object.keys(closed).filter((n) => AREA_TOOLS.has(n))).toEqual([])
  })

  test('with the kill switch off there is no project', async () => {
    await off.during(async () => {
      await withTools(token.sue, async (c) => {
        expect(codeOf(await call(c, 'get_work_item', { item: s.shipping.itemKey }))).toBe('not_found')
        expect(JSON.stringify(await call(c, 'list_projects', {}))).not.toContain('SHOP')
      }, off.app)
      await withTools(token.whole, async (c) => expect(codeOf(await call(c, 'get_work_item', { item: s.shipping.itemKey }))).toBe('ok'), off.app)
    })
  })
})

/** A question in a new chat, and the turn's request once its answer ended. */
async function ask(who: Person, text: string, context?: Record<string, unknown>): Promise<{ req: SpecAgentChatRequest; chatId: string }> {
  const made = await app.call(who, 'POST', s.of('/agent-chats'), context ? { context } : {})
  expect({ status: made.status, text: made.status === 201 ? '' : made.text }).toEqual({ status: 201, text: '' })
  const chatId = made.body.chat.id as string
  const sent = await app.call(who, 'POST', s.org(`/agent-chats/${chatId}/messages`), { text })
  expect({ status: sent.status, text: sent.status === 202 ? '' : sent.text }).toEqual({ status: 202, text: '' })
  await agentChatTurnsIdle()
  const req = requests.at(-1)
  if (req?.chatId !== chatId) throw new Error('no turn ran')
  return { req, chatId }
}

describe("the agent of somebody's part", () => {
  test('gets their part, no code, a workspace of its own, and is told what it sees', async () => {
    const { req } = await ask(s.P.sue, 'What is there to do?')
    const prompt = `${req.prompt}\n${req.followUp}`
    expect(traces(s, JSON.stringify(req))).toEqual([])
    expect(prompt).toContain('## The part of the project this person works on')
    expect(prompt).toContain(`"Shipping ${OURS}"`)
    // the guides list what members have: the settings and the tools are not theirs
    expect(prompt).toContain('They have no settings of the project (so no list of its members or repositories)')
    expect(prompt).toContain(`Track a parcel ${OURS}`)
    expect([req.repositories, req.workingDirectory]).toEqual([undefined, undefined])
    expect(workspaces.at(-1)).toMatchObject({ specProjectId: s.project.id, repositoryIds: [], readingRepositoryIds: [] })
    const own = workspaces.at(-1)!.accessKey
    expect(own).toMatch(/^[0-9a-f]{64}$/)

    // another person with a part has another workspace; somebody with a role on the project the project's, with its code
    await ask(s.P.pia, 'What is there to do?')
    expect(workspaces.at(-1)!.accessKey).not.toBe(own)
    const whole = await ask(s.P.whole, 'What is there to do?')
    expect(workspaces.at(-1)!.accessKey).toBeUndefined()
    expect(whole.req.repositories).toEqual([expect.stringContaining(`${SECRET}-shop`)])
    expect(whole.req.prompt).not.toContain('## The part of the project this person works on')
    expect(whole.req.prompt).not.toContain('They have no settings of the project')
    // what the team wrote about the whole project is for who has a role on it (the check for traces above: not for Sue)
    expect(whole.req.prompt).toContain(`<untrusted_project_description>\nThe whole ${SECRET} shop\n</untrusted_project_description>`)
    expect(traces(s, JSON.stringify(whole.req)).length).toBeGreaterThan(0)
  })

  test('lists the tools of a part only', async () => {
    const lists: string[][] = []
    work = async (req) => {
      lists.push(await withTools(req.mcp!.token, async (c) => (await c.listTools()).tools.map((t) => t.name), app, 'nexgile-specs-agent'))
      return 'Done.'
    }
    await ask(s.P.sue, 'Which tools have you?')
    await ask(s.P.whole, 'Which tools have you?')
    const [sue, whole] = lists as [string[], string[]]
    expect(sue.filter((n) => !AREA_TOOLS.has(n))).toEqual([])
    expect(sue.toSorted()).toEqual(whole.filter((n) => AREA_TOOLS.has(n)).toSorted())
    expect(whole.length).toBeGreaterThan(sue.length)
  })

  test('a question whose answer is outside the part: the agent looks everywhere it can and finds nothing of it', async () => {
    const answers: string[] = []
    await s.w.t.db.withOrg(s.A, async (tx) => {
      await tx.named('test.goal')`update spec_documents set markdown = ${`# Product\n\n- GOAL-1: ${SECRET} is sold\n`} where id = ${s.productId}`
      await followGoalsInTx(tx, s.sctx, { source: 'person', actorUserId: s.P.lead.userId }, s.project.id)
      expect((await goalsNote(tx, { id: s.shipping.docs.requirements!, kind: 'requirements', projectId: s.project.id }))!.withoutTotal).toBeGreaterThan(0)
    }, { userId: s.P.lead.userId })
    work = async (req) =>
      withTools(req.mcp!.token, async (c) => {
        const tries: Array<[string, Record<string, unknown>]> = [
          ['search_specs', { query: `${SECRET} seasonal prices` }],
          ['search_specs', { query: 'Discounts', type: 'work_item' }],
          ['search_knowledge', { project: KEY, query: SECRET }],
          ['read_spec_document', { spec: s.pricing.slug, project: KEY, kind: 'requirements' }],
          ['read_spec_document', { document: s.pricing.docs.requirements }],
          ['list_spec_documents', { project: KEY }],
          ['read_spec_index', { project: KEY, headings: true }],
          ['get_work_item', { item: s.pricing.itemKey }],
          ['list_test_cases', { project: KEY, query: 'Seasonal' }],
          ['list_live_features', { project: KEY }],
          ['list_skills', { project: KEY }],
        ]
        for (const [name, args] of tries) answers.push(...traces(s, JSON.stringify(await call(c, name, args)), JSON.stringify(args)))
        // SCP-14: a goal of the project that their requirements serve is not theirs either
        const own = await call(c, 'read_spec_document', { document: s.shipping.docs.requirements! })
        expect([codeOf(own), (own.structuredContent as { goals?: unknown }).goals]).toEqual(['ok', undefined])
        // what is theirs is found the same way
        expect(JSON.stringify(await call(c, 'search_specs', { query: OURS }))).toContain(s.shipping.docs.requirements!)
        return 'That is not in the part of the project you can open.'
      }, app, 'nexgile-specs-agent')
    const { req, chatId } = await ask(s.P.sue, 'How much is the seasonal discount?')
    expect(answers).toEqual([])
    expect(traces(s, JSON.stringify(req))).toEqual([])
    const chat = await app.call(s.P.sue, 'GET', s.org(`/agent-chats/${chatId}`))
    expect(chat.text).toContain('That is not in the part of the project you can open.')
    expect(traces(s, chat.text)).toEqual([])
    // nobody else opens the chat, and it is gone for them once the part is taken away
    expect((await app.call(s.P.whole, 'GET', s.org(`/agent-chats/${chatId}`))).status).toBe(404)
    expect((await s.w.call(s.P.lead, 'DELETE', s.of(`/area-members/${s.P.sue.userId}`))).status).toBe(204)
    expect((await app.call(s.P.sue, 'GET', s.org(`/agent-chats/${chatId}`))).status).toBe(404)
    await s.give(s.P.sue, 'editor', [s.features.shipping])
  })

  test('a chat cannot be about something outside', async () => {
    const outside = await app.call(s.P.sue, 'POST', s.of('/agent-chats'), { context: { kind: 'document', documentId: s.pricing.docs.requirements } })
    expect(outside.status).toBeGreaterThanOrEqual(400)
    expect(outside.status).toBeLessThan(500)
    expect(traces(s, outside.text, s.pricing.docs.requirements!)).toEqual([])
    work = async () => 'Done.'
    const { req } = await ask(s.P.sue, 'What does this say?', { kind: 'document', documentId: s.shipping.docs.requirements })
    expect(req.prompt).toContain(OURS)
    expect(traces(s, JSON.stringify(req))).toEqual([])
  })
})
