/** What an event of the record says to a program that follows a run or is called (OPN-2): a name to look at, and the few values that matter then. Never what stands in the case. */
import { GOES_ON_AS_NEW, type JsonObject, type NewerEvent, type RunEvent } from '../contracts/index.ts'
import { personIn } from '../people/who.ts'

/** For which an address can be called. A run is over with exactly one of the first two. */
export const CALLED_FOR = ['run.done', 'run.failed', 'run.waits', 'approval.decided'] as const
export type CalledFor = (typeof CALLED_FOR)[number]
/** The types of the record from which these come. */
export const CALLING_TYPES = ['run.finished', 'approval.asked', 'question.asked', 'approval.decided'] as const

export interface Said {
  /** One of `CALLED_FOR`, `run.goes_on`, `step.done`, `step.failed`, `step.skipped`, `step.canceled`, or the type of the event. */
  name: string
  says: JsonObject
}

/** Whoever is asked by name is a person, and that is nothing for another program. */
const roleOf = (role: string): string | null => (personIn(role) === null ? role.replace(/^role:/, '') : null)

/** The end of a run that is over only for a new one to go on with its work. */
export const GOES_ON = 'run.goes_on'

/** `goesOn`: a new run goes on with the work of this one (`goesOn` of `listRunNews`). */
export function saidBy(event: RunEvent | NewerEvent, { goesOn = false }: { goesOn?: boolean } = {}): Said {
  switch (event.type) {
    case 'run.finished':
      if (event.result === 'done') return { name: 'run.done', says: { result: event.result } }
      // its work is not over, so this is no end for whoever waits for it
      if (goesOn) return { name: GOES_ON, says: {} }
      // no new run came after all
      return { name: 'run.failed', says: { result: event.result, code: event.problem?.code === GOES_ON_AS_NEW ? 'canceled' : (event.problem?.code ?? null) } }
    case 'approval.asked':
      return { name: 'run.waits', says: { for: 'approval', id: event.approvalId, role: roleOf(event.role), until: event.deadline } }
    case 'question.asked':
      return { name: 'run.waits', says: { for: 'question', id: event.questionId, role: roleOf(event.role), until: event.deadline } }
    case 'approval.decided':
      return { name: 'approval.decided', says: { id: event.approvalId, result: event.result } }
    case 'step.started':
      return { name: 'step.started', says: { step: event.step, kind: event.kind } }
    case 'step.finished':
      return { name: `step.${event.result}`, says: { step: event.step } }
    case 'newer':
      return { name: event.wrote.type, says: {} }
    default:
      return { name: event.type, says: {} }
  }
}

export const isCalledFor = (name: string): name is CalledFor => (CALLED_FOR as readonly string[]).includes(name)
