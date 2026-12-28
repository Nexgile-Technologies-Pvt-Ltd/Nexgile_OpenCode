/** Gives the answers of a recording to the runs of a replay. One that is not there is refused with the step and with what is another one now. */
import { filledIn, isSameInput, lettersIn, MISFIT, ordered, type AskedOfModel, type AskedOfSystem, type RecordedCall, type RecordedRun, type Recording } from '@nexgile/agent-spec/recording'
import type { ModelAnswer, ModelClient, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import type { FunctionResult } from '@nexgile/agent-runtime/interpreter'
import type { KeptRefusal } from '@nexgile/agent-runtime/kept-values'
import type { CallPlace } from './tape.ts'

type Kind = RecordedCall['kind']
type HighestCost = Awaited<ReturnType<ModelClient['highestCost']>>
const MOST_OF_A_VALUE = 80

export const misfit = (why: string): string => `${MISFIT} ${why}`

export class Player {
  /** By the id of a run: what it replays, and which of its answers were given already. */
  private readonly runs = new Map<string, { of: RecordedRun; given: Set<RecordedCall> }>()

  constructor(private readonly recording: Recording) {}

  begins({ run, workflow, input }: { run: string } & Pick<RecordedRun, 'workflow' | 'input'>): void {
    const of = this.recording.runs.find((one) => isSameInput(one, { workflow, input }))
    if (of) this.runs.set(run, { of, given: new Set() })
  }

  /** What is not there is said by the call itself, which comes right after it. */
  costOf(place: CallPlace, asked: AskedOfModel): HighestCost {
    const found = this.find(place, 'cost', asked)
    return typeof found === 'string' ? { kind: 'cost', usd: '0' } : (found as unknown as HighestCost)
  }

  askModel(place: CallPlace, asked: AskedOfModel, text: string): ModelAnswer {
    const found = this.find(place, 'model', asked)
    if (typeof found !== 'string') return filledIn(found, place.own, lettersIn(text)) as unknown as ModelAnswer
    // with this code, no step tries it once more
    return { kind: 'failed', code: 'not_set_up', message: misfit(found), retryAfterMs: null, model: null, usage: null, costUsd: '0', tries: [] }
  }

  askSystem(place: CallPlace, kind: 'read' | 'write', asked: AskedOfSystem, text: string): ToolOutcome {
    const found = this.find(place, kind, asked)
    if (typeof found !== 'string') return filledIn(found, place.own, lettersIn(text)) as unknown as ToolOutcome
    return { kind: 'refused', code: 'no_replay', message: misfit(found) }
  }

  askFunction(place: CallPlace, asked: AskedOfSystem, text: string): FunctionResult {
    const found = this.find(place, 'function', asked)
    if (typeof found !== 'string') return filledIn(found, place.own, lettersIn(text)) as unknown as FunctionResult
    return { kind: 'failed', code: 'no_replay', message: misfit(found), again: false }
  }

  /** What runs before have kept, or what came of a change of it. The replay has a database of its own, in which nothing is kept. */
  askKept<T extends object>(place: CallPlace, asked: AskedOfSystem, text: string): T | KeptRefusal {
    const found = this.find(place, 'kept', asked)
    if (typeof found !== 'string') return filledIn(found, place.own, lettersIn(text)) as unknown as T
    return { refused: 'no_replay', says: misfit(found) }
  }

  /**
   * The answer to the same question, or why there is none. The same question again gets the next answer, and after the last one that one
   * again. A step with another name may have asked it.
   */
  private find({ root, step }: CallPlace, kind: Kind, asked: RecordedCall['asked']): RecordedCall['answer'] | string {
    const run = this.runs.get(root)
    if (!run) return 'It has no run with this input.'
    const wanted = ordered(asked)
    const possible = run.of.calls.filter((call) => call.kind === kind)
    const same = possible.filter((call) => ordered(call.asked) === wanted)
    const here = same.filter((call) => call.step === step)
    const next = [here, same].flatMap((calls) => calls.find((call) => !run.given.has(call)) ?? [])[0] ?? here.at(-1) ?? same.at(-1)
    if (next) {
      run.given.add(next)
      return next.answer
    }
    const recorded = possible.filter((call) => call.step === step)
    return `At the step ${step}, ${recorded.length === 0 ? NOTHING_LIKE_IT[kind] : 'messages' in asked ? otherModelCall(asked, recorded.map((call) => call.asked as AskedOfModel)) : otherCall(asked, recorded.map((call) => call.asked as AskedOfSystem))}.`
  }
}

const NOTHING_LIKE_IT: Record<Kind, string> = {
  model: 'no model was asked then', cost: 'no model was asked then', read: 'nothing was read then', write: 'nothing was changed then', function: 'no function was called then',
  kept: 'nothing that is kept was read or changed then',
}

/** The one that is most like it: with the same number of messages, or the longest. */
function otherModelCall(asked: AskedOfModel, recorded: AskedOfModel[]): string {
  const like = recorded.find(({ messages }) => messages.length === asked.messages.length) ?? recorded.reduce((one, other) => (other.messages.length > one.messages.length ? other : one))
  if (asked.role !== like.role) return `the model for ${asked.role} is asked now, and it was the one for ${like.role} then`
  const others = [
    ...(asked.instructions === like.instructions ? [] : ['its instructions, which the package writes']),
    ...(asked.tools === like.tools ? [] : ['its tools']),
    ...asked.messages.flatMap(({ role, by, digest }, at) => {
      const then = like.messages[at]
      return !then || then.digest === digest ? [] : [role === 'user' && at === 0 ? 'the input of the step' : role === 'tool' ? `what ${by} gave it` : role === 'user' ? 'what it was told in between' : 'what it said before']
    }),
  ]
  // the first message that is another one makes those after it others too
  return others.length === 0 ? 'the model is asked more often than then' : `the model gets something else now: ${others.slice(0, 2).join(' and ')}`
}

const cut = (value: unknown): string => {
  const text = value === undefined ? 'nothing' : JSON.stringify(value)
  return text.length <= MOST_OF_A_VALUE ? text : `${text.slice(0, MOST_OF_A_VALUE - 1).toWellFormed()}…`
}

function otherCall(asked: AskedOfSystem, recorded: AskedOfSystem[]): string {
  const like = recorded.find(({ connection, operation }) => connection === asked.connection && ordered(operation) === ordered(asked.operation))
  if (!like) return `the call is another one now: ${cut({ connection: asked.connection, ...asked.operation })} and not ${cut({ connection: recorded[0]!.connection, ...recorded[0]!.operation })}`
  const names = [...new Set([...Object.keys(asked.input), ...Object.keys(like.input)])].filter((name) => ordered(asked.input[name]) !== ordered(like.input[name]))
  return `the call has another input now: ${names.slice(0, 3).map((name) => `${name} is ${cut(asked.input[name])} and was ${cut(like.input[name])}`).join(', ')}`
}
