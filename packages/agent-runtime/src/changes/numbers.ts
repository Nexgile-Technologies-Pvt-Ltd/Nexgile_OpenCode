/** The numbers above the list of the changes (SEE-6, docs/agents/audit-overview.md). Each of them is the number of lines of the list with the same filters. */
import { type AreaTx, type ChangeResult, type ChangeSums, countChanges, sumChanges, type WhichChanges } from '../store/index.ts'
import { spanOf } from '../evidence/files.ts'
import { type Step, stepsOf, timeBefore } from './time.ts'

/** Settings that have a line of their own. */
export const MOST_NAMES = 8

export interface ChangeNumbers {
  sums: ChangeSums
  /** As long a time before, up to the same hour of its last day as now. Null: the area is younger. */
  before: { from: string; to: string; sums: ChangeSums } | null
  step: Step
  /** Each step of the time in its order, also one without a change. */
  times: Array<{ from: string; to: string; all: number; notDone: number }>
  /** The most first, and only those that there are. */
  results: Array<{ result: ChangeResult; count: number }>
  names: Array<{ name: string; count: number }>
  /** All that have no line of their own. */
  otherNames: { names: number; count: number }
}

export async function readNumbers(tx: AreaTx, { from, to, ...which }: Omit<WhichChanges, 'from' | 'to'> & { from: string; to: string }, { timeZone, made, now }: { timeZone: string; made: Date; now: Date }): Promise<ChangeNumbers> {
  const { days, names, ...counts } = await countChanges(tx, { ...which, ...spanOf({ from, to }, timeZone) }, timeZone)
  const before = timeBefore({ from, to }, timeZone, now)
  const { step, steps } = stepsOf(from, to)
  const times = steps.map((one) => ({ ...one, all: 0, notDone: 0 }))
  let at = 0
  for (const { day, all, notDone } of days) {
    while (times[at]!.to < day) at++
    times[at]!.all += all
    times[at]!.notDone += notDone
  }
  const rest = names.slice(MOST_NAMES)
  return {
    ...counts, step, times, names: names.slice(0, MOST_NAMES),
    otherNames: { names: rest.length, count: rest.reduce((sum, { count }) => sum + count, 0) },
    before: made >= before.span.to ? null : { from: before.from, to: before.to, sums: await sumChanges(tx, { ...which, ...before.span }) },
  }
}
