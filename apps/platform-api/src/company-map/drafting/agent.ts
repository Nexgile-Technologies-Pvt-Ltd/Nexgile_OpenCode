/**
 * DRF-1 (#2446): the agent of a draft, one step at a time: a question to the model, or what it asked for, done with the tools of its desk (`@nexgile/agent-ontology/drafting`).
 *
 * - **Rights.** Before each step it is read again whether its person may still do this, with every source of the run. A tool that reads a source goes the one way that every question goes.
 * - **Money.** Each question to the model is held and counted by itself, as in the chat without a workspace. Before it is asked, what it costs at most has to fit under what the run may cost.
 * - **Once.** An answer of the model is kept before anything of it is done, and each thing is done in one transaction with the note of what came of it. Whoever goes on after a stop begins with the
 *   first thing that has no such note.
 * - **Words.** What a rule for messages keeps from models is taken out of everything that goes to one. What the model says passes `sentenceOf` before a page may show it.
 */
import type { Message, Tool } from '@earendil-works/pi-ai'
import { type Deed, Desk } from '@nexgile/agent-ontology/drafting'
import { type OrgTx, throughOutage } from '@nexgile/db'
import { MAP_DRAFT_LIMITS as L } from '@nexgile/platform-client'
import { usageOf } from '../../cowork/code-questions/answer.ts'
import { apiKeyOf, chatConnection, holdMoney, recordTokens } from '../../modules/ai-settings/cowork.ts'
import { askOnce, ChatProblem, costOfChars, talkOf } from '../../modules/ai-settings/cowork-models.ts'
import { scriptedModel } from '../../modules/ai-settings/made-up-model.ts'
import { ownTexts } from '../../modules/message-rules/own-texts.ts'
import { openSources } from '../access.ts'
import { areasOf } from '../store.ts'
import { type AgentTalk, type DraftWork, NoDraft } from './run.ts'
import * as store from './store.ts'

/** What every question to a model here is counted under in the use of AI. */
export const DRAFT_SOURCE = 'company_map_draft'
/** Questions to the model in one run, and characters of everything that was said: more than that is no draft any more, but a loop. */
export const MOST_ROUNDS = L.rounds
const MOST_CHARS = 900_000
const MOST_TOKENS = 12_000
/** Answers in a row with which nothing can be done. */
const MOST_ODD = 3
/** So long it waits before it asks a model again that did not answer. */
const AGAIN_MS = [3_000, 15_000, 60_000]
const OUTAGE_MS = 60_000
/** Worth another try: too many at once, the service of the model is down, or the line broke. */
const PASSES: ReadonlySet<string> = new Set(['limited', 'provider', 'timeout', 'unavailable'])

interface Ready { selected: NonNullable<Awaited<ReturnType<typeof chatConnection>>>; apiKey: string }

/** What was said so far, kept message by message. */
class Talk implements AgentTalk {
  constructor(private readonly work: DraftWork, readonly messages: Message[], private readonly clean: (text: string) => Promise<string>) {}
  get chars(): number { return this.messages.reduce((sum, { content }) => sum + (typeof content === 'string' ? content.length : JSON.stringify(content).length), 0) }
  get isOpen(): boolean { return openCalls(this.messages).length > 0 }
  /** In a transaction that can be written a second time, when its answer got lost: then the message is there already, and this says so. */
  isThere(tx: OrgTx): Promise<boolean> { return store.isInTalk(tx, this.work.run.id, this.messages.length) }
  async keep(tx: OrgTx, messages: readonly Message[]): Promise<void> {
    for (const [at, message] of messages.entries()) await store.addTalk(tx, this.work.run.id, this.messages.length + at, message)
  }
  async tell(tx: OrgTx, text: string): Promise<() => void> {
    const message: Message = { role: 'user', content: await this.clean(text), timestamp: this.work.env.now() }
    await this.keep(tx, [message])
    return () => void this.messages.push(message)
  }
}

/** The steps of the agent of this run, for `DraftWork.go`. */
export async function agentFor(work: DraftWork): Promise<(work: DraftWork) => Promise<'again' | 'over'>> {
  const { env: { deps }, run, orgId, userId } = work
  const ready = await work.read('model', async (tx): Promise<Ready | null> => {
    const selected = await chatConnection(tx, run.about.modelId, { userId })
    return selected && { selected, apiKey: await apiKeyOf(deps, tx, selected.row) }
  })
  /** The agent is over, and the programs write the rest. Everything else ends the run or makes it wait. */
  const ends = async (error: unknown): Promise<'over'> => {
    if (!(error instanceof NoDraft) || !ENDS_THE_AGENT.has(error.why)) throw error
    work.agent.state = 'ended'
    await work.save('agent_ends', async (tx) => { await store.putWork(tx, run.id, 'agent', work.agent); await store.change(tx, run.id, { why: error.why }) })
    return 'over'
  }
  // no model is connected any more, or not this one
  if (!ready) return () => ends(new NoDraft('no_model'))
  const messages = (await work.read('talk', (tx) => store.worksOf<Message>(tx, run.id, store.TALK))).map(({ data }) => data)
  const rules = await throughOutage(() => ownTexts(deps, orgId, { userId }), { forMs: OUTAGE_MS })
  const clean = async (text: string): Promise<string> => {
    const [cleaned] = (rules ? await rules.clean([text], work.signal) : [text]) ?? []
    if (cleaned === undefined) throw new NoDraft('rules')
    return cleaned
  }
  const talk = new Talk(work, messages, clean)
  work.talk = talk
  const knownAreas = await work.read('areas', async (tx) => { const viewer = await work.rights(tx); return areasOf(tx, viewer, await openSources(tx, viewer)) })
  let desk: Desk | null = null
  return async () => {
    try {
      if (desk) desk.pool = work.pool
      desk ??= new Desk({
        pool: work.pool, language: run.about.language, areas: run.about.areas, knownAreas, model: ready.selected.model, asked: work.agent.asked, bringIn: (connection) => work.bringIn(connection), ...(work.env.tools && { more: work.env.tools }),
      })
      return await step(work, desk, talk, ready, { clean, putBack: async (text) => (rules ? rules.putBack(text) : text) })
    } catch (error) { return ends(error) }
  }
}
const ENDS_THE_AGENT: ReadonlySet<string> = new Set(['money', 'budget', 'model', 'no_model', 'rounds', 'rules'])

interface Words { clean(text: string): Promise<string>; putBack(text: string): Promise<string> }

async function step(work: DraftWork, desk: Desk, talk: Talk, ready: Ready, words: Words): Promise<'again' | 'over'> {
  const { agent } = work
  await work.read('rights', (tx) => work.rights(tx))
  // everything that was found is in the map already, and there is no tool that looks for more
  if (agent.rounds === 0 && !work.env.tools?.length && work.pool.free.length === 0 && work.pool.openThings.length === 0) { agent.state = 'finished'; return 'over' }
  if (talk.messages.length === 0) {
    (await work.save('told', (tx) => talk.tell(tx, `This was found. Draft the map.\n\n${desk.overview()}`)))()
  }
  const open = openCalls(talk.messages)
  if (open.length === 0) {
    if (agent.rounds >= MOST_ROUNDS || talk.chars > MOST_CHARS) throw new NoDraft('rounds')
    await ask(work, desk, talk, ready)
    return 'again'
  }
  for (const call of open) {
    // what came after the end is not done
    const deed: Deed = agent.state === 'finished' ? { do: 'tell', text: 'You have finished already.' } : await desk.call(call.name, JSON.parse(await words.putBack(JSON.stringify(call.arguments))) as Record<string, unknown>)
    await doIt(work, desk, talk, call, deed, words)
  }
  if (agent.state !== 'finished') return 'again'
  // somebody may have answered while it ended
  return (await work.hasAnswers()) ? 'again' : 'over'
}

type Call = Extract<Extract<Message, { role: 'assistant' }>['content'][number], { type: 'toolCall' }>
/** What the model asked for and nobody has done yet. */
function openCalls(messages: readonly Message[]): Call[] {
  const at = messages.findLastIndex(({ role }) => role === 'assistant')
  if (at === -1) return []
  const done = new Set(messages.slice(at + 1).flatMap((message) => (message.role === 'toolResult' ? [message.toolCallId] : [])))
  return (messages[at] as Extract<Message, { role: 'assistant' }>).content.filter((part): part is Call => part.type === 'toolCall' && !done.has(part.id))
}

/** One thing that the agent asked for: what it changes, and what the agent hears about it, together. */
async function doIt(work: DraftWork, desk: Desk, talk: Talk, call: Call, deed: Deed, words: Words): Promise<void> {
  const { run, agent, env } = work
  const at = new Date(env.now())
  const questionId = Bun.randomUUIDv7()
  const before = { ...agent }
  const told = (text: string, isError = false): Message => ({ role: 'toolResult', toolCallId: call.id, toolName: call.name, content: [{ type: 'text', text }], isError, timestamp: env.now() })
  const message = deed.do === 'write' ? null : told(await words.clean(deed.text), deed.do === 'tell' && deed.isError === true)
  let said = message
  await work.save(deed.do, async (tx) => {
    if (await talk.isThere(tx)) return
    Object.assign(agent, before)
    if (deed.do === 'write') {
      const outcome = await work.put(tx, deed.selection)
      agent.named += outcome.tables
      said = told(await words.clean(deed.tell(outcome)))
    } else if (deed.do === 'ask') {
      const { text, because, source, options } = deed.question
      agent.asked += 1
      await store.putQuestion(tx, run.id, { id: questionId, asks: 'agent', question: { text, because, options: options.map((option, index) => ({ id: String(index + 1), text: option })), ...(source !== null && { source }), call: call.id }, at })
    } else if (deed.do === 'finish') agent.state = 'finished'
    if (deed.do !== 'tell') {
      work.count()
      work.step('named', { isDone: agent.state === 'finished', tables: agent.named, of: agent.named + (agent.state === 'finished' ? 0 : desk.pool.free.length) })
      await store.putWork(tx, run.id, 'decisions', work.decisions)
      await store.putWork(tx, run.id, 'agent', agent)
    }
    await talk.keep(tx, [said!])
  })
  talk.messages.push(said!)
  desk.pool = work.pool
}

/** One question to the model. What it answers is kept, and done in the next step. */
async function ask(work: DraftWork, desk: Desk, talk: Talk, { selected, apiKey }: Ready): Promise<void> {
  const { env: { deps }, env, run, orgId, userId, agent, signal } = work
  const { asked: model, model: name, priced } = selected
  const instructions = desk.instructions()
  const tools = desk.tools.map(({ name: tool, description, parameters }) => ({ name: tool, description, parameters })) as unknown as Tool[]
  const chars = instructions.length + talk.chars + JSON.stringify(tools).length
  const cost = costOfChars(model, chars)
  const spent = await work.read('spent', async (tx) => (await store.runById(tx, run.id))!.usd)
  if (priced && spent !== null && spent + cost.most > run.mostUsd) throw new NoDraft('money')
  const scripted = scriptedModel(deps.config.directModelFakeUrl, model)
  let answer: Awaited<ReturnType<typeof askOnce>> | null = null
  for (const wait of [0, ...(env.againMs ?? AGAIN_MS)]) {
    if (wait > 0) await pause(wait, signal)
    const purse = await throughOutage(() => holdMoney(deps, { orgId, userId }, { ...cost, priced }, signal), { forMs: OUTAGE_MS })
    signal.throwIfAborted()
    if (purse === 'busy' || 'end' in purse) throw new NoDraft('budget')
    // a question that is asked again after a stop costs again, so it counts by itself
    const turnId = `${run.id}:${Bun.randomUUIDv7()}`
    const count = (usage: Parameters<typeof recordTokens>[2]) => recordTokens(deps, { orgId, userId, model: name, priced, turnId, purseId: purse.purseId, source: DRAFT_SOURCE }, usage)
    try {
      answer = await askOnce(scripted?.asked ?? model, talkOf(instructions, talk.messages, tools), chars, { apiKey, signal, maxTokens: MOST_TOKENS, onText: () => undefined, ...(scripted && { fetch: scripted.fetch }) })
      await count(answer.usage)
      break
    } catch (error) {
      signal.throwIfAborted()
      const problem = error instanceof ChatProblem ? error : null
      const usage = usageOf(problem)
      await count(usage)
      if (usage) await work.save('failed_question', () => Promise.resolve(), countedOf(usage, priced))
      if (problem && !PASSES.has(problem.code) && !(problem.status !== null && (problem.status === 429 || problem.status >= 500))) break
    }
  }
  if (!answer) throw new NoDraft('model')
  const { said, cut, usage } = answer
  const calls = said.content.filter((part) => part.type === 'toolCall')
  // half a call says something else than the whole one, so nothing of it is done
  const odd = cut ? 'Your answer was too long and was cut, so nothing of it was done. Do less in one step.' : calls.length === 0 ? 'Nobody reads what you write here. Go on with the tools, or call finish when nothing is left.' : null
  const before = { ...agent }
  const news: Message[] = [...(cut ? [] : [said]), ...(odd === null ? [] : [{ role: 'user' as const, content: odd, timestamp: env.now() }])]
  let isNew = true
  await work.save('said', async (tx) => {
    isNew = !(await talk.isThere(tx))
    if (!isNew) return
    Object.assign(agent, before, { rounds: before.rounds + 1, odd: odd === null ? 0 : before.odd + 1 })
    await talk.keep(tx, news)
    await store.putWork(tx, run.id, 'agent', agent)
  }, () => (isNew ? countedOf(usage, priced) : {}))
  talk.messages.push(...news)
  if (agent.odd >= MOST_ODD) throw new NoDraft('model')
}
const countedOf = (usage: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: { total: number } } | null, priced: boolean): Partial<store.Counted> => ({
  model: 1, in: (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0), out: usage?.output ?? 0, usd: priced ? (usage?.cost.total ?? 0) : null,
})

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((done) => { const timer = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(timer); done() }, { once: true }) })
  signal.throwIfAborted()
}
