/** IMP-8 test data: made-up nights of a batch system, computed as the platform computes them. */
import { MeasuredSeriesJson, type Measurement, type RequirementSourceMeasurement } from '@nexgile/platform-client'
import { readPeriod, readUnit, readValue } from '@nexgile/spec-model/measurement-values'
import { changeBetween, seriesOf, type MeasuredRow } from '@nexgile/spec-model/measurements'
import { source } from '../../sources/__tests__/fixtures'

export const ID = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

export const rowOf = (name: string, value: string, unit: string, period: string, from: string | null = 'Control-M'): MeasuredRow => {
  const read = readUnit(unit)!
  return { name, dimension: read.dimension, value: readValue(value, read, 'point')!, ...readPeriod(period)!, source: from }
}
/** Every day of a month of 2026 (or its first `days`). */
export const month = (name: string, unit: string, value: (day: number) => string, n = 11, days = 30) => Array.from({ length: days }, (_, i) => rowOf(name, value(i + 1), unit, `2026-${String(n).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`))
/** What the values came to, checked by the wire's own schema. */
export const series = (rows: MeasuredRow[]) => seriesOf(rows).map((s) => MeasuredSeriesJson.parse(s))

export const NIGHT = series([
  ...month('Nightly run: start', 'time', () => '22:00'),
  ...month('Nightly run: end', 'time', (d) => (d === 30 ? '05:25' : '04:45')),
  ...month('Nightly run: records', 'records', (d) => (d === 30 ? '1200000' : '900000')),
])
export const END = NIGHT[1]!
export const SEARCH = series(month('Search: answer time', 'ms', (d) => (d === 12 ? '1200' : '500')))[0]!
/** The same search in December, slower. */
export const SLOWER = series(month('Search: answer time', 'ms', () => '617', 12, 31))[0]!

export const measurement = (now: MeasuredSeriesJson, over: Partial<Measurement> = {}): Measurement => ({ importId: ID(1), importedAt: '2026-12-23T09:00:00.000Z', series: now, before: null, change: null, places: [], ...over })
export const again = (before: MeasuredSeriesJson, now: MeasuredSeriesJson, over: Partial<Measurement> = {}): Measurement => measurement(now, { before, change: changeBetween(before, now), ...over })

/** A source of the kind `measurement`: a target for the search, set in November. */
export const measured = (over: Partial<RequirementSourceMeasurement> = {}) =>
  source({
    kind: 'measurement',
    name: SEARCH.name,
    refId: ID(9),
    quote: 'Today the search answers in 500 ms on average.',
    fileId: null,
    fileVersion: null,
    fileCurrentVersion: null,
    headingPath: null,
    fileState: null,
    measurement: { seen: SEARCH, limit: 600, share: 95, state: 'same', now: null, change: null, beyond: false, changedAt: null, ...over },
  })
export const MEASURED_AGAIN: Partial<RequirementSourceMeasurement> = { state: 'changed', now: SLOWER, change: changeBetween(SEARCH, SLOWER), beyond: true, changedAt: '2027-01-02T10:00:00.000Z' }
