/**
 * What a run did already, by name. The library numbers the steps of a run in the order in which they begin. In parallel
 * branches that order is another one after a restart, so the engine does not rely on it: it reads the whole history when a
 * run goes on, finds each step by its name, and gives new steps the numbers after the last one.
 */
import type { StepFailure } from '../contracts/index.ts'
import type { Retry } from './tables.ts'
import type { KeptValue } from './values.ts'

/** What the library keeps for one step or wait. */
export type Kept = {
  /** End of the step, by the clock of the engine: the run's `now()` from here on. */
  t: number
  /** The branch it ran in: '' for the program itself, '/0.2' for the third branch of the first `all`. */
  p: string
} & (KeptValue | { error: { code: StepFailure; reason: string; attempts: number } })

export interface HistoryRecord {
  id: number
  name: string
  kept: Kept
}

/** True when neither of two branches comes after the other. */
export function sideBySide(a: string, b: string): boolean {
  const left = a.split('/')
  const right = b.split('/')
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] === right[i]) continue
    // The same `all`, another branch
    return left[i]!.split('.')[0] === right[i]!.split('.')[0]
  }
  return false
}

export class History {
  private readonly byName = new Map<string, Kept>()
  readonly nextId: number

  constructor(records: ReadonlyArray<HistoryRecord>, retries: ReadonlyArray<Retry> = []) {
    this.nextId = records.reduce((highest, r) => Math.max(highest, r.id), -1) + 1
    const undone = new Set(retries.flatMap((retry) => undoneBy(retry, records)))
    for (const record of [...records].sort((a, b) => a.id - b.id)) if (!undone.has(record)) this.byName.set(record.name, record.kept)
  }

  find(name: string): Kept | undefined {
    return this.byName.get(name)
  }
}

/** The step that a person lets run again, and what the program did after it because it had failed. Other branches keep what they did. */
export function undoneBy(retry: Pick<Retry, 'firstRecord' | 'lastRecord'>, records: ReadonlyArray<HistoryRecord>): HistoryRecord[] {
  const failed = records.find((r) => r.id === retry.firstRecord)
  if (!failed) return []
  return records.filter((r) => r === failed || (r.id > failed.id && r.id <= retry.lastRecord && !sideBySide(r.kept.p, failed.kept.p)))
}
