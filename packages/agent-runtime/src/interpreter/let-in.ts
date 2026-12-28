/**
 * A case that begins with a text that can hurt somebody, in an area that lets a person decide about it (SAF-4), or about which a server of the
 * company asks (SAF-7): nothing is done before a person has said that it may be worked on. The people of the area hear of a harmful one at once.
 */
import { counted, kindsWith, reasonsOf } from '../agent-step/content-step.ts'
import { heldHarms } from '../content-checks/harm/held.ts'
import { asksPerson } from '../content-checks/note.ts'
import { type ContentAllowed, type DurableContext, type Json, type Question, questionSignal } from '../contracts/index.ts'
import { chatTurnOf } from './chat-turn.ts'
import { StepProblem } from './problems.ts'
import type { InterpreterServices, RunStart } from './services.ts'

const HOURS = 24
const STAND_IN = 'administrator'
/** How the question is named in the record. No step of a workflow has such a name. */
const KEY = 'input/content'

export type LetIn = { allowed: ContentAllowed[] } | { problem: StepProblem } | 'overdue'

export async function letIn(ctx: DurableContext, start: RunStart, { questions, harm }: Pick<InterpreterServices, 'questions' | 'harm'>, until: Date): Promise<LetIn> {
  if (start.content === null) return { allowed: [] }
  // somebody who talks with an agent and may be in danger does not wait for a person: they hear at once where help is
  const harms = chatTurnOf(start) === null ? heldHarms(start.content).filter(({ rule }) => rule === 'ask') : []
  const note = { ...start.content, found: [], harms }
  if (harms.length === 0 && !asksPerson(note)) return { allowed: [] }
  const what = counted(note, 'ask')
  const now = ctx.now().getTime()
  const asked = await ctx.step(
    '@letin',
    async (): Promise<Json> => {
      const { questionId } = await questions.ask({
        scope: start.scope,
        requestKey: KEY,
        beforeFirstStep: true,
        title: `May this case be worked on? It came in with ${what}`,
        text:
          `What came in for the workflow "${start.workflow}" has ${what}, and the area wants a person to look at it before anything is done with it. ` +
          `Read it on the page of the run. ${harms.length > 0 ? 'If somebody may be in danger, help comes first. ' : ''}With a yes, the workflow begins. With a no, the run ends.${reasonsOf(note)}`,
        form: { type: 'object', properties: { goOn: { type: 'boolean', title: 'Work on this case' } }, required: ['goOn'], additionalProperties: false },
        people: { role: harm?.tells(start.scope.areaId)[0] ?? 'operator', standInRole: STAND_IN, deadline: new Date(now + HOURS * 3_600_000).toISOString(), end: new Date(now + 2 * HOURS * 3_600_000).toISOString() },
      })
      return questionId
    },
    // the run waits here for people anyway, and a database that is away for a moment must not end it
    { timeoutMs: 60_000, attempts: Number.MAX_SAFE_INTEGER, backoffMs: 1_000, retryOn: 'any_error' },
  )
  const signal = await ctx.waitFor(questionSignal(asked as string), { until })
  if (signal.kind !== 'signal') return 'overdue'
  const { state, answer } = signal.value as unknown as Pick<Question, 'state' | 'answer'>
  if (state === 'answered' && (answer as { goOn?: unknown } | null)?.goOn === true) return { allowed: kindsWith(note, 'ask') }
  return { problem: new StepProblem('content_refused', state === 'answered' ? `A person has decided that this case is not worked on. It came in with ${what}.` : `Nobody has said that this case may be worked on. It came in with ${what}.`) }
}
