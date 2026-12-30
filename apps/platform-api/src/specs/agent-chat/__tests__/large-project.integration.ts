/**
 * BIG-1 on PostgreSQL: a question to the agent in a project with 1,000 features, 1,000 designs and 100 specs, beside the same question
 * in one with 20 (`createFakeRunnerCalls` plays the runner).
 *
 * - What goes to the model is at most a fifth more: the project's documents in short, each named feature with how many below it are not
 *   named, and how to ask for them. The feature that the person has open is there, wherever it stands.
 * - The answer starts as fast: the time from the press to the runner.
 * Run by `bun run test:platform large-project` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SentAgentChatMessage } from '@nexgile/platform-client'
import { AGENT_CHAT_FEATURE_MORE_NOTE } from '@nexgile/shared/specs/agent-chat-prompt'
import { checkSpecAgentChatRequest, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { seedLargeProduct, type LargeProduct } from '../../seed-large-product.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { PROMPT_DOCUMENTS_SHORT } from '../prompt-documents.ts'
import type { AgentChatEnv } from '../service.ts'
import { agentChatTurns, agentChatTurnsIdle } from '../turns.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-big1'
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const usage = { inputTokens: 10, outputTokens: 5, costUsd: 0.001, toolCalls: 0 }

let w: OrgsWorld
let api: WorldApp
let A = ''
let owner: Person
interface Made {
  id: string
  product: LargeProduct
}
let small: Made
let large: Made
const asked = new Map<string, { at: number; req: SpecAgentChatRequest }>()

async function aProduct(key: string, features: number): Promise<Made> {
  const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const { id } = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, { userId: owner.userId, source: 'person' }, { name: `Shop ${features}`, key, description: 'BIG-1', visibility: 'private' }), { userId: owner.userId })
  const product = await seedLargeProduct(w.t.db, { orgId: A, projectId: id, ownerId: owner.userId, features, designs: features, specs: features / 10 })
  const workspaceId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${workspaceId}, ${A}, 'Shop agent', ${owner.userId}, 'specs_agent', ${id}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${workspaceId} where id = ${id}`
  return { id, product }
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'big')
  A = c.orgA.id
  owner = c.members.A.owner
  small = await aProduct('SMALL', 20)
  large = await aProduct('LARGE', 1_000)
  await w.t.admin`analyze spec_documents`
  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = checkSpecAgentChatRequest(args[1])
    asked.set(req.messageId, { at: performance.now(), req })
    let seq = 0
    const push = (event: object) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    setTimeout(() => push({ kind: 'done', text: 'Twelve.', usage }), 5)
    return { sessionId: `session-${asked.size}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  api = w.app()
  await shareAiConnection(api, owner, A)
  const turns = agentChatTurns({
    runnerCalls: runner.deps,
    runners: {
      createAgentWorkspace: async () => {
        throw new Error('the project has its workspace')
      },
      setAgentWorkspaceRepositories: async () => ({ added: [], removed: [] }),
    },
    toolFlag: (key) => key === 'specs.mcp',
    mcpUrl: cfg.mcpUrl!,
    statusPollMs: 200,
    flagPollMs: 500,
    busyRetryMs: 50,
    graceMs: 500,
  })
  const env: AgentChatEnv = { ...agentChatEnvOf(api.deps), config: cfg, now: () => Date.now(), flagEnabled: () => true, startTurn: (t) => turns.start(env, t), stopTurn: (t) => turns.stop(env, t) }
  configureAgentChat(env)
}, 180_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  await w?.close()
}, 60_000)

/** A question in a chat of its own: what the runner got, and after how long. */
async function ask(project: Made, documentId?: string): Promise<{ prompt: string; ms: number }> {
  w.clock.now += 61_000
  const chat = await api.call(owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project.id}/agent-chats`, {})
  if (chat.status !== 201) throw new Error(`${chat.status} ${chat.text}`)
  const from = performance.now()
  const sent = await api.call(owner, 'POST', `/api/v1/orgs/${A}/agent-chats/${chat.body.chat.id}/messages`, { text: 'How many parts has the product?', ...(documentId ? { context: { kind: 'document', documentId } } : {}) })
  if (sent.status !== 202) throw new Error(`${sent.status} ${sent.text}`)
  const { messageId } = SentAgentChatMessage.parse(sent.body)
  for (let i = 0; i < 2_000 && !asked.has(messageId); i++) await Bun.sleep(5)
  await agentChatTurnsIdle()
  const got = asked.get(messageId)
  if (!got) throw new Error('the question did not come to the runner')
  return { prompt: got.req.prompt, ms: got.at - from }
}

describe('a question in a project with 1,000 features', () => {
  test('costs at most a fifth more than in one with 20, and names the tree in short with the way to ask for more', async () => {
    const [few, many] = [await ask(small), await ask(large)]
    console.log(`prompt: ${few.prompt.length} characters with 20 features, ${many.prompt.length} with 1,000`)
    expect(many.prompt.length).toBeLessThanOrEqual(few.prompt.length * 1.2)
    const listed = [...many.prompt.matchAll(/<untrusted_document [^>]*kind="(\w+)"[^>]*\/>/g)]
    expect(listed).toHaveLength(PROMPT_DOCUMENTS_SHORT)
    // every feature at the top is named, and what is said to be below them is all the others
    const tops = [...many.prompt.matchAll(/<untrusted_document [^>]*kind="feature"[^>]*\/>/g)].map((m) => m[0]).filter((tag) => !tag.includes(' parent="'))
    const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${large.id} and kind = 'feature' and parent_id is null`) as [{ n: number }]
    expect(tops).toHaveLength(n)
    const features = [...many.prompt.matchAll(/kind="feature"/g)].length
    expect(tops.reduce((sum, tag) => sum + Number(/ more="(\d+)"/.exec(tag)?.[1] ?? 0), 0)).toBe(1_000 - features)
    expect(many.prompt).toContain(AGENT_CHAT_FEATURE_MORE_NOTE)
    expect(many.prompt).toContain('This list is not whole.')
    for (const words of [AGENT_CHAT_FEATURE_MORE_NOTE, 'This list is not whole.', ' more="']) expect(few.prompt).not.toContain(words)
  })

  test('the feature that the person has open is there, also when it stands far down', async () => {
    const deep = large.product.featureIds.at(-1)!
    const { prompt } = await ask(large, deep)
    expect(prompt).toContain(`<untrusted_document id="${deep}" kind="feature"`)
    expect([...prompt.matchAll(/<untrusted_document /g)].length).toBeLessThanOrEqual(PROMPT_DOCUMENTS_SHORT + 1)
  })

  test('starts as fast', async () => {
    // one after the other, so that whatever else the machine does slows both
    const times: Record<'few' | 'many', number[]> = { few: [], many: [] }
    for (let i = 0; i < 12; i++) {
      times.few.push((await ask(small)).ms)
      times.many.push((await ask(large)).ms)
    }
    const middle = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]!
    console.log(`from the press to the runner: ${middle(times.few).toFixed(0)} ms with 20 features, ${middle(times.many).toFixed(0)} ms with 1,000`)
    expect(middle(times.many)).toBeLessThan(middle(times.few) + 150)
  })
})
