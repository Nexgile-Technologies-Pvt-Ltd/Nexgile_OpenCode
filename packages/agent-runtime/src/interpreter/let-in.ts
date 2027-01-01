/**
 * A case that begins with a text that can hurt somebody, in an area that lets a person decide about it (SAF-4), or about which a server of the
 * company asks (SAF-7): nothing is done before a person has said that it may be worked on. The people of the area hear of a harmful one at once.
 */
import { askedAbout, wordsOfField } from '@nexgile/agent-spec/own-questions'
import { counted, kindsWith, reasonsOf } from '../agent-step/content-step.ts'
import { heldHarms } from '../content-checks/harm/held.ts'
import { askedRole, asksPerson } from '../content-checks/note.ts'
import { type ContentAllowed, type DurableContext, type Json, type Question, questionSignal } from '../contracts/index.ts'
import { chatTurnOf } from './chat-turn.ts'
import { StepProblem } from './problems.ts'
import type { InterpreterServices, RunStart } from './services.ts'

const HOURS = 24
const STAND_IN = 'administrator'
/** How the question is named in the record. No step of a workflow has such a name. */
const KEY = 'input/content'

export type LetIn = { allowed: ContentAllowed[] } | { problem: StepProblem } | 'overdue'

/** `workflow`: its title. */
export async function letIn(ctx: DurableContext, start: RunStart, workflow: string, { questions, harm }: Pick<InterpreterServices, 'questions' | 'harm'>, until: Date): Promise<LetIn> {
  if (start.content === null) return { allowed: [] }
  // somebody who talks with an agent and may be in danger does not wait for a person: they hear at once where help is
  const harms = chatTurnOf(start) === null ? heldHarms(start.content).filter(({ rule }) => rule === 'ask') : []
  const note = { ...start.content, found: [], harms }
  if (harms.length === 0 && !asksPerson(note)) return { allowed: [] }
  const what = counted(note, 'ask')
  // whoever helps people that may be in danger decides before the role that the rules in words name
  const role = (harms.length === 0 ? askedRole(note) : null) ?? harm?.tells(start.scope.areaId)[0] ?? 'operator'
  const now = ctx.now().getTime()
  const asked = await ctx.step(
    '@letin',
    async (): Promise<Json> => {
      const { questionId } = await questions.ask({
        scope: start.scope,
        requestKey: KEY,
        beforeFirstStep: true,
        ...askedAbout('let_in', { what, workflow, help: harms.length > 0, reasons: reasonsOf(note) }),
        form: { type: 'object', properties: { goOn: { type: 'boolean', title: wordsOfField('let_in', 'goOn').title } }, required: ['goOn'], additionalProperties: false },
        people: { role, standInRole: role === STAND_IN ? null : STAND_IN, deadline: new Date(now + HOURS * 3_600_000).toISOString(), end: new Date(now + 2 * HOURS * 3_600_000).toISOString(), ours: true },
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
