/**
 * The rehearsals of a spec that moves data (RPL-2), as data: the Enter a rehearsal form (what is typed, what stops it
 * from being sent, its request body), a CSV read into it, a duration's words, and the sentences of what the server
 * refuses. A rehearsal takes counts and sums only: the form has no field for a record, and a chosen file is read in
 * the browser (`parseRehearsalCsv`) and never sent, so a file of records leaves the person's machine in no case.
 *
 * Values stay text all the way: a sum such as `1048576.10` is compared digit by digit, never as a float.
 */
import { REHEARSAL_LIMITS, type CreateRehearsalBody, type RehearsalList } from '@nexgile/platform-client'
import { isMigrationDecimal, migrationCheckKey, type RehearsalCsv, type RehearsalCsvError, type RehearsalValue } from '@nexgile/spec-model/data-migration'
import { serverNow } from '../../server-clock'
import { codeOf } from '../../shell/errors'
import { typedNumber } from '../../format'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type CheckInfo = RehearsalList['checks'][number]

export interface Words {
  key: string
  values?: Record<string, string | number>
}

export interface RehearsalForm {
  /** `YYYY-MM-DD`. */
  heldOn: string
  records: string
  hours: string
  minutes: string
  /** What is typed for each check, by `migrationCheckKey` of its name. */
  values: Record<string, { old: string; new: string }>
  rejected: Array<{ rule: string; count: string }>
}

/** The day it is where the person is, as `<input type="date">` holds it. */
export function localDay(now: Date = new Date(serverNow())): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

export function emptyForm(today: string): RehearsalForm {
  return { heldOn: today, records: '', hours: '', minutes: '', values: {}, rejected: [] }
}

const WHOLE = /^\d{1,13}$/
/** A whole number as typed, or null: digits only, no separators. */
function whole(text: string, max: number): number | null {
  const trimmed = typedNumber(text)
  if (!WHOLE.test(trimmed)) return null
  const n = Number(trimmed)
  return n <= max ? n : null
}

const HOURS_MAX = REHEARSAL_LIMITS.durationSeconds / 3600

/** What stops the form from being sent, by field: `heldOn`, `records`, `duration`, `check:<key>`, `rule:<id>`. */
export function formFaults(form: RehearsalForm, { checks, rules }: Pick<RehearsalList, 'checks' | 'rules'>, today: string): Map<string, Words> {
  const faults = new Map<string, Words>()
  const day = form.heldOn
  const real = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`))
  if (!real || day < '2000-01-01') faults.set('heldOn', { key: 'specs.migration.form.dayWrong' })
  else if (day > today) faults.set('heldOn', { key: 'specs.migration.form.dayFuture' })
  if (whole(form.records, REHEARSAL_LIMITS.records) === null) faults.set('records', { key: 'specs.migration.form.recordsWrong' })
  if (durationOf(form) === null) faults.set('duration', { key: 'specs.migration.form.durationWrong' })
  for (const check of checks) {
    const key = migrationCheckKey(check.name)
    const typed = form.values[key]
    const [before, after] = [typed?.old.trim() ?? '', typed?.new.trim() ?? '']
    if (!before && !after) continue
    if (!before || !after) faults.set(`check:${key}`, { key: 'specs.migration.form.valueMissing' })
    else if (!isMigrationDecimal(before) || !isMigrationDecimal(after)) faults.set(`check:${key}`, { key: 'specs.migration.form.valueWrong' })
  }
  for (const { rule, count } of form.rejected) {
    if (!rules.some((r) => r.id === rule)) faults.set(`rule:${rule}`, { key: 'specs.migration.form.ruleGone' })
    else if (whole(count, REHEARSAL_LIMITS.records) === null) faults.set(`rule:${rule}`, { key: 'specs.migration.form.countWrong' })
  }
  return faults
}

/** The seconds of the hours and minutes typed; null when neither is, or one is not a whole number. */
export function durationOf(form: Pick<RehearsalForm, 'hours' | 'minutes'>): number | null {
  if (!form.hours.trim() && !form.minutes.trim()) return null
  const hours = form.hours.trim() ? whole(form.hours, HOURS_MAX) : 0
  const minutes = form.minutes.trim() ? whole(form.minutes, 59) : 0
  if (hours === null || minutes === null) return null
  const seconds = hours * 3600 + minutes * 60
  return seconds <= REHEARSAL_LIMITS.durationSeconds ? seconds : null
}

/** The values typed whole and right, under the document's names (what the form judges as the person types). */
export function valuesOf(form: RehearsalForm, checks: readonly CheckInfo[]): RehearsalValue[] {
  return checks.flatMap((check) => {
    const typed = form.values[migrationCheckKey(check.name)]
    const [before, after] = [typed?.old.trim() ?? '', typed?.new.trim() ?? '']
    return isMigrationDecimal(before) && isMigrationDecimal(after) ? [{ name: check.name, old: before, new: after }] : []
  })
}

/** The request's body of a form without faults. */
export function rehearsalBody(form: RehearsalForm, checks: readonly CheckInfo[]): CreateRehearsalBody {
  return {
    heldOn: form.heldOn,
    records: Number(typedNumber(form.records)),
    durationSeconds: durationOf(form) ?? 0,
    checks: valuesOf(form, checks),
    ...(form.rejected.length > 0 ? { rejected: form.rejected.map((r) => ({ rule: r.rule, count: Number(typedNumber(r.count)) })) } : {}),
  }
}

/** The form with a CSV's values over its own (the rows a file does not name stay). */
export function withCsv(form: RehearsalForm, csv: Extract<RehearsalCsv, { ok: true }>): RehearsalForm {
  if (csv.kind === 'checks') {
    const values = { ...form.values }
    for (const v of csv.checks) values[migrationCheckKey(v.name)] = { old: v.old, new: v.new }
    return { ...form, values }
  }
  const named = new Set(csv.rejected.map((r) => r.rule))
  return { ...form, rejected: [...form.rejected.filter((r) => !named.has(r.rule)), ...csv.rejected.map((r) => ({ rule: r.rule, count: String(r.count) }))] }
}

export const CSV_ERROR_KEYS: Readonly<Record<RehearsalCsvError, string>> = {
  header: 'specs.migration.csv.header',
  columns: 'specs.migration.csv.columns',
  empty: 'specs.migration.csv.empty',
  too_long: 'specs.migration.csv.tooLong',
  unknown_check: 'specs.migration.csv.unknownCheck',
  unknown_rule: 'specs.migration.csv.unknownRule',
  number: 'specs.migration.csv.number',
  twice: 'specs.migration.csv.twice',
  cells: 'specs.migration.csv.cells',
}

/** "1 h 30 min", "45 min", "under 1 min". */
export function durationWords(seconds: number): Words {
  const minutes = Math.round(seconds / 60)
  if (minutes === 0) return { key: 'specs.migration.duration.underMinute' }
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  if (hours === 0) return { key: 'specs.migration.duration.minutes', values: { minutes } }
  return rest === 0 ? { key: 'specs.migration.duration.hours', values: { hours } } : { key: 'specs.migration.duration.hoursMinutes', values: { hours, minutes: rest } }
}

export interface RehearsalProblem extends SpecsProblem {
  /** The document changed since the form opened: the form reads its checks and rules again. */
  changed?: boolean
}

/** The sentence of a rehearsal the server did not take, or did not delete. */
export function rehearsalProblem(error: unknown): RehearsalProblem {
  const code = codeOf(error)
  if (code === 'rehearsal_no_checks') return { key: 'specs.migration.errors.noChecks', changed: true }
  if (code === 'limit_reached') return { key: 'specs.migration.errors.limit', values: { max: REHEARSAL_LIMITS.perSpec } }
  if (code === 'phase_approved') return { key: 'specs.migration.errors.kept' }
  if (code === 'validation_failed') {
    const details = (error as { details?: unknown }).details
    const reasons = Array.isArray(details) ? details.map((d: { reason?: unknown } | null) => d?.reason) : []
    if (reasons.includes('unknown_check') || reasons.includes('unknown_rule')) return { key: 'specs.migration.errors.changed', changed: true }
    return { key: 'specs.migration.errors.invalid' }
  }
  return specsProblem(error)
}
