/**
 * What the record says about each time that a step was done, as the picture of a run shows it (#2048): how it stands, how long it took, what
 * came out, how often it was tried, and what its models did. The same events give the same, so those up to an earlier number give the run as
 * it was then.
 */
import type { Json, Problem } from '@nexgile/agent-runtime/contracts'
import type { PictureStep, Standing, StepTime, TimeState } from '@nexgile/agent-picture'
import { decimalOf, hasLevel, indexRun, type RunIndex, type StepState, unitsOf } from '../run-index.ts'
import type { RunEventView, RunNames, ValueState } from '../types.ts'
import { placeOf } from '../words.ts'

export interface RunTime extends StepTime {
  kind: string
  /** The numbers of its first event and of its end. */
  first: number
  last: number | null
  output: Json
  /** Null while there is no end. */
  outputValues: ValueState | null
  /** How large it is, when it is too large for a page. */
  outputBytes: number
  problem: Problem | null
  /** Why each try before the last one failed, and the last one too when it did: of the system that it asks, or of the model of its agent. */
  failures: Array<{ number: number; problem: Problem }>
  /** How often a person let it go again. */
  retries: number
  /** This run has the result from the one before, so it says nothing about its time, its tries and its models. */
  isTaken: boolean
  /** Of its agent and the helpers of that. */
  calls: number
  tokens: { input: number; output: number }
  models: readonly string[]
  costUsd: string
  /** Whom it waits for: a role, or `person:` and an id. Null for everything else that it can wait for. */
  waitsFor: string | null
  /** A person had to say yes in it, or had to answer. */
  asksPerson: boolean
  /** Some numbers are missing in the record just before one of its events. */
  hasGap: boolean
}

export interface RunSoFar {
  times: readonly RunTime[]
  index: RunIndex
  /** What it began with. Null: this person may not see it. */
  input: Json
  /** Null while it goes on. */
  overAt: number | null
  startedAt: number
  /** Events are missing, and none of the steps has them. */
  hasGap: boolean
}

/** The step of the workflow behind a key: an agent does what its helpers do. */
export function stepInWorkflow(key: string): string {
  let at = key
  for (let caller = placeOf(at).callerKey; caller !== null; caller = placeOf(at).callerKey) at = caller
  return at
}

export function runSoFar(events: readonly RunEventView[], names: RunNames): RunSoFar {
  const index = indexRun(events, names)
  const more = new Map<string, Pick<RunTime, 'output' | 'outputValues' | 'outputBytes' | 'problem' | 'failures' | 'waitsFor' | 'asksPerson' | 'calls' | 'tokens' | 'hasGap'> & { models: Set<string>; units: bigint }>()
  const of = (key: string) => {
    let there = more.get(key)
    if (!there) more.set(key, (there = { output: null, outputValues: null, outputBytes: 0, problem: null, failures: [], waitsFor: null, asksPerson: false, calls: 0, tokens: { input: 0, output: 0 }, hasGap: false, models: new Set(), units: 0n }))
    return there
  }
  let hasGap = false
  let latest: string | null = null
  for (const [at, { number, event, values, bytes = 0 }] of events.entries()) {
    const own = index.stepOf(event)
    const key = own === null ? null : stepInWorkflow(own)
    if (number !== (at === 0 ? 1 : events[at - 1]!.number + 1)) {
      const step = key ?? latest
      if (step === null) hasGap = true
      else of(step).hasGap = true
    }
    if (key === null || event.type === 'newer') continue
    latest = key
    const step = of(key)
    switch (event.type) {
      case 'step.started':
        // it goes again after its end
        if (own === key) Object.assign(step, { output: null, outputValues: null, outputBytes: 0, problem: null })
        break
      case 'step.finished':
        if (own === key) Object.assign(step, { output: event.output, outputValues: values, outputBytes: bytes, problem: event.problem })
        break
      case 'action.failed':
        if (index.action(event.requestKey)?.agentId === null) step.failures.push({ number, problem: event.problem })
        break
      case 'model.called':
        step.calls++
        // when the model of a level gives no answer, the one of the role does the work. And whoever breaks a call off has another reason for the end of the step
        if (event.failure !== null && event.failure !== 'canceled' && own === key && !hasLevel(event)) step.failures.push({ number, problem: { code: event.failure, message: '' } })
        if (event.model) step.models.add(event.model.model)
        if (event.costUsd !== null) step.units += unitsOf(event.costUsd)
        if (event.usage) {
          step.tokens.input += event.usage.input + event.usage.cacheRead + event.usage.cacheWrite
          step.tokens.output += event.usage.output
        }
        break
      case 'approval.asked':
        step.asksPerson = true
        if (!index.isAnswered(event.approvalId)) step.waitsFor = event.role
        break
      case 'question.asked':
        step.asksPerson = true
        if (!index.isAnswered(event.questionId)) step.waitsFor = event.role
        break
      case 'computer.taken':
      case 'workbench.taken':
        // a person worked on the computer or the workbench of the agent for a while
        step.asksPerson = true
        break
    }
  }
  const isOver = index.finished !== null
  // the last word of a run that somebody repeats is not its end
  const end = events.findLast(({ event }) => event.type === 'run.finished')
  const stateOf = (step: StepState, waitsFor: string | null): TimeState => {
    if (step.result === 'canceled' && step.isPast) return 'back'
    if (step.isTaken && step.result === 'done') return 'taken'
    if (step.result !== null) return step.result
    return isOver ? 'canceled' : step.kind === 'wait' || waitsFor !== null ? 'waiting' : 'open'
  }
  const times = [...index.steps.values()].flatMap((step): RunTime[] => {
    const { id, places, callerKey } = placeOf(step.key)
    if (callerKey !== null) return []
    const { models, units, waitsFor, ...rest } = of(step.key)
    return [{
      key: step.key, step: id, rounds: places, state: stateOf(step, waitsFor), startedAt: Date.parse(step.startedAt), endedAt: step.endedAt === null || step.isTaken ? null : Date.parse(step.endedAt),
      kind: step.kind, first: step.first, last: step.last, retries: step.retries, isTaken: step.isTaken, ...rest, models: [...models], costUsd: decimalOf(units), waitsFor: step.result === null && !isOver ? waitsFor : null,
    }]
  })
  const first = events.find(({ event }) => event.type === 'run.started')
  return { times, index, hasGap, input: first?.event.type === 'run.started' && first.values === 'shown' ? first.event.input : null, startedAt: Date.parse(events[0]?.at ?? ''), overAt: isOver && end ? Date.parse(end.at) : null }
}

/** A step that keeps a document waits for the owner of the base, who looks at it first where the base asks for that. */
const WAITS: ReadonlySet<string> = new Set(['ask', 'wait', 'keep-in-knowledge'])
/** Its time is time at work: it did not wait for a person or for the clock. */
export const isWork = ({ kind }: Pick<PictureStep, 'kind'>, { times }: Pick<Standing<RunTime>, 'times'>): boolean => !WAITS.has(kind) && !times.some(({ asksPerson }) => asksPerson)

/** How often a step was tried, the one that went well or goes on now among them. */
export const triesOf = ({ failures, state }: Pick<RunTime, 'failures' | 'state'>): number => failures.length + (state === 'failed' || state === 'skipped' ? 0 : 1)
