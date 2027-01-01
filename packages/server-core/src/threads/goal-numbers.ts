/**
 * #2470: goals of workstreams that are measured by numbers of the company map (docs/cloud/workstream-goals.md).
 *
 * The platform asks, with the rights that whoever set the goal has at that moment, and says what came of it in a sentence for people. It also keeps how such a goal stands, so that the page of
 * the number can name it: it is told of each change here (`stands`), and hears the rest with each measurement.
 */
import type { LoadedProject } from '@nexgile/shared/projects'
import { type Goal, type GoalMeasure, type GoalNumbers } from '@nexgile/shared/threads/goals'
import { AwayNow, type AskNumber, type MapValue, NotMeasured } from './goal-measure'

type NumberMeasure = Extract<GoalMeasure, { kind: 'map' }>

/** How a goal that is measured by numbers stands, for the pages of these numbers. */
export interface GoalOfNumbers {
  /** The workstream, as people call it and as its address has it. */
  workstream: string
  slug: string
  way: Goal['way']
  target: number
  until: string | null
  unit: string
  isPaused: boolean
  /** The first one is the goal itself when `isMain`; the others must not get worse. */
  numbers: Array<{ id: string; days: number | null; isMain: boolean; /** What it meant when its values began to count. */ meaning?: string }>
}
export interface GoalStands {
  projectId: string
  goalId: string
  version: number
  /** Null: the work on it is over, or it is measured another way now. */
  now: GoalOfNumbers | null
  /** In whose name it is asked. */
  by?: string
}
export interface NumberQuestion {
  personId: string
  projectId: string
  number: string
  days: number | null
  timeZone: string
  /** The goal for which it is asked. Null: somebody only tries it. */
  goal: GoalStands | null
}
export type NumberAnswered =
  | ({ value: number } & Pick<MapValue, 'meaning'>)
  /** There is no value, and why. `isAway`: a source does not answer now, and may soon. */
  | { no: string; isAway: boolean }
  | 'off' | 'unreachable' | 'stopped'
export interface GoalNumbersHost {
  /** `cloud.company_map`, and databases can be asked. */
  isOn(): boolean
  /** Approved numbers that this person may ask for, by words of their names. Never throws. */
  find(personId: string, words: string): Promise<GoalNumbers | 'off' | 'unreachable'>
  /** Waits as long as the sources take. Never throws. */
  ask(question: NumberQuestion, signal: AbortSignal): Promise<NumberAnswered>
  stands(goal: GoalStands): void
}

const ASK_MS = 5 * 60_000
export const NUMBERS_OFF = 'The company map is switched off here, so its numbers cannot measure a goal.'
export const NUMBERS_AWAY = 'The platform that asks the company map does not answer just now.'

const numbersIn = ({ measure, guards, measuredAs }: Pick<Goal, 'measure' | 'guards' | 'measuredAs'>): GoalOfNumbers['numbers'] =>
  [measure, ...guards.map(guard => guard.measure)].flatMap((one, index) => (one.kind === 'map' ? [{ id: one.number, days: one.days, isMain: index === 0, ...(measuredAs?.meanings?.[one.number] ? { meaning: measuredAs.meanings[one.number] } : {}) }] : []))

/** What the platform is told of a goal. */
export function goalStands({ config }: LoadedProject, goal: Goal): GoalStands {
  const numbers = numbersIn(goal)
  return {
    projectId: config.id, goalId: goal.id, version: goal.version, ...(goal.setBy ? { by: goal.setBy.id } : {}),
    now: goal.state === 'over' || numbers.length === 0 ? null : { workstream: config.name, slug: config.slug, way: goal.way, target: goal.target, until: goal.until ?? null, unit: goal.unit, isPaused: goal.state === 'paused' || !!config.archivedAt, numbers },
  }
}

/** Asks for the numbers of a goal in the name of whoever set it. `goal` undefined: somebody tries a measurement, and nothing is kept of it. */
export function askNumbers(host: GoalNumbersHost, project: LoadedProject, personId: string | undefined, goal: Goal | undefined, timeZone: string): AskNumber {
  return async ({ number, title, days }: NumberMeasure, signal) => {
    if (!personId) throw new NotMeasured('Nobody is known who set this goal, and a number of the company map is asked with the rights of a person.')
    const answered = await host.ask({ personId, projectId: project.config.id, number, days, timeZone, goal: goal ? goalStands(project, goal) : null }, AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]))
    signal.throwIfAborted()
    if (answered === 'off') throw new NotMeasured(NUMBERS_OFF)
    if (answered === 'unreachable') throw new AwayNow(NUMBERS_AWAY)
    if (answered === 'stopped') throw new AwayNow(`"${title}" took longer than ${ASK_MS / 60_000} minutes.`)
    if (!('no' in answered)) return answered
    throw answered.isAway ? new AwayNow(answered.no) : new NotMeasured(answered.no)
  }
}
