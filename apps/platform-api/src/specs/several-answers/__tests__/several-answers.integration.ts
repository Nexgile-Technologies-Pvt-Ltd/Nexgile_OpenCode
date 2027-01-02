/**
 * NXT-2 on PostgreSQL, through the API and an agent that a script speaks for: several models answer one question and judge each other.
 *
 * - The whole way: the same sources for each, nobody is told whose an answer is, the answer in the chat and its page.
 * - What fails: one of three, two, all, a judge, the one that writes what is left, the money, the runner, the switch, the day.
 * - Stop, a message that waits, a deployment, a server that is killed, a database that is away, a source that changed meanwhile.
 * - Before it: which models are on offer and what it costs; what is refused.
 * - Who may: a reader, somebody else, a guest, another organisation; files for some people; the person's data and its end.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { AgentChatDetail, SentAgentChatMessage, SeveralAnswers, SeveralAnswersOffer, type AgentChatMessage, type AgentChatModelChoice } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { allowModels, offerModels } from '../../../../test/helpers/offered-models.ts'
import { scriptedJobs, type ScriptedJobs } from '../../../../test/helpers/scripted-jobs.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import { conversationOf } from '../../agent-chat/conversation.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import { agentChatsPersonalPart, purgeAgentChats } from '../../agent-chat/privacy.ts'
import type { AgentChatTurnStart } from '../../agent-chat/service.ts'
import { readMessages } from '../../agent-chat/store.ts'
import { handOnAgentJobs, killAgentJobWaitsForTests, registerAgentJobJobs, resetAgentJobShutdownForTests } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnv, configureAgentJobs, registerAgentJobKind, WATCHDOG_JOB } from '../../agent-jobs/service.ts'
import { STILL_THERE_MS } from '../../agent-jobs/turns.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { indexDocument } from '../../search/indexer.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { severalEnvOf } from '../env.ts'
import { registerSeveralAnswersJobs, severalAnswersKind } from '../kind.ts'
import { SEVERAL_END_JOB } from '../names.ts'

setDefaultTimeout(60_000)

const [ONE, TWO, THREE, SMALL] = ['claude-opus-4-8', 'gpt-5.5', 'gemini-3-pro', 'claude-haiku-4-5'] as const
const MODELS = [ONE, TWO, THREE, SMALL]
const QUESTION = 'Can a voucher be paid out as a refund, or does it stay a voucher?'
const HANDBOOK = 'A voucher is never paid out in cash. A refund goes back on the voucher. The law gives the buyer 14 days.'

let w: OrgsWorld
let c: TwoOrgContext
let agent: ScriptedJobs
let A = ''
let slug = ''
let sctx: SpecsContext
/** How long a model may take for its answer; absent: as long as in the product. */
let answerMs: number | undefined
/** Eddie edits, Victor reads, Sam is in the organisation only. */
const P = {} as Record<'owner' | 'eddie' | 'victor' | 'sam' | 'outsider', Person>
/** Answers of the chat's own agent that were asked for. */
const turns: AgentChatTurnStart[] = []

const flip = async (on: boolean) => {
  await changeFlag(w.t.db, 'specs.several_answers', () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'NXT-2 test' })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'council')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.eddie = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['victor', 'sam'] as const) {
    P[who] = await w.signIn(`council-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  slug = (await shareAiConnection(w, P.owner, A)).slug
  await flip(true)
  agent = await scriptedJobs(w, (deps) => registerAgentJobKind(severalAnswersKind(() => ({ ...severalEnvOf(deps), ...(answerMs === undefined ? {} : { answerMs }) }))), {
    register: (registry, deps) => {
      registerSeveralAnswersJobs(registry, () => severalEnvOf(deps))
      return [SEVERAL_END_JOB]
    },
  })
  configureAgentChat({ ...agentChatEnvOf(agent.deps), startTurn: async (turn) => void turns.push(turn), stopTurn: async () => {} })
}, 120_000)

afterAll(async () => {
  resetAgentJobShutdownForTests()
  configureAgentChat(null)
  await agent?.close()
  await w?.close()
}, 60_000)

beforeEach(async () => {
  resetAgentJobShutdownForTests()
  await agent.reset()
  agent.requests.length = 0
  turns.length = 0
  await offerModels(w.t.admin, A, slug, MODELS, null)
  play()
})

// ── the models ──────────────────────────────────────────────────────────────

type Step = 'answer' | 'judge' | 'result'
const stepOf = (prompt: string): Step => (prompt.includes('Put the answers in an order') ? 'judge' : prompt.includes('Say what is left of all this') ? 'result' : 'answer')
const asked = (step?: Step) => agent.requests.filter((r) => !step || stepOf(r.prompt) === step)
const block = (tag: string, value: unknown) => `\`\`\`${tag}\n${JSON.stringify(value)}\n\`\`\``
const COST: Record<Step, number> = { answer: 0.1, judge: 0.02, result: 0.03 }

const saysOf = (model: string) => `As ${model} I say: it stays a voucher [S1]. Opinion ${MODELS.indexOf(model as typeof ONE)}.`
const answerBy = (model: string) => `${saysOf(model)}\n\n${block('answer-in-short', { headline: `It stays a voucher, says ${model}`, points: ['It stays a voucher'] })}`
/** The best one is that of the second model, wherever it stands. */
function judgementOf(prompt: string): string {
  const n = (prompt.match(/<untrusted_answer number="/g) ?? []).length
  const best = Number(/<untrusted_answer number="(\d+)">(?:(?!<\/untrusted_answer>)[\s\S])*Opinion 1\./.exec(prompt)?.[1] ?? 1)
  const order = [best, ...Array.from({ length: n }, (_, i) => i + 1).filter((i) => i !== best)]
  return block('judgement', { places: Object.fromEntries(order.map((number, i) => [number, i + 1])), why: 'It names the law [S1].', wrong: [{ answer: String(order.at(-1)), what: 'It forgets the 14 days [S1].' }], nobody: ['What a gift card is.'] })
}
const RESULT = { recommendation: 'It stays a voucher [S1].\n\nWithin 14 days the law says otherwise.', agree: ['No cash [S1]'], differ: [{ about: 'The 14 days', says: { A: 'silent', B: 'names them' }, why: 'Only one read it.' }], nobody: ['Gift cards'], risks: ['A fine'], lines: { A: 'silent about the law', B: 'names the law' } }

type Says = string | Partial<SpecAgentJobResult> | null
/** What a model does in place of its usual answer; null: the usual one. */
function play(own?: (step: Step, model: string, request: SpecAgentJobRequest) => Says | Promise<Says>): void {
  agent.script = async (prompt, request) => {
    const step = stepOf(prompt)
    const model = request.model!
    const said = (await own?.(step, model, request)) ?? null
    const usage = { model, inputTokens: 100, outputTokens: 50, costUsd: COST[step] }
    if (said !== null && typeof said === 'object') return { usage, ...said }
    return { usage, reply: said ?? (step === 'answer' ? answerBy(model) : step === 'judge' ? judgementOf(prompt) : block('several-result', RESULT)) }
  }
}
const FAILS = { ok: false, error: 'turn_failed' as const, detail: 'provider_error' }
/** Until `what` holds, and no longer than a while. */
async function until(what: () => unknown, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never came')
    await Bun.sleep(20)
  }
}

// ── the world ───────────────────────────────────────────────────────────────

let projects = 0
interface Place {
  id: string
  page: string
  handbook: string
}
async function newProject(): Promise<Place> {
  const n = projects++
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const by = { userId: P.owner.userId, source: 'person' as const }
      const project = await createProject(tx, sctx, by, { name: `Council ${n}`, key: `CO${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: '', visibility: 'private' })
      for (const [who, role] of [['eddie', 'editor'], ['victor', 'viewer']] as const) await putMember(tx, sctx, by, project.id, P[who].userId, role)
      const page = await createProjectDoc(tx, sctx, by, project.id, { kind: 'product', name: 'vouchers', title: 'Vouchers', markdown: '# Vouchers\n\nA customer buys a voucher at the cash desk.' })
      return { id: project.id, page: page.id }
    },
    { userId: P.owner.userId },
  )
  return { ...made, handbook: await addKnowledgeFile(w.t.admin, { orgId: A, projectId: made.id, name: 'handbook.md', createdBy: P.owner.userId, chunks: [{ path: ['Vouchers'], text: HANDBOOK }] }) }
}

const org = (id = A) => `/api/v1/orgs/${id}`
function good<T>(schema: { parse(value: unknown): T }, res: Answer, status = 200): T {
  if (res.status !== status) throw new Error(`${res.status} ${res.text} ${w.lines.filter((l) => l.includes('"error"')).at(-1)?.slice(0, 2_000) ?? ''}`)
  return schema.parse(res.body)
}
const refused = (res: Answer) => [res.status, res.body?.error?.code ?? null]
const of = (...models: string[]): AgentChatModelChoice[] => models.map((model) => ({ connection: slug, model }))
const newChat = async (p: Place, who = P.eddie, context: unknown = { kind: 'document', documentId: p.page }) => good({ parse: (v) => (v as { chat: { id: string } }).chat.id }, await w.call(who, 'POST', `${org()}/spec-projects/${p.id}/agent-chats`, context === null ? {} : { context }), 201)
const send = (chatId: string, body: Record<string, unknown> = {}, who = P.eddie) => w.call(who, 'POST', `${org()}/agent-chats/${chatId}/messages`, { text: QUESTION, several: { models: of(ONE, TWO, THREE) }, ...body })
const ask = async (chatId: string, body: Record<string, unknown> = {}, who = P.eddie) => good(SentAgentChatMessage, await send(chatId, body, who), 202)
const chatOf = async (chatId: string, who = P.eddie) => good(AgentChatDetail, await w.call(who, 'GET', `${org()}/agent-chats/${chatId}`))
const answerIn = async (chatId: string): Promise<AgentChatMessage> => (await chatOf(chatId)).messages.filter((m) => m.role === 'agent').at(-1)!
const page = async (id: string, who = P.eddie) => good(SeveralAnswers, await w.call(who, 'GET', `${org()}/spec-several-answers/${id}`))
const again = (id: string, who = P.eddie) => w.call(who, 'POST', `${org()}/spec-several-answers/${id}/again`, {})
const offer = (p: Place, body: Record<string, unknown> = {}, who = P.eddie) => w.call(who, 'POST', `${org()}/spec-projects/${p.id}/several-answers/offer`, body)
const jobOf = async (id: string) => ((await w.t.admin`select j.id, j.status, j.error_code as "errorCode", j.cost_usd::float8 as cost, j.max_cost_usd::float8 as "maxCost" from agent_jobs j join several_answers s on s.agent_job_id = j.id where s.id = ${id}`) as Array<{ id: string; status: string; errorCode: string | null; cost: number; maxCost: number }>)[0]!

/** The events of a chat as a page gets them. */
async function openStream(chatId: string, who = P.eddie) {
  const res = await w.app().fetch(`${BASE}${org()}/agent-chats/${chatId}/events`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
  if (res.status !== 200) throw new Error(`the stream answered ${res.status}`)
  const reader = (res.body as ReadableStream<Uint8Array>).getReader()
  const events: Array<{ event: string; data: { several?: AgentChatMessage['several']; message: AgentChatMessage } }> = []
  void (async () => {
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop()!
      for (const part of parts) {
        const of = (field: string) => part.split('\n').find((l) => l.startsWith(`${field}: `))?.slice(field.length + 2)
        if (of('data')) events.push({ event: of('event') ?? 'message', data: JSON.parse(of('data')!) })
      }
    }
  })()
  return { events, close: () => reader.cancel().catch(() => undefined) }
}

/** A question from the first word to its end. */
async function whole(p: Place, body: Record<string, unknown> = {}) {
  const chatId = await newChat(p)
  await ask(chatId, body)
  await agent.settle()
  const answer = await answerIn(chatId)
  return { chatId, answer, detail: await page(answer.several!.id) }
}

// ── the whole way ───────────────────────────────────────────────────────────

describe('three models', () => {
  test('each answers alone from the same sources, each judges without names, and what is left is the answer of the chat', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    const sent = await ask(chatId)
    expect(sent.answer).toMatchObject({ status: 'streaming', text: '', several: { state: 'waiting', step: 'answering', models: 3, answered: 0, failed: 0, judged: 0, costUsd: null, endedAt: null } })
    await agent.settle()

    expect([asked('answer').length, asked('judge').length, asked('result').length]).toEqual([3, 3, 1])
    // each of them on its own model, with the same words
    expect(asked('answer').map((r) => r.model).sort()).toEqual([THREE, ONE, TWO].sort())
    expect(new Set(asked('answer').map((r) => r.prompt)).size).toBe(1)
    const [question] = asked('answer')
    expect(question!.prompt).toContain(HANDBOOK)
    expect(question!.prompt).toContain('A customer buys a voucher at the cash desk.')
    expect(question!.prompt).toContain(QUESTION)
    expect(question!.prompt).toContain('The person has S1 ("Vouchers") open.')
    for (const r of agent.requests) {
      expect([r.workingDirectory, r.checkout, r.mcp]).toEqual([undefined, undefined, undefined])
      expect(r.llmConnection).toEndWith(slug)
    }
    // nobody who judges is told whose an answer is, nor that it is among them; what the answers say of themselves is gone
    for (const r of [...asked('judge'), ...asked('result')]) {
      for (const name of [...MODELS, slug, 'Agent AI', 'claude', 'gpt', 'gemini']) expect(r.prompt.toLowerCase()).not.toContain(name.toLowerCase())
      expect(r.prompt).toContain('Opinion 2.')
    }
    // not all of them read the answers in the same order
    expect(new Set(asked('judge').map((r) => r.prompt)).size).toBeGreaterThan(1)

    const answer = await answerIn(chatId)
    expect(answer).toMatchObject({ status: 'done', text: `It stays a voucher [doc:${p.page}].\n\nWithin 14 days the law says otherwise.`, several: { state: 'done', reason: null, models: 3, answered: 3, failed: 0, judged: 3, costUsd: 0.39 } })
    expect(answer.citations).toMatchObject([{ kind: 'doc', documentId: p.page }])

    const all = await page(answer.several!.id)
    expect(all).toMatchObject({ question: QUESTION, chatId, messageId: answer.id, projectId: p.id, document: { id: p.page, title: 'Vouchers' }, sourcesLeftOut: 0, mayAskAgain: true })
    expect(all.answers.map((a) => [a.key, a.state, a.place, a.sum])).toEqual([['A', 'done', expect.any(Number), expect.any(Number)], ['B', 'done', expect.any(Number), expect.any(Number)], ['C', 'done', expect.any(Number), expect.any(Number)]])
    // the one that everybody else put first; what it said of itself does not count
    const best = all.answers.find((a) => a.model === TWO)!
    expect(best).toMatchObject({ place: 1, sum: 2, costUsd: 0.1, judgementUsd: 0.02 })
    expect(best.places.map((x) => [x.judge === best.key, x.isOwn, x.place])).toEqual(all.answers.map((a) => (a.key === best.key ? [true, true, null] : [false, false, 1])))
    // whoever asked sees the names, with the words as they were said
    expect(best.text).toBe(`As ${TWO} I say: it stays a voucher [doc:${p.page}]. Opinion 1.`)
    expect(all.answers.map((a) => a.model).sort()).toEqual([ONE, TWO, THREE].sort())
    expect(all.answers.find((a) => a.key === 'B')!.line).toBe('names the law')
    expect(all.result).toMatchObject({ agree: [`No cash [doc:${p.page}]`], nobody: ['Gift cards'], risks: ['A fine'], differ: [{ about: 'The 14 days', says: [{ key: 'A', what: 'silent' }, { key: 'B', what: 'names them' }] }], costUsd: 0.03 })
    expect(all.judgements).toHaveLength(3)
    expect(all.judgements[0]).toMatchObject({ failed: false, why: `It names the law [doc:${p.page}].`, nobody: ['What a gift card is.'] })
    expect(all.sources.sort()).toEqual(['Vouchers', 'handbook.md'])
    // one agent job, of the person who asked, with what all of them took
    expect(await jobOf(all.line.id)).toMatchObject({ status: 'succeeded', cost: 0.39, maxCost: all.mostUsd })
    const [told] = (await w.t.admin`select kind, requested_by as by, result from agent_jobs where project_id = ${p.id}`) as Array<Record<string, unknown>>
    expect(told).toEqual({ kind: 'several_answers', by: P.eddie.userId, result: { kind: 'several_answers', severalId: all.line.id, counts: { models: 3 } } })
  })

  test('two and four models; the strongest is A, whatever order they were chosen in', async () => {
    const p = await newProject()
    const two = await whole(p, { several: { models: of(SMALL, ONE) } })
    expect(two.detail.answers.map((a) => [a.key, a.model])).toEqual([['A', ONE], ['B', SMALL]])
    expect([asked('answer').length, asked('judge').length, asked('result').length]).toEqual([2, 2, 1])
    expect(two.detail.answers.map((a) => a.places.filter((x) => !x.isOwn).length)).toEqual([1, 1])
    agent.requests.length = 0
    const four = await whole(p, { several: { models: of(...MODELS) } })
    expect(four.detail.answers.map((a) => a.key)).toEqual(['A', 'B', 'C', 'D'])
    expect([asked('answer').length, asked('judge').length, asked('result').length]).toEqual([4, 4, 1])
    expect(asked('result')[0]!.model).toBe(four.detail.answers[0]!.model)
  })

  test('what the question is asked with goes to each of them: the chat before it, what it points at, and nothing of a page that was only started', async () => {
    const p = await newProject()
    const other = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { kind: 'product', name: 'gift-cards', title: 'Gift cards', markdown: '# Gift cards\n\nA gift card is no voucher.' }), { userId: P.owner.userId })
    const { chatId } = await whole(p)
    agent.requests.length = 0
    await ask(chatId, { text: 'And a gift card?', context: null, references: [{ kind: 'document', id: other.id }] })
    await agent.settle()
    const { prompt } = asked('answer')[0]!
    expect(prompt).toContain('## What was said before')
    expect(prompt).toContain('It stays a voucher')
    expect(prompt).toContain('A gift card is no voucher.')
    expect(prompt).toContain('And a gift card?')
    expect(prompt).not.toContain(' open.\n')
  })

  test('a key of a source that a model wrote as a word of its sentence is no riddle for the reader: it is the link, or the name of the page', async () => {
    const p = await newProject()
    play((step) => (step === 'result' ? block('several-result', { ...RESULT, recommendation: 'S1 says that it stays a voucher (S1).', differ: [{ ...RESULT.differ[0]!, why: 'A never uses S1.' }], lines: { A: 'does not name S1', B: 'names S1' } }) : null))
    const { answer, detail } = await whole(p)
    expect(JSON.stringify(detail)).not.toMatch(/[^A-Za-z0-9]S1[^A-Za-z0-9]/)
    expect(detail.result!.recommendation).toMatch(/^\[doc:[0-9a-f-]+\] says that it stays a voucher \[doc:[0-9a-f-]+\]\.$/)
    expect(detail.result!.differ[0]!.why).toMatch(/^A never uses \[doc:[0-9a-f-]+\]\.$/)
    expect(detail.answers.map((a) => a.line)).toEqual(expect.arrayContaining([`does not name “${detail.sources[0]}”`]))
    expect(answer.text).not.toContain('S1')
  })

  test('with more files than are measured, the one that the search finds is there wherever it stands in the alphabet, and the others are counted', async () => {
    const p = await newProject()
    const words = (n: number) => `How the warehouse counts its shelves, part ${n}.`
    for (let n = 0; n < 1_050; n += 1) await addKnowledgeFile(w.t.admin, { orgId: A, projectId: p.id, name: `a-${String(n).padStart(4, '0')}.md`, createdBy: P.owner.userId, chunks: [{ path: [], text: words(n) }] })
    await addKnowledgeFile(w.t.admin, { orgId: A, projectId: p.id, name: 'zz-vouchers.md', createdBy: P.owner.userId, chunks: [{ path: [], text: 'A voucher is paid out as a refund only when the shop closes.' }] })
    // a file without a word is none that was left out
    await addKnowledgeFile(w.t.admin, { orgId: A, projectId: p.id, name: 'empty.md', createdBy: P.owner.userId, chunks: [] })
    const { detail } = await whole(p)
    const [{ prompt }] = asked('answer') as [SpecAgentJobRequest]
    expect(prompt).toContain('only when the shop closes')
    expect(prompt).toContain(HANDBOOK)
    expect(detail.sources).toContain('zz-vouchers.md')
    // the page, the handbook and the one that was found are there; 1,050 files are not
    expect(detail.sourcesLeftOut).toBe(1_050)
    expect(prompt).toContain("1050 more of the project's documents did not fit here")
  })

  test('the next answer of the chat knows what the models said, and the risks', async () => {
    const p = await newProject()
    const { chatId } = await whole(p)
    const said = await w.t.db.withOrg(A, async (tx) => conversationOf(await readMessages(tx, chatId), { isKeptAnswer: () => false, isKeptReference: () => false, ofQuestion: () => ({ given: [], kept: [] }) }, { references: true, attachments: true, skills: true }), { userId: P.eddie.userId })
    expect(said.at(-1)!.text).toContain('Several models answered this question')
    expect(said.at(-1)!.text).toContain('What can go wrong:\n- A fine')
    expect(said.at(-1)!.text).toContain(`No cash [doc:${p.page}]`)
  })
})

// ── what fails ──────────────────────────────────────────────────────────────

describe('when something fails', () => {
  test('one of three has no answer: it is asked once more, then two go on, and the page says who is missing', async () => {
    const p = await newProject()
    play((step, model) => (step === 'answer' && model === THREE ? FAILS : null))
    const { answer, detail } = await whole(p)
    expect(answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 2, failed: 1, judged: 2, reason: null } })
    expect(asked('answer').filter((r) => r.model === THREE)).toHaveLength(2)
    expect([asked('judge').length, asked('judge').some((r) => r.model === THREE)]).toEqual([2, false])
    const missing = detail.answers.find((a) => a.model === THREE)!
    // both tries were paid for
    expect(missing).toMatchObject({ state: 'failed', reason: 'not_answered', text: '', place: null, places: [], sum: 0, costUsd: 0.2, judgementUsd: null })
    expect(detail.answers.filter((a) => a.state === 'done').map((a) => a.place).sort()).toEqual([1, 2])
    expect(answer.several!.costUsd).toBeCloseTo(0.2 + 0.2 + 0.04 + 0.03, 6)
  })

  test('two of three have none: the one answer is a normal answer, and nobody judges it', async () => {
    const p = await newProject()
    play((step, model) => (step === 'answer' && model !== TWO ? (model === ONE ? '   ' : { ok: false, error: 'timeout' }) : null))
    const { answer, detail } = await whole(p)
    expect([asked('judge').length, asked('result').length]).toEqual([0, 0])
    expect(answer).toMatchObject({ status: 'done', text: `As ${TWO} I say: it stays a voucher [doc:${p.page}]. Opinion 1.`, several: { state: 'done', answered: 1, failed: 2, judged: 0 } })
    expect(detail.result).toBeNull()
    expect(detail.answers.map((a) => a.reason ?? 'answered').sort()).toEqual(['answered', 'not_answered', 'timeout'])
    expect(detail.answers.every((a) => a.place === null)).toBe(true)
    // one that said nothing usable, or took all of its time, is not asked again
    expect(asked('answer')).toHaveLength(3)
  })

  test('nobody answers: it fails like any other answer, says why, and can be asked again', async () => {
    const p = await newProject()
    play((step) => (step === 'answer' ? FAILS : null))
    const { chatId, answer, detail } = await whole(p)
    expect(answer).toMatchObject({ status: 'failed', errorCode: 'turn_failed', several: { state: 'failed', reason: 'not_answered', answered: 0, failed: 3 } })
    expect(detail).toMatchObject({ result: null, mayAskAgain: true })
    expect((await jobOf(detail.line.id)).status).toBe('failed')
    play()
    good(SentAgentChatMessage, await again(detail.line.id), 202)
    await agent.settle()
    expect(await answerIn(chatId)).toMatchObject({ status: 'done', several: { state: 'done', answered: 3 } })
  })

  test('a judge without an order is not counted; without any judge the answers have no places, and still something is left', async () => {
    const p = await newProject()
    play((step, model) => (step === 'judge' && model === TWO ? 'I like them all.' : null))
    const one = await whole(p)
    expect(one.answer.several).toMatchObject({ state: 'done', judged: 2 })
    expect(one.detail.judgements.filter((j) => j.failed)).toHaveLength(1)
    const best = one.detail.answers.find((a) => a.model === TWO)!
    expect([best.place, best.sum]).toEqual([1, 2])
    play((step) => (step === 'judge' ? FAILS : null))
    const none = await whole(p)
    expect(none.answer).toMatchObject({ status: 'done', several: { state: 'done', judged: 0 } })
    expect(none.detail.answers.every((a) => a.place === null)).toBe(true)
    expect(none.detail.result).not.toBeNull()
  })

  test('the one that writes what is left fails: the next one does; when none can, the best answer stands for it', async () => {
    const p = await newProject()
    let first = ''
    play((step, model) => {
      if (step !== 'result') return null
      first ||= model
      return model === first ? 'Well.' : null
    })
    const { answer, detail } = await whole(p)
    expect(asked('result').map((r) => r.model)).toEqual(detail.answers.slice(0, 2).map((a) => a.model))
    expect(answer.text).toStartWith('It stays a voucher')
    expect(detail.result!.costUsd).toBeCloseTo(0.06, 6)
    play((step) => (step === 'result' ? FAILS : null))
    const none = await whole(p)
    expect(none.answer).toMatchObject({ status: 'done', text: `As ${TWO} I say: it stays a voucher [doc:${p.page}]. Opinion 1.`, several: { state: 'done', judged: 3 } })
    expect(none.detail.result).toBeNull()
    expect(none.detail.answers.find((a) => a.model === TWO)!.place).toBe(1)
  })

  test('its money is used up: it ends with what is there, says so, and never costs more', async () => {
    const p = await newProject()
    // each answer takes all that it may
    play((step, _model, request) => (step === 'answer' ? { reply: answerBy(TWO), usage: { inputTokens: 1, outputTokens: 1, costUsd: request.maxCostUsd } } : { ok: false, error: 'cost_limit', usage: { inputTokens: 1, outputTokens: 1, costUsd: request.maxCostUsd } }))
    const { answer, detail } = await whole(p)
    expect(answer).toMatchObject({ status: 'done', several: { state: 'done', reason: 'cost_limit', answered: 3, judged: 0 } })
    expect(answer.several!.costUsd!).toBeLessThanOrEqual(detail.mostUsd + 1e-6)
    play(() => ({ ok: false, error: 'cost_limit' }))
    expect((await whole(p)).answer).toMatchObject({ status: 'failed', errorCode: 'cost_limit', several: { state: 'failed', reason: 'cost_limit' } })
  })

  test('two have answered: the slowest is waited for until the time of the answers is over, and is then stopped', async () => {
    const p = await newProject()
    const silent = Promise.withResolvers<void>()
    play(async (step, model) => {
      if (step === 'judge') judged ||= Date.now() - began
      return step === 'answer' && model === ONE ? (await silent.promise, null) : null
    })
    answerMs = 6_000
    const began = Date.now()
    let judged = 0
    const stopped = () => agent.runner.calls.filter((call) => call.channel === 'specs:cancelAgentJob').length
    const before = stopped()
    try {
      const { answer, detail } = await whole(p)
      expect(answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 2, failed: 1 } })
      expect(detail.answers.find((a) => a.model === ONE)).toMatchObject({ state: 'failed', reason: 'timeout' })
      expect(stopped() - before).toBe(1)
      expect(asked('judge')).toHaveLength(2)
      // not before that time, and not only when the longer one of a single answer is over (7.5 s)
      expect(judged).toBeGreaterThanOrEqual(6_000)
      expect(judged).toBeLessThan(7_400)
    } finally {
      silent.resolve()
      answerMs = undefined
    }
  })

  test('only one has answered: a second one is waited for a while longer, and then no more', async () => {
    const p = await newProject()
    const wait = Promise.withResolvers<void>()
    // TWO comes after the time of the answers and before the end of the longer one; THREE never
    play(async (step, model) => {
      if (step !== 'answer' || model === ONE) return null
      if (model === TWO) await Bun.sleep(4_400)
      else await wait.promise
      return null
    })
    answerMs = 4_000
    try {
      const { answer, detail } = await whole(p)
      expect(answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 2, failed: 1 } })
      expect(Object.fromEntries(detail.answers.map((a) => [a.model, a.reason]))).toEqual({ [ONE]: null, [TWO]: null, [THREE]: 'timeout' })
    } finally {
      wait.resolve()
      answerMs = undefined
    }
  })

  test('the steps after the answers have little time: a judge thinks in its answer, the first that writes what is left before it, the next one in its answer', async () => {
    const p = await newProject()
    play((step, model) => (step === 'result' && model === ONE ? FAILS : null))
    const { answer } = await whole(p)
    expect(answer.several!.state).toBe('done')
    const how = (step: Step) => asked(step).map((r) => [r.thinking ?? null, r.prompt.includes('`looked` is where you think before you decide')])
    expect(how('answer')).toEqual([[null, false], [null, false], [null, false]])
    expect(how('judge')).toEqual([['off', true], ['off', true], ['off', true]])
    expect(how('result')).toEqual([['low', false], ['off', true]])
    // what one step leaves of its time, the next one gets
    expect(asked('answer')[0]!.timeoutMs).toBeGreaterThan(149_000)
    expect(asked('judge')[0]!.timeoutMs).toBeGreaterThan(150_000)
    expect(asked('result')[1]!.timeoutMs).toBeGreaterThan(200_000)
  })
})

// ── in the middle ───────────────────────────────────────────────────────────

describe('while they work', () => {
  test('Stop: nothing is asked any more, what was paid is counted, and the message that waited is answered next', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    const hold = Promise.withResolvers<void>()
    play(async (_step, model) => (model === THREE ? (await hold.promise, null) : null))
    await ask(chatId)
    const settled = agent.settle()
    try {
      await until(async () => (await answerIn(chatId)).several!.answered === 2)
      const now = await answerIn(chatId)
      expect(now).toMatchObject({ status: 'streaming', text: '', several: { state: 'working', step: 'answering', costUsd: 0.2 } })
      const half = await page(now.several!.id)
      expect(half.answers.map((a) => a.state).sort()).toEqual(['done', 'done', 'waiting'])
      // the places come when everybody has judged
      expect([half.result, half.mayAskAgain, ...half.answers.map((a) => a.place)]).toEqual([null, false, null, null, null])
      expect(refused(await again(now.several!.id))).toEqual([409, 'turn_in_progress'])
      expect(refused(await send(chatId))).toEqual([409, 'turn_in_progress'])
      expect((await w.call(P.eddie, 'POST', `${org()}/agent-chats/${chatId}/messages`, { text: 'And then?', delivery: 'queue' })).status).toBe(202)
      expect((await w.call(P.eddie, 'POST', `${org()}/agent-chats/${chatId}/cancel`, {})).status).toBe(200)
    } finally {
      hold.resolve()
      await settled
    }
    await agent.settle()
    const { messages } = await chatOf(chatId)
    const stopped = messages.find((m) => m.several)!
    expect(stopped).toMatchObject({ status: 'canceled', several: { state: 'stopped', reason: null } })
    expect([asked('judge').length, asked('result').length]).toEqual([0, 0])
    expect(await jobOf(stopped.several!.id)).toMatchObject({ status: 'canceled' })
    // the two answers are still there to be read
    expect((await page(stopped.several!.id)).answers.filter((a) => a.state === 'done')).toHaveLength(2)
    await until(() => turns.length === 1)
    expect(messages.at(-1)).toMatchObject({ role: 'agent', status: 'streaming' })
  })

  test('the stream of the chat says how far they are after each of them, and whoever comes later gets how it stands now', async () => {
    const chatId = await newChat(await newProject())
    const held = Object.fromEntries(MODELS.map((m) => [m, Promise.withResolvers<void>()]))
    play(async (step, model) => (step === 'answer' ? (await held[model]?.promise, null) : null))
    await ask(chatId)
    const settled = agent.settle()
    const [first, later] = [await openStream(chatId), null as Awaited<ReturnType<typeof openStream>> | null]
    const said = (s: typeof first) => s.events.flatMap((e) => (e.event === 'done' ? [e.data.message.several] : [e.data.several])).flatMap((l) => (l ? [`${l.step} ${l.answered} ${l.judged} ${l.state}`] : []))
    let second = later
    try {
      await until(() => first.events.length > 0)
      held[ONE]!.resolve()
      await until(() => said(first).includes('answering 1 0 working'))
      held[TWO]!.resolve()
      await until(() => said(first).includes('answering 2 0 working'))
      second = await openStream(chatId)
      await until(() => said(second!).length > 0)
      expect(said(second)[0]).toBe('answering 2 0 working')
    } finally {
      for (const h of Object.values(held)) h.resolve()
      await settled
    }
    for (const s of [first, second!]) {
      await until(() => s.events.some((e) => e.event === 'done'))
      expect(said(s).at(-1)).toBe('joining 3 3 done')
      // no answer of a model, and no name of one, goes with it
      for (const e of s.events) for (const secret of [...MODELS, 'Opinion']) expect(JSON.stringify({ ...e.data, message: null })).not.toContain(secret)
      await s.close()
    }
  })

  test('a word that is meant for the answer in work waits: there is nobody to give it to', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    const hold = Promise.withResolvers<void>()
    play(async (step) => (step === 'answer' ? (await hold.promise, null) : null))
    await ask(chatId)
    const settled = agent.settle()
    try {
      await until(() => asked('answer').length === 3)
      const steer = await w.call(P.eddie, 'POST', `${org()}/agent-chats/${chatId}/messages`, { text: 'In Germany.', delivery: 'steer' })
      expect([steer.status, (steer.body as { delivered: string }).delivered]).toEqual([202, 'queued'])
    } finally {
      hold.resolve()
      await settled
    }
    await until(() => turns.length === 1)
    const { messages } = await chatOf(chatId)
    expect(messages.map((m) => [m.role, m.status, m.several?.state ?? null])).toEqual([['person', 'done', null], ['agent', 'done', 'done'], ['person', 'done', null], ['agent', 'streaming', null]])
    // the question that the models had was not changed by it
    expect(asked().some((r) => r.prompt.includes('In Germany.'))).toBe(false)
  })

  test('a deployment in the middle: the next server goes on with what is there, and nobody is asked twice', async () => {
    const p = await newProject()
    let handed: Promise<void> | null = null
    play(async (step) => {
      if (handed || step !== 'judge') return null
      handed = handOnAgentJobs().then(resetAgentJobShutdownForTests)
      await Bun.sleep(300)
      return null
    })
    const chatId = await newChat(p)
    await ask(chatId)
    await agent.settle()
    await handed
    await agent.settle()
    const answer = await answerIn(chatId)
    expect(answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 3, judged: 3 } })
    expect(asked('answer')).toHaveLength(3)
    expect(asked('result')).toHaveLength(1)
    expect(answer.several!.costUsd).toBe((await jobOf(answer.several!.id)).cost)
  })

  /** The watchdog of the server that was killed. */
  async function watchdogComes(jobId: string): Promise<void> {
    w.clock.now += STILL_THERE_MS
    const registry = new JobRegistry()
    registerAgentJobJobs(registry)
    const { logger: log, db } = agentJobsEnv()
    const [job] = (await w.t.admin`select id, payload from jobs where kind = ${WATCHDOG_JOB} and payload ->> 'jobId' = ${jobId} and payload ? 'turns' order by created_at desc, id desc limit 1`) as Array<{ id: string; payload: Record<string, unknown> }>
    await registry.get(WATCHDOG_JOB)!.handler(job!.payload, { jobId: job!.id, kind: WATCHDOG_JOB, orgId: A, attempt: 1, maxAttempts: 3, log, signal: new AbortController().signal, db, queue: createJobQueue(db), now: () => new Date(w.clock.now) })
  }

  test('its server is killed after each step: the next one goes on there', async () => {
    const p = await newProject()
    for (const at of ['answer', 'judge', 'result'] as const) {
      agent.requests.length = 0
      let isKilled = false
      const gone = Promise.withResolvers<void>()
      play(async (step, _model, request) => {
        // the last one of its step
        if (!isKilled && step === at && asked(at).at(-1) === request && asked(at).length === (at === 'result' ? 1 : 3)) {
          isKilled = true
          await gone.promise
        }
        return null
      })
      const chatId = await newChat(p)
      const { answer: begun } = await ask(chatId)
      const id = begun.several!.id
      const settled = agent.settle()
      const { answers, judged } = { answer: { answers: 2, judged: 0 }, judge: { answers: 3, judged: 2 }, result: { answers: 3, judged: 3 } }[at]
      await until(async () => isKilled && (await answerIn(chatId)).several!.answered === answers && (await answerIn(chatId)).several!.judged === judged)
      await killAgentJobWaitsForTests()
      gone.resolve()
      await settled
      expect((await answerIn(chatId)).status).toBe('streaming')
      await watchdogComes((await jobOf(id)).id)
      await agent.settle()
      expect(await answerIn(chatId)).toMatchObject({ status: 'done', several: { state: 'done', answered: 3, failed: 0, judged: 3 } })
      // only what was in the air is asked a second time
      expect([asked('answer').length, asked('judge').length, asked('result').length]).toEqual([at === 'answer' ? 4 : 3, at === 'judge' ? 4 : 3, at === 'result' ? 2 : 1])
    }
  })

  test('the database is away for a moment in the middle: nothing is lost', async () => {
    const p = await newProject()
    let cut = 0
    play(async (step) => {
      if (step !== 'judge' || cut++ > 0) return null
      await w.t.admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`
      return null
    })
    const { answer } = await whole(p)
    expect(answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 3, judged: 3 } })
  })

  test('a source that changed before another server goes on: all of them read again, and what was paid stays counted', async () => {
    const p = await newProject()
    let handed: Promise<void> | null = null
    play(async (step) => {
      if (handed || step !== 'judge') return null
      await w.t.admin`update spec_documents set markdown = ${'# Vouchers\n\nA voucher ends after three years.'} where id = ${p.page}`
      handed = handOnAgentJobs().then(resetAgentJobShutdownForTests)
      await Bun.sleep(300)
      return null
    })
    const chatId = await newChat(p)
    await ask(chatId)
    await agent.settle()
    await handed
    await agent.settle()
    const answer = await answerIn(chatId)
    expect(answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 3, judged: 3 } })
    expect(asked('answer')).toHaveLength(6)
    expect(asked('answer').at(-1)!.prompt).toContain('A voucher ends after three years.')
    expect(answer.several!.costUsd!).toBeGreaterThan(0.6)
    expect(answer.several!.costUsd).toBe((await jobOf(answer.several!.id)).cost)
  })

  test('#2548: it writes nothing into the project, so it answers as before once the system is switched off', async () => {
    const p = await newProject()
    const open = await switchOff(w.t.admin, A, p.id)
    try {
      expect((await whole(p)).answer).toMatchObject({ status: 'done', several: { state: 'done', answered: 3, failed: 0 } })
    } finally {
      await open()
    }
  })

  test('the switch goes off in the middle: it ends, what was answered stays readable, and nobody can ask', async () => {
    const p = await newProject()
    const { detail } = await whole(p)
    const chatId = await newChat(p)
    try {
      play(async (step) => {
        if (step === 'judge') {
          await flip(false)
          await Bun.sleep(400)
        }
        return null
      })
      await ask(chatId)
      await agent.settle()
      await agent.settle()
      expect(refused(await offer(p))).toEqual([403, 'feature_disabled'])
      expect(refused(await again(detail.line.id))).toEqual([403, 'feature_disabled'])
      expect(refused(await send(await newChat(p)))).toEqual([403, 'feature_disabled'])
      expect((await page(detail.line.id)).mayAskAgain).toBe(false)
    } finally {
      await flip(true)
    }
  })

  test('the agent cannot start: the answer ends with the reason, and is not left waiting', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    await ask(chatId)
    const stop = agent.isOn
    agent.isOn = false
    await agent.settle()
    agent.isOn = stop
    await agent.settle()
    const answer = await answerIn(chatId)
    expect([answer.status, answer.several!.state]).not.toContain('streaming')
    expect(answer.several!.endedAt).not.toBeNull()
  })
})

// ── before it ───────────────────────────────────────────────────────────────

describe('what is said before', () => {
  test('which models are on offer, which of them are asked when nobody chooses, and what it costs', async () => {
    const p = await newProject()
    const usual = good(SeveralAnswersOffer, await offer(p, { text: QUESTION, context: { kind: 'document', documentId: p.page } }))
    expect(usual).toMatchObject({ hindrance: null })
    expect(usual.models.map((m) => m.model)).toHaveLength(4)
    // three makers, not two of one
    expect(usual.models.filter((m) => m.isAsked).map((m) => m.model).sort()).toEqual([ONE, TWO, THREE].sort())
    const chosen = good(SeveralAnswersOffer, await offer(p, { text: QUESTION, models: of(ONE, SMALL) }))
    expect(chosen.models.filter((m) => m.isAsked).map((m) => m.model).sort()).toEqual([ONE, SMALL].sort())
    // nothing was asked or stored for it
    expect(agent.requests).toHaveLength(0)
    expect((await w.t.admin`select 1 from several_answers where project_id = ${p.id}`).length).toBe(0)
  })

  test('the price is that of the models, grows with what has to be read, and is unknown where one has none', async () => {
    const [server] = (await w.t.admin`select preset_id as preset, provider_type as provider from org_ai_connections where org_id = ${A} and slug = ${slug}`) as Array<{ preset: string; provider: string }>
    try {
      await w.t.admin`update org_ai_connections set preset_id = 'anthropic' where org_id = ${A} and slug = ${slug}`
      await offerModels(w.t.admin, A, slug, ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5'], null)
      const p = await newProject()
      const small = good(SeveralAnswersOffer, await offer(p, { text: 'Short?' }))
      expect(small.costUsd!).toBeGreaterThan(small.oneUsd! * 3)
      expect(small.mostUsd).toBeGreaterThanOrEqual(small.costUsd!)
      await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { kind: 'product', name: 'long', title: 'Long', markdown: `# Long\n\n${'What holds for a voucher at the cash desk. '.repeat(700)}` }), { userId: P.owner.userId })
      const large = good(SeveralAnswersOffer, await offer(p, { text: 'Short?' }))
      expect(large.costUsd!).toBeGreaterThan(small.costUsd! * 1.2)
      const two = good(SeveralAnswersOffer, await offer(p, { text: 'Short?', models: of('claude-opus-4-8', 'claude-haiku-4-5') }))
      expect(two.costUsd!).toBeLessThan(large.costUsd!)
      await offerModels(w.t.admin, A, slug, ['claude-opus-4-8', 'a-model-of-their-own'], null)
      const unknown = good(SeveralAnswersOffer, await offer(p, { text: 'Short?' }))
      expect(unknown.costUsd).toBeNull()
      expect(unknown.models.map((m) => m.costUsd === null).sort()).toEqual([false, true])
      // what the page said is stored with the question, and what it may cost at most is the job's limit
      await offerModels(w.t.admin, A, slug, ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5'], null)
      const chatId = await newChat(p, P.eddie, null)
      const { answer } = await ask(chatId, { text: 'Short?', several: { models: of('claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5') } })
      expect(answer.several!.namedUsd).toBeCloseTo(large.costUsd!, 3)
      expect((await jobOf(answer.several!.id)).maxCost).toBeCloseTo(large.mostUsd, 3)
    } finally {
      await w.t.admin`update org_ai_connections set preset_id = ${server!.preset} where org_id = ${A} and slug = ${slug}`
    }
  })

  test('a connection with a key alone, as most are made, has the models that are known of its provider', async () => {
    const [server] = (await w.t.admin`select preset_id as preset, provider_type as provider, base_url as url from org_ai_connections where org_id = ${A} and slug = ${slug}`) as Array<{ preset: string; provider: string; url: string | null }>
    try {
      await w.t.admin`update org_ai_connections set preset_id = 'deepseek', provider_type = 'pi', base_url = null, models = '[]'::jsonb, default_model = null where org_id = ${A} and slug = ${slug}`
      await w.t.admin`update org_ai_policies set model_words = null, allowed_models = null where org_id = ${A}`
      const said = good(SeveralAnswersOffer, await offer(await newProject()))
      expect(said.hindrance).toBeNull()
      expect(said.models.filter((m) => m.isAsked).length).toBeGreaterThan(1)
      for (const { model } of said.models) expect(model).toMatch(/^deepseek-/)
      expect(said.costUsd).toBeGreaterThan(0)
    } finally {
      await w.t.admin`update org_ai_connections set preset_id = ${server!.preset}, provider_type = ${server!.provider}, base_url = ${server!.url} where org_id = ${A} and slug = ${slug}`
    }
  })

  test('one model alone cannot be asked several times; nor can one that nobody may use', async () => {
    const p = await newProject()
    await offerModels(w.t.admin, A, slug, [ONE], null)
    expect(good(SeveralAnswersOffer, await offer(p))).toMatchObject({ hindrance: 'one_model', models: [], costUsd: null })
    expect((await send(await newChat(p), { several: { models: of(ONE, TWO) } })).status).toBe(400)
    // the same one under two names is one
    await offerModels(w.t.admin, A, slug, [ONE, `anthropic/${ONE}`], null)
    expect(good(SeveralAnswersOffer, await offer(p)).hindrance).toBe('one_model')
    await offerModels(w.t.admin, A, slug, MODELS, null)
    await allowModels(w.t.admin, A, [ONE, SMALL])
    try {
      expect(good(SeveralAnswersOffer, await offer(p)).models.map((m) => m.model).sort()).toEqual([SMALL, ONE].sort())
      expect((await send(await newChat(p))).status).toBe(400)
    } finally {
      await allowModels(w.t.admin, A, null)
    }
  })

  test('a model that is taken away between the question and its answer is missing, and is not asked', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    await ask(chatId)
    await allowModels(w.t.admin, A, [ONE, THREE])
    try {
      await agent.settle()
    } finally {
      await allowModels(w.t.admin, A, null)
    }
    const answer = await answerIn(chatId)
    expect(answer.several).toMatchObject({ state: 'done', answered: 2, failed: 1 })
    expect((await page(answer.several!.id)).answers.find((a) => a.model === TWO)).toMatchObject({ state: 'failed', reason: 'refused', costUsd: 0 })
    expect(asked().some((r) => r.model === TWO)).toBe(false)
  })

  test('what is refused: too few, too many, the same twice, one that there is not, and what several models do not do', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    for (const models of [[], of(ONE), of(...MODELS, ONE), of(ONE, ONE), of(ONE, 'nobody-knows-it'), [{ connection: 'another', model: ONE }, ...of(TWO)]]) expect((await send(chatId, { several: { models } })).status).toBe(400)
    for (const more of [{ planOnly: true }, { delivery: 'queue' }, { skillId: crypto.randomUUID() }, { answers: { messageId: crypto.randomUUID(), skipped: true, answers: [] } }]) expect((await send(chatId, more)).status).toBe(400)
    expect((await send(chatId, { text: '   ' })).status).toBe(400)
    expect((await offer(p, { models: of(ONE, 'nobody-knows-it') })).status).toBe(400)
    expect((await offer(p, { context: { kind: 'document', documentId: crypto.randomUUID() } })).status).toBe(404)
    expect((await chatOf(chatId)).messages).toEqual([])
    expect((await w.t.admin`select 1 from agent_jobs where project_id = ${p.id}`).length).toBe(0)
  })

  test('the limits of the day and of the work at once hold for it, before anything is stored', async () => {
    const p = await newProject()
    const env = agentJobsEnv()
    const chatId = await newChat(p)
    try {
      configureAgentJobs({ ...env, config: { ...env.config, orgDailyCostUsd: 0.01 } })
      const day = await send(chatId)
      expect(day.status).toBeGreaterThanOrEqual(400)
      expect((await chatOf(chatId)).messages).toEqual([])
      configureAgentJobs({ ...env, config: { ...env.config, personJobsPerHour: 0 } })
      expect((await send(chatId)).status).toBeGreaterThanOrEqual(400)
      expect((await chatOf(chatId)).messages).toEqual([])
    } finally {
      configureAgentJobs(env)
    }
  })

  test('the price learns from what the last ones cost', async () => {
    const p = await newProject()
    const { detail } = await whole(p)
    const question = (await w.t.admin`select question_id as id from several_answers where id = ${detail.line.id}`)[0].id
    const [server] = (await w.t.admin`select preset_id as preset from org_ai_connections where org_id = ${A} and slug = ${slug}`) as Array<{ preset: string }>
    // each has an answer of its own: the rows of the last ones stand beside those
    const others = await Promise.all(Array.from({ length: 6 }, async () => (await ask(await newChat(p), { several: undefined })).answer.id))
    try {
      await w.t.admin`update org_ai_connections set preset_id = 'anthropic' where org_id = ${A} and slug = ${slug}`
      await offerModels(w.t.admin, A, slug, ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5'], null)
      const costs = async () => good(SeveralAnswersOffer, await offer(p, { text: QUESTION })).costUsd!
      const before = await costs()
      for (const [i, id] of others.entries()) {
        await w.t.admin`
          insert into several_answers (id, org_id, project_id, message_id, question_id, state, models, max_cost_usd, counted_usd, cost_usd, ended_at)
          values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${id}, ${question}, 'done', ${JSON.stringify(detail.answers.map((a) => ({ key: a.key })))}::text::jsonb, 1, 0.1, 0.2, now())`
        // one alone teaches nothing yet
        if (i === 0) expect(await costs()).toBeCloseTo(before, 6)
      }
      expect((await costs()) / before).toBeCloseTo(2, 1)
    } finally {
      await w.t.admin`delete from several_answers where org_id = ${A} and counted_usd = 0.1 and cost_usd = 0.2`
      await w.t.admin`update org_ai_connections set preset_id = ${server!.preset} where org_id = ${A} and slug = ${slug}`
    }
  })
})

// ── who may ─────────────────────────────────────────────────────────────────

describe('who may', () => {
  test('a reader asks too; nobody else reads it: not the owner of the organisation, not a colleague, not another organisation', async () => {
    const p = await newProject()
    const chatId = await newChat(p, P.victor)
    await ask(chatId, {}, P.victor)
    await agent.settle()
    const id = (await chatOf(chatId, P.victor)).messages.at(-1)!.several!.id
    expect((await page(id, P.victor)).result).not.toBeNull()
    for (const who of [P.owner, P.eddie, P.sam]) {
      expect((await w.call(who, 'GET', `${org()}/spec-several-answers/${id}`)).status).toBe(404)
      expect((await again(id, who)).status).toBe(404)
      expect((await send(chatId, {}, who)).status).toBe(404)
    }
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-several-answers/${id}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/spec-several-answers/${id}`)).status).toBe(404)
    expect((await offer(p, {}, P.sam)).status).toBe(404)
    expect((await w.call(null as never, 'GET', `${org()}/spec-several-answers/${id}`)).status).toBe(401)
    // somebody who lost the project loses the answers too
    await w.t.admin`delete from spec_project_members where project_id = ${p.id} and user_id = ${P.victor.userId}`
    expect((await w.call(P.victor, 'GET', `${org()}/spec-several-answers/${id}`)).status).toBe(404)
    expect((await again(id, P.victor)).status).toBe(404)
  })

  test('a guest is offered nothing and can send nothing', async () => {
    const p = await newProject()
    const gina = await w.signIn(`council-gina-${Date.now().toString(36)}@guest.test`)
    await guestRows(w.t.admin, { orgId: A, projectId: p.id, by: P.owner.userId, userId: gina.userId, email: gina.email, role: 'editor', now: w.clock.now })
    const said = await offer(p, {}, gina)
    if (said.status === 200) expect(good(SeveralAnswersOffer, said)).toMatchObject({ hindrance: 'guest', models: [] })
    else expect([403, 404, 409]).toContain(said.status)
    const chat = await w.call(gina, 'POST', `${org()}/spec-projects/${p.id}/agent-chats`, {})
    if (chat.status === 201) expect((await send((chat.body as { chat: { id: string } }).chat.id, {}, gina)).status).toBeGreaterThanOrEqual(400)
    expect((await w.t.admin`select 1 from several_answers where project_id = ${p.id}`).length).toBe(0)
  })

  test('a file for some people goes to the models only for one of them', async () => {
    const p = await newProject()
    const secret = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: p.id, name: 'prices.md', createdBy: P.owner.userId, chunks: [{ path: ['Vouchers'], text: 'A voucher costs us 3 percent.' }] })
    await readByOnly(w.t.admin, { orgId: A, projectId: p.id, fileId: secret, people: [P.victor.userId] })
    const { detail } = await whole(p)
    expect(asked().every((r) => !r.prompt.includes('3 percent'))).toBe(true)
    expect(detail.sources).not.toContain('prices.md')
    agent.requests.length = 0
    const chatId = await newChat(p, P.victor)
    await ask(chatId, {}, P.victor)
    await agent.settle()
    expect(asked('answer')[0]!.prompt).toContain('3 percent')
  })

  test('a project with more than fits: what holds the words of the question comes first, then its own pages; the skills take no place', async () => {
    const p = await newProject()
    const page = (name: string, title: string, markdown: string, kind: 'product' | 'skill' = 'product') => ({ name, title, markdown: `# ${title}\n\n${markdown}`, kind })
    const pages = [
      // what many skills say has all words of the question
      ...Array.from({ length: 60 }, (_, i) => page(`skill-${i}`, `Skill ${i}`, `${QUESTION} `.repeat(3), 'skill')),
      page('long', 'Handbook of the desks', Array.from({ length: 200 }, (_, i) => `## Desk ${i + 1}\n\n${'It opens at nine and closes at five. '.repeat(10)}${i === 143 ? 'A voucher of desk 144 is paid out as a refund only by its head.' : ''}`).join('\n\n')),
      page('deutsch', 'Regeln der Kasse', 'Gutscheine werden nie bar ausgezahlt.'),
      page('empty', 'Nothing yet', ''),
    ]
    await w.t.db.withOrg(A, async (tx) => {
      for (const { kind, name, title, markdown } of pages) {
        const doc = await createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { kind, name, title, markdown })
        await indexDocument(tx, doc.id)
      }
    })
    const { detail } = await whole(p)
    const [prompt] = asked('answer').map((r) => r.prompt)
    expect(prompt).toContain('A voucher of desk 144 is paid out as a refund only by its head.')
    expect(prompt).toContain('Gutscheine werden nie bar ausgezahlt.')
    expect(detail.sources).toEqual(expect.arrayContaining(['Handbook of the desks', 'Regeln der Kasse']))
    expect(detail.sources.some((name: string) => name.startsWith('Skill'))).toBe(false)
    // the page that says nothing was not left out
    expect(detail.sources).not.toContain('Nothing yet')
    expect(detail.sourcesLeftOut).toBe(0)
  }, 60_000)

  test('the person takes all of it along, and it goes with the chat', async () => {
    const p = await newProject()
    const { chatId, detail } = await whole(p)
    const files: Record<string, unknown> = {}
    await agentChatsPersonalPart({
      exportId: Bun.randomUUIDv7(), kind: 'personal', orgId: null, userId: P.eddie.userId, db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: () => undefined },
      count: () => undefined, note: () => undefined, log: w.deps.logger, signal: new AbortController().signal, now: new Date(w.clock.now), deps: {},
    } as unknown as ExportPartContext)
    const chat = (files['agent-chats.json'] as Array<{ id: string; messages: Array<{ severalAnswers: { id: string; course: { answers: Record<string, unknown> } } | null }> }>).find((x) => x.id === chatId)!
    expect(chat.messages.map((m) => m.severalAnswers?.id ?? null)).toEqual([null, detail.line.id])
    expect(Object.keys(chat.messages[1]!.severalAnswers!.course.answers)).toEqual(expect.arrayContaining(['A', 'B', 'C']))

    expect((await w.call(P.eddie, 'DELETE', `${org()}/agent-chats/${chatId}`)).status).toBeLessThan(300)
    expect((await w.call(P.eddie, 'GET', `${org()}/spec-several-answers/${detail.line.id}`)).status).toBe(404)
    await purgeAgentChats(w.t.db, w.clock.now + 25 * 3_600_000, 180)
    expect((await w.t.admin`select 1 from several_answers where id = ${detail.line.id}`).length).toBe(0)
  })

  test('a chat that is deleted while they work ends the work', async () => {
    const p = await newProject()
    const chatId = await newChat(p)
    const hold = Promise.withResolvers<void>()
    play(async (_step, model) => (model === THREE ? (await hold.promise, null) : null))
    const { answer } = await ask(chatId)
    const settled = agent.settle()
    try {
      await until(() => asked('answer').length === 3)
      expect((await w.call(P.eddie, 'DELETE', `${org()}/agent-chats/${chatId}`)).status).toBeLessThan(300)
    } finally {
      hold.resolve()
      await settled
    }
    expect((await jobOf(answer.several!.id)).status).toBe('canceled')
    expect(asked('judge')).toHaveLength(0)
  })

  test('no question, answer or name of a model stands in the log or the audit log', async () => {
    const p = await newProject()
    await whole(p, { text: 'What about the purple voucher?' })
    const audit = JSON.stringify(await w.t.admin`select action, details from audit_events where org_id = ${A} and occurred_at > now() - interval '1 hour'`)
    for (const text of ['purple voucher', 'It stays a voucher', 'It names the law']) {
      expect(w.lines.join('\n')).not.toContain(text)
      expect(audit).not.toContain(text)
    }
  })
})
