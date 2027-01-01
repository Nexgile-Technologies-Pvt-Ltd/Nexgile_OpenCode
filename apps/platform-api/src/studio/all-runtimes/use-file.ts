/**
 * A report of the use over all Runtimes as a table: a file for a spreadsheet, or for a program that reads it each month (SEE-4). One row for each of the finest
 * lines and none for a sum, so that whoever adds up a column has the whole. What does not add up, such as people and times, is true for its own row. A cell
 * is empty where no area tells the number, because it is not 0. The columns for a program are those of a Runtime's own report (`use/report.ts` there).
 */
import { STUDIO_USE_COLUMNS, STUDIO_USUAL_USE_COLUMNS, type StudioUseBy, type StudioUseColumn, type StudioUseKey, type StudioUseReport, type StudioUseSums } from '@nexgile/platform-client'
import { csvFile, csvLines, csvNumber, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { writeExcel, type Cell } from '../../specs/old-system-files/excel.ts'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'

/** A number of dollars or of points stays text until it is written, so that no digit of it is lost. */
export type Value = string | number | { readonly decimal: string } | null
export const decimal = (value: string | null): Value => (value === null ? null : { decimal: value })
/** At most so many digits after the point, and no zeros at its end. */
const rounded = (value: number, digits: number): Value => ({ decimal: String(Number(value.toFixed(digits))) })
const share = (part: number | null, all: number | null): Value => (part === null || !all ? null : rounded((part / all) * 100, 3))
const seconds = (ms: number | undefined): Value => (ms === undefined ? null : rounded(ms / 1_000, 3))

type Of<T> = (sums: StudioUseSums, total: StudioUseSums) => T
/** For a person: of a share stands how many of a hundred, and of a time its seconds. */
const FOR_PEOPLE: Readonly<Record<StudioUseColumn, Of<Value>>> = {
  runs: ({ runs }) => runs,
  all_runs: ({ allRuns }) => allRuns,
  talks: ({ talks }) => talks,
  people: ({ people }) => people,
  tokens: ({ tokensIn, tokensOut }) => (tokensIn === null || tokensOut === null ? null : tokensIn + tokensOut),
  tokens_in: ({ tokensIn }) => tokensIn,
  tokens_cached: ({ tokensCached }) => tokensCached,
  tokens_out: ({ tokensOut }) => tokensOut,
  tokens_thinking: ({ tokensThinking }) => tokensThinking,
  cost: ({ costUsd }) => decimal(costUsd),
  cost_per_run: ({ costUsd, runs }) => (costUsd === null || !runs ? null : rounded(Number(costUsd) / runs, 6)),
  cost_share: ({ costUsd }, total) => (costUsd === null ? null : share(Number(costUsd), Number(total.costUsd))),
  middle_time: ({ worked }) => seconds(worked?.middle),
  average_time: ({ worked }) => seconds(worked?.mean),
  p95_time: ({ worked }) => seconds(worked?.p95),
  first_word: ({ firstWord }) => seconds(firstWord?.middle),
  failed: ({ failed, allRuns }) => share(failed, allRuns),
  waited: ({ waited, allRuns }) => share(waited, allRuns),
  score: ({ score }) => (score ? { decimal: score.mean.toFixed(2) } : null),
  time_saved: ({ savedMinutes }) => (savedMinutes === null ? null : rounded(Number(savedMinutes) / 60, 2)),
}

/** For a program: every number that there is, in names and units that never change. A new one comes at the end. */
const FOR_PROGRAMS: ReadonlyArray<readonly [id: string, value: Of<Value>]> = [
  ['runs', ({ runs }) => runs],
  ['model_calls', ({ calls }) => calls],
  ['model_calls_without_price', ({ callsWithoutPrice }) => callsWithoutPrice],
  ['tokens_in', ({ tokensIn }) => tokensIn],
  ['tokens_cached', ({ tokensCached }) => tokensCached],
  ['tokens_out', ({ tokensOut }) => tokensOut],
  ['tokens_thinking', ({ tokensThinking }) => tokensThinking],
  ['cost_usd', ({ costUsd }) => decimal(costUsd)],
  ['people', ({ people }) => people],
  ['all_runs', ({ allRuns }) => allRuns],
  ['conversations', ({ talks }) => talks],
  ['runs_failed', ({ failed }) => failed],
  ['runs_waited', ({ waited }) => waited],
  ['middle_ms', ({ worked }) => worked?.middle ?? null],
  ['average_ms', ({ worked }) => worked?.mean ?? null],
  ['p95_ms', ({ worked }) => worked?.p95 ?? null],
  ['first_word_ms', ({ firstWord }) => firstWord?.middle ?? null],
  ['score', ({ score }) => (score ? { decimal: score.mean.toFixed(2) } : null)],
  ['saved_minutes', ({ savedMinutes }) => decimal(savedMinutes)],
]

type KeyOf<By extends StudioUseBy> = Extract<StudioUseKey, { by: By }>
type KeyCell<By extends StudioUseBy> = readonly [id: string, text: (key: KeyOf<By>, words: Words) => string]
const notTold = (name: string | null, words: Words): string => name ?? words('studio.use.notTold')
const at = (by: 'day' | 'week' | 'month') => [[by, ({ at: day }: { at: string }) => day]] as never
const KEYS: { readonly [By in StudioUseBy]: ReadonlyArray<KeyCell<By>> } = {
  runtime: [['runtime', ({ name }) => name]],
  area: [['runtime', ({ runtime }) => runtime.name], ['area', ({ area }) => area]],
  unit: [['unit', ({ unit }) => unit?.name ?? '']],
  package: [['package', (key) => key.package]],
  agent: [['agent_package', (key) => key.package], ['agent', ({ agent }, words) => notTold(agent, words)]],
  workflow: [['workflow_package', (key) => key.package], ['workflow', ({ workflow }, words) => notTold(workflow, words)]],
  release: [['release_package', (key) => key.package], ['release', ({ version }, words) => notTold(version, words)]],
  model: [['model', ({ model }, words) => notTold(model, words)]],
  person: [['payer_kind', ({ kind }, words) => words(`studio.use.payer.${kind}`)], ['payer', ({ name }) => name ?? ''], ['email', ({ email }) => email ?? '']],
  cost_centre: [['cost_centre', ({ costCentre }, words) => notTold(costCentre, words)]],
  day: at('day'), week: at('week'), month: at('month'),
}
/** The words of a program are the names themselves. No agent and no model can have brackets in its name. */
const NAMES: Words = (name) => (name === 'studio.use.notTold' ? '(not told)' : name.slice(name.lastIndexOf('.') + 1))

/** Those that somebody has chosen, each once and in their order. Null: one of them is no column. */
export function columnsAsked(columns: string | undefined): readonly StudioUseColumn[] | null {
  if (!columns) return STUDIO_USUAL_USE_COLUMNS
  const asked = [...new Set(columns.split(','))]
  return asked.every((one): one is StudioUseColumn => (STUDIO_USE_COLUMNS as readonly string[]).includes(one)) ? asked : null
}

export interface UseTable {
  /** For a workbook: what it is about, and the name of its only sheet. */
  title: string
  sheet: string
  heads: string[]
  rows: Value[][]
}

/** `columns` null: for a program. */
export function useTable({ days, beside, by, then, total, lines }: StudioUseReport, columns: readonly StudioUseColumn[] | null, english: Words = englishWords): UseTable {
  const words = columns ? english : NAMES
  const keys = [by, ...(then ? [then] : [])]
  const before = (column: StudioUseColumn): Array<readonly [string, Of<Value>]> => {
    const value: Of<Value> | null = column === 'runs' ? ({ before: one }) => one?.runs ?? null : column === 'cost' ? ({ before: one }) => decimal(one?.costUsd ?? null) : null
    return value && beside ? [[`${words(`studio.use.file.${column}`)}, ${beside.from} – ${beside.to}`, value]] : []
  }
  const values = columns ? columns.flatMap((column) => [[words(`studio.use.file.${column}`), FOR_PEOPLE[column]] as const, ...before(column)]) : FOR_PROGRAMS
  const cellsOf = (key: StudioUseKey): string[] => (KEYS[key.by] as ReadonlyArray<KeyCell<StudioUseBy>>).map(([, text]) => text(key, words))
  const row = (about: readonly StudioUseKey[], sums: StudioUseSums): Value[] => [days.from, days.to, ...about.flatMap(cellsOf), ...values.map(([, value]) => value(sums, total))]
  return {
    title: words('studio.use.title'), sheet: words('studio.use.file.sheet'),
    heads: [...['from', 'to', ...keys.flatMap((one) => KEYS[one].map(([id]) => id))].map((id) => words(`studio.use.file.${id}`)), ...values.map(([title]) => title)],
    rows: lines.flatMap((line) => (then ? line.lines.map((inner) => row([line.key, inner.key], inner.sums)) : [row([line.key], line.sums)])),
  }
}

/** Left out: for a program, with commas and without the mark by which Excel knows its letters. */
export function useCsv({ heads, rows }: UseTable, separator: CsvSeparator | undefined): string {
  const cells = rows.map((row) => row.map((value) => (value === null || typeof value === 'string' ? value : csvNumber(typeof value === 'number' ? value : value.decimal, separator))))
  return separator === undefined ? csvLines([heads, ...cells]) : csvFile([heads, ...cells], separator)
}

const LONG = 24
const SHORT = 14
export function useExcel({ title, sheet, heads, rows }: UseTable, now: number): Uint8Array<ArrayBuffer> {
  // a day is a day there too, as in the Console: a text that looks like one is in no group of days and no filter by month
  const isOfDays = heads.map((_, column) => rows.length > 0 && rows.every((row) => typeof row[column] === 'string' && /^\d{4}-\d\d-\d\d$/.test(row[column])))
  const cell = (value: Value, column: number): Cell => (value !== null && typeof value === 'object' ? Number(value.decimal) : isOfDays[column] ? { day: String(value) } : value)
  const isText = (column: number): boolean => rows.some((row) => typeof row[column] === 'string') && column > 1
  return writeExcel({
    title, at: new Date(now), goesOn: '…',
    sheets: [{ name: sheet, columns: heads.map((head, column) => ({ title: head, width: isText(column) ? LONG : SHORT })), rows: rows.map((row) => row.map(cell)) }],
  })
}
