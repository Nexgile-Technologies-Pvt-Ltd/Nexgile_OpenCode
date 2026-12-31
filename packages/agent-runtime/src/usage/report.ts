/**
 * A report of the use as a table: which columns there are, what they are called, and what stands in each cell (SEE-4, #2197). The page, the files, the
 * email and the route for finance programs all take it from here. docs/agents/usage.md is the page.
 */
import type { UseBy, UseKey, UseLine, UseReport, UseSums } from '../store/index.ts'
import { type Cell, CSV_WORDS, type CsvLanguage, csvRow, type CsvSeparator, separatorFor, type UsageTitles } from './csv.ts'

/** What a report can say of a line, in the order in which a page offers it. */
export const USE_COLUMNS = [
  'runs', 'all_runs', 'talks', 'people', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'cost', 'cost_per_run', 'cost_share', 'middle_time', 'average_time', 'p95_time', 'first_word', 'failed', 'waited', 'score', 'time_saved',
] as const
export type UseColumn = (typeof USE_COLUMNS)[number]
/** What somebody sees who has chosen nothing. */
export const USUAL_USE_COLUMNS: readonly UseColumn[] = ['runs', 'talks', 'people', 'tokens', 'cost', 'middle_time', 'failed', 'waited', 'time_saved']

const FROM_RUNS: readonly UseColumn[] = ['all_runs', 'talks', 'middle_time', 'average_time', 'p95_time', 'failed', 'waited', 'time_saved']
/** What has to be read for these columns. */
export const asksOf = (columns: readonly UseColumn[]): { runs: boolean; firstWord: boolean; scores: boolean } =>
  ({ runs: columns.some((column) => FROM_RUNS.includes(column)), firstWord: columns.includes('first_word'), scores: columns.includes('score') })

type Text = Record<CsvLanguage, string>
interface Field {
  id: string
  title: Text
  /** `total`: of the whole report, for what is a part of it. */
  cell(line: UseLine['sums'], total: UseLine['sums']): Cell | null
}

const share = (part: number | undefined, all: number | undefined): Cell | null => (part === undefined || !all ? null : { decimal: String(Math.round((part / all) * 100_000) / 1_000) })
/** In seconds, as people read it. */
const seconds = (ms: number | undefined): Cell | null => (ms === undefined ? null : { decimal: String(ms / 1_000) })

/** For a person: each column as they have chosen it. Of a share stands how many of a hundred, and of a time its seconds. */
const FOR_PEOPLE: Readonly<Record<UseColumn, Field>> = {
  runs: { id: 'runs', title: { en: 'Runs', de: 'Läufe' }, cell: ({ runs }) => runs },
  all_runs: { id: 'all_runs', title: { en: 'Runs, also without a model', de: 'Läufe, auch ohne Modell' }, cell: ({ ofRuns }) => ofRuns?.all ?? null },
  talks: { id: 'talks', title: { en: 'Conversations', de: 'Gespräche' }, cell: ({ ofRuns }) => ofRuns?.talks ?? null },
  people: { id: 'people', title: { en: 'People', de: 'Personen' }, cell: ({ people }) => people },
  tokens: { id: 'tokens', title: { en: 'Tokens', de: 'Tokens' }, cell: ({ tokensIn, tokensOut }) => tokensIn + tokensOut },
  tokens_in: { id: 'tokens_in', title: { en: 'Tokens in', de: 'Tokens hinein' }, cell: ({ tokensIn }) => tokensIn },
  tokens_cached: { id: 'tokens_cached', title: { en: 'Of these, from the cache', de: 'Davon aus dem Cache' }, cell: ({ tokensCached }) => tokensCached },
  tokens_out: { id: 'tokens_out', title: { en: 'Tokens out', de: 'Tokens heraus' }, cell: ({ tokensOut }) => tokensOut },
  tokens_thinking: { id: 'tokens_thinking', title: { en: 'Of these, for thinking', de: 'Davon zum Nachdenken' }, cell: ({ tokensThinking }) => tokensThinking },
  cost: { id: 'cost', title: { en: 'Cost in USD', de: 'Kosten in USD' }, cell: ({ costUsd }) => ({ decimal: costUsd }) },
  cost_per_run: {
    id: 'cost_per_run', title: { en: 'Cost of a run in USD', de: 'Kosten eines Laufs in USD' },
    cell: ({ costUsd, runs }) => (runs ? { decimal: (Number(costUsd) / runs).toFixed(6).replace(/\.?0+$/, '') } : null),
  },
  cost_share: { id: 'cost_share', title: { en: 'Of the cost in %', de: 'Anteil an den Kosten in %' }, cell: ({ costUsd }, total) => share(Number(costUsd), Number(total.costUsd)) },
  middle_time: { id: 'middle_time', title: { en: 'Middle time in seconds', de: 'Mittlere Dauer in Sekunden' }, cell: ({ ofRuns }) => seconds(ofRuns?.worked?.middle) },
  average_time: { id: 'average_time', title: { en: 'Average time in seconds', de: 'Durchschnittliche Dauer in Sekunden' }, cell: ({ ofRuns }) => seconds(ofRuns?.worked?.mean) },
  p95_time: { id: 'p95_time', title: { en: '95 of 100 within seconds', de: '95 von 100 innerhalb von Sekunden' }, cell: ({ ofRuns }) => seconds(ofRuns?.worked?.p95) },
  first_word: { id: 'first_word', title: { en: 'First word after seconds', de: 'Erstes Wort nach Sekunden' }, cell: ({ firstWord }) => seconds(firstWord?.middle) },
  failed: { id: 'failed', title: { en: 'Failed in %', de: 'Fehlgeschlagen in %' }, cell: ({ ofRuns }) => share(ofRuns?.failed, ofRuns?.all) },
  waited: { id: 'waited', title: { en: 'Asked a person in %', de: 'Menschen gefragt in %' }, cell: ({ ofRuns }) => share(ofRuns?.waited, ofRuns?.all) },
  score: { id: 'score', title: { en: 'Score from 1 to 5', de: 'Note von 1 bis 5' }, cell: ({ score }) => (score ? { decimal: score.mean.toFixed(2) } : null) },
  time_saved: { id: 'time_saved', title: { en: 'Time saved in hours', de: 'Gesparte Zeit in Stunden' }, cell: ({ ofRuns }) => (ofRuns?.savedMinutes == null ? null : { decimal: String(Math.round((ofRuns.savedMinutes / 60) * 100) / 100) }) },
}

/** For a program: all of it, in names and units that never change. A new one comes at the end. */
const FOR_PROGRAMS: ReadonlyArray<Omit<Field, 'title'>> = [
  { id: 'runs', cell: ({ runs }) => runs },
  { id: 'model_calls', cell: ({ calls }) => calls },
  { id: 'model_calls_without_price', cell: ({ callsWithoutPrice }) => callsWithoutPrice },
  { id: 'tokens_in', cell: ({ tokensIn }) => tokensIn },
  { id: 'tokens_cached', cell: ({ tokensCached }) => tokensCached },
  { id: 'tokens_out', cell: ({ tokensOut }) => tokensOut },
  { id: 'tokens_thinking', cell: ({ tokensThinking }) => tokensThinking },
  { id: 'tool_calls', cell: ({ tools }) => tools },
  { id: 'cost_usd', cell: ({ costUsd }) => ({ decimal: costUsd }) },
  { id: 'people', cell: ({ people }) => people },
  { id: 'all_runs', cell: ({ ofRuns }) => ofRuns?.all ?? null },
  { id: 'conversations', cell: ({ ofRuns }) => ofRuns?.talks ?? null },
  { id: 'runs_failed', cell: ({ ofRuns }) => ofRuns?.failed ?? null },
  { id: 'runs_waited', cell: ({ ofRuns }) => ofRuns?.waited ?? null },
  { id: 'middle_ms', cell: ({ ofRuns }) => ofRuns?.worked?.middle ?? null },
  { id: 'average_ms', cell: ({ ofRuns }) => ofRuns?.worked?.mean ?? null },
  { id: 'p95_ms', cell: ({ ofRuns }) => ofRuns?.worked?.p95 ?? null },
  { id: 'first_word_ms', cell: ({ firstWord }) => firstWord?.middle ?? null },
  { id: 'score', cell: ({ score }) => (score ? { decimal: score.mean.toFixed(2) } : null) },
  { id: 'saved_minutes', cell: ({ ofRuns }) => (ofRuns?.savedMinutes == null ? null : { decimal: String(ofRuns.savedMinutes) }) },
]

interface KeyField<K extends UseKey> {
  id: string
  title: Text
  kind: 'text' | 'day'
  cell(key: K, titles: UsageTitles, language: CsvLanguage | null): Cell
}
const key = <K extends UseKey>(id: string, en: string, de: string, cell: KeyField<K>['cell'], kind: 'text' | 'day' = 'text'): KeyField<K> => ({ id, title: { en, de }, kind, cell })
const time = (by: 'day' | 'week' | 'month', en: string, de: string): Array<KeyField<Extract<UseKey, { by: 'day' }>>> => [key(by, en, de, ({ at }) => at, by === 'month' ? 'text' : 'day')]
const KEYS: { readonly [By in UseBy]: ReadonlyArray<KeyField<Extract<UseKey, { by: By }>>> } = {
  package: [key('package', 'Package', 'Paket', (line) => line.package), key('package_title', 'Name of the package', 'Name des Pakets', (line, titles) => titles.package(line.package) ?? '')],
  agent: [
    key('agent_package', 'Package of the agent', 'Paket des Agenten', (line) => line.package), key('agent', 'Agent', 'Agent', ({ agent }) => agent),
    key('agent_title', 'Name of the agent', 'Name des Agenten', (line, titles) => (line.agent === '' ? '' : (titles.agent(line.package, line.agent) ?? ''))),
  ],
  workflow: [
    key('workflow_package', 'Package of the workflow', 'Paket des Workflows', (line) => line.package), key('workflow', 'Workflow', 'Workflow', ({ workflow }) => workflow),
    key('workflow_title', 'Name of the workflow', 'Name des Workflows', (line, titles) => titles.workflow(line.package, line.workflow) ?? ''),
  ],
  release: [key('release_package', 'Package of the release', 'Paket des Releases', (line) => line.package), key('release', 'Release', 'Release', ({ version, release }) => version ?? release)],
  model: [key('connection', 'Connection', 'Verbindung', ({ connection }) => connection), key('model', 'Model', 'Modell', ({ model }) => model)],
  person: [
    key('payer_kind', 'For', 'Für', ({ kind }, _, language) => (language === null ? kind : CSV_WORDS[language][kind])),
    key('payer_id', 'ID', 'ID', ({ id }) => id),
    key('payer', 'Person or program', 'Person oder Programm', ({ kind, id, name }, _, language) => nameOfPayer({ kind, id, name }, language ?? 'en')),
    key('email', 'Email', 'E-Mail', ({ email }) => email ?? ''),
  ],
  cost_centre: [key('cost_centre', 'Cost centre', 'Kostenstelle', ({ costCentre }) => costCentre), key('cost_centre_title', 'Name of the cost centre', 'Name der Kostenstelle', ({ costCentre }, titles) => (costCentre === '' ? '' : (titles.centre(costCentre) ?? '')))],
  choice: [
    key('choice_package', 'Package of the choice', 'Paket der Auswahl', (line) => line.package), key('choice', 'Choice', 'Auswahl', ({ choices }) => choices.map(({ name, key: chosen }) => `${name}=${chosen}`).join(' ')),
    key('choice_title', 'Name of the choice', 'Name der Auswahl', ({ package: from, choices }, titles) => choices.map(({ name, key: chosen }) => ({ name, chosen, ...titles.choice(from, name, chosen) })).map(({ name, chosen, nameTitle, title }) => `${nameTitle ?? name}: ${title ?? chosen}`).join(' · ')),
  ],
  day: time('day', 'Day', 'Tag') as never,
  week: time('week', 'Week from Monday', 'Woche ab Montag') as never,
  month: time('month', 'Month', 'Monat') as never,
}

const nameOfPayer = ({ kind, id, name }: Pick<Extract<UseKey, { by: 'person' }>, 'kind' | 'id' | 'name'>, language: CsvLanguage): string => {
  const words = CSV_WORDS[language]
  return kind === 'gone' ? words.number(id) : kind === 'people' ? words.all : kind === 'nobody' ? words.itself : (name ?? '')
}

/** What a table is made of. `language` null: for a program, with everything that there is. */
export interface UseTableOptions {
  by: UseBy
  then: UseBy | null
  days: { from: string; to: string }
  /** What stands beside it is a column too, behind the one that it belongs to. For people only: the columns for a program never change. */
  beside?: { from: string; to: string } | null
  columns: readonly UseColumn[]
  titles: UsageTitles
  language: CsvLanguage | null
}
export interface UseTable {
  heads: Array<{ id: string; title: string; kind: 'text' | 'day' | 'number' }>
  rows: Iterable<ReadonlyArray<Cell | null>>
}

/** What a line knows of the days beside. */
const BEFORE: Partial<Record<UseColumn, Field['cell']>> = { runs: ({ before }) => before?.runs ?? null, cost: ({ before }) => (before ? { decimal: before.costUsd } : null) }
const besideOf = (column: UseColumn, { from, to }: { from: string; to: string }): Field[] => {
  const cell = BEFORE[column]
  const { id, title } = FOR_PEOPLE[column]
  return cell ? [{ id: `${id}_before`, title: { en: `${title.en}, ${from} to ${to}`, de: `${title.de}, ${from} bis ${to}` }, cell }] : []
}

const keysOf = <By extends UseBy>(by: By): ReadonlyArray<KeyField<UseKey>> => KEYS[by] as never

type Asked = Pick<UseTableOptions, 'by' | 'then' | 'language' | 'columns' | 'beside'>
/** What the columns are: those that say what a row is about, and those with its numbers. */
function columnsOf({ by, then, language, columns, beside = null }: Asked) {
  const keys = [by, ...(then ? [then] : [])].map((one) => keysOf(one))
  const values: ReadonlyArray<Pick<Field, 'id' | 'cell'> & { title?: Text }> = language === null ? FOR_PROGRAMS : columns.flatMap((column) => [FOR_PEOPLE[column], ...(beside ? besideOf(column, beside) : [])])
  const words = { from: { en: 'From', de: 'Von' }, to: { en: 'Until', de: 'Bis' } }
  const head = (id: string, title: Text | undefined, kind: UseTable['heads'][number]['kind']) => ({ id, title: language === null || !title ? id : title[language], kind })
  const heads = [head('from', words.from, 'day'), head('to', words.to, 'day'), ...keys.flat().map(({ id, title, kind }) => head(id, title, kind)), ...values.map(({ id, title }) => head(id, title, 'number'))]
  return { keys, values, heads }
}

/**
 * One row for each of the finest lines, so that whoever adds up a column has the whole, and none for a sum. What does not add up, such as people and
 * times, is true for its own row.
 */
export function useTable({ total, lines }: Pick<UseReport, 'total' | 'lines'>, options: UseTableOptions): UseTable {
  const { then, days, titles, language } = options
  const { keys, values, heads } = columnsOf(options)
  function* rows(): Generator<ReadonlyArray<Cell | null>> {
    const row = (about: readonly UseKey[], sums: UseSums) => [days.from, days.to, ...about.flatMap((one, index) => keys[index]!.map(({ cell }) => cell(one, titles, language))), ...values.map(({ cell }) => cell(sums, total))]
    for (const line of lines) {
      if (then === null) yield row([line.key], line.sums)
      else for (const one of line.lines) yield row([line.key, one.key], one.sums)
    }
  }
  return { heads, rows: rows() }
}

/** The table as a file with commas, a line at a time. For a person it begins with the mark by which Excel knows its letters. */
export function* useCsv({ heads, rows }: UseTable, language: CsvLanguage | null, separator: CsvSeparator = separatorFor(language)): Generator<string> {
  yield `${language === null ? '' : '\ufeff'}${csvRow(heads.map(({ title }) => title), separator)}`
  for (const row of rows) yield csvRow(row.map((cell) => cell ?? ''), separator)
}

/** The names of the columns for a program. */
export const useColumnsForPrograms = (by: UseBy, then: UseBy | null = null): string[] => columnsOf({ by, then, language: null, columns: [] }).heads.map(({ id }) => id)
