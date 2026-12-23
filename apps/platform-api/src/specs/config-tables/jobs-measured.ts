/**
 * DBR-6: the usual durations and the latest ends of a plan of batch jobs as measurements (IMP-8, docs/specs/measurements.md),
 * so that a requirement can say "PAYCALC ends by 01:00" with the plan as what it rests on, and the next plan marks it when
 * the time is another one. Handed over by a person, with `importMeasurements` as a file of theirs is.
 */
import { MEASUREMENT_LIMITS } from '@nexgile/platform-client'
import type { PlannedJob } from '@nexgile/spec-model/job-plan'
import { clockOf } from '@nexgile/spec-model/job-plan'
import { seriesOf, type MeasuredRow } from '@nexgile/spec-model/measurements'
import { digestOf } from '../measurements/read-file.ts'
import type { ImportedFile } from '../measurements/service.ts'
import type { TableRow } from './store.ts'

/** What an import of measurements gets of a plan. `total`: names the plan has; the ones that are too long, or too many, are left out. */
export function measuredJobs(jobs: readonly PlannedJob[], table: Pick<TableRow, 'name' | 'takenOn'>): { rows: MeasuredRow[]; total: number } {
  const of = { from: table.takenOn, to: table.takenOn, source: Array.from(table.name).slice(0, MEASUREMENT_LIMITS.sourceChars).join('') }
  // a latest end is what somebody waits for, so these come first
  const all = [
    ...jobs.flatMap((job): MeasuredRow[] => (job.latestEnd === null ? [] : [{ name: `${job.name}: latest end`, dimension: 'clock', value: clockOf(job.latestEnd)!, ...of }])),
    ...jobs.flatMap((job): MeasuredRow[] => (job.minutes === null ? [] : [{ name: `${job.name}: usual duration`, dimension: 'duration', value: job.minutes * 60_000, ...of }])),
  ]
  return { rows: all.filter((row) => Array.from(row.name).length <= MEASUREMENT_LIMITS.nameChars).slice(0, MEASUREMENT_LIMITS.names), total: all.length }
}

/** The rows as a file of them would be. */
export const asFile = (rows: MeasuredRow[], table: Pick<TableRow, 'takenOn'>): ImportedFile => ({ rows: rows.length, from: table.takenOn, to: table.takenOn, series: seriesOf(rows), digest: digestOf(rows) })
