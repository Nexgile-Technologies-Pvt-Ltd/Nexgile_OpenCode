/** What a step writes down about its calls of a model: what they used, and what the rules of the area found in what went there. */
import type { Actor, DurableContext, ModelAnswer, ModelRequest, RunEvent, RunRecord, RunScope } from '../contracts/index.ts'
import { type ContentNote, saysSomething } from '../content-checks/note.ts'
import type { ShownFile } from './pictures.ts'
import { RECORD_OPTIONS } from './steps.ts'

export interface CallRecordOf {
  ctx: DurableContext
  record: Pick<RunRecord, 'append'>
  scope: RunScope
  /** The key of the step that asks. */
  step: string
  actor: Actor
}

export class CallRecord {
  /** The last thing that was written about the content. Each call sends all messages, so each one finds the same again. */
  private noted = ''
  /** What was written down about each file that a model has seen, by the number of the file. */
  private readonly notedShown = new Map<string, string>()

  constructor(private readonly of: CallRecordOf) {}

  /** `answer` null: no model was called. */
  async call(callKey: string, { role, level }: Pick<ModelRequest, 'role' | 'level'>, answer: ModelAnswer | null, note: ContentNote, shown: readonly ShownFile[] = []): Promise<void> {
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
      const { model, usage, costUsd, left, passedOver, normalUsd } = answer
      const of = { type: 'model.called', step, role } as const
      // a model that was left after it began to work has a line and a cost of its own
      if (left) events.push({ ...of, v: 1, model: left.model, usage: left.usage, costUsd: left.costUsd, failure: left.failure })
      const said = { ...of, model, usage, costUsd: left ? left.restUsd : costUsd, failure }
      events.push(level !== undefined ? { ...said, v: 3, level, normalUsd: normalUsd ?? null } : passedOver ? { ...said, v: 2, passedOver } : { ...said, v: 1 })
    }
    if (events.length > 0) await this.write(`${callKey}/event`, events)
  }

  /** In a durable step of its own. */
  async write(key: string, events: readonly RunEvent[]): Promise<void> {
    const { ctx, record, scope, actor } = this.of
    await ctx.step(
      key,
      async () => {
        for (const [index, event] of events.entries()) {
          // the last one of a kind has the name that it always had
          const isLast = !events.slice(index + 1).some(({ type }) => type === event.type)
          await record.append({ scope, eventKey: `${key}/${event.type}${isLast ? '' : `/${index}`}`, actor, event })
        }
        return null
      },
      RECORD_OPTIONS,
    )
  }
}
