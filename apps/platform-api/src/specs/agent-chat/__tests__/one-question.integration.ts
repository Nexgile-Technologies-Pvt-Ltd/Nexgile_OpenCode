/**
 * EAS-2 on PostgreSQL, through the routes and the agent's own tools: one question at a time.
 *
 * - A card keeps what its question is about, why it is asked and what speaks for and against each answer; after ten in a row, and after
 *   "Enough, write now", the agent gets no card any more.
 * - "I do not know", "Decide for me" and "ask somebody": what is stored, what the agent reads, and the open point that waits for a person.
 * - Another answer to an earlier question: which card takes one, and what the agent reads.
 * - An answer is a source of what the agent writes, under its question; one that was changed, one that is none and somebody else's are not.
 * - Before the first question of a chat the agent has read or searched what Knowledge holds.
 * - With `specs.full_depth` off everything is as before.
 *
 * Run by `bun run test:platform one-question` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { PERSONAL_DATA_KINDS, QUESTIONS_IN_A_ROW, type AgentChatMessage } from '@nexgile/platform-client'
import { agentWith, refusal, textOf } from '../../../../test/helpers/ask-agent.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { finishTurn, type AgentChatEnv, type AgentChatTurnStart } from '../service.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let ctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'other' | 'outsider' | 'away', Person>
const off = new Set<string>()
const turns: AgentChatTurnStart[] = []

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'oneq')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner, other: await w.signIn(uniqueEmail('oneq-other')), away: await w.signIn(uniqueEmail('oneq-away')) })
  await addMember(w, A, P.other, 'editor')
  await addMember(w, A, P.away, 'viewer')
  ctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  api = w.app()
  await shareAiConnection(api, P.owner, A)
  const base = agentChatEnvOf(api.deps)
  env = {
    ...base,
    config: { ...base.config, chatTurnsPerPersonPerDay: 100_000, orgDailyCostUsd: 100_000 },
    now: () => w.clock.now,
    flagEnabled: (key) => !off.has(key),
    openPoints: { ...base.openPoints!, flagEnabled: () => !off.has('specs.open_points') },
    startTurn: (turn) => void turns.push(turn),
    stopTurn: async () => undefined,
  }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  const logs = (w?.lines ?? []).join('\n')
  await w?.close()
  // what a person answers is in no log
  expect(logs).not.toContain('GEHEIM-4711')
}, 60_000)

beforeEach(async () => {
  api = w.app()
  off.clear()
  await setSwitch('specs.full_depth', true)
  await setSwitch('specs.open_points', true)
})

// ── helpers ─────────────────────────────────────────────────────────────────

const isOn = new Map<string, boolean>()
/** A switch, for the chat and for the routes and tools. */
async function setSwitch(flag: 'specs.full_depth' | 'specs.open_points', on: boolean): Promise<void> {
  if (on) off.delete(flag)
  else off.add(flag)
  if (isOn.get(flag) === on) return
  isOn.set(flag, on)
  await changeFlag(w.t.db, flag, () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'EAS-2 test' })
  await w.deps.flags.refresh()
  // an app reads the switches when it is made
  shared = null
  api = w.app()
}

const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
let keys = 0
let calls = 0
let shared: WorldApp | null = null
/** An app that has not used up what a person may do in a minute. */
const app = (): WorldApp => {
  if (shared === null || ++calls % 5 === 0) shared = w.app()
  return shared
}

async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx: OrgTx) => {
      const n = keys++
      const project = await createProject(tx, ctx, by(P.owner), { name: `Invoices ${n}`, key: `Q${String.fromCharCode(65 + Math.floor(n / 26))}${String.fromCharCode(65 + (n % 26))}`, description: 'EAS-2', visibility: 'private' })
      for (const [who, role] of [['editor', 'editor'], ['other', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, ctx, by(P.owner), project.id, P[who].userId, role)
      return project.id
    },
    { userId: P.owner.userId, name: 'test.one_question' },
  )
}

const chatPath = (chatId: string) => `/api/v1/orgs/${A}/agent-chats/${chatId}`
async function newChat(projectId: string, who: Person = P.editor): Promise<string> {
  const res = await app().call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.chat.id as string
}
/** Sends something, and answers the id of the agent's answer that is being written then. */
async function send(chatId: string, body: Record<string, unknown>, who: Person = P.editor): Promise<string> {
  const res = await app().call(who, 'POST', `${chatPath(chatId)}/messages`, body)
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  return res.body.messageId as string
}
/** The agent of the answer that is being written, with its tools. */
async function agentOf(projectId: string, chatId: string, messageId: string, who: Person = P.editor) {
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return agentWith(accessToken, app())
}
const end = async (messageId: string, text = 'Here is my question.') => {
  const done = await finishTurn(env, { orgId: A, messageId, status: 'done', text, usage: { costUsd: 0 } })
  if (!done) throw new Error('the turn did not finish')
}
const APPROVES = {
  question: 'Who approves an invoice above 5,000 euros?',
  topic: 'Who decides',
  why: 'Your brief says "the manager", the meeting says "two people".',
  options: [
    { answer: 'Two different people, always', for: 'No single person can pay out much money', against: 'Slower when one is away', from: 'Meeting, 14:05' },
    { answer: 'The manager of the person who ordered', for: 'Fast', against: 'The audit finding stays open' },
  ],
  recommended: 0,
}
const ARRIVE = { question: 'How do invoices arrive?', topic: 'What comes in', options: [{ answer: 'By email', for: 'No post to open' }, 'On paper'] }

/** The agent asks these on one card, as its answer to the last message. */
async function asks(projectId: string, chatId: string, messageId: string, questions: unknown[] = [APPROVES], more?: number, who?: Person): Promise<string> {
  const said = await (await agentOf(projectId, chatId, messageId, who)).call('ask_questions', { questions, ...(more === undefined ? {} : { more }) })
  if (said.isError) throw new Error(textOf(said))
  await end(messageId)
  return messageId
}
const chatOf = async (chatId: string, who: Person = P.editor) => (await app().call(who, 'GET', chatPath(chatId))).body as { chat: { needsInput: boolean }; messages: AgentChatMessage[] }
/** A chat whose agent has asked. */
async function asked(questions?: unknown[], who?: Person) {
  const projectId = await aProject()
  const chatId = await newChat(projectId, who)
  const cardId = await asks(projectId, chatId, await send(chatId, { text: 'Get started' }, who), questions, undefined, who)
  return { projectId, chatId, cardId }
}
const answer = (chatId: string, answers: Record<string, unknown>, who: Person = P.editor) => app().call(who, 'POST', `${chatPath(chatId)}/messages`, { answers })
/** The agent has read the team's rules, as it must before it writes requirements. */
async function writer(projectId: string, chatId: string, messageId: string, who?: Person) {
  const agent = await agentOf(projectId, chatId, messageId, who)
  const read = await agent.call('read_skill', { project: projectId, skill: 'requirements-writing-rules' })
  if (read.isError) throw new Error(textOf(read))
  return agent
}
const code = (res: { status: number; body: { error?: { code: string } } }) => [res.status, res.body.error?.code ?? null]
const points = async (projectId: string) =>
  [...((await w.t.admin`select number::int as number, kind, state, title, assumed, note, owner_user_id as "ownerId" from open_points where project_id = ${projectId} order by number`) as Array<Record<string, unknown>>)]

// ── the course ──────────────────────────────────────────────────────────────

describe('the agent asks one question after the other', () => {
  test('the card has what it is about, why, both sides of each answer and how many come; the person can always say it in their own words', async () => {
    const projectId = await aProject()
    const chatId = await newChat(projectId)
    await asks(projectId, chatId, await send(chatId, { text: 'Get started' }), [APPROVES], 4)
    const { chat, messages } = await chatOf(chatId)
    expect(chat.needsInput).toBe(true)
    expect(messages.at(-1)!.questions).toEqual([
      {
        id: 'q1',
        kind: 'choice',
        text: APPROVES.question,
        topic: 'Who decides',
        why: APPROVES.why,
        more: 4,
        options: [
          { id: 'a', label: 'Two different people, always', pro: 'No single person can pay out much money', con: 'Slower when one is away', from: 'Meeting, 14:05' },
          { id: 'b', label: 'The manager of the person who ordered', pro: 'Fast', con: 'The audit finding stays open' },
        ],
        recommended: 'a',
        other: true,
      },
    ])
    // in Japanese, with line breaks and marks that turn the direction of a text
    const said = '両方です。\n経理と\u202e部長'
    expect(code(await answer(chatId, { messageId: messages.at(-1)!.id, answers: [{ questionId: 'q1', text: said }] }))).toEqual([202, null])
    expect((await chatOf(chatId)).messages.at(-2)!.text).toContain('経理と')
  })

  test('a decision without what speaks for and against its answers is sent back to the agent, who may ask again in the same answer', async () => {
    const projectId = await aProject()
    const chatId = await newChat(projectId)
    const agent = await agentOf(projectId, chatId, await send(chatId, { text: 'Get started' }))
    const refused = await agent.call('ask_questions', { questions: [{ ...ARRIVE, options: ['By email', 'On paper'] }] })
    expect([refusal(refused), textOf(refused)]).toEqual(['invalid_input', expect.stringContaining('speaks for and against')])
    expect(refusal(await agent.call('ask_questions', { questions: [ARRIVE] }))).toBeNull()
  })

  test('after ten in a row the agent writes; what wrote something begins a new course', async () => {
    const projectId = await aProject()
    const chatId = await newChat(projectId)
    let messageId = await send(chatId, { text: 'Get started' })
    for (let n = 0; n < QUESTIONS_IN_A_ROW; n++) {
      await asks(projectId, chatId, messageId, [{ ...ARRIVE, question: `Question ${n + 1}?` }])
      messageId = await send(chatId, { answers: { messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
    }
    const agent = await writer(projectId, chatId, messageId)
    const refused = await agent.call('ask_questions', { questions: [ARRIVE] })
    expect([refusal(refused), textOf(refused)]).toEqual(['limit_reached', expect.stringContaining('mark what nobody decided')])
    const wrote = await agent.call('propose_document', { type: 'feature', title: 'Invoices', summary: 'The first page', markdown: '## Overview\n\nAn invoice arrives by email.\n' })
    expect([refusal(wrote), refusal(wrote) && textOf(wrote)]).toEqual([null, null])
    // the same answer may end with a card about how to go on: it begins the next course, which has ten again
    await asks(projectId, chatId, messageId, [{ question: 'Which feature should I write first?', options: ['Invoices', 'All of them'] }])
    for (let n = 1; n < QUESTIONS_IN_A_ROW; n++) {
      messageId = await send(chatId, { answers: { messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
      await asks(projectId, chatId, messageId, [{ ...ARRIVE, question: `Question ${n + 1}?` }])
    }
    messageId = await send(chatId, { answers: { messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
    expect(refusal(await (await agentOf(projectId, chatId, messageId)).call('ask_questions', { questions: [ARRIVE] }))).toBe('limit_reached')
  })

  test('"Enough, write now": what was answered goes along, and the answer to it gets no card', async () => {
    const { projectId, chatId, cardId } = await asked([APPROVES, ARRIVE])
    const messageId = await send(chatId, { answers: { messageId: cardId, enough: true, answers: [{ questionId: 'q1', optionId: 'b' }] } })
    const text = (await chatOf(chatId)).messages.at(-2)!.text
    expect(text).toContain('The manager of the person who ordered')
    expect(text).toContain('write now with what you have')
    const refused = await (await agentOf(projectId, chatId, messageId)).call('ask_questions', { questions: [ARRIVE] })
    expect([refusal(refused), textOf(refused)]).toEqual(['forbidden', expect.stringContaining('still open')])
    await end(messageId)
    // the next message is a new wish: it may ask again
    await asks(projectId, chatId, await send(chatId, { text: 'Something else' }))
    // alone, without an answer
    const alone = await asked()
    expect(code(await answer(alone.chatId, { messageId: alone.cardId, enough: true }))).toEqual([202, null])
  })

  test('a card with what the agent took from words or pictures stays one card with its questions: also after ten in a row, never after "Enough"; an answer on it can be changed', async () => {
    const projectId = await aProject()
    const chatId = await newChat(projectId)
    let messageId = await send(chatId, { text: 'Get started' })
    for (let n = 0; n < QUESTIONS_IN_A_ROW; n++) {
      await asks(projectId, chatId, messageId, [{ ...ARRIVE, question: `Question ${n + 1}?` }])
      messageId = await send(chatId, n + 1 < QUESTIONS_IN_A_ROW ? { answers: { messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } } : { text: 'Above 5,000 euros two people approve. Write that down.' })
    }
    const taken = [{ lines: [{ kind: 'fact', says: 'Two people approve above 5,000 euros', quote: 'Above 5,000 euros two people approve.' }] }]
    const cardId = messageId
    const shown = await (await agentOf(projectId, chatId, cardId)).call('ask_questions', { questions: [APPROVES, ARRIVE], taken })
    expect([refusal(shown), textOf(shown)]).toEqual([null, expect.stringContaining('what you took (1 lines) and your 2 questions')])
    await end(cardId)
    const card = (await chatOf(chatId)).messages.at(-1)!
    expect([card.taken?.length, card.questions?.map((q) => q.topic)]).toEqual([1, ['Who decides', 'What comes in']])

    // both answers and what was made of the lines, in one message
    const next = await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }], taken: { struck: [], added: [{ list: card.taken![0]!.id, text: 'A deputy may approve' }] } } })
    const read = (await chatOf(chatId)).messages.at(-2)!.text
    expect(read).toContain('A deputy may approve')
    expect(read).toContain('Two different people, always')
    await end(next, 'Written.')

    // later another answer: nothing is said of the lines again
    const later = await send(chatId, { answers: { messageId: cardId, changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] } })
    const changed = (await chatOf(chatId)).messages.at(-2)!
    expect([changed.answers?.changed, changed.answers?.taken]).toEqual([true, undefined])
    expect(changed.text).toContain('The manager of the person who ordered')
    expect(changed.text).not.toContain('Write the criteria')
    await end(later, 'I see.')

    // enough is enough
    const more = await asks(projectId, chatId, await send(chatId, { text: 'Something else: a deputy approves in the holidays.' }))
    const last = await send(chatId, { answers: { messageId: more, enough: true } })
    const refused = await (await agentOf(projectId, chatId, last)).call('ask_questions', { taken: [{ lines: [{ kind: 'fact', says: 'A deputy approves', quote: 'a deputy approves in the holidays' }] }] })
    expect([refusal(refused), textOf(refused)]).toEqual(['forbidden', expect.stringContaining('asked enough')])
  })
})

// ── what is said instead of an answer ───────────────────────────────────────

describe('in place of an answer', () => {
  test('"I do not know" and "Decide for me" are stored as that, and the agent reads them', async () => {
    const { chatId, cardId } = await asked([APPROVES, ARRIVE])
    await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', as: 'decide' }, { questionId: 'q2', as: 'unknown' }] } })
    const message = (await chatOf(chatId)).messages.at(-2)!
    expect(message.answers!.answers).toEqual([{ questionId: 'q1', as: 'decide' }, { questionId: 'q2', as: 'unknown' }])
    expect(message.text).toContain('Decide for me.')
    expect(message.text).toContain('I do not know. Leave it open.')
  })

  test('somebody else is asked: the question waits for them once, with what the agent would take, and the agent reads its key', async () => {
    const { projectId, chatId, cardId } = await asked()
    const next = await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', as: 'ask', personId: P.other.userId, text: 'You were in that meeting.' }] } })
    expect(await points(projectId)).toEqual([{ number: 1, kind: 'assumption', state: 'open', title: APPROVES.question, assumed: 'Two different people, always', note: `You were in that meeting.\n\n${APPROVES.why}`, ownerId: P.other.userId }])
    const message = (await chatOf(chatId)).messages.at(-2)!
    expect(message.answers!.answers).toEqual([{ questionId: 'q1', as: 'ask', personId: P.other.userId, point: 1, text: 'You were in that meeting.' }])
    expect(message.text).toContain('OP-1')
    // the same question once more, for somebody else: the same point goes to them
    await asks(projectId, chatId, next)
    await send(chatId, { answers: { messageId: next, answers: [{ questionId: 'q1', as: 'ask', personId: P.owner.userId }] } })
    expect((await points(projectId)).map((p) => [p.number, p.ownerId])).toEqual([[1, P.owner.userId]])
  })

  test('nobody is asked who cannot open the project, and only an editor asks somebody else; nothing is left behind', async () => {
    const { projectId, chatId, cardId } = await asked()
    const ask = (personId: string) => ({ messageId: cardId, answers: [{ questionId: 'q1', as: 'ask', personId }] })
    for (const personId of [P.outsider.userId, P.away.userId, Bun.randomUUIDv7()]) {
      const refused = await answer(chatId, ask(personId))
      expect([personId, ...code(refused)]).toEqual([personId, 400, 'validation_failed'])
      // it names the answer and not the open point, which the person never saw
      expect(refused.body).toMatchObject({ error: { details: [{ path: 'body.answers.answers.0.personId' }] } })
    }
    await setSwitch('specs.open_points', false)
    expect(code(await answer(chatId, ask(P.other.userId)))).toEqual([403, 'feature_disabled'])
    await setSwitch('specs.open_points', true)
    expect(await points(projectId)).toEqual([])
    // the card still takes an answer
    expect((await chatOf(chatId)).chat.needsInput).toBe(true)
    // a Viewer may talk to the agent: they answer, and ask nobody
    const own = await asked(undefined, P.viewer)
    expect(code(await answer(own.chatId, { messageId: own.cardId, answers: [{ questionId: 'q1', as: 'ask', personId: P.other.userId }] }, P.viewer))).toEqual([403, 'forbidden'])
    expect(await points(own.projectId)).toEqual([])
    expect(code(await answer(own.chatId, { messageId: own.cardId, answers: [{ questionId: 'q1', as: 'decide' }] }, P.viewer))).toEqual([202, null])
  })
})

describe('what the answers touch', () => {
  test('a plan is carried out for "Decide for me", and not because nobody knew, somebody else was asked, or it was enough', async () => {
    // an answer that carries out a plan has the time and the cost of a workflow
    const costOf = (messageId: string) => turns.find((t) => t.messageId === messageId)!.maxCostUsd
    const after = async (given: Record<string, unknown>) => {
      const projectId = await aProject()
      const chatId = await newChat(projectId)
      const cardId = await asks(projectId, chatId, await send(chatId, { text: 'Plan the export', planOnly: true }), [{ question: 'Which plan?', options: ['A', 'B'] }])
      return costOf(await send(chatId, { answers: { messageId: cardId, ...given } }))
    }
    const way = (more: Record<string, unknown>) => ({ answers: [{ questionId: 'q1', ...more }] })
    const costs: unknown[] = []
    for (const given of [way({ optionId: 'a' }), way({ as: 'decide' }), way({ as: 'unknown' }), way({ as: 'ask', personId: P.other.userId }), { enough: true }]) costs.push(await after(given))
    expect(costs.map((cost) => cost === costs[0])).toEqual([true, true, false, false, false])
  })

  test('what the organisation masks in what people write is hidden in an answer, in the open point of it and in what the agent reads', async () => {
    const policy = (email: string) => app().call(P.owner, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, 'ask'])), email } })
    expect((await policy('mask')).status).toBe(200)
    try {
      const { projectId, chatId, cardId } = await asked([APPROVES, ARRIVE])
      const words = 'Write to mira.holt@web-post.net'
      const messageId = await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', as: 'ask', personId: P.other.userId, text: words }, { questionId: 'q2', text: words }] } })
      const message = (await chatOf(chatId)).messages.at(-2)!
      const all = JSON.stringify([message, await points(projectId)])
      expect(all).not.toContain('mira.holt')
      expect(all.match(/\[email address hidden\]/g)!.length).toBeGreaterThanOrEqual(4)
      await end(messageId)
      // also in a line that the person adds to what the agent took
      const listed = await send(chatId, { text: 'An invoice has a due day.' })
      expect(refusal(await (await agentOf(projectId, chatId, listed)).call('ask_questions', { taken: [{ lines: [{ kind: 'fact', says: 'An invoice has a due day', quote: 'An invoice has a due day.' }] }] }))).toBeNull()
      await end(listed)
      const list = (await chatOf(chatId)).messages.at(-1)!.taken![0]!
      await end(await send(chatId, { answers: { messageId: listed, answers: [], taken: { struck: [], added: [{ list: list.id, text: words }] } } }))
      const added = (await chatOf(chatId)).messages.at(-2)!
      expect(JSON.stringify(added)).not.toContain('mira.holt')
      expect(added.answers?.taken?.added[0]?.text).toBe('Write to [email address hidden]')
      expect((await policy('refuse')).status).toBe(200)
      expect(code(await answer(chatId, { messageId: cardId, changed: true, answers: [{ questionId: 'q2', text: words }] }))).toEqual([422, 'personal_data_refused'])
    } finally {
      expect((await policy('ask')).status).toBe(200)
    }
  })
})

// ── another answer ──────────────────────────────────────────────────────────

describe('another answer to an earlier question', () => {
  test('the last one holds, the agent reads both, and a question that is open meanwhile goes away with its card', async () => {
    const { projectId, chatId, cardId } = await asked()
    const second = await asks(projectId, chatId, await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }] } }), [ARRIVE])
    const next = await send(chatId, { answers: { messageId: cardId, changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] } })
    const text = (await chatOf(chatId)).messages.at(-2)!.text
    expect(text).toStartWith('I change my answer to an earlier question:')
    expect(text).toMatch(/Before: .*Two different people, always/)
    expect(text).toMatch(/Now: .*The manager of the person who ordered/)
    await end(next, 'Then nobody needs a deputy.')
    expect(code(await answer(chatId, { messageId: second, answers: [{ questionId: 'q1', optionId: 'a' }] }))).toEqual([409, 'questions_closed'])
  })

  test('a card that nobody answered, one of another chat, and an open one take none; nor does it go with a skip or with "Enough"', async () => {
    const { chatId, cardId } = await asked()
    const other = await asked()
    const change = { changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] }
    expect(code(await answer(chatId, { messageId: cardId, ...change }))).toEqual([409, 'questions_closed'])
    expect(code(await answer(chatId, { messageId: other.cardId, ...change }))).toEqual([409, 'questions_closed'])
    await end(await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }] } }))
    for (const bad of [{ ...change, enough: true }, { changed: true, skipped: true }, { changed: true, answers: [] }]) expect(code(await answer(chatId, { messageId: cardId, ...bad }))).toEqual([400, 'validation_failed'])
    // a chat belongs to one person: nobody else answers in it, and nobody hears that it is there
    for (const who of [P.other, P.owner, P.outsider]) expect((await answer(chatId, { messageId: cardId, ...change }, who)).status).toBe(404)
  })

  test('two tabs at once: one is taken, the other is told', async () => {
    const { chatId, cardId } = await asked()
    const both = await Promise.all(['a', 'b'].map((optionId) => answer(chatId, { messageId: cardId, answers: [{ questionId: 'q1', optionId }] })))
    expect(both.map((r) => r.status).toSorted()).toEqual([202, 409])
    expect((await chatOf(chatId)).messages.filter((m) => m.answers)).toHaveLength(1)
  })
})

// ── answers as sources ──────────────────────────────────────────────────────

describe('what an answer says is a source', () => {
  const page = (text: string) => `## Overview\n\nInvoices.\n\n## Requirements\n\n### REQ-INV-001: ${text}\n\n**User Story:** As a clerk, I want it, so that it is paid.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice above 5,000 euros arrives THEN THE system SHALL ask two people.\n`
  const rests = (source: Record<string, unknown>) => ({ type: 'feature', title: 'Approval', summary: 'Who approves', markdown: page('Two approvals'), sources: [{ anchor: 'REQ-INV-001', written: 'answers', ...source }] })

  test('the page shows the answer under its question, with who said it', async () => {
    const { projectId, chatId, cardId } = await asked()
    const messageId = await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }], note: 'Marta knows more. GEHEIM-4711' } })
    const agent = await writer(projectId, chatId, messageId)
    const good = await agent.call('propose_document', rests({ quote: 'Two different people, always', section: APPROVES.question }))
    expect([refusal(good), textOf(good)]).toEqual([null, expect.stringContaining('source')])
    await end(messageId, 'The page.')
    const proposalId = (await chatOf(chatId)).messages.at(-1)!.proposals[0]!.id
    const applied = await app().call(P.editor, 'POST', `${chatPath(chatId)}/messages/${messageId}/apply`, { proposalId })
    expect([applied.status, applied.status === 200 ? '' : applied.text]).toEqual([200, ''])
    const documentId = applied.body.proposal.applied.created.id as string
    const read = await app().call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources`)
    expect([read.status, read.status === 200 ? '' : read.text]).toEqual([200, ''])
    const list = read.body.items as Array<Record<string, unknown>>
    // (what the page says beyond it is named as the agent's own conclusion)
    expect(list.filter((s) => s.kind === 'statement').map((s) => [s.anchor, s.quote, s.headingPath, (s.said as { byName: string }).byName])).toEqual([['REQ-INV-001', 'Two different people, always', [APPROVES.question], expect.stringMatching(/./)]])
  })

  test('WLK-1: what somebody writes in a chat of theirs is one too; not what an automation or a long run says in their name, and not what somebody else writes', async () => {
    const { projectId, chatId } = await asked()
    const messageId = await send(chatId, { text: 'I changed my mind: the clerk must also be able to name a deputy. Change the pages. GEHEIM-4711' })
    const agent = await writer(projectId, chatId, messageId)
    const theirs = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${theirs}, ${A}, ${projectId}, ${P.other.userId}, 'Chat', now(), now())`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${theirs}, 'person', 'Nobody but the owner names a deputy.', 'done', 1, now())`
    const propose = async (quote: string) => refusal(await agent.call('propose_document', rests({ quote })))
    expect(await propose('Nobody but the owner names a deputy.')).toBe('source_refused')
    const own = 'the clerk must also be able to name a deputy'
    await w.t.admin`update spec_agent_chats set automation_message_id = ${Bun.randomUUIDv7()} where id = ${chatId}`
    expect(await propose(own)).toBe('source_refused')
    await w.t.admin`update spec_agent_chats set automation_message_id = null where id = ${chatId}`
    expect(await propose(own)).toBeNull()
  })

  test('an answer that was changed, one that is none, and one of somebody else are no source', async () => {
    const { projectId, chatId, cardId } = await asked([APPROVES, ARRIVE])
    await end(await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', as: 'decide' }] } }))
    const messageId = await send(chatId, { answers: { messageId: cardId, changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] } })
    const agent = await writer(projectId, chatId, messageId)
    for (const quote of ['Two different people, always', 'By email', APPROVES.question]) expect([quote, refusal(await agent.call('propose_document', rests({ quote })))]).toEqual([quote, 'source_refused'])
    expect(refusal(await agent.call('propose_document', rests({ quote: 'The manager of the person who ordered' })))).toBeNull()
    // a colleague's agent in the same project finds none of it
    const theirs = await newChat(projectId, P.other)
    const other = await writer(projectId, theirs, await send(theirs, { text: 'Write the page' }, P.other), P.other)
    expect(refusal(await other.call('propose_document', rests({ quote: 'The manager of the person who ordered' })))).toBe('source_refused')
  })
})

// ── the switch ──────────────────────────────────────────────────────────────

describe('before the first question of a chat the agent looks in Knowledge', () => {
  const chaptersOf = (n: number) => Array.from({ length: n }, (_, i) => ({ path: ['Handbook', `Chapter ${i + 1}`], text: i === 8 ? 'An invoice above 5,000 euros is approved by two people.' : `The shelf ${i + 1} is dusted on Fridays.` }))
  const add = (projectId: string | null, name: string, chunks = chaptersOf(1)) => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks })
  const searched = (messageId: string, position: number, state = 'done') => w.t.admin`
    insert into spec_agent_chat_steps (org_id, message_id, position, kind, tool, state, started_seq, ended_seq, started_at, ended_at)
    values (${A}, ${messageId}, ${position}, 'search', 'search_knowledge', ${state}, ${position * 2}, ${position * 2 + 1}, now(), now())`
  async function begun(prepare?: (projectId: string) => Promise<unknown>) {
    const projectId = await aProject()
    await prepare?.(projectId)
    const chatId = await newChat(projectId)
    const messageId = await send(chatId, { text: 'Get started' })
    const agent = await agentOf(projectId, chatId, messageId)
    return { projectId, chatId, messageId, agent, ask: (question: object = APPROVES) => agent.call('ask_questions', { questions: [question] }) }
  }

  test('a long file that was read in part, and one that was not opened: three searches come before the card', async () => {
    let handbook = ''
    const { chatId, messageId, agent, ask } = await begun(async (projectId) => {
      handbook = await add(projectId, 'Handbook.md', chaptersOf(12))
      await add(projectId, 'Limits.xlsx')
    })
    const part = await agent.call('read_knowledge_file', { fileId: handbook, section: 'Chapter 1' })
    expect(part.isError).toBeFalsy()
    const refused = await ask()
    expect(refusal(refused)).toBe('invalid_input')
    for (const words of ['"Handbook.md" (you read 1 of its 12 chapters)', '1 file more that you did not open', 'at least 3 times, all at once', 'in the language of the files']) expect(textOf(refused)).toContain(words)
    // a search that failed is none
    for (const [at, state] of ['done', 'failed', 'done'].entries()) await searched(messageId, at + 1, state)
    expect(textOf(await ask())).toContain('at least once more')
    await searched(messageId, 4)
    expect((await ask()).isError).toBeFalsy()
    await end(messageId)
    // the next question comes at once: the person waits for it
    const card = (await chatOf(chatId)).messages.at(-1)!
    expect(card.questions).toHaveLength(1)
  })

  test('while the search does not work the card comes all the same, after some tries', async () => {
    const { messageId, ask } = await begun((id) => add(id, 'Handbook.md', chaptersOf(12)))
    for (let at = 1; at <= 5; at++) await searched(messageId, at, 'failed')
    expect(refusal(await ask())).toBe('invalid_input')
    await searched(messageId, 6, 'failed')
    expect((await ask()).isError).toBeFalsy()
    await end(messageId)
  })

  test('the second question of the chat needs no search, nor does one that is only about going on', async () => {
    const { projectId, chatId, messageId, ask } = await begun((id) => add(id, 'Handbook.md', chaptersOf(12)))
    const { topic: _, ...goingOn } = APPROVES
    expect((await ask(goingOn)).isError).toBeFalsy()
    await end(messageId)
    const next = await answer(chatId, { messageId, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }] })
    expect(next.status).toBe(202)
    expect((await (await agentOf(projectId, chatId, next.body.messageId)).call('ask_questions', { questions: [ARRIVE] })).isError).toBeFalsy()
    await end(next.body.messageId)
  })

  test('what was read whole, what the person may not open, what does not count any more and an empty file ask for no search', async () => {
    let brief = ''
    const { messageId, agent, ask } = await begun(async (projectId) => {
      brief = await add(projectId, 'Brief.md', chaptersOf(12))
      await readByOnly(w.t.admin, { orgId: A, projectId, fileId: await add(projectId, 'Salaries.md'), people: [P.other.userId] })
      const [old, away] = [await add(projectId, 'Old.md'), await add(projectId, 'Away.md')]
      await w.t.admin`update knowledge_files set superseded_by = ${brief}, superseded_at = now() where id = ${old}`
      await w.t.admin`update knowledge_files set withdrawn_at = now(), withdrawn_reason = 'no_longer_applies' where id = ${away}`
      await add(projectId, 'Empty.md', [])
    })
    expect(textOf(await ask())).toContain('1 file that you did not open')
    expect((await agent.call('read_knowledge_file', { fileId: brief })).isError).toBeFalsy()
    expect((await ask()).isError).toBeFalsy()
    await end(messageId)
  })
})

test('with Specs in full depth off a card is as before, and none of the new ways is taken', async () => {
  await setSwitch('specs.full_depth', false)
  const { projectId, chatId, cardId } = await asked([APPROVES, ARRIVE])
  expect((await chatOf(chatId)).messages.at(-1)!.questions).toEqual([
    { id: 'q1', kind: 'choice', text: APPROVES.question, options: [{ id: 'a', label: 'Two different people, always' }, { id: 'b', label: 'The manager of the person who ordered' }], recommended: 'a', other: false },
    { id: 'q2', kind: 'choice', text: ARRIVE.question, options: [{ id: 'a', label: 'By email' }, { id: 'b', label: 'On paper' }], recommended: null, other: false },
  ])
  for (const more of [{ enough: true }, { answers: [{ questionId: 'q1', as: 'decide' }] }, { answers: [{ questionId: 'q1', as: 'ask', personId: P.other.userId }] }, { answers: [{ questionId: 'q1', text: 'Both' }] }])
    expect(code(await answer(chatId, { messageId: cardId, ...more }))).toEqual([400, 'validation_failed'])
  let messageId = await send(chatId, { answers: { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
  for (let n = 0; n < QUESTIONS_IN_A_ROW + 1; n++) {
    await asks(projectId, chatId, messageId, [ARRIVE])
    messageId = await send(chatId, { answers: { messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
  }
})
