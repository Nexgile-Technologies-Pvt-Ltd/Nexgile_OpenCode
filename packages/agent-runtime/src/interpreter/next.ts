/**
 * Which steps of a list begin next, and which end of several counts. It only computes: the same steps with the same ends give the same
 * answer, whatever was faster. The program of `program.ts` asks it and does what it says; a guard test keeps the engine, the clock and the
 * network out of this file.
 *
 * What runs side by side does not cut off its neighbour. When a step stops the run, everything that comes after it does not begin, and
 * everything beside it goes to its end. So it never matters which of two steps failed first, and no action is cut off in the middle.
 */
import { stepsBefore, type Step } from '@nexgile/agent-spec/schema'

/** How a step of a list stands. One without a standing has not begun. */
export type Standing =
  | 'at_work'
  /** Done, or it failed and the run goes on. */
  | 'finished'
  /** Its `when` was false. It counts as finished. */
  | 'skipped'
  /** Nothing comes after it: it failed, the run ended in it or goes back from it, or the time of the run was over. */
  | 'stopped'

/** For each step the steps that have to be finished before it, in the order of the file. */
export type Order = ReadonlyMap<string, readonly string[]>
export const orderOf = (list: readonly Step[]): Order => stepsBefore(list)

/** Why the steps of a list could never all begin, or null. The check of the package finds it first; a run does not rely on that. */
export function orderProblem(list: readonly Step[]): string | null {
  const order = orderOf(list)
  if (order.size < list.length) return 'Two steps have the same id.'
  for (const [id, before] of order) {
    const unknown = before.find(other => !order.has(other))
    if (unknown !== undefined) return `The step "${id}" comes after "${unknown}", which is not in the same list.`
  }
  const finished = new Set<string>()
  // most steps stand in the file behind those that they come after, and then one time is enough
  for (let size = -1; size < finished.size; ) {
    size = finished.size
    for (const [id, before] of order) if (!finished.has(id) && before.every(other => finished.has(other))) finished.add(id)
  }
  const left = [...order.keys()].filter(id => !finished.has(id))
  return left.length === 0 ? null : `Each of these steps waits for another one of them: ${left.map(id => `"${id}"`).join(', ')}.`
}

export interface NextSteps {
  /** They begin now, side by side. */
  begin: string[]
  /** They will not begin, because something before them stopped the run. */
  never: string[]
  /** Nothing is at work and nothing begins. */
  isOver: boolean
}

export function nextSteps(order: Order, standing: ReadonlyMap<string, Standing>): NextSteps {
  const begin: string[] = []
  const never = new Set<string>()
  // A step may stand in the file before the one it comes after, so what cannot begin any more is spread until nothing is added
  for (let size = -1; size < never.size; ) {
    size = never.size
    for (const [id, before] of order) {
      if (!standing.has(id) && !never.has(id) && before.some(other => standing.get(other) === 'stopped' || never.has(other))) never.add(id)
    }
  }
  for (const [id, before] of order) {
    if (!standing.has(id) && before.every(other => standing.get(other) === 'finished' || standing.get(other) === 'skipped')) begin.push(id)
  }
  return { begin, never: [...order.keys()].filter(id => never.has(id)), isOver: begin.length === 0 && ![...standing.values()].includes('at_work') }
}

/** What can stop a run, the one that counts first: the time was over, a step failed, it goes back to read again, a step `end` was reached. */
export const STOPS = ['overdue', 'failed', 'back', 'ended'] as const
export type StopKind = (typeof STOPS)[number]

/**
 * Of several things that stopped the run side by side, the one that counts: by its kind, then by its place. `stops` are in the order of the
 * file, of the branches or of the items. Null: nothing stopped it.
 */
export function stopThatCounts<T extends { kind: string }>(stops: ReadonlyArray<T>): Extract<T, { kind: StopKind }> | null {
  for (const kind of STOPS) {
    const found = stops.find(stop => stop.kind === kind)
    if (found) return found as Extract<T, { kind: StopKind }>
  }
  return null
}
