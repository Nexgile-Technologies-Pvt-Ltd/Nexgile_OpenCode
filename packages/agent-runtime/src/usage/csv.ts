/**
 * A report of the use as a file with commas (CSV), as RFC 4180 describes it. For a program: names of columns that never change, a comma between
 * two cells and a point in a number. For a person, in their language: headings to read, and what their spreadsheet takes for a new cell and for a
 * number. Every number is written to its last digit, and there is no line with the sum.
 */
import type { UsageBy, UsageLine } from '../store/index.ts'

export const CSV_LANGUAGES = ['en', 'de'] as const
export type CsvLanguage = (typeof CSV_LANGUAGES)[number]

/**
 * What stands between two cells. A spreadsheet takes the sign that the region of the computer has for lists: a semicolon wherever a number is
 * written 1,5, and in Switzerland, where it is written 1.5 (`semicolon_point`). There a line with commas lands in one single cell.
 */
export const CSV_SEPARATORS = ['comma', 'semicolon', 'semicolon_point'] as const
export type CsvSeparator = (typeof CSV_SEPARATORS)[number]
/** For somebody who names their language and no sign. */
export const separatorFor = (language: CsvLanguage | null): CsvSeparator => (language === 'de' ? 'semicolon' : 'comma')

/** What the record does not know: how the packages and the settings name something now. Null: nothing has this name now. */
export interface UsageTitles {
  agent(packageName: string, id: string): string | null
  workflow(packageName: string, id: string): string | null
  package(name: string): string | null
  centre(id: string): string | null
  /** What the area calls one of several connections under one name of a package, and what it calls the name. Both null: nothing of its own. */
  choice(packageName: string, name: string, key: string): { nameTitle: string | null; title: string | null }
}

export type Cell = string | number | { readonly decimal: string }
interface Column {
  /** For a program. */
  id: string
  en: string
  de: string
  cell(line: UsageLine, words: Words, titles: UsageTitles): Cell
}

interface Words {
  person: string
  key: string
  gone: string
  people: string
  nobody: string
  /** Of somebody who has left. */
  number(n: string): string
  all: string
  itself: string
}
export const CSV_WORDS: Record<CsvLanguage, Words> = {
  en: { person: 'Person', key: 'Program', gone: 'Gone', people: 'People', nobody: 'Nobody', number: (n) => `Gone: person ${n}`, all: 'All people', itself: 'Times, events and tests' },
  de: { person: 'Person', key: 'Programm', gone: 'Nicht mehr da', people: 'Personen', nobody: 'Niemand', number: (n) => `Nicht mehr da: Person ${n}`, all: 'Alle Personen', itself: 'Zeiten, Ereignisse und Tests' },
}

const text = (id: string, en: string, de: string, cell: Column['cell']): Column => ({ id, en, de, cell })
const PACKAGE = text('package', 'Package', 'Paket', (line) => line.package!)
const AGENT = [text('agent', 'Agent', 'Agent', (line) => line.agent!), text('agent_title', 'Name of the agent', 'Name des Agenten', (line, _, titles) => (line.agent === '' ? '' : (titles.agent(line.package!, line.agent!) ?? '')))]
const WORKFLOW = [text('workflow', 'Workflow', 'Workflow', (line) => line.workflow!), text('workflow_title', 'Name of the workflow', 'Name des Workflows', (line, _, titles) => titles.workflow(line.package!, line.workflow!) ?? '')]
const RELEASE = text('release', 'Release', 'Release', (line) => line.release!.version ?? line.release!.id)
const MODEL = [text('connection', 'Connection', 'Verbindung', (line) => line.connection!), text('model', 'Model', 'Modell', (line) => line.model!)]
const DAY = text('day', 'Day', 'Tag', (line) => line.day!)
const PAYER = [
  text('payer_kind', 'For', 'Für', ({ payer }, words) => words[payer!.kind]),
  text('payer_id', 'ID', 'ID', ({ payer }) => payer!.id),
  text('payer', 'Person or program', 'Person oder Programm', ({ payer }, words) =>
    payer!.kind === 'gone' ? words.number(payer!.id) : payer!.kind === 'people' ? words.all : payer!.kind === 'nobody' ? words.itself : (payer!.name ?? '')),
  text('email', 'Email', 'E-Mail', ({ payer }) => payer!.email ?? ''),
]
const CENTRES = [
  // of a person with two, both: the report by everything has a line for each
  text('cost_centre', 'Cost centre', 'Kostenstelle', ({ centres }) => centres.filter((id) => id !== '').join(' + ')),
  text('cost_centre_title', 'Name of the cost centre', 'Name der Kostenstelle', ({ centres }, _, titles) => centres.map((id) => (id === '' ? '' : (titles.centre(id) ?? ''))).filter((title) => title !== '').join(' + ')),
]
const COLUMNS: Record<UsageBy, readonly Column[]> = {
  package: [PACKAGE, text('package_title', 'Name of the package', 'Name des Pakets', (line, _, titles) => titles.package(line.package!) ?? '')],
  agent: [PACKAGE, ...AGENT],
  workflow: [PACKAGE, ...WORKFLOW],
  release: [PACKAGE, RELEASE],
  model: MODEL,
  person: [...PAYER, ...CENTRES],
  cost_centre: CENTRES,
  day: [DAY],
  all: [...PAYER, ...CENTRES, PACKAGE, ...WORKFLOW, RELEASE, ...AGENT, ...MODEL],
}
const NUMBERS: readonly Column[] = [
  { id: 'runs', en: 'Runs', de: 'Läufe', cell: ({ runs }) => runs },
  { id: 'model_calls', en: 'Calls of models', de: 'Modellaufrufe', cell: ({ calls }) => calls },
  { id: 'model_calls_without_price', en: 'Calls without a price', de: 'Aufrufe ohne Preis', cell: ({ callsWithoutPrice }) => callsWithoutPrice },
  { id: 'tokens_in', en: 'Tokens in', de: 'Tokens hinein', cell: ({ tokensIn }) => tokensIn },
  { id: 'tokens_cached', en: 'Of these, from the cache', de: 'Davon aus dem Cache', cell: ({ tokensCached }) => tokensCached },
  { id: 'tokens_out', en: 'Tokens out', de: 'Tokens heraus', cell: ({ tokensOut }) => tokensOut },
  { id: 'tool_calls', en: 'Calls of tools', de: 'Werkzeugaufrufe', cell: ({ tools }) => tools },
  { id: 'cost_usd', en: 'Cost in USD', de: 'Kosten in USD', cell: ({ costUsd }) => ({ decimal: costUsd }) },
]

/** `cost_usd` alone adds up to what the month cost: these two say parts of it once more. */
const ACROSS: readonly Column[] = [
  { id: 'cost_usd_for_others', en: 'Of this, for other packages', de: 'Davon für andere Pakete', cell: ({ across }) => ({ decimal: across!.forOthers.costUsd }) },
  { id: 'cost_usd_in_others', en: 'Beside this, in other packages', de: 'Daneben in anderen Paketen', cell: ({ across }) => ({ decimal: across!.inOthers.costUsd }) },
]
const columnsOf = (by: UsageBy): Column[] => [...COLUMNS[by], ...NUMBERS, ...(by === 'package' ? ACROSS : [])]

export const usageColumns = (by: UsageBy): string[] => ['month', ...columnsOf(by).map(({ id }) => id)]

const signOf = (separator: CsvSeparator): string => (separator === 'comma' ? ',' : ';')

/** Spreadsheets take a cell for a formula when it begins with one of these, also in quotation marks. */
const IS_FORMULA = /^[\s'"]*[=+\-@\t\r\n＝＋－＠]/

/**
 * And for a day where people write 1.2.2026: a cost centre 10.12 becomes the 10th of December, and a release 1.2.0 the first of February 2000. A day that
 * somebody wrote with its whole year is one. A number has a comma there, or in Switzerland one point.
 */
const DAYS: Record<CsvSeparator, RegExp | null> = { comma: null, semicolon: /^\d{1,2}\.\d{1,2}(?:\.\d{0,3})?$/, semicolon_point: /^\d{1,2}\.\d{1,2}\.\d{0,3}$/ }

function cellOf(cell: Cell, separator: CsvSeparator): string {
  if (typeof cell === 'number') return String(cell)
  if (typeof cell === 'object') return cell.decimal.replace('.', separator === 'semicolon' ? ',' : '.')
  const safe = IS_FORMULA.test(cell) || DAYS[separator]?.test(cell) ? `'${cell}` : cell
  return safe.includes(signOf(separator)) || /["\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** One line of a file. No text in it becomes a formula or a day. */
export const csvRow = (cells: readonly Cell[], separator: CsvSeparator): string => `${cells.map((cell) => cellOf(cell, separator)).join(signOf(separator))}\r\n`

/** The file, a line at a time. `language` null: for a program. */
export function* usageCsv({ month, by, lines }: { month: string; by: UsageBy; lines: Iterable<UsageLine> }, titles: UsageTitles, language: CsvLanguage | null, separator = separatorFor(language)): Generator<string> {
  const words = CSV_WORDS[language ?? 'en']
  const columns = columnsOf(by)
  const row = (cells: Cell[]): string => csvRow(cells, separator)
  const head = language === null ? usageColumns(by) : [language === 'de' ? 'Monat' : 'Month', ...columns.map((column) => column[language])]
  // without this mark, Excel takes the letters of a file for those of its own country
  yield `${language === null ? '' : '\ufeff'}${row(head)}`
  // for a program, what kind of payer it is has a name of its own that never changes
  for (const line of lines) yield row([month, ...columns.map(({ id, cell }) => (language === null && id === 'payer_kind' ? line.payer!.kind : cell(line, words, titles)))])
}
