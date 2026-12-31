/**
 * LIV-6 (#1898) on PostgreSQL: how much of a chat its agent still knows, and going on in a new chat, from the routes to what the runner
 * gets (`createFakeRunnerCalls` plays it).
 *
 * - The ring: for chats of different length it is what the prompt of the next answer holds, read out of that prompt; so is the line above
 *   which the agent reads nothing. With one very long message, with 200 messages, with files.
 * - The offer: from 80 % on, by length or by the number of messages, until the person answers it.
 * - Going on: the summary's request (the quick model, no tool, no file, all of the old chat), what the new chat's first answer is told, the
 *   correction before it, and nothing afterwards. Twice, at the same moment, by somebody else, from another organisation, over a limit,
 *   without an answer yet, while one streams, with the switch off.
 * - The summary fails, is stopped, says nothing, is too long, proposes something, or never ends: the new chat starts without it, and it is
 *   written again when the person asks.
 * - What a label or the person keeps from the model, and an old chat that was deleted.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, AgentChat, AgentChatDetail, AgentChatMemory, AgentChatMessage, SentAgentChatMessage } from '@nexgile/platform-client'
import { AGENT_CHAT_KEPT_ANSWER_NOTE, AGENT_CHAT_SUMMARY_NOTE } from '@nexgile/shared/specs/agent-chat-prompt'
import { checkSpecAgentChatRequest, type SpecAgentChatEvent, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { finishTurn, type AgentChatEnv } from '../service.ts'
import { agentChatTurnsIdle, withAgentChatTurns } from '../turns.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-liv6'
const run = Date.now().toString(36)
/** What the people decided: never in a log line or an audit row. */
const DECISION = `The basket keeps the higher number (${run}).`
const QUICK = 'made-up-mini'
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 100_000, orgConcurrentJobs: 50, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://search.test/?q={query}' }

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let runner: FakeRunnerCalls
let A = ''
let projectId = ''
let docId = ''
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'editor' | 'second', Person>
/** The switches that are off. */
const off = new Set<string>()

type RunnerEvent = Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>
interface RunnerTurn {
  req: SpecAgentChatRequest
  push(...events: RunnerEvent[]): void
}
const turnsByMessage = new Map<string, RunnerTurn>()
const usage = { inputTokens: 10, outputTokens: 5, costUsd: 0.02, toolCalls: 0 }
/** What the scripted model does with a turn; null: nothing, the test does. */
let script: ((t: RunnerTurn) => void) | null = null
const SUMMARY = ['## What we want', '', '- One basket for each person.', '', '## What was decided', '', `- ${DECISION}`, '', '## What is still open', '', '- Nothing.', '', '## Documents', '']
const summaryText = () => [...SUMMARY, `- [doc:${docId}] says how baskets are joined.`].join('\n')
const isSummaryTurn = (t: RunnerTurn) => t.req.prompt.startsWith('# The summary of a chat')

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'liv6')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.second = await w.signIn(`liv6-second-${run}@a.test`)
  await addMember(w, A, P.second, 'editor')
  const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      projectId = (await createProject(tx, sctx, actor, { name: 'Shop', key: 'LIV', description: 'LIV-6', visibility: 'private' })).id
      for (const p of [P.editor, P.second]) await putMember(tx, sctx, actor, projectId, p.userId, 'editor')
      docId = (await createSpec(tx, sctx, actor, projectId, { name: 'Basket', type: 'feature', markdown: { requirements: '# Requirements Document: Basket\n\n## Requirements\n\n### Requirement 1: Joined\n\nThe system SHALL join two baskets.\n' } })).documents.find((d) => d.kind === 'requirements')!.id
    },
    { userId: P.owner.userId },
  )
  const workspaceId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${workspaceId}, ${A}, 'Shop agent', ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${workspaceId} where id = ${projectId}`

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = checkSpecAgentChatRequest(args[1])
    let seq = 0
    const turn: RunnerTurn = {
      req,
      push: (...events) => {
        for (const event of events) runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
      },
    }
    turnsByMessage.set(req.messageId, turn)
    if (script) setTimeout(() => script?.(turn), 5)
    return { sessionId: `session-${turnsByMessage.size}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  runner.onCall('specs:agentChatLimits', () => ({ set: true }))
  runner.onCall('specs:agentChatCancel', (args) => {
    const [, chatId, messageId] = args as [string, string, string | undefined]
    const turn = [...turnsByMessage.values()].findLast((t) => t.req.chatId === chatId && (!messageId || t.req.messageId === messageId))
    if (turn) setTimeout(() => turn.push({ kind: 'error', error: 'canceled', usage }), 5)
    return { stopped: Boolean(turn) }
  })
  api = w.app({ deps: { flags: w.deps.flags } })
  apps.push(api)
  await shareAiConnection(api, P.owner, A)
  await w.t.admin`update org_ai_connections set models = ${JSON.stringify(['deepseek-chat', QUICK])}::text::jsonb where org_id = ${A}`
  env = withAgentChatTurns(
    { ...agentChatEnvOf(api.deps), config: cfg, now: () => Date.now(), flagEnabled: (key) => !off.has(key) },
    {
      runnerCalls: runner.deps,
      runners: {
        createAgentWorkspace: async () => {
          throw new Error('the project has its workspace')
        },
        setAgentWorkspaceRepositories: async () => ({ added: [], removed: [] }),
      },
      toolFlag: (key) => ['specs.mcp', 'specs.agent_helpers', 'specs.agent_writes'].includes(key) && !off.has(key),
      mcpUrl: cfg.mcpUrl!,
      statusPollMs: 50,
      flagPollMs: 500,
      busyRetryMs: 50,
      graceMs: 500,
    },
  )
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  await w?.close()
  expect([logs.includes(DECISION), audit.includes(DECISION)]).toEqual([false, false])
}, 60_000)

beforeEach(() => {
  api = w.app({ deps: { flags: w.deps.flags } })
  apps.push(api)
  off.clear()
  cfg.chatTurnsPerPersonPerDay = 1000
  script = (t) => t.push({ kind: 'done', text: isSummaryTurn(t) ? summaryText() : 'An answer.', usage })
})

// ── helpers ─────────────────────────────────────────────────────────────────

const chatPath = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/agent-chats/${id}`

async function until<V>(read: () => Promise<V> | V, ok: (v: V) => boolean, what: string, timeoutMs = 10_000): Promise<V> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v)?.slice(0, 400)}`)
    await Bun.sleep(5)
  }
}

interface Said {
  role: 'person' | 'agent'
  text: string
  status?: string
}
let clock = Date.now() - 86_400_000

/** A chat of `who` with these messages, as the turns before have left them. */
async function chatWith(messages: readonly Said[], over: { who?: Person; title?: string; context?: Record<string, unknown> } = {}): Promise<{ id: string; ids: string[] }> {
  const who = over.who ?? P.editor
  const res = await api.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, over.context ? { context: over.context } : {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.chat.id as string
  const ids: string[] = []
  for (const m of messages) {
    const at = new Date((clock += 1000))
    ids.push(Bun.randomUUIDv7())
    await w.t.admin`
      insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, error_code, agent_model, created_at, finished_at)
      values (${ids.at(-1)!}, ${A}, ${id}, ${m.role}, ${m.text}, ${m.status ?? 'done'}, ${m.status === 'failed' ? 'turn_failed' : null}, ${m.role === 'agent' ? 'default' : null}, ${at}, ${at})`
  }
  await w.t.admin`update spec_agent_chats set title = ${over.title ?? 'Join the baskets'} where id = ${id}`
  return { id, ids }
}

/** `n` questions and answers of about `chars` characters each, that say which they are. */
const talk = (n: number, chars: number): Said[] =>
  Array.from({ length: n }, (_, i): Said[] => [
    { role: 'person', text: `Question ${i}`.padEnd(chars, 'q') },
    { role: 'agent', text: `Answer ${i}`.padEnd(chars, 'a') },
  ]).flat()

const memoryOf = async (chatId: string, who = P.editor) => {
  const res = await api.call(who, 'GET', `${chatPath(chatId)}/memory`)
  if (res.status !== 200) throw new Error(`memory answered ${res.status} ${res.text}`)
  return AgentChatMemory.parse(res.body)
}
const detail = async (chatId: string, who = P.editor) => {
  const res = await api.call(who, 'GET', chatPath(chatId))
  if (res.status !== 200) throw new Error(`the chat answered ${res.status} ${res.text}`)
  return AgentChatDetail.parse(res.body)
}
const goOn = (chatId: string, who = P.editor) => api.call(who, 'POST', `${chatPath(chatId)}/continue`, {})
const correct = (chatId: string, text: string, who = P.editor) => api.call(who, 'PATCH', `${chatPath(chatId)}/summary`, { text })

/** Goes on from the chat and waits until its summary ended. */
async function wentOn(chatId: string) {
  const res = await goOn(chatId)
  if (res.status !== 200) throw new Error(`going on answered ${res.status} ${res.text}`)
  const chat = AgentChat.parse(res.body.chat)
  const now = await until(() => detail(chat.id), (d) => d.messages.every((m) => m.status !== 'streaming'), 'the summary to end')
  const answer = now.messages.findLast((m) => m.summary && m.role === 'agent')!
  return { chat, messages: now.messages, answer, turn: turnsByMessage.get(answer.id) }
}

/** Asks in the chat, and answers with what the runner got. */
async function ask(chatId: string, text = 'What did we decide?', extra: Record<string, unknown> = {}) {
  const res = await api.call(P.editor, 'POST', `${chatPath(chatId)}/messages`, { text, ...extra })
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  const { messageId, delivered } = SentAgentChatMessage.parse(res.body)
  if (delivered !== 'started') return { messageId, delivered, req: null }
  const turn = await until(() => turnsByMessage.get(messageId), Boolean, 'the runner call')
  await until(() => status(messageId), (s) => s !== 'streaming', 'the answer to end')
  return { messageId, delivered, req: turn!.req }
}
const status = async (messageId: string) => ((await w.t.admin`select status from spec_agent_chat_messages where id = ${messageId}`) as Array<{ status: string }>)[0]?.status

/** The texts of the earlier messages that a prompt holds, in its order. */
function told(prompt: string): string[] {
  const from = prompt.indexOf('## The conversation so far\n')
  if (from < 0) return []
  const part = prompt.slice(from, prompt.lastIndexOf('\n## The question\n'))
  return part.split(/\n### (?:The person asked|You answered)\n\n/).slice(1).map((t) => t.replace(/\n+$/, ''))
}
const chars = (texts: readonly string[]) => texts.reduce((n, t) => n + t.length, 0)
const chatsNow = async () => Number(((await w.t.admin`select count(*) as n from spec_agent_chats where org_id = ${A}`) as Array<{ n: string }>)[0]!.n)
const messagesNow = async () => Number(((await w.t.admin`select count(*) as n from spec_agent_chat_messages where org_id = ${A}`) as Array<{ n: string }>)[0]!.n)

// ── the ring ────────────────────────────────────────────────────────────────

describe('how much the agent still knows', () => {
  const LENGTHS: Array<[name: string, messages: Said[], ring: { used: number; known: number; isCut: boolean; offer: boolean }]> = [
    ['two short messages', talk(1, 40), { used: 0, known: 100, isCut: false, offer: false }],
    ['a morning', talk(6, 2000), { used: 48, known: 100, isCut: false, offer: false }],
    ['just under what fits', talk(12, 2080), { used: 100, known: 100, isCut: false, offer: true }],
    ['two words too much: it does not know all of it', [{ role: 'person', text: 'Hello'.padEnd(60, '!') }, { role: 'agent', text: 'Hello'.padEnd(60, '.') }, ...talk(12, 2080)], { used: 100, known: 99, isCut: true, offer: true }],
    ['twice what fits', talk(25, 2000), { used: 100, known: 50, isCut: true, offer: true }],
    ['one very long message among short ones', [...talk(2, 100), { role: 'agent', text: 'Long'.padEnd(20_000, 'l') }, ...talk(8, 1500)], { used: 89, known: 100, isCut: false, offer: true }],
    ['200 messages', talk(100, 600), { used: 100, known: 42, isCut: true, offer: true }],
  ]
  for (const [name, messages, ring] of LENGTHS) {
    test(`${name}: the ring and the line are what the next prompt holds`, async () => {
      const chat = await chatWith(messages)
      const memory = await memoryOf(chat.id)
      expect([memory.usedPercent, memory.knownPercent, memory.offer]).toEqual([ring.used, ring.known, ring.offer])
      // 200 messages take no other question: what the prompt would hold is asked for after two of them went
      const isFull = messages.length === AGENT_CHAT_LIMITS.messagesPerChat
      if (isFull) await w.t.admin`delete from spec_agent_chat_messages where id = any(${`{${chat.ids.slice(0, 2).join(',')}}`}::uuid[])`
      const texts = told((await ask(chat.id)).req!.prompt)
      const all = chars(messages.map((m) => m.text))
      expect(Math.abs((chars(texts) / AGENT_CHAT_LIMITS.historyChars) * 100 - memory.usedPercent)).toBeLessThan(2)
      expect(Math.abs((chars(texts) / all) * 100 - memory.knownPercent)).toBeLessThan(2)
      expect(texts).toEqual(messages.slice(messages.length - texts.length).map((m) => m.text))
      // the line stands exactly before the first message the agent gets
      expect(memory.firstKnownMessageId).toBe(ring.isCut ? chat.ids[messages.length - texts.length]! : null)
    })
  }

  test('a chat without a question is empty, and nothing is offered', async () => {
    const chat = await chatWith([])
    expect(await memoryOf(chat.id)).toEqual({ usedPercent: 0, knownPercent: 100, firstKnownMessageId: null, offer: false, continuedFrom: null, continuedIn: null })
  })

  test('what the agent does not hear of is not counted: an answer that failed; and what a question pointed at is', async () => {
    const chat = await chatWith([{ role: 'person', text: 'q'.repeat(4000) }, { role: 'agent', text: 'f'.repeat(20_000), status: 'failed' }, { role: 'person', text: 'q'.repeat(1000) }, { role: 'agent', text: 'c'.repeat(5000), status: 'canceled' }])
    expect((await memoryOf(chat.id)).usedPercent).toBe(20)
    const files = Array.from({ length: 10 }, (_, i) => ({ id: Bun.randomUUIDv7(), name: `${'n'.repeat(200)}-${i}.txt`, contentType: 'text/plain', sizeBytes: 1000, kind: 'text' }))
    await w.t.admin`update spec_agent_chat_messages set attachments = ${JSON.stringify(files)}::text::jsonb where id = ${chat.ids[0]!}`
    const withFiles = await memoryOf(chat.id)
    expect(withFiles.usedPercent).toBeGreaterThan(24)
    const { req } = await ask(chat.id)
    expect(Math.abs((chars(told(req!.prompt)) / AGENT_CHAT_LIMITS.historyChars) * 100 - withFiles.usedPercent)).toBeLessThan(2)
    off.add('specs.agent_chat_attachments')
    expect((await memoryOf(chat.id)).usedPercent).toBeLessThan(21)
  })

  test('many small messages: at 160 of the 200 a chat may hold the panel offers to go on', async () => {
    const almost = await chatWith(talk(79, 20))
    expect((await memoryOf(almost.id)).offer).toBe(false)
    const enough = await chatWith(talk(80, 20))
    expect(await memoryOf(enough.id)).toMatchObject({ usedPercent: 6, offer: true })
  })

  test('the offer is made until the person answers it: Not now, once for each chat', async () => {
    const [one, two] = [await chatWith(talk(12, 2000)), await chatWith(talk(12, 2000))]
    expect([(await memoryOf(one.id)).offer, (await memoryOf(two.id)).offer]).toEqual([true, true])
    expect((await api.call(P.second, 'PATCH', chatPath(one.id), { goOnDeclined: true })).status).toBe(404)
    for (let i = 0; i < 2; i++) expect((await api.call(P.editor, 'PATCH', chatPath(one.id), { goOnDeclined: true })).status).toBe(200)
    expect([(await memoryOf(one.id)).offer, (await memoryOf(two.id)).offer]).toEqual([false, true])
    expect((await api.call(P.editor, 'PATCH', chatPath(two.id), { goOnDeclined: false })).status).toBe(400)
  })
})

// ── going on ────────────────────────────────────────────────────────────────

describe('going on in a new chat', () => {
  test('the quick model gets the whole old chat and nothing else; the new chat begins with its summary, and the old one stays as it is', async () => {
    const chat = await chatWith([{ role: 'person', text: `FIRST ${DECISION}` }, { role: 'agent', text: 'Noted.' }, ...talk(20, 2000)], { context: { documentId: docId } })
    const before = await detail(chat.id)
    const { chat: next, messages, answer, turn } = await wentOn(chat.id)
    expect(next).toMatchObject({ title: 'Join the baskets (2)', projectId, streaming: true, context: before.chat.context })
    expect(turn!.req).toMatchObject({ chatId: next.id, llmConnection: expect.stringContaining('org-'), model: QUICK, reads: { places: [] }, fresh: true, maxCostUsd: cfg.chatMaxCostUsd })
    expect([turn!.req.mcp, turn!.req.helpers, turn!.req.workingDirectory]).toEqual([undefined, undefined, undefined])
    // what the ring says the old chat's agent no longer knows is in it all the same
    for (const m of before.messages) expect(turn!.req.prompt).toContain(m.text)
    expect(turn!.req.prompt).toContain(`title="Requirements" /> [doc:${docId}]`)

    expect(messages.map((m) => [m.role, m.summary, m.status])).toEqual([['person', true, 'done'], ['agent', true, 'done']])
    expect([answer.text, answer.citations.map((x) => x.kind), answer.editedAt, answer.codeRead]).toEqual([summaryText(), ['doc'], undefined, undefined])
    expect((await detail(chat.id)).messages).toEqual(before.messages)
    expect(await memoryOf(chat.id)).toMatchObject({ offer: false, continuedIn: { id: next.id, title: 'Join the baskets (2)' } })
    expect(await memoryOf(next.id)).toEqual({ usedPercent: Math.round(summaryText().length / 500), knownPercent: 100, firstKnownMessageId: null, offer: false, continuedFrom: { id: chat.id, title: 'Join the baskets' }, continuedIn: null })
  })

  test('the first answer of the new chat knows what was decided, in a session of its own; the next one goes on in that session', async () => {
    const chat = await chatWith([{ role: 'person', text: DECISION }, { role: 'agent', text: 'Noted.' }])
    const { chat: next } = await wentOn(chat.id)
    const first = (await ask(next.id)).req!
    for (const prompt of [first.prompt, first.promptWithoutTools]) expect(prompt).toContain(`## The summary of the chat before this one\n\n${AGENT_CHAT_SUMMARY_NOTE}\n\n${summaryText()}\n\n## The question\n\nWhat did we decide?`)
    // the default of the organisation answers, not the quick model that wrote the summary
    expect([first.fresh, first.llmConnection, first.model]).toEqual([true, expect.stringContaining('org-'), 'deepseek-chat'])
    const second = (await ask(next.id, 'And why?')).req!
    // a session that is gone gets the summary again; one that holds the chat has it
    expect([second.fresh, second.prompt.includes(DECISION), second.followUp.includes(DECISION)]).toEqual([undefined, true, false])
    // the answers of the new chat find nothing in the old one that they do not have from the summary
    expect(told(second.prompt)).toEqual(['What did we decide?', 'An answer.'])
  })

  test('after an answer that failed the next one still gets a session without the summary\'s orders', async () => {
    const { chat: next } = await wentOn((await chatWith(talk(1, 40))).id)
    script = (t) => t.push({ kind: 'error', error: 'turn_failed', usage } as RunnerEvent)
    expect((await ask(next.id)).req!.fresh).toBe(true)
    script = (t) => t.push({ kind: 'done', text: 'An answer.', usage })
    expect((await ask(next.id)).req!.fresh).toBe(true)
    expect((await ask(next.id)).req!.fresh).toBeUndefined()
  })

  test('a chat that went on goes on again: the first summary is told to the model that writes the second', async () => {
    const { chat: second } = await wentOn((await chatWith(talk(1, 40), { title: 'T'.repeat(200) })).id)
    expect(second.title).toBe(`${'T'.repeat(196)} (2)`)
    // nobody said anything in it yet: there is nothing to go on from
    expect((await goOn(second.id)).body.error.code).toBe('chat_empty')
    await ask(second.id)
    const { chat: third, turn } = await wentOn(second.id)
    expect(third.title).toBe(`${'T'.repeat(196)} (3)`)
    expect(turn!.req.prompt).toContain(`### The summary that this chat itself began with\n\n${summaryText()}`)
    expect(turn!.req.prompt).not.toContain('Summary of the chat "')
  })

  test('eight decisions in 60 messages: each reaches the model that sums up, and what it writes of them the next answer', async () => {
    const decisions = Array.from({ length: 8 }, (_, i) => `Decision ${i + 1}: rule ${i + 1} is ${'ABCDEFGH'[i]}${run}.`)
    const messages = talk(30, 5000)
    decisions.forEach((d, i) => (messages[i * 7 + (i % 2)] = { role: messages[i * 7 + (i % 2)]!.role, text: `${'Before that. '.repeat(100)}${d}` }))
    script = (t) => t.push({ kind: 'done', text: isSummaryTurn(t) ? `## What was decided\n\n${decisions.filter((d) => t.req.prompt.includes(d)).map((d) => `- ${d}`).join('\n')}` : 'An answer.', usage })
    const { chat: next, answer } = await wentOn((await chatWith(messages)).id)
    expect(decisions.filter((d) => answer.text.includes(d))).toHaveLength(8)
    const { req } = await ask(next.id)
    expect(decisions.filter((d) => req!.prompt.includes(d))).toHaveLength(8)
  })

  test('pressed twice and in two tabs at the same moment: one new chat and one summary', async () => {
    script = null
    const chat = await chatWith(talk(2, 100))
    const before = await chatsNow()
    const answers = await Promise.all(Array.from({ length: 5 }, () => goOn(chat.id)))
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    const [id] = new Set(answers.map((r) => r.body.chat.id as string))
    expect([new Set(answers.map((r) => r.body.chat.id)).size, await chatsNow()]).toEqual([1, before + 1])
    const summary = (await detail(id!)).messages
    expect(summary).toHaveLength(2)
    ;(await until(() => turnsByMessage.get(summary[1]!.id), Boolean, 'the runner call'))!.push({ kind: 'done', text: summaryText(), usage })
    await until(() => status(summary[1]!.id), (s) => s === 'done', 'the summary')
    // written: still the same one, until somebody asks in it
    expect((await goOn(chat.id)).body.chat.id).toBe(id!)
    script = (t) => t.push({ kind: 'done', text: 'An answer.', usage })
    await ask(id!)
    const other = (await wentOn(chat.id)).chat
    expect([other.id === id, other.title]).toEqual([false, 'Join the baskets (2)'])
    expect((await memoryOf(chat.id)).continuedIn!.id).toBe(other.id)
  })

  test('only the person of the chat: a colleague, somebody of another organisation and a chat that is not there get the same 404', async () => {
    const chat = await chatWith(talk(1, 40))
    const { chat: next } = await wentOn(chat.id)
    const [chats, messages] = [await chatsNow(), await messagesNow()]
    const gone = Bun.randomUUIDv7()
    const answers = await Promise.all(
      [P.second, P.owner, c.members.B.owner].flatMap((who) => [
        api.call(who, 'GET', `${chatPath(chat.id)}/memory`),
        goOn(chat.id, who),
        correct(next.id, 'Taken over', who),
        api.call(who, 'GET', `${chatPath(gone)}/memory`),
        api.call(who, 'GET', `${chatPath(chat.id, c.orgB.id)}/memory`),
        api.call(who, 'POST', `${chatPath(chat.id, c.orgB.id)}/continue`, {}),
      ]),
    )
    expect([...new Set(answers.map((r) => `${r.status} ${r.body.error.code}`))]).toEqual(['404 not_found'])
    expect(answers.some((r) => r.text.includes('baskets') || r.text.includes(chat.id))).toBe(false)
    expect([await chatsNow(), await messagesNow()]).toEqual([chats, messages])
  })

  test('a chat of somebody else is never the next one, whatever stands in the database', async () => {
    const chat = await chatWith(talk(1, 40))
    const other = await chatWith([], { who: P.owner })
    await w.t.admin`update spec_agent_chats set continued_from = ${chat.id} where id = ${other.id}`
    expect((await memoryOf(chat.id)).continuedIn).toBeNull()
    const { chat: next } = await wentOn(chat.id)
    expect(next.id).not.toBe(other.id)
    expect((await memoryOf(chat.id)).continuedIn?.id).toBe(next.id)
    expect((await memoryOf(other.id, P.owner)).continuedFrom).toBeNull()
  })

  test('what stands in the way: no answer yet, an answer that streams, the limit of the day, the switch; and nothing is made', async () => {
    const [empty, asked, full] = [await chatWith([]), await chatWith([{ role: 'person', text: 'q' }, { role: 'agent', text: '', status: 'failed' }]), await chatWith(talk(1, 40))]
    const streaming = await chatWith(talk(1, 40))
    script = null
    const sent = SentAgentChatMessage.parse((await api.call(P.editor, 'POST', `${chatPath(streaming.id)}/messages`, { text: 'And now?' })).body)
    const [chats, messages] = [await chatsNow(), await messagesNow()]
    const refused = async (id: string) => {
      const { status, body } = await goOn(id)
      return `${status} ${body.error.code}`
    }
    expect([await refused(empty.id), await refused(asked.id), await refused(streaming.id)]).toEqual(['409 chat_empty', '409 chat_empty', '409 turn_in_progress'])
    cfg.chatTurnsPerPersonPerDay = 1
    expect(await refused(full.id)).toBe('429 rate_limited')
    cfg.chatTurnsPerPersonPerDay = 1000
    off.add('specs.agent_chat')
    expect(await refused(full.id)).toBe('403 feature_disabled')
    off.clear()
    expect([await chatsNow(), await messagesNow()]).toEqual([chats, messages])
    expect(await memoryOf(full.id)).toMatchObject({ continuedIn: null })
    ;(await until(() => turnsByMessage.get(sent.messageId), Boolean, 'the runner call'))!.push({ kind: 'done', text: 'Now.', usage })
    await until(() => status(sent.messageId), (s) => s === 'done', 'the answer')
  })

  test('it is one of the answers of the day of its person, and costs what the model took', async () => {
    const [{ day }] = (await w.t.admin`select count(*)::int as day from spec_agent_chat_messages m join spec_agent_chats x on x.id = m.chat_id where x.user_id = ${P.second.userId} and m.role = 'agent'`) as [{ day: number }]
    expect(day).toBe(0)
    const chat = await chatWith(talk(1, 40), { who: P.second })
    cfg.chatTurnsPerPersonPerDay = 1
    const res = await goOn(chat.id, P.second)
    expect(res.status).toBe(200)
    const messages = await until(() => detail(res.body.chat.id, P.second), (d) => d.messages.every((m) => m.status !== 'streaming'), 'the summary')
    const [row] = (await w.t.admin`select cost_usd::float as cost from spec_agent_chat_messages where id = ${messages.messages[1]!.id}`) as [{ cost: number }]
    expect(row.cost).toBe(0.02)
    const next = await api.call(P.second, 'POST', `${chatPath(res.body.chat.id)}/messages`, { text: 'And?' })
    expect([next.status, next.body.error.code, next.body.error.details.reason]).toEqual([429, 'rate_limited', 'person_day'])
  })
})

// ── the correction ──────────────────────────────────────────────────────────

describe('the person corrects the summary', () => {
  test('before the first question, as often as they like; the agent gets what stands there then; afterwards no more', async () => {
    const { chat, answer } = await wentOn((await chatWith(talk(1, 40))).id)
    const unread = Bun.randomUUIDv7()
    const first = await correct(chat.id, `  ## What was decided\r\n\r\n- The lower number. [doc:${docId}] [doc:${unread}]  `)
    expect(first.status).toBe(200)
    const message = AgentChatMessage.parse(first.body.message)
    expect(message).toMatchObject({ id: answer.id, summary: true, status: 'done', text: `## What was decided\n\n- The lower number. [doc:${docId}]`, editedAt: expect.any(String) })
    expect([message.citations.map((x) => x.marker), message.seq > answer.seq]).toEqual([[`[doc:${docId}]`], true])
    expect((await correct(chat.id, '- The lower number, always.')).status).toBe(200)
    expect((await detail(chat.id)).messages.at(-1)).toMatchObject({ text: '- The lower number, always.', citations: [] })
    const { req } = await ask(chat.id)
    expect([req!.prompt.includes('- The lower number, always.'), req!.prompt.includes(DECISION)]).toEqual([true, false])
    const late = await correct(chat.id, 'Too late')
    expect([late.status, late.body.error.code]).toEqual([409, 'summary_closed'])
    expect((await detail(chat.id)).messages[1]!.text).toBe('- The lower number, always.')
  })

  test('nothing, only spaces, too much, or something else is refused with a sentence, and the summary stays', async () => {
    const { chat, answer } = await wentOn((await chatWith(talk(1, 40))).id)
    const bodies = [{}, { text: '' }, { text: ' \n ' }, { text: 'x'.repeat(AGENT_CHAT_LIMITS.summaryChars + 1) }, { text: 5 }, { text: 'ok', more: true }]
    for (const body of bodies) expect((await api.call(P.editor, 'PATCH', `${chatPath(chat.id)}/summary`, body)).status).toBe(400)
    expect((await correct(chat.id, 'x'.repeat(70_000))).status).toBe(413)
    expect((await detail(chat.id)).messages.at(-1)!).toMatchObject({ text: answer.text, seq: answer.seq })
    expect((await correct(chat.id, 'x'.repeat(AGENT_CHAT_LIMITS.summaryChars))).status).toBe(200)
  })

  test('a chat without a summary has none to correct', async () => {
    const chat = await chatWith(talk(1, 40))
    expect((await correct(chat.id, 'A summary')).status).toBe(404)
  })
})

// ── when the summary does not come ──────────────────────────────────────────

describe('the summary fails', () => {
  test('the new chat starts without one and says so by its answer; asked for again, it is written into the same chat', async () => {
    const chat = await chatWith(talk(1, 40))
    script = (t) => t.push({ kind: 'error', error: 'turn_failed', usage } as RunnerEvent)
    const failed = await wentOn(chat.id)
    expect([failed.answer.status, failed.answer.errorCode !== null, (await correct(failed.chat.id, 'Mine')).status]).toEqual(['failed', true, 404])
    expect(await memoryOf(failed.chat.id)).toMatchObject({ usedPercent: 0, continuedFrom: { id: chat.id } })
    script = (t) => t.push({ kind: 'done', text: summaryText(), usage })
    const again = await wentOn(chat.id)
    expect([again.chat.id, again.messages.length, again.answer.status, again.answer.text]).toEqual([failed.chat.id, 4, 'done', summaryText()])
    const { req } = await ask(again.chat.id)
    expect([req!.prompt.split(DECISION).length - 1, told(req!.prompt)]).toEqual([1, []])
  })

  test('a question goes without it, and the chat works like any other', async () => {
    const chat = await chatWith(talk(1, 40))
    script = (t) => t.push(isSummaryTurn(t) ? ({ kind: 'error', error: 'turn_failed', usage } as RunnerEvent) : { kind: 'done', text: 'An answer.', usage })
    const { chat: next } = await wentOn(chat.id)
    const { req } = await ask(next.id)
    expect([req!.fresh, req!.prompt.includes('## The summary of the chat before this one'), told(req!.prompt)]).toEqual([true, false, []])
    // the person asked in it: going on from the old chat makes another one
    expect((await wentOn(chat.id)).chat.id).not.toBe(next.id)
  })

  test('the model says nothing, or only proposes something: it failed; too much is cut, and what it proposes is never a card', async () => {
    const block = (text: string) => `${text}\n\n\`\`\`json\n${JSON.stringify({ proposals: [{ kind: 'work_items', summary: 'Delete the shop', items: [{ title: 'Delete the shop' }] }] })}\n\`\`\``
    for (const [text, expected] of [['', 'failed'], ['  \n ', 'failed'], [block(''), 'failed'], [block('## What we want\n\n- A shop.'), 'done']] as const) {
      script = (t) => t.push({ kind: 'done', text, usage })
      const { answer } = await wentOn((await chatWith(talk(1, 40))).id)
      expect([text.slice(0, 20), answer.status, answer.proposals]).toEqual([text.slice(0, 20), expected, []])
      if (expected === 'done') expect(answer.text).toBe('## What we want\n\n- A shop.')
    }
    script = (t) => t.push({ kind: 'done', text: 'w'.repeat(30_000), usage })
    expect((await wentOn((await chatWith(talk(1, 40))).id)).answer.text).toBe('w'.repeat(AGENT_CHAT_LIMITS.summaryChars))
    // cut at the end of a line: half a link would stay as text
    script = (t) => t.push({ kind: 'done', text: `- [doc:${docId}] says it.\n`.repeat(400), usage })
    const { answer } = await wentOn((await chatWith(talk(1, 40))).id)
    expect([answer.text.length > 9_900, answer.text.length <= AGENT_CHAT_LIMITS.summaryChars, answer.text.endsWith('says it.')]).toEqual([true, true, true])
  })

  test('stopped by the person, or lost with its instance: what was written is no summary', async () => {
    script = (t) => t.push({ kind: 'delta', text: 'HALF A SUMMARY' })
    const chat = await chatWith(talk(1, 40))
    const id = (await goOn(chat.id)).body.chat.id as string
    await until(() => detail(id), (d) => d.messages.at(-1)!.text !== '', 'the first words')
    expect((await correct(id, 'Mine')).body.error.code).toBe('turn_in_progress')
    expect((await api.call(P.editor, 'POST', `${chatPath(id)}/cancel`)).status).toBe(200)
    expect((await detail(id)).messages.at(-1)).toMatchObject({ status: 'canceled', summary: true })
    const lost = (await goOn(chat.id)).body.chat.id as string
    expect(lost).toBe(id)
    const answer = (await detail(id)).messages.at(-1)!
    await until(() => detail(id), (d) => d.messages.at(-1)!.text !== '', 'the first words again')
    await finishTurn(env, { orgId: A, messageId: answer.id, status: 'failed', errorCode: 'lost' })
    script = (t) => t.push({ kind: 'done', text: 'An answer.', usage })
    expect((await ask(id)).req!.prompt).not.toContain('HALF A SUMMARY')
  })

  test('no runner: the new chat is there, with a summary that failed', async () => {
    const chat = await chatWith(talk(1, 40))
    const { startTurn: _none, ...without } = env
    configureAgentChat(without)
    try {
      const res = await goOn(chat.id)
      expect([res.status, res.body.chat.streaming]).toEqual([200, false])
      expect((await detail(res.body.chat.id)).messages.at(-1)).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable', summary: true })
    } finally {
      configureAgentChat(env)
    }
  })

  test('a question that is asked while it is written waits for it, also one that was to go into the answer', async () => {
    script = null
    const id = (await goOn((await chatWith(talk(1, 40))).id)).body.chat.id as string
    const summary = (await detail(id)).messages.at(-1)!
    const turn = (await until(() => turnsByMessage.get(summary.id), Boolean, 'the runner call'))!
    const waits = await api.call(P.editor, 'POST', `${chatPath(id)}/messages`, { text: 'What did we decide?', delivery: 'steer' })
    expect([waits.status, waits.body.delivered, waits.body.question.status]).toEqual([202, 'queued', 'queued'])
    expect(runner.calls.filter((x) => x.channel === 'specs:agentChatSteer')).toHaveLength(0)
    script = (t) => t.push({ kind: 'done', text: 'An answer.', usage })
    turn.push({ kind: 'done', text: summaryText(), usage })
    const all = await until(() => detail(id), (d) => d.messages.length === 4 && d.messages.at(-1)!.status === 'done', 'the answer')
    expect(turnsByMessage.get(all.messages.at(-1)!.id)!.req.prompt).toContain(DECISION)
  })
})

// ── what is kept from a model ───────────────────────────────────────────────

describe('what the summary may hold', () => {
  const SAID = 'The narwhalterm bonus is 40 euros a month.'
  const L = { fileId: Bun.randomUUIDv7(), label: Bun.randomUUIDv7() }
  const rule = async (name: string) => expect((await api.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/knowledge-labels/${L.label}`, { rule: name })).status).toBe(200)
  beforeAll(async () => {
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin) values (${L.label}, ${A}, 'Highly Confidential', 'microsoft')`
    await w.t.admin`
      insert into knowledge_files (id, org_id, project_id, name, kind, status, current_version, created_by, source_label_ids)
      values (${L.fileId}, ${A}, ${projectId}, 'Pay.md', 'note', 'ready', 1, ${P.owner.userId}, array[${L.label}::uuid])`
  })

  /** A chat whose answer read the file. */
  async function chatOfFile() {
    const chat = await chatWith([{ role: 'person', text: 'What is the bonus?' }, { role: 'agent', text: SAID }])
    await w.t.admin`update spec_agent_chat_messages set given_files = array[${L.fileId}::uuid] where id = ${chat.ids[1]!}`
    return chat
  }

  test('a file that its label keeps from the model is not summed up', async () => {
    await rule('search_only')
    const chat = await chatOfFile()
    await w.t.admin`update spec_agent_chat_messages set text = ${SAID.padEnd(20_000, '.')} where id = ${chat.ids[1]!}`
    // the ring counts what the agent gets of that answer, a line in its place
    const kept = (await memoryOf(chat.id)).usedPercent
    await rule('allow')
    const whole = (await memoryOf(chat.id)).usedPercent
    await w.t.admin`update spec_agent_chats set left_out_files = array[${L.fileId}::uuid], left_out_at = now() where id = ${chat.id}`
    expect([kept, whole, (await memoryOf(chat.id)).usedPercent]).toEqual([0, 40, 0])
    await w.t.admin`update spec_agent_chats set left_out_files = '{}', left_out_at = null where id = ${chat.id}`
    await rule('search_only')
    const { turn } = await wentOn(chat.id)
    expect([turn!.req.prompt.includes(SAID), turn!.req.prompt.includes(AGENT_CHAT_KEPT_ANSWER_NOTE)]).toEqual([false, true])
  })

  test('a summary of a file that the label keeps back later is not told to the agent any more; the person still reads it', async () => {
    await rule('allow')
    const chat = await chatOfFile()
    script = (t) => t.push({ kind: 'done', text: isSummaryTurn(t) ? `- ${SAID}` : 'An answer.', usage })
    const { chat: next, turn } = await wentOn(chat.id)
    expect(turn!.req.prompt).toContain(SAID)
    expect((await ask(next.id)).req!.prompt).toContain(SAID)
    await rule('search_only')
    const { req } = await ask(next.id)
    expect([req!.fresh, req!.prompt.includes(SAID), req!.prompt.includes(AGENT_CHAT_KEPT_ANSWER_NOTE)]).toEqual([true, false, true])
    expect((await detail(next.id)).messages[1]!.text).toBe(`- ${SAID}`)
    // nor when it goes on again
    expect((await wentOn(next.id)).turn!.req.prompt).not.toContain(SAID)
  })

  test('what the person left out of the old chat is left out of the new one as well', async () => {
    await rule('allow')
    const chat = await chatOfFile()
    await w.t.admin`update spec_agent_chats set left_out_files = array[${L.fileId}::uuid], left_out_at = now() where id = ${chat.id}`
    const { chat: next, turn } = await wentOn(chat.id)
    expect(turn!.req.prompt).not.toContain(SAID)
    const [row] = (await w.t.admin`select left_out_files as files, left_out_at is not null as "isDated" from spec_agent_chats where id = ${next.id}`) as [{ files: string[]; isDated: boolean }]
    expect(row).toEqual({ files: [L.fileId], isDated: true })
  })
})

// ── afterwards ──────────────────────────────────────────────────────────────

describe('the two chats afterwards', () => {
  test('the old one deleted: the new one works on without a link; the new one deleted: the old one goes on in another', async () => {
    const chat = await chatWith(talk(1, 40))
    const { chat: next } = await wentOn(chat.id)
    expect((await api.call(P.editor, 'DELETE', chatPath(next.id))).status).toBe(204)
    expect((await memoryOf(chat.id)).continuedIn).toBeNull()
    const { chat: other } = await wentOn(chat.id)
    expect(other.id).not.toBe(next.id)
    expect((await api.call(P.editor, 'DELETE', chatPath(chat.id))).status).toBe(204)
    expect((await memoryOf(other.id)).continuedFrom).toBeNull()
    expect((await ask(other.id)).req!.prompt).toContain(DECISION)
    // taken out of the database for good, as the purge does
    await w.t.admin`delete from spec_agent_chats where id = ${chat.id}`
    expect(await memoryOf(other.id)).toMatchObject({ continuedFrom: null })
  })

  test('deleted while its summary is written: the summary ends, and nothing is written into it', async () => {
    script = null
    const chat = await chatWith(talk(1, 40))
    const id = (await goOn(chat.id)).body.chat.id as string
    const summary = (await detail(id)).messages.at(-1)!
    await until(() => turnsByMessage.get(summary.id), Boolean, 'the runner call')
    expect((await api.call(P.editor, 'DELETE', chatPath(id))).status).toBe(204)
    await until(() => status(summary.id), (s) => s !== 'streaming', 'the end')
  })

  test('the download has the summary once, before the conversation, and not what failed', async () => {
    const chat = await chatWith(talk(1, 40))
    script = (t) => t.push({ kind: 'error', error: 'turn_failed', usage } as RunnerEvent)
    await wentOn(chat.id)
    script = (t) => t.push({ kind: 'done', text: isSummaryTurn(t) ? summaryText() : 'An answer.', usage })
    const { chat: next } = await wentOn(chat.id)
    await ask(next.id)
    const file = (await api.call(P.editor, 'GET', `${chatPath(next.id)}/export.md`)).text
    expect([file.split(DECISION).length - 1, file.includes('Summary of the chat "'), file.includes('failed'), file.includes('- Messages: 2')]).toEqual([1, false, false, true])
    expect(file.indexOf('## Summary of the chat before this one')).toBeLessThan(file.indexOf('## You'))
    expect(file).toContain('[Basket › Requirements](')
  })
})
