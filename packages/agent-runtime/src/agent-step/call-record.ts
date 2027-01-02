/** What a step writes down about its calls of a model: what they used, and what the rules of the area found in what went there. */
import { type Actor, type ContentAbout, type ContentChecks, type ContentRequest, type DurableContext, type ModelAnswer, type ModelRequest, RunCanceled, type RunEvent, type RunRecord, type RunScope } from '../contracts/index.ts'
import { type ContentNote, keptNote, saysSomething } from '../content-checks/note.ts'
import { thoughtOf } from '../models/messages.ts'
import type { CallsAtWork, NamedEvent } from './calls-at-work.ts'
import { checkAnswer } from './content-step.ts'
import type { Reported } from './model-step.ts'
import { RECORD_OPTIONS } from './steps.ts'

export interface CallRecordOf {
  ctx: DurableContext
  record: Pick<RunRecord, 'append'>
  scope: RunScope
  /** The key of the step that asks. */
  step: string
  actor: Actor
  /** With what the rules of the area look at the thoughts of a model before they are kept, as at an answer that a person reads. For whoever calls one. */
  thoughts?: { content: ContentChecks; about: ContentAbout } & Pick<ContentRequest, 'modelLabels'>
  /** Keeps each call while it is on its way. Left out: a run that is canceled in the middle of a call says nothing about it. */
  atWork?: CallsAtWork
}

type AskedFor = Pick<ModelRequest, 'role' | 'level'>

/** So many lists are named in one event. The numbers count all of them. */
const MOST_LISTS = 100
/** So much is kept of what a model has thought in one call. */
const MOST_THOUGHT = 100_000

export class CallRecord {
  /** The last thing that was written about the content. Each call sends all messages, so each one finds the same again. */
  private noted = ''
  /** What was written down about each file that a model has seen, by the number of the file. */
  private readonly notedShown = new Map<string, string>()
  /** The lists that the model had in its last call: every call sends all of them again. */
  private notedLists: string[] = []

  constructor(private readonly of: CallRecordOf) {}

  /** Just before a model is asked. `unknown`: what the record says when nobody can tell what came of it. False: the run is over, and the call may not go out. */
  async begins(callKey: string, request: AskedFor, unknown: ModelAnswer): Promise<boolean> {
    const { atWork, scope, actor } = this.of
    if (!atWork) return true
    const { key: eventKey, event: most } = named(`${callKey}/event`, this.linesOf(request, unknown)).at(-1)!
    return atWork.begins(scope, { key: callKey, eventKey, actor, most })
  }

  /** The run was canceled in the middle of the call, or before the step that tells it. Or nothing was sent at all. True: the end of the run writes it down. */
  async breaksOff(callKey: string, request: AskedFor, answer: ModelAnswer): Promise<boolean> {
    return this.keepLines(callKey, wasSent(answer) ? named(`${callKey}/event`, this.linesOf(request, answer)) : [])
  }

  private async keepLines(callKey: string, events: readonly NamedEvent[]): Promise<boolean> {
    const { atWork, scope } = this.of
    try {
      return (await atWork?.tells(scope, callKey, events.filter(({ event }) => event.type === 'model.called'))) ?? false
    } catch {
      // then the end of the run counts the most that the call can have cost
      return true
    }
  }

  /** `answer` null: no model was called. */
  async call(callKey: string, request: AskedFor, answer: ModelAnswer | null, note: ContentNote, { shown = [], lists, over }: Reported = {}): Promise<void> {
    const { step } = this.of
    const { role } = request
    const events: RunEvent[] = []
    // each call of the model that judges has a cost of its own
    const { judging, ...said } = keptNote(note)
    const noted = JSON.stringify([said, (judging?.calls ?? 0) > 0 ? judging : null])
    if (saysSomething(note) && noted !== this.noted) {
      this.noted = noted
      const place = 'to_model'
      events.push({ type: 'content.checked', v: 2, step, requestKey: null, place, ...keptNote(note) })
    }
    for (const one of shown) {
      if (this.notedShown.get(one.file) === JSON.stringify(one)) continue
      this.notedShown.set(one.file, JSON.stringify(one))
      events.push({ type: 'file.shown', v: 1, step, ...one })
    }
    const sent = lists && this.listsOf(lists)
    if (sent) events.push(sent)
    if (answer) events.push(...this.linesOf(request, answer))
    if (events.length > 0) {
      try {
        await this.write(`${callKey}/event`, events, over)
      } catch (error) {
        // it was canceled before this step began, or in its middle: what was written keeps its name
        if (answer && RunCanceled.is(error)) await this.keepLines(callKey, named(`${callKey}/event`, events))
        throw error
      }
    }
    if (answer?.keepsThinking && answer.kind === 'answer' && this.of.thoughts) await this.keepThought(callKey, role, answer, this.of.thoughts)
  }

  /** Names each list once. Null: the call has the same lists as the last one, and none of them was sent in the short form. */
  private listsOf({ all, savedUsd }: NonNullable<Reported['lists']>): RunEvent | null {
    const [before, now] = [[...this.notedLists], all.map((one) => JSON.stringify(one))]
    const fresh = all.filter((_, index) => {
      const at = before.indexOf(now[index]!)
      if (at >= 0) before.splice(at, 1)
      return at < 0
    })
    this.notedLists = now
    const [tokens, asJson] = [all.reduce((sum, one) => sum + one.tokens, 0), all.reduce((sum, one) => sum + one.asJson, 0)]
    if (fresh.length === 0 && tokens === asJson) return null
    const [lists, names] = [fresh.slice(0, MOST_LISTS).map(({ names: _, ...list }) => list), new Set(fresh.flatMap((one) => one.names))]
    return { type: 'lists.sent', v: 1, step: this.of.step, lists, of: all.length, tokens, asJson, savedUsd: tokens < asJson ? savedUsd : '0', order: [...names].slice(0, 1_000) }
  }

  /** A call as it stands in the record. The last line is the one of the model that has answered, or was asked last. */
  private linesOf({ role, level }: AskedFor, answer: ModelAnswer): RunEvent[] {
    const failure = answer.kind === 'failed' ? answer.code : null
    const { model, usage, costUsd, left, passedOver, normalUsd, measured } = answer
    const of = { type: 'model.called', step: this.of.step, role } as const
    const lines: RunEvent[] = []
    // a model that was left after it began to work has a line and a cost of its own
    if (left) {
      const own = { ...of, model: left.model, usage: left.usage, costUsd: left.costUsd, failure: left.failure }
      lines.push(left.measured ? { ...own, v: 5, measured: left.measured } : { ...own, v: 1 })
    }
    const said = { ...of, model, usage, costUsd: left ? left.restUsd : costUsd, failure }
    // whoever counts looks for a level: it stands there only for a call that has one
    if (measured) lines.push({ ...said, v: 5, measured, ...(passedOver && { passedOver }), ...(level !== undefined && { level, normalUsd: normalUsd ?? null }) })
    else lines.push(level !== undefined ? { ...said, v: 3, level, normalUsd: normalUsd ?? null } : passedOver ? { ...said, v: 2, passedOver } : { ...said, v: 1 })
    return lines
  }

  /** What the model has thought is a text of the case: the rules of the area look at it, and it goes when the case goes. */
  private async keepThought(callKey: string, role: string, { message }: Extract<ModelAnswer, { kind: 'answer' }>, { content, ...about }: NonNullable<CallRecordOf['thoughts']>): Promise<void> {
    const thought = thoughtOf(message)
    if (thought === '') return
    const { ctx, record, scope, step, actor } = this.of
    const kept = thought.slice(0, MOST_THOUGHT).replace(/[\uD800-\uDBFF]$/, '')
    const { output, why } = await checkAnswer({ ctx, content, record }, { scope, name: `${callKey}/thought`, actor, output: kept, isForPerson: true, ...about })
    await this.write(`${callKey}/thought/event`, [{ type: 'model.thought', v: 1, step, role, text: why === null && typeof output === 'string' ? output : null, isCut: kept.length < thought.length }])
  }

  /** In a durable step of its own. */
  async write(key: string, events: readonly RunEvent[], over?: Reported['over']): Promise<void> {
    const { ctx, record, scope, actor } = this.of
    await ctx.step(
      key,
      async (_attempt, signal) => {
        for (const { key: eventKey, event } of named(key, events)) {
          // nothing comes behind the end of a run
          signal.throwIfAborted()
          await record.append({ scope, eventKey, actor, event })
        }
        over?.()
        return null
      },
      RECORD_OPTIONS,
    )
  }
}

/** A call that was broken off before anything went out is none. */
export const wasSent = (answer: ModelAnswer): boolean => answer.kind === 'answer' || answer.code !== 'canceled' || answer.usage !== null || answer.tries.length > 0 || answer.left !== undefined

/** The last one of a kind has the name that it always had. */
const named = (key: string, events: readonly RunEvent[]): NamedEvent[] =>
  events.map((event, index) => ({ key: `${key}/${event.type}${events.slice(index + 1).some(({ type }) => type === event.type) ? `/${index}` : ''}`, event }))
