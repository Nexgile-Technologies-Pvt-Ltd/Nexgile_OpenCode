/**
 * IMP-8: the page Measurements as data: the words of a value, of a change and of a refused file, which measurements a target can
 * be made of, and the sentence a margin comes to before it is suggested (`@nexgile/spec-model/measured-targets`, which the
 * platform writes it with too).
 */
import { MEASUREMENT_LIMITS, type MeasuredChangeJson, type MeasuredSeriesJson, type MeasuredTargetProblem, type Measurement, type MeasurementColumn, type MeasurementFault, type Spec } from '@nexgile/platform-client'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { hasTarget, kindOfMeasurement, MARGIN_LIMITS, marginUnitOf, measuredTarget, measuredTargetProblems, measuredText, periodText, SYSTEM_WORDS, wordsOfTarget } from '@nexgile/spec-model/measured-targets'
import { growthInAYear, isWorse, type MeasuredSeries } from '@nexgile/spec-model/measurements'
import { formatNumber, typedNumber } from '../../format'
import { codeOf, detailsOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type MeasurementsProblem = SpecsProblem & { /** What the page shows is no longer what is there: it reads again. */ stale?: boolean }
export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** `640 ms`, `05:25`, `1,200,000`. */
export const valueWords = (value: number, of: Pick<MeasuredSeriesJson, 'dimension'>): string => measuredText(value, of.dimension, 'en')
/** `November 2026`, `1 to 20 November 2026`. */
export const periodWords = (of: { from: string; to: string }): string => periodText(of, 'en')

/** `slower by 18%`, `40 minutes later`. */
export function changeWords(change: MeasuredChangeJson, { dimension }: Pick<MeasuredSeriesJson, 'dimension'>): Words {
  if ('minutes' in change) {
    if (change.minutes === 0) return { key: 'specs.measurements.change.sameTime' }
    return { key: change.minutes > 0 ? 'specs.measurements.change.later' : 'specs.measurements.change.earlier', values: { count: Math.abs(change.minutes) } }
  }
  if (change.percent === 0) return { key: 'specs.measurements.change.same' }
  const isMore = change.percent > 0
  const key = dimension === 'duration' ? (isMore ? 'specs.measurements.change.slower' : 'specs.measurements.change.faster') : isMore ? 'specs.measurements.change.more' : 'specs.measurements.change.less'
  return { key, values: { percent: formatNumber(Math.abs(change.percent)) } }
}
export const isChangeWorse = (change: MeasuredChangeJson | null): boolean => isWorse(change)

/** By how many percent a size or a number grows in a year; null when the values do not say, or it does not grow. */
export const growthOf = (series: MeasuredSeriesJson): number | null => {
  const growth = growthInAYear(series)
  return growth !== null && growth > 0 ? growth : null
}

export const canHaveTarget = (series: MeasuredSeriesJson): boolean => hasTarget(kindOfMeasurement(series))

// ---- a file that is refused ----

export const FAULT_KEYS = {
  not_a_table: 'specs.measurements.fault.notATable',
  empty: 'specs.measurements.fault.empty',
  column_missing: 'specs.measurements.fault.columnMissing',
  column_twice: 'specs.measurements.fault.columnTwice',
  column_unknown: 'specs.measurements.fault.columnUnknown',
  personal_data: 'specs.measurements.fault.personalData',
  cells: 'specs.measurements.fault.cells',
  characters: 'specs.measurements.fault.characters',
  too_long: 'specs.measurements.fault.tooLong',
  name_missing: 'specs.measurements.fault.nameMissing',
  unit_unknown: 'specs.measurements.fault.unitUnknown',
  value_not_read: 'specs.measurements.fault.valueNotRead',
  period_not_read: 'specs.measurements.fault.periodNotRead',
  units_mixed: 'specs.measurements.fault.unitsMixed',
  period_ahead: 'specs.measurements.fault.periodAhead',
  too_many_rows: 'specs.measurements.fault.tooManyRows',
  too_many_names: 'specs.measurements.fault.tooManyNames',
} as const satisfies Record<MeasurementFault, string>
const isFault = (reason: string | undefined): reason is MeasurementFault => reason !== undefined && Object.hasOwn(FAULT_KEYS, reason)

/** What stops a file or a change here: the line and the column of a fault, never a value of the file. */
export function measurementsProblem(error: unknown): MeasurementsProblem {
  const reason = reasonOf(error)
  if (isFault(reason)) {
    const d = detailsOf(error) as { column?: unknown; row?: unknown; most?: unknown }
    const values = { column: typeof d.column === 'string' ? d.column : '', row: typeof d.row === 'number' ? formatNumber(d.row) : '', max: typeof d.most === 'number' ? formatNumber(d.most) : '' }
    // bytes that are no text have no line
    if (reason === 'characters' && values.row === '') return { key: 'specs.measurements.fault.encoding' }
    // a whole column with names of people
    if (reason === 'personal_data' && values.row === '') return { key: 'specs.measurements.fault.personalColumn', values }
    return { key: FAULT_KEYS[reason], values }
  }
  if (reason === 'targets_waiting') return { key: 'specs.measurements.errors.waiting' }
  if (reason === 'targets_there') return { key: 'specs.measurements.errors.there' }
  if (reason === 'document_changed') return { key: 'specs.measurements.errors.documentChanged' }
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.measurements.errors.off', stale: true }
  if (code === 'document_locked') return { key: 'specs.measurements.errors.locked' }
  if (code === 'limit_reached') return { key: 'specs.measurements.errors.tooMany', values: { max: formatNumber(MEASUREMENT_LIMITS.imports) } }
  if (code === 'payload_too_large') return { key: 'specs.measurements.errors.tooLarge' }
  if (code === 'not_found') return { key: 'specs.measurements.errors.gone', stale: true }
  return specsProblem(error)
}

// ---- targets ----

export interface TargetRow {
  isChosen: boolean
  /** As it is typed: percent, or minutes for a time of day. */
  margin: string
  what: string
  measuredBy: string
}
export const EMPTY_ROW: TargetRow = { isChosen: false, margin: '', what: '', measuredBy: '' }

export const marginIn = (series: Pick<MeasuredSeriesJson, 'dimension'>): 'percent' | 'minutes' => marginUnitOf(series.dimension)

/** The number of a margin, or null for something else and for one out of range. */
export function marginOf(text: string, series: Pick<MeasuredSeriesJson, 'dimension'>): number | null {
  const typed = typedNumber(text).replace(/^\+/, '').replace('−', '-')
  if (!/^-?\d{1,4}(?:[.,]\d{1,2})?$/.test(typed)) return null
  const n = Number(typed.replace(',', '.'))
  const { min, max } = MARGIN_LIMITS[marginIn(series)]
  return n >= min && n <= max ? n : null
}
export const marginRange = (series: Pick<MeasuredSeriesJson, 'dimension'>) => MARGIN_LIMITS[marginIn(series)]

/** A criterion that a document has from a measurement already: the new target takes its place, and calls things as it does. */
export interface TargetThere {
  anchor: string
  words: { what: string; called: string } | null
}
/** Those of a document, by the key of their measurement. */
export function targetsThere(measurements: readonly Measurement[], document: { id: string; markdown: string; language: SpecLanguage } | null): Map<string, TargetThere> {
  const found = new Map<string, TargetThere>()
  if (!document) return found
  const criteria = new Map(parseRequirementsMd(document.markdown).requirements.flatMap((r) => r.criteria.map((c) => [c.id, c.text] as const)))
  for (const { series, places } of measurements) {
    const text = (anchor: string) => criteria.get(anchor)
    const place = places.findLast((p) => p.documentId === document.id && !p.proposed && text(p.anchor) !== undefined)
    if (place) found.set(series.key, { anchor: place.anchor, words: wordsOfTarget(text(place.anchor)!, series, document.language) })
  }
  return found
}
/** What the sentences call the system: as somebody typed it, else as the chosen targets that are there do. */
export const calledIn = (typed: string, chosen: ReadonlyArray<TargetThere | undefined>): string => typed.trim() || (chosen.find((t) => t?.words)?.words?.called ?? '')

/** The sentence a margin comes to, with what the checks say about it; null until there is a margin. `all`: when a run starts and how much it works through comes from its other names. */
export function previewOf(series: MeasuredSeriesJson, row: TargetRow, all: readonly MeasuredSeriesJson[], of: { language: SpecLanguage; called: string; there?: TargetThere | undefined }): { text: string; problems: string[] } | null {
  const margin = marginOf(row.margin, series)
  if (margin === null) return null
  const what = row.what.trim() || of.there?.words?.what
  const target = measuredTarget({ language: of.language, called: of.called.trim() || SYSTEM_WORDS[of.language], series: series as MeasuredSeries, around: all as readonly MeasuredSeries[], margin, ...(what ? { what } : {}) })
  return target && { text: target.text, problems: measuredTargetProblems(target.text, of.language) }
}

export const TARGET_PROBLEM_KEYS = {
  not_found: 'specs.measurements.targets.problem.notFound',
  no_target: 'specs.measurements.targets.problem.noTarget',
  margin: 'specs.measurements.targets.problem.margin',
  words: 'specs.measurements.targets.problem.words',
  twice: 'specs.measurements.targets.problem.twice',
} as const satisfies Record<MeasuredTargetProblem, string>

/** What the platform says of single targets of a refused call, by their place in it. */
export function targetProblems(error: unknown): Map<number, Words> {
  const { targets } = (detailsOf(error) ?? {}) as { targets?: unknown }
  const found = new Map<number, Words>()
  if (!Array.isArray(targets)) return found
  for (const t of targets as Array<{ index?: unknown; problem?: unknown; detail?: unknown } | null>)
    if (typeof t?.index === 'number' && typeof t.problem === 'string' && Object.hasOwn(TARGET_PROBLEM_KEYS, t.problem)) found.set(t.index, { key: TARGET_PROBLEM_KEYS[t.problem as MeasuredTargetProblem], values: { words: typeof t.detail === 'string' ? t.detail : '' } })
  return found
}

/** The specs with a requirements document, by their titles. */
export const specsWithRequirements = (specs: readonly Spec[]): Array<{ id: string; title: string; slug: string; documentId: string }> =>
  specs
    .flatMap((s) => {
      const document = s.documents.find((d) => d.kind === 'requirements')
      return document ? [{ id: s.id, title: s.title, slug: s.slug, documentId: document.id }] : []
    })
    .sort((a, b) => a.title.localeCompare(b.title))

/** The requirements of a measurement that wait for a look, or do not hold any more. */
export const openPlaces = (m: Pick<Measurement, 'places'>): number => m.places.filter((p) => p.changed || p.beyond).length

export const COLUMN_KEYS = {
  name: 'specs.measurements.file.name',
  value: 'specs.measurements.file.value',
  unit: 'specs.measurements.file.unit',
  period: 'specs.measurements.file.period',
  source: 'specs.measurements.file.source',
} as const satisfies Record<MeasurementColumn, string>
