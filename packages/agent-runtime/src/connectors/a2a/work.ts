/** One call of the gateway to an agent of another platform: what it says there, how it takes up a task again, and what it makes of the end. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { KeyPlaceSchema, SkillReadCallSchema } from '@nexgile/agent-spec/schema'
import { type AskedBack, ASKS_BACK, AT_WORK, type Exchange, type Json, type JsonObject, TOO_MANY_CALLS, type ToolCall, type ToolOutcome } from '../../contracts/index.ts'
import { type Talk as KeptTalk, type TalkAddress, waitOf } from '../../store/index.ts'
import { inWords } from '../deadline.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { type OpenSystem, saidBy } from '../http/index.ts'
import { isObject } from '../mcp/wire.ts'
import { numbersFor } from '../numbers.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { dataIn, inWholeTexts, outputOf, partsOf, type Said, speaksOfApproval, textIn, wantsSecret, withHidden } from './answer.ts'
import type { TalkBook } from './book.ts'
import { addressOf, type SeenCard } from './cards.ts'
import { checkedAddress, Line, NOT_SUPPORTED, TASK_GONE } from './line.ts'
import { type CallBack, isOver, isStillAtWork, type Sent, type Task } from './protocol.ts'
import { type A2aSettings, USUAL_DAYS, USUAL_SECONDS } from './settings.ts'

/** No text of this work has ever left. */
export const NO_TALK = 'no_talk'

const WriteOperationSchema = z.strictObject({ ...SkillReadCallSchema.shape, key_sent_as: KeyPlaceSchema.optional() })
export type Operation = z.infer<typeof WriteOperationSchema>
export function operationOf(operation: JsonObject): Operation {
  const result = WriteOperationSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no question to another agent: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

/** So often an agent may ask something back about one task. */
export const MOST_TURNS = 10
/** So long before the end of a call the run lets go of the line, so that what is known can still be kept. */
const SPARE_MS = 3_000
const POLL = { first: 250, most: 4_000 }
/** When to look for the first time after the run has let go of the line. */
const LOOK_IN_MS = 5_000

export const digestOfToken = (token: string): string => new Bun.CryptoHasher('sha256').update(token).digest('hex')

/** What a read waits for, by its request. */
export const workOf = ({ from, attemptId }: Pick<ToolCall, 'from' | 'attemptId'>): string => attemptId ?? JSON.stringify([from!.runId, from!.requestKey, from!.retries ?? 0])

export interface WorkParts {
  system: OpenSystem<A2aSettings>
  call: ToolCall
  operation: Operation
  kind: 'read' | 'write'
  talks: TalkBook
  /** Where the other agent tells that a task has gone on. Null: nobody can reach this program from outside. */
  callBackAt?(areaId: string, talkId: string): string | null
  approved(isFresh: boolean): Promise<SeenCard>
  now(): Date
}

/** One call of the gateway: what it says, whom it waits for, and what it makes of the end. */
export class Work {
  private readonly line = { until: 0 }
  /** Whether the talk is kept, so that the same work finds it again. A look beside the work has this one call. */
  private readonly isKept: boolean

  constructor(private readonly parts: WorkParts) {
    const { call, kind, system } = parts
    this.isKept = kind === 'write' || (call.mayWait === true && call.from !== undefined)
    this.line.until = performance.now() + Math.min((system.settings.seconds ?? USUAL_SECONDS) * 1_000, Math.max(call.timeoutMs - SPARE_MS, call.timeoutMs / 2))
  }

  async done(isLook: boolean): Promise<ToolOutcome> {
    const { call, talks, kind } = this.parts
    const known = this.isKept ? await talks.ofWork(call.areaId, workOf(call)) : null
    const answered = call.isAskedAnew ? undefined : call.answers?.at(-1)
    if (known && !(known.state === 'asks' && answered?.state === waitOf(known))) return this.goOn(known)
    if (isLook) return { kind: 'not_sent', code: NO_TALK, message: 'No text of this work has left.' }
    const sent = this.sentWith()
    const seen = await this.parts.approved(kind === 'write')
    const address = addressOf(seen.card, this.parts.system.settings, this.parts.system.name)
    if (answered) return this.answer(answered, seen)
    return this.begin(sent, seen, address)
  }

  /** The text and the data of the package with the values of this call. */
  private sentWith(): Exchange['sent'] {
    const { call, operation, kind } = this.parts
    const bad = (message: string) => new CallFailure(kind === 'read' ? 'refused' : 'not_sent', 'bad_input', message)
    const filled = (what: string, value: Json): Json => {
      const result = fillFromInput(value, call.input, { person: call.person })
      if (result.ok) return result.value
      throw bad(`${what} cannot be made from this input: ${result.path.length > 0 ? `"${result.path.join('.')}": ` : ''}${result.message}`)
    }
    const text = operation.message === undefined ? null : String(filled('The text for the other agent', operation.message))
    if (text !== null && text.trim() === '' && operation.data === undefined) throw bad('The text for the other agent is empty with this input.')
    const data = operation.data === undefined ? null : (filled('What the other agent gets', operation.data) as JsonObject)
    const { key_sent_as: place } = operation
    if (call.key === null || typeof place !== 'object') return { text, data }
    if (!('field' in place)) throw bad('Another agent gets a key only in a field of "data".')
    return { text, data: { ...data, [place.field]: call.key } }
  }

  private async begin(sent: Exchange['sent'], { card }: SeenCard, address: TalkAddress): Promise<ToolOutcome> {
    const { call, operation, talks, system: { settings }, kind } = this.parts
    await this.mayTell()
    const id = randomUUID()
    const back = this.callBack(id, card.canCallBack)
    const talk: KeptTalk = {
      id, connection: call.connection, skill: operation.skill, agent: card.name, runId: call.from?.runId ?? '', work: this.isKept ? workOf(call) : '', state: 'sending', turn: 1, messageId: randomUUID(), taskId: null, contextId: null, question: null, isGivenUp: false, address,
      endsAt: new Date(this.parts.now().getTime() + (settings.days ?? USUAL_DAYS) * 86_400_000),
    }
    if (this.isKept) {
      const begun = await talks.begin(call.areaId, { ...talk, callBackDigest: back && digestOfToken(back.token), isWrite: kind === 'write' })
      // another copy of this program was faster with the same work
      if (!begun.isNew) return this.goOn(begun.talk)
    }
    return this.tell(talk, sent, card.canStream, back)
  }

  /** What a person or an agent of ours says to a question of the other one. */
  private async answer({ state, responses }: AskedAnswer, { card }: SeenCard): Promise<ToolOutcome> {
    const { call, talks } = this.parts
    const wait = state ?? ''
    const said = responses[ANSWER]
    const text = said?.action === 'accept' && isObject(said.content) && typeof said.content[ANSWER] === 'string' ? said.content[ANSWER] : null
    const talk = await talks.answer(call.areaId, wait, { runId: call.from?.runId ?? '', work: workOf(call), messageId: randomUUID() })
    if (talk === null) throw new CallFailure('refused', 'no_question', 'No question of another agent with this number is open in this run. Nothing was sent.')
    if (text === null || text.trim() === '') {
      await this.giveUp(talk)
      return this.with(talk, null, { kind: 'refused', code: ASKS_BACK, message: `${this.parts.system.name} asked something before it did this, and nobody wanted to answer. The task was given up.` })
    }
    await this.mayTell().catch(async (error: unknown) => {
      await talks.became(call.areaId, talk, { state: 'asks', taskId: talk.taskId, contextId: talk.contextId })
      throw error
    })
    // it is the same task, so it stays at the address that has taken it
    return this.tell(talk, { text, data: null }, card.canStream, null)
  }

  private callBack(talkId: string, canCallBack: boolean): CallBack | null {
    const { callBackAt, call, system: { settings } } = this.parts
    if (!this.isKept || !canCallBack || settings.call_back !== true) return null
    const url = callBackAt?.(call.areaId, talkId) ?? null
    return url === null ? null : { url, token: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '') }
  }

  private async mayTell(): Promise<void> {
    const { call, talks, system } = this.parts
    const { a_minute: most } = system.settings
    if (most === undefined) return
    const waitMs = await talks.mayTell(call.areaId, call.connection, most)
    if (waitMs !== null) throw new CallFailure('refused', TOO_MANY_CALLS, `${system.name} gets at most ${most} ${most === 1 ? 'text' : 'texts'} a minute by the settings of its connection. The next one can leave in ${inWords(waitMs)}.`, true, waitMs)
  }

  private async tell(talk: KeptTalk, sent: Exchange['sent'], canStream: boolean, back: CallBack | null): Promise<ToolOutcome> {
    const { call, talks, system } = this.parts
    const line = new Line(system, checkedAddress(talk.address, system))
    const message: Sent = { id: talk.messageId, ...sent, taskId: talk.taskId, contextId: talk.contextId }
    const enough = new AbortController()
    const timer = setTimeout(() => enough.abort(), Math.max(0, this.line.until - performance.now()))
    try {
      if (!canStream) return await this.followed(talk, sent, line, await line.tell(message, back))
      const heard = await line.tellAndListen(message, back, { enough: enough.signal, goesOn: (task) => isStillAtWork(task, talk), onTask: (task) => this.isKept ? talks.became(call.areaId, talk, { state: 'at_work', taskId: task.id, contextId: task.contextId, lookInMs: call.timeoutMs + LOOK_IN_MS }) : Promise.resolve() })
      if (heard === null) throw new CallFailure('not_known', 'connection_lost', `The line to ${system.name} ended before it said anything.`, true)
      return await this.followed(talk, sent, line, heard.said, heard.isWhole)
    } catch (error) {
      // it did nothing with a text on an open line: its card is newer than ours, and says that it has none
      if (canStream && error instanceof CallFailure && error.code === NOT_SUPPORTED) return await this.tell(talk, sent, false, back)
      return await this.afterFailure(talk, sent, line, error)
    } finally {
      clearTimeout(timer)
    }
  }

  /** What is left of a text whose answer did not come. */
  private async afterFailure(talk: KeptTalk, sent: Exchange['sent'], line: Line, error: unknown): Promise<ToolOutcome> {
    const { call, talks, system } = this.parts
    if (!(error instanceof CallFailure)) throw error
    if (error.kind === 'refused' || error.kind === 'not_sent') {
      // the same question can be answered once more, and a first text can leave again
      if (this.isKept) await (talk.turn > 1 && error.code !== TASK_GONE ? talks.became(call.areaId, talk, { state: 'asks', taskId: talk.taskId, contextId: talk.contextId }) : talks.forget(call.areaId, talk.id))
      throw error
    }
    if (error.kind === 'unusable') {
      if (this.isKept) await talks.became(call.areaId, talk, { state: 'over', taskId: talk.taskId, contextId: talk.contextId })
      return this.with(talk, sent, outcomeOf(error, this.parts.kind))
    }
    if (performance.now() >= this.line.until || system.signal.aborted) throw error
    const found = await this.found(talk, line).catch(() => undefined)
    if (found) return this.followed(talk, sent, line, { task: found })
    throw error
  }

  /** The task of a text that may have arrived. Null: it has not. Undefined: nobody can tell. */
  private async found(talk: KeptTalk, line: Line): Promise<Task | null | undefined> {
    if (talk.taskId === null) return line.taskOfMessage(talk.messageId)
    const task = await line.task(talk.taskId)
    if (task.history.some(({ id }) => id === talk.messageId) || task.state !== 'input_required') return task
    return task.history.length > 0 ? null : undefined
  }

  /** The same work a second time, after a wait or a restart. */
  private async goOn(talk: KeptTalk): Promise<ToolOutcome> {
    const { talks, call, kind, system } = this.parts
    const sent = this.sentAgain(talk)
    const line = new Line(system, checkedAddress(talk.address, system))
    if (talk.state === 'at_work') return this.waits(talk, sent)
    if (talk.isGivenUp && talk.state === 'over') {
      const days = system.settings.days ?? USUAL_DAYS
      return this.with(talk, sent, { kind: kind === 'read' ? 'refused' : 'not_known', code: 'took_too_long', message: `${system.name} was not done after ${days} ${days === 1 ? 'day' : 'days'}, the longest time that the connection waits. The task was given up.` })
    }
    if (talk.state === 'sending') {
      const found = await this.found(talk, line)
      if (found) return this.followed(talk, sent, line, { task: found })
      if (found === null && talk.turn > 1) {
        // our answer is provably not there, and the task waits for it
        const answered = call.answers?.at(-1)
        if (answered) return this.tell(talk, { text: textOfAnswer(answered.responses), data: null }, false, null)
      }
      if (kind === 'write') {
        // whether a text that nobody finds has arrived is not for us to guess: the check of the package looks for the work itself
        return found === null ? { kind: 'not_sent', code: NO_TALK, message: `${system.name} does not know the text of this work.` } : { kind: 'not_known', code: 'no_answer', message: `Whether ${system.name} has got the text is not known, because its answer was lost.` }
      }
      // a read that nobody has heard may be asked anew
      await talks.forget(call.areaId, talk.id)
      return this.done(false)
    }
    if (talk.taskId === null) {
      // it answered without a task, and this answer is lost
      if (kind === 'write') return { kind: 'not_known', code: 'no_answer', message: `The answer of ${system.name} was lost, and it keeps none.` }
      await talks.forget(call.areaId, talk.id)
      return this.done(false)
    }
    try {
      return await this.followed(talk, sent, line, { task: await line.task(talk.taskId) }, true)
    } catch (error) {
      if (!(error instanceof CallFailure) || error.code !== TASK_GONE) throw error
      return this.with(talk, sent, { kind: 'not_known', code: 'answer_gone', message: `${system.name} does not know this task any more, so its answer is lost.` })
    }
  }

  private sentAgain(talk: KeptTalk): Exchange['sent'] {
    const answered = this.parts.call.answers?.at(-1)
    return talk.turn > 1 && answered ? { text: textOfAnswer(answered.responses), data: null } : this.sentWith()
  }

  /** From the first word to the end, or until the call has no time left. */
  private async followed(talk: KeptTalk, sent: Exchange['sent'], line: Line, first: Said, isWhole = false): Promise<ToolOutcome> {
    const { system, call, talks } = this.parts
    if ('message' in first) {
      if (this.isKept) await talks.became(call.areaId, talk, { state: 'over', taskId: null, contextId: first.message.contextId })
      return this.finished(talk, sent, line, this.heard(first), 'completed')
    }
    let { task } = first
    const known: KeptTalk = { ...talk, taskId: task.id, contextId: task.contextId }
    let isSure = isWhole || !isStillAtWork(task, talk)
    for (let pause = POLL.first; ; pause = Math.min(pause * 2, POLL.most)) {
      if (!isStillAtWork(task, talk) && isSure) break
      if (performance.now() + pause >= this.line.until) return this.waits(known, sent)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, isSure ? pause : 0)
        system.signal.addEventListener('abort', () => { clearTimeout(timer); reject(system.signal.reason as Error) }, { once: true })
      })
      task = await line.task(task.id)
      isSure = true
    }
    if (isOver(task.state)) {
      if (this.isKept) await talks.became(call.areaId, known, { state: 'over', taskId: task.id, contextId: task.contextId })
      return this.ended(known, sent, line, task)
    }
    return this.asked(known, sent, task)
  }

  private async waits(talk: KeptTalk, sent: Exchange['sent']): Promise<ToolOutcome> {
    const { system, call, talks } = this.parts
    if (!this.isKept) {
      await this.giveUp(talk)
      return this.with(talk, sent, { kind: 'not_known', code: 'timeout', message: `${system.name} was not done in time, and nothing here can wait for it. The task was given up.` })
    }
    if (talk.state !== 'at_work') await talks.became(call.areaId, talk, { state: 'at_work', taskId: talk.taskId, contextId: talk.contextId, lookInMs: LOOK_IN_MS })
    return this.with(talk, sent, { kind: 'not_known', code: AT_WORK, message: `${system.name} works on it. The run goes on when it is done.`, waitsFor: waitOf(talk), waitsUntil: talk.endsAt.toISOString() })
  }

  /** Its texts as wholes, with the values that were not told to it. */
  private heard<S extends Said>(said: S): S {
    return withHidden(inWholeTexts(said), this.parts.call.hidden ?? []) as S
  }

  private async ended(talk: KeptTalk, sent: Exchange['sent'], line: Line, raw: Task): Promise<ToolOutcome> {
    const { task } = this.heard({ task: raw })
    const { system: { name }, kind } = this.parts
    if (task.state === 'completed') return this.finished(talk, sent, line, { task }, task.state)
    const words = saidBy({ message: textIn(task.said?.parts ?? []) }, [])
    const said = saidIn({ task })
    if (task.state === 'rejected') return this.with(talk, sent, { kind: 'refused', code: 'agent_refused', message: `${name} did not take the task.${words}` }, said)
    const [code, what] = task.state === 'failed' ? ['agent_failed', 'could not finish the task'] : ['canceled_there', 'has given up the task']
    // it may have done half of it
    return this.with(talk, sent, { kind: kind === 'read' ? 'refused' : 'not_known', code, message: `${name} ${what}.${words}` }, said)
  }

  /** It wants something first: an answer, or that somebody signs in. */
  private async asked(talk: KeptTalk, sent: Exchange['sent'], raw: Task): Promise<ToolOutcome> {
    const { task } = this.heard({ task: raw })
    const { system: { name }, call, operation, talks } = this.parts
    const parts = partsOf({ task: { ...task, artifacts: [] } })
    const text = [textIn(parts), ...dataIn(parts).map((one) => JSON.stringify(one))].filter((one) => one !== '').join('\n')
    const words = saidBy({ message: text }, [])
    const said = saidIn({ task })
    const no = async (code: string, message: string) => {
      await this.giveUp(talk)
      return this.with(talk, sent, { kind: 'refused', code, message }, said)
    }
    if (task.state === 'auth_required') return no('wants_sign_in', `${name} wants that somebody signs in for this task. Nobody here gives it more than the sign-in of the connection, so the task was given up.${words}`)
    if (wantsSecret(text)) return no('wants_secret', `${name} asks for a password, a key or another secret. Nobody here is asked for that, so the task was given up.${words}`)
    if (!this.isKept || operation.asks_back === 'nobody') return no(ASKS_BACK, `${name} asks something back before it goes on, and here nobody answers it. The task was given up.${words}`)
    if (talk.turn >= MOST_TURNS) return no(ASKS_BACK, `${name} has asked ${MOST_TURNS} times something back, and did not do the work. The task was given up.${words}`)
    await talks.became(call.areaId, talk, { state: 'asks', taskId: task.id, contextId: task.contextId, question: task.mark })
    return this.with(talk, sent, { kind: 'refused', code: ASKS_BACK, message: `${name} asks something back before it goes on.${words}`, asks: askedWith(text, waitOf(talk)) }, said)
  }

  private async finished(talk: KeptTalk, sent: Exchange['sent'], line: Line, said: Said, state: string): Promise<ToolOutcome> {
    const { call, system: { name }, kind } = this.parts
    const schema = outputSchemaOf(call.outputSchema)
    const about = saidIn(said, state)
    try {
      const { output: made, files, notes } = await outputOf(partsOf(said), line.file)
      const { value, notes: aboutNumbers } = numbersFor(schema, made)
      const output = kind === 'write' && schema === null ? null : fitted(schema, value, name, aboutNumbers)
      return this.with(talk, sent, { kind: 'done', output, at: this.parts.now().toISOString(), version: null, more: false, notes: [...notes, ...aboutNumbers], ...(files.length > 0 && { files }) }, { ...about, data: schema === null ? about.data : namedData(output) })
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error
      return this.with(talk, sent, outcomeOf(error, kind), { ...about, data: [] })
    }
  }

  private async giveUp(talk: KeptTalk): Promise<void> {
    const { call, talks, system } = this.parts
    if (this.isKept) await talks.became(call.areaId, talk, { state: 'over', taskId: talk.taskId, contextId: talk.contextId })
    if (talk.taskId !== null) await new Line(system, talk.address).cancel(talk.taskId).catch(() => {})
  }

  private with(talk: KeptTalk, sent: Exchange['sent'] | null, outcome: ToolOutcome, said: Exchange['said'] = null): ToolOutcome {
    const { id, turn, agent, address, skill, taskId } = talk
    const message = 'message' in outcome ? { message: outcome.message.charAt(0).toUpperCase() + outcome.message.slice(1) } : {}
    return { ...outcome, ...message, exchange: { talk: id, turn, agent, host: new URL(address.url).host, skill, task: taskId, sent: sent ?? { text: null, data: null }, said } }
  }
}

/** The name of the one field in which a question of another agent is answered. */
export const ANSWER = 'answer'
type AskedAnswer = NonNullable<ToolCall['answers']>[number]
export const textOfAnswer = (responses: AskedAnswer['responses']): string => {
  const said = responses[ANSWER]
  return isObject(said?.content) && typeof said.content[ANSWER] === 'string' ? said.content[ANSWER] : ''
}

/** The question in the form of the ones that other systems ask, so that a person gets the same page. */
function askedWith(question: string, state: string): AskedBack {
  const message = question === '' ? 'The other agent asks something back, without a word about what.' : question
  const request: JsonObject = { method: 'elicitation/create', params: { mode: 'form', message, requestedSchema: { type: 'object', properties: { [ANSWER]: { type: 'string', title: 'Answer', minLength: 1 } }, required: [ANSWER] } } }
  return { requests: { [ANSWER]: request }, digests: { [ANSWER]: digestOfToken(message) }, state }
}

/** As everywhere, what the package does not name is not kept: the other agent may give away more than anybody here asked for. */
function namedData(output: Json): Json[] {
  if (!isObject(output)) return []
  const { text: _text, files: _files, ...data } = output
  return Object.keys(data).length === 0 ? [] : [data]
}

function saidIn(said: Said, state: string = 'task' in said ? said.task.state : 'completed'): NonNullable<Exchange['said']> {
  const parts = partsOf(said)
  const [text, data] = [textIn(parts), dataIn(parts)]
  const all = [text, ...data.map((one) => JSON.stringify(one))].join('\n')
  const marks = [...(wantsSecret(all) ? ['wants_secret' as const] : []), ...(speaksOfApproval(all) ? ['speaks_of_approval' as const] : [])]
  return { state, text: text || null, data, ...(marks.length > 0 && { marks }), files: parts.flatMap(({ raw, url, name }) => (raw === undefined && url === undefined ? [] : [name ?? 'file'])) }
}
