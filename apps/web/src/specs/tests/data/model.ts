/**
 * The words and rules of the pages of test data (OLD-8, docs/specs/test-data.md), without React: what each way, state, kind and rule is
 * called, what a row is there for, what a person can do with a set now, and the sentence of a refusal.
 */
import {
  TEST_DATA_LIMITS,
  type TestCaseData,
  type TestCaseDataBody,
  type TestDataCase,
  type TestDataChecks,
  type TestDataColumn,
  type TestDataColumnKind,
  type TestDataColumnRule,
  type TestDataFailure,
  type TestDataRow,
  type TestDataSetDetail,
  type TestDataState,
  type TestDataTableDecisions,
  type TestDataTableFacts,
  type TestDataUsedBy,
  type TestDataWay,
} from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, reasonOf } from '../../../shell/errors'
import { KIND_KEYS as PERSONAL_KEYS } from '../../personal-data/model'
import { specsProblem, type SpecsProblem } from '../../specs-errors'

export const TEST_DATA_FLAG = 'specs.test_data'

export type T = (key: string, values?: Record<string, unknown>) => string

export const WAY_KEYS: Readonly<Record<TestDataWay, { name: string; text: string }>> = {
  made_up: { name: 'specs.tests.data.way.madeUp', text: 'specs.tests.data.way.madeUpText' },
  harmless: { name: 'specs.tests.data.way.harmless', text: 'specs.tests.data.way.harmlessText' },
  real: { name: 'specs.tests.data.way.real', text: 'specs.tests.data.way.realText' },
}

export const STATE_KEYS: Readonly<Record<TestDataState, string>> = {
  draft: 'specs.tests.data.state.draft',
  uploading: 'specs.tests.data.state.uploading',
  reading: 'specs.tests.data.state.reading',
  deciding: 'specs.tests.data.state.deciding',
  working: 'specs.tests.data.state.working',
  stopped: 'specs.tests.data.state.stopped',
  checked: 'specs.tests.data.state.checked',
  ready: 'specs.tests.data.state.ready',
  failed: 'specs.tests.data.state.failed',
}

/** `wait`: a person has to do something. */
export const STATE_TONES: Readonly<Record<TestDataState, 'neutral' | 'good' | 'wait' | 'bad'>> = {
  draft: 'wait',
  uploading: 'neutral',
  reading: 'neutral',
  deciding: 'wait',
  working: 'neutral',
  stopped: 'bad',
  checked: 'wait',
  ready: 'good',
  failed: 'bad',
}

export const USED_BY_KEYS: Readonly<Record<TestDataUsedBy, string>> = { project: 'specs.tests.data.usedBy.project', editors: 'specs.tests.data.usedBy.editors' }

export const FAILURE_KEYS: Readonly<Record<TestDataFailure, string>> = {
  upload_rejected: 'specs.tests.data.failure.uploadRejected',
  upload_stopped: 'specs.tests.data.failure.uploadStopped',
  not_a_table: 'specs.tests.data.failure.notATable',
  no_rows: 'specs.tests.data.failure.noRows',
  too_many_rows: 'specs.tests.data.failure.tooManyRows',
  too_many_columns: 'specs.tests.data.failure.tooManyColumns',
  damaged_row: 'specs.tests.data.failure.damagedRow',
  too_slow: 'specs.tests.data.failure.tooSlow',
  no_room: 'specs.tests.data.failure.noRoom',
  files_deleted: 'specs.tests.data.failure.filesDeleted',
  failed: 'specs.tests.data.failure.failed',
}

const OTHER_KINDS: Readonly<Record<Exclude<TestDataColumnKind, keyof typeof PERSONAL_KEYS>, string>> = {
  number: 'specs.tests.data.kind.number',
  date: 'specs.tests.data.kind.date',
  code: 'specs.tests.data.kind.code',
  list: 'specs.tests.data.kind.list',
  text: 'specs.tests.data.kind.text',
  empty: 'specs.tests.data.kind.empty',
}
export const isPersonalKind = (kind: TestDataColumnKind): kind is keyof typeof PERSONAL_KEYS => Object.hasOwn(PERSONAL_KEYS, kind)
export const kindKey = (kind: TestDataColumnKind): string => (isPersonalKind(kind) ? PERSONAL_KEYS[kind].name : OTHER_KINDS[kind])

export const RULE_KEYS: Readonly<Record<TestDataColumnRule, string>> = {
  keep: 'specs.tests.data.rule.keep',
  mix: 'specs.tests.data.rule.mix',
  replace: 'specs.tests.data.rule.replace',
  shift: 'specs.tests.data.rule.shift',
  round: 'specs.tests.data.rule.round',
  remove: 'specs.tests.data.rule.remove',
}

// ---- the state of a set ----

const MOVING: readonly TestDataState[] = ['uploading', 'reading', 'working']
/** The server works on it: the page looks again by itself. */
export const isMoving = (state: TestDataState): boolean => MOVING.includes(state)

/** How long until the page looks again, in milliseconds: often at first, then every ten seconds. */
export const nextLook = (looks: number): number => Math.min(10_000, 1_000 * 1.5 ** Math.min(looks, 6))

/** The last day of real data that can be chosen, and the first one: `YYYY-MM-DD` in UTC, as the server counts. */
export const dayIn = (now: number, days: number): string => new Date(now + days * 86_400_000).toISOString().slice(0, 10)

// ---- what a made-up row is there for ----

const SIDE_KEYS: Readonly<Record<Exclude<TestDataCase['side'], 'other' | 'ordinary'>, string>> = {
  over: 'specs.tests.data.case.over',
  at: 'specs.tests.data.case.at',
  under: 'specs.tests.data.case.under',
  equal: 'specs.tests.data.case.equal',
  empty: 'specs.tests.data.case.empty',
}

/** "unpaid since just over 60", "the exception: date of birth exactly 80". */
export function caseText(t: T, one: Pick<TestDataCase, 'side' | 'column' | 'limit' | 'exception' | 'isMore'>): string {
  const values = { column: one.column ?? '', limit: one.limit ?? '' }
  const key = one.side === 'ordinary' ? 'specs.tests.data.case.ordinary' : one.side === 'other' ? (one.limit === null ? 'specs.tests.data.case.filled' : 'specs.tests.data.case.notEqual') : SIDE_KEYS[one.side]
  const words = t(key, values)
  const whole = one.exception === null ? words : t('specs.tests.data.case.exception', { words })
  return one.isMore ? t('specs.tests.data.case.more', { words: whole }) : whole
}

/** The row to have more of: the chosen one; with none chosen the first of which the rule says nothing, else the last with a case. Of several chosen ones it is not clear which. */
export function moreLike(rows: readonly TestDataRow[], chosen: ReadonlySet<number>): TestDataRow | null {
  const cases = rows.filter((r) => r.case !== null)
  if (chosen.size > 0) return chosen.size === 1 ? (cases.find((r) => chosen.has(r.number)) ?? null) : null
  return cases.find((r) => r.case!.outcome === 'unknown') ?? cases.at(-1) ?? null
}

/** The columns that the rules read, in the order in which the rows name them: "unpaid since" in days, "date of birth" in years. */
export function readColumns(rows: readonly TestDataRow[]): Array<{ key: string; column: string; since: 'days' | 'years' | null }> {
  const out = new Map<string, { key: string; column: string; since: 'days' | 'years' | null }>()
  for (const row of rows) for (const read of row.case?.reads ?? []) out.set(`${read.since ?? ''}:${read.column}`, { key: `${read.since ?? ''}:${read.column}`, column: read.column, since: read.since })
  return [...out.values()]
}

// ---- deciding about columns ----

/** What a person decides at first: what is proposed, or what was decided before. */
export function firstDecisions(facts: readonly TestDataTableFacts[], decided: readonly TestDataTableDecisions[] | null): TestDataTableDecisions[] {
  return facts.map((table, i) => {
    const before = decided?.[i]
    if (before && before.columns.length === table.columns.length) return before
    return { person: table.person, columns: table.columns.map((c) => ({ rule: c.proposal, step: c.proposal === 'round' ? defaultStep(c) : null, known: c.known })) }
  })
}

/** What `round` rounds to when nobody said: a date to the first of its month, a number to the nearest 10. */
export const defaultStep = (column: Pick<TestDataColumn, 'kind'>): 10 | 'month' => (column.kind === 'number' ? 10 : 'month')

/** Both ends of a link get the same rule, or the rows no longer fit: the change of one changes the others. */
export function changeRule(facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[], at: { table: number; column: number }, rule: TestDataColumnRule): TestDataTableDecisions[] {
  const root = (table: number, column: number): string => {
    const seen = new Set<string>()
    let [t, c] = [table, column]
    for (;;) {
      const link = facts[t]?.columns[c]?.link
      if (!link || seen.has(`${t}:${c}`)) return `${t}:${c}`
      seen.add(`${t}:${c}`)
      ;[t, c] = [link.table, link.column]
    }
  }
  const own = root(at.table, at.column)
  return decisions.map((table, t) => ({
    ...table,
    columns: table.columns.map((c, i) => {
      if (root(t, i) !== own) return c
      const column = facts[t]!.columns[i]!
      const isHere = t === at.table && i === at.column
      if (!isHere && !column.rules.includes(rule)) return c
      return { ...c, rule, step: rule === 'round' ? (c.step ?? defaultStep(column)) : null }
    }),
  }))
}

/** Whether a column belongs to others that change with it. */
export function linkedColumns(facts: readonly TestDataTableFacts[], at: { table: number; column: number }): Array<{ table: string; column: string }> {
  const own = facts[at.table]?.columns[at.column]
  const names: Array<{ table: string; column: string }> = []
  if (own?.link) names.push({ table: facts[own.link.table]?.name ?? '', column: facts[own.link.table]?.columns[own.link.column]?.name ?? '' })
  facts.forEach((table) => table.columns.forEach((c) => { if (c.link?.table === at.table && c.link.column === at.column) names.push({ table: table.name, column: c.name }) }))
  return names
}

/** What the last check says of a column, to mark it in the list. */
export function foundIn(checks: TestDataChecks | null, at: { table: number; column: number }): { personal: Array<{ kind: keyof typeof PERSONAL_KEYS; count: number }>; originals: number } {
  return {
    personal: (checks?.found ?? []).filter((f) => f.table === at.table && f.column === at.column).map(({ kind, count }) => ({ kind, count })),
    originals: (checks?.originals ?? []).filter((o) => o.table === at.table && o.column === at.column).reduce((sum, o) => sum + o.count, 0),
  }
}

// ---- a test case and its rows ----

export const dataBody = (items: TestCaseData['items']): TestCaseDataBody['items'] => items.map((i) => ({ setId: i.setId, table: i.table, rows: i.rows.map((r) => r.number) }))

export type AddRows = { items: TestCaseDataBody['items'] } | { fault: 'too_many_rows' | 'too_many_tables' }

/** The rows of a case with more of them: the same table is named once, and a row is there once. */
export function withRows(items: TestCaseDataBody['items'], add: { setId: string; table: number; rows: readonly number[] }): AddRows {
  const at = items.findIndex((i) => i.setId === add.setId && i.table === add.table)
  const rows = [...new Set([...(items[at]?.rows ?? []), ...add.rows])].sort((a, b) => a - b)
  if (rows.length > TEST_DATA_LIMITS.caseRows) return { fault: 'too_many_rows' }
  if (at === -1) return items.length >= CASE_TABLES ? { fault: 'too_many_tables' } : { items: [...items, { setId: add.setId, table: add.table, rows }] }
  return { items: items.map((item, i) => (i === at ? { ...item, rows } : item)) }
}
/** Tables that one test case names at most (`TestCaseDataBody`). */
export const CASE_TABLES = 10

// ---- files ----

export type FileFault = 'empty' | 'tooLarge' | 'notCsv' | 'tooMany' | 'twice' | 'name'

/** What a table is called: the file's name without its ending. */
export const tableName = (fileName: string): string => fileName.replace(/\.(csv|tsv|txt)$/i, '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 100)

/** What is wrong with the chosen files, before anything is sent. */
export function fileFault(files: readonly { name: string; size: number }[]): { fault: FileFault; name: string } | null {
  if (files.length > TEST_DATA_LIMITS.files) return { fault: 'tooMany', name: '' }
  const seen = new Set<string>()
  for (const f of files) {
    if (!/\.(csv|tsv|txt)$/i.test(f.name)) return { fault: 'notCsv', name: f.name }
    if (f.size === 0) return { fault: 'empty', name: f.name }
    const name = tableName(f.name)
    if (name === '') return { fault: 'name', name: f.name }
    if (seen.has(name.toLowerCase())) return { fault: 'twice', name }
    seen.add(name.toLowerCase())
  }
  return files.reduce((sum, f) => sum + f.size, 0) > TEST_DATA_LIMITS.bytes ? { fault: 'tooLarge', name: '' } : null
}

export const FILE_FAULT_KEYS: Readonly<Record<FileFault, string>> = {
  empty: 'specs.tests.data.upload.fault.empty',
  tooLarge: 'specs.tests.data.upload.fault.tooLarge',
  notCsv: 'specs.tests.data.upload.fault.notCsv',
  tooMany: 'specs.tests.data.upload.fault.tooMany',
  twice: 'specs.tests.data.upload.fault.twice',
  name: 'specs.tests.data.upload.fault.name',
}

// ---- refusals ----

/** `isStale`: what is shown is not what is there any more, so the page reads it again. */
export interface DataProblem extends SpecsProblem {
  stale?: boolean
}

const RULE_WORDS: Readonly<Record<string, string>> = {
  past: 'specs.tests.data.errors.past',
  too_late: 'specs.tests.data.errors.tooLate',
  required: 'specs.tests.data.errors.dayMissing',
  name_twice: 'specs.tests.data.upload.fault.twiceOne',
  decisions: 'specs.tests.data.errors.decisions',
  unknown_set: 'specs.tests.data.errors.setGone',
}

/** The sentence of a refused call: by its code and `details`, never by the English message. */
export function dataProblem(error: unknown): DataProblem {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'feature_disabled') return { key: 'specs.tests.data.errors.off', stale: true }
  if (code === 'conflict' && (reason === 'version' || reason === 'state')) return { key: 'specs.tests.data.errors.changed', stale: true }
  if (code === 'conflict' && reason === 'files_deleted') return { key: 'specs.tests.data.failure.filesDeleted', stale: true }
  if (code === 'forbidden' && reason === 'real_data_off') return { key: 'specs.tests.data.errors.realOff', stale: true }
  if (code === 'forbidden' && reason === 'owners_only') return { key: 'specs.tests.data.errors.ownersOnly', stale: true }
  if (code === 'payload_too_large') return { key: 'specs.tests.data.upload.fault.tooLarge', values: { max: TEST_DATA_LIMITS.bytes / 1024 / 1024 } }
  if (code === 'quota_exceeded') return { key: 'specs.tests.data.failure.noRoom' }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'test_data_per_project') return { key: 'specs.tests.data.errors.tooManySets', values: { max: detailNumber(error, 'max') ?? TEST_DATA_LIMITS.sets } }
  if (code === 'invalid_test_data') {
    const rule = detailString(error, 'rule')
    return { key: (rule && RULE_WORDS[rule]) || 'specs.tests.data.errors.invalid', values: { max: detailNumber(error, 'max') ?? TEST_DATA_LIMITS.realDays } }
  }
  return specsProblem(error)
}

/** What the person has to know of real data, on every page that shows it. */
export const isReal = (set: Pick<TestDataSetDetail, 'way'>): boolean => set.way === 'real'
