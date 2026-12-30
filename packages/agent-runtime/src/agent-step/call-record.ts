/** What a step writes down about its calls of a model: what they used, and what the rules of the area found in what went there. */
import type { Actor, ContentAbout, ContentChecks, ContentRequest, DurableContext, ModelAnswer, ModelRequest, RunEvent, RunRecord, RunScope } from '../contracts/index.ts'
import { type ContentNote, saysSomething } from '../content-checks/note.ts'
import { thoughtOf } from '../models/messages.ts'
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
}

/** So much is kept of what a model has thought in one call. */
const MOST_THOUGHT = 100_000

export class CallRecord {
  /** The last thing that was written about the content. Each call sends all messages, so each one finds the same again. */
  private noted = ''
  /** What was written down about each file that a model has seen, by the number of the file. */
  private readonly notedShown = new Map<string, string>()

  constructor(private readonly of: CallRecordOf) {}

  /** `answer` null: no model was called. */
  async call(callKey: string, { role, level }: Pick<ModelRequest, 'role' | 'level'>, answer: ModelAnswer | null, note: ContentNote, { shown = [], over }: Reported = {}): Promise<void> {
    const { step } = this.of
    const events: RunEvent[] = []
    const { verdict, found, harms, checks, marks, gaps, raisesApproval } = note
    const noted = JSON.stringify([verdict, found, harms ?? [], checks ?? [], marks, gaps, raisesApproval])
    if (saysSomething(note) && noted !== this.noted) {
      this.noted = noted
      const place = 'to_model'
      events.push({ type: 'content.checked', v: 1, step, requestKey: null, place, verdict, found, ...(harms && { harms }), ...(checks && { checks }), marks, gaps, raisesApproval })
    }
    for (const one of shown) {
      if (this.notedShown.get(one.file) === JSON.stringify(one)) continue
      this.notedShown.set(one.file, JSON.stringify(one))
      events.push({ type: 'file.shown', v: 1, step, ...one })
    }
    if (answer) {
      const failure = answer.kind === 'failed' ? answer.code : null
      const { model, usage, costUsd, left, passedOver, normalUsd, measured } = answer
      const of = { type: 'model.called', step, role } as const
      // a model that was left after it began to work has a line and a cost of its own
      if (left) {
        const own = { ...of, model: left.model, usage: left.usage, costUsd: left.costUsd, failure: left.failure }
        events.push(left.measured ? { ...own, v: 4, measured: left.measured } : { ...own, v: 1 })
      }
      const said = { ...of, model, usage, costUsd: left ? left.restUsd : costUsd, failure }
      // whoever counts looks for a level: it stands there only for a call that has one
      if (measured) events.push({ ...said, v: 4, measured, ...(passedOver && { passedOver }), ...(level !== undefined && { level, normalUsd: normalUsd ?? null }) })
      else events.push(level !== undefined ? { ...said, v: 3, level, normalUsd: normalUsd ?? null } : passedOver ? { ...said, v: 2, passedOver } : { ...said, v: 1 })
    }
    if (events.length > 0) await this.write(`${callKey}/event`, events, over)
    if (answer?.keepsThinking && answer.kind === 'answer' && this.of.thoughts) await this.keepThought(callKey, role, answer, this.of.thoughts)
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
      async () => {
        for (const [index, event] of events.entries()) {
          // the last one of a kind has the name that it always had
          const isLast = !events.slice(index + 1).some(({ type }) => type === event.type)
          await record.append({ scope, eventKey: `${key}/${event.type}${isLast ? '' : `/${index}`}`, actor, event })
        }
        over?.()
        return null
      },
      RECORD_OPTIONS,
    )
  }
}
