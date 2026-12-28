/** Going through a run from its start: at which of its events something changes on the picture, and when each of them comes while it plays. */
import type { RunEventView } from '../types.ts'

/** One press of "forward" goes to the next of these. */
const STEPS: ReadonlySet<string> = new Set([
  'run.started', 'step.started', 'step.finished', 'steps.taken', 'step.retried', 'action.refused', 'action.failed', 'action.unknown', 'approval.asked', 'approval.decided', 'question.asked', 'question.answered', 'run.stopped', 'run.continued', 'run.finished', 'newer',
])
/** Nobody wants to look at a picture for three days on which nothing happens. */
export const LONGEST_MS = 2_000
/** So long everything can be seen, also when a step took no time. */
const SHORTEST_MS = 350

export const SPEEDS = [0.5, 1, 4, 16] as const
export type Speed = (typeof SPEEDS)[number]

export const isStep = ({ event }: Pick<RunEventView, 'event'>): boolean => STEPS.has(event.type)

/** To which event one press goes, by its place in the list. Null: there is none on that side. */
export function nextStep(events: readonly RunEventView[], from: number, by: 1 | -1): number | null {
  for (let at = from + by; at >= 0 && at < events.length; at += by) if (isStep(events[at]!)) return at
  return null
}

/** When each event comes, in milliseconds after the first one, at the speed 1: as it was, with short waits in the place of long ones. */
export function scheduleOf(events: readonly RunEventView[]): number[] {
  let at = 0
  return events.map((view, index) => {
    if (index === 0) return 0
    const real = Math.max(0, Date.parse(view.at) - Date.parse(events[index - 1]!.at))
    return (at += Math.min(LONGEST_MS, Math.max(real, isStep(view) ? SHORTEST_MS : 0)))
  })
}

/** The last event that has come after so long. */
export function eventAt(schedule: readonly number[], ms: number): number {
  let [from, until] = [0, schedule.length - 1]
  while (from < until) {
    const middle = Math.ceil((from + until) / 2)
    if (schedule[middle]! <= ms) from = middle
    else until = middle - 1
  }
  return Math.max(from, 0)
}
