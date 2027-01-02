/**
 * What stands in a file with the rows of the table of the runs (SEE-2, #2195): as a file with commas for a program or for a person in their language, as
 * the reports of the use have it, or with a JSON object on each line. The names of the columns of a program never change, and a file has those columns
 * that the table shows, in their order.
 */
import { SEVERITY_WORDS } from '@nexgile/agent-spec/own-questions'
import { type CsvLanguage, type CsvSeparator, csvRow, separatorFor } from '@nexgile/agent-runtime/usage'
import type { ROW_NUMBERS } from '@nexgile/agent-runtime/store'
import type { ShownRow } from '../routes/run-rows.ts'
import type { Column } from './columns.ts'

export const FILE_FORMATS = ['csv', 'jsonl'] as const
export type FileFormat = (typeof FILE_FORMATS)[number]

/** Money and scores are written to their last digit. `seconds`: for people, who calculate with them. Null: nobody has told it, or there is none. */
type Value = string | number | null | Date | { decimal: string } | { seconds: number | null } | readonly string[]
interface ForPrograms {
  id: string
  of(row: ShownRow): Value
}
interface ForPeople {
  en: string
  de: string
  of(row: ShownRow, words: Words): Value
}
interface Words {
  state: Record<ShownRow['run']['state'], string>
  startedBy: Record<ShownRow['startedBy'][number]['kind'], string>
  severity: typeof SEVERITY_WORDS.en
}
const WORDS: Record<CsvLanguage, Words> = {
  en: {
    state: { queued: 'Not begun yet', running: 'Under way', waiting: 'Waiting', paused: 'Paused', done: 'Done', failed: 'Failed', canceled: 'Broken off', overdue: 'Overdue' },
    startedBy: { person: 'A person', api: 'A program', schedule: 'A schedule', event: 'An event', workflow: 'A workflow' },
    severity: SEVERITY_WORDS.en,
  },
  de: {
    state: { queued: 'Noch nicht begonnen', running: 'Läuft', waiting: 'Wartet', paused: 'Angehalten', done: 'Fertig', failed: 'Fehlgeschlagen', canceled: 'Abgebrochen', overdue: 'Überfällig' },
    startedBy: { person: 'Eine Person', api: 'Ein Programm', schedule: 'Ein Zeitplan', event: 'Ein Ereignis', workflow: 'Ein Workflow' },
    severity: SEVERITY_WORDS.de,
  },
}

type Named = { id: string; title: string | null }
/** In the place of the id of a person whom a file does not name. */
const NOBODY = ''
/** The same row, in a file that names nobody: that a person has started it, and not who. Programs keep their names. */
export const withoutPeople = (row: ShownRow): ShownRow => ({
  ...row, people: [],
  startedBy: row.startedBy.flatMap((one, at) => (one.kind !== 'person' ? [one] : row.startedBy.findIndex(({ kind }) => kind === 'person') === at ? [{ kind: one.kind, id: NOBODY, name: null }] : [])),
})
/** The columns that say who it was. */
export const OF_PEOPLE: readonly Column[] = ['started_by', 'person']
const ids = (all: ReadonlyArray<{ id: string }>): string[] => all.map(({ id }) => id)
const titles = (all: readonly Named[]): string[] => all.map(({ id, title }) => title ?? id)
const money = (usd: string | null): Value => (usd === null ? null : { decimal: usd })
/** To four digits, as judges with whole numbers never need more. */
const scoreOf = ({ score }: ShownRow): Value => (score === null ? null : { decimal: String(Math.round(score * 10_000) / 10_000) })
/** As the table calls it. A conversation has the title that its person sees, and for everybody else only the name of its agent. */
const nameOf = ({ run, conversation }: ShownRow): string => run.subject ?? (conversation ? (conversation.title ?? conversation.agentTitle) : run.caseKey)

const same = (id: string, en: string, de: string, of: (row: ShownRow) => Value): { programs: ForPrograms[]; people: ForPeople[] } => ({ programs: [{ id, of }], people: [{ en, de, of }] })
const time = (id: 'worked' | 'waited' | 'first_word', en: string, de: string) => ({ programs: [{ id: `${id}_ms`, of: (row: ShownRow) => row.numbers[id] }], people: [{ en, de, of: (row: ShownRow) => ({ seconds: row.numbers[id] }) }] })
const several = (id: string, en: string, de: string, of: (row: ShownRow) => readonly Named[]) => ({ programs: [{ id, of: (row: ShownRow) => ids(of(row)) }, { id: `${id}_title`, of: (row: ShownRow) => titles(of(row)) }], people: [{ en, de, of: (row: ShownRow) => titles(of(row)) }] })

const FIRST = same('id', 'Number', 'Nummer', ({ id }) => id)
const CELLS: Record<Column, { programs: readonly ForPrograms[]; people: readonly ForPeople[] }> = {
  name: same('name', 'Name', 'Name', nameOf),
  state: { programs: [{ id: 'state', of: ({ run }) => run.state }], people: [{ en: 'State', de: 'Zustand', of: ({ run }, words) => words.state[run.state] }] },
  begun: same('begun_at', 'Begun', 'Begonnen', ({ firstAt }) => firstAt),
  last: same('last_at', 'Last message or run', 'Letzte Nachricht oder letzter Lauf', ({ lastAt }) => lastAt),
  ended: same('ended_at', 'Ended', 'Beendet', ({ run }) => run.endedAt),
  runs: { programs: [{ id: 'runs', of: ({ runs }) => runs }, { id: 'runs_in_all', of: (row) => row.of }], people: [{ en: 'Runs', de: 'Läufe', of: ({ runs }) => runs }, { en: 'Runs in all', de: 'Läufe insgesamt', of: (row) => row.of }] },
  errors: same('errors', 'With an error', 'Mit einem Fehler', ({ errors }) => errors),
  agent: several('workflow', 'Agent or workflow', 'Agent oder Workflow', ({ workflows }) => workflows),
  package: several('package', 'Package', 'Paket', ({ packages }) => packages),
  version: same('version', 'Version', 'Version', ({ versions }) => versions.map(({ version }) => version)),
  agents: several('agents', 'Agents at work', 'Agenten bei der Arbeit', ({ agents }) => agents),
  models: same('models', 'Models', 'Modelle', ({ models }) => models),
  tools: several('tools', 'Tools', 'Werkzeuge', ({ tools }) => tools),
  tool_calls: same('tool_calls', 'Calls of tools', 'Werkzeugaufrufe', ({ numbers }) => numbers.tool_calls),
  worked: time('worked', 'Worked, in seconds', 'Gearbeitet, in Sekunden'),
  waited: time('waited', 'Waited for people, in seconds', 'Auf Personen gewartet, in Sekunden'),
  first_word: time('first_word', 'Until the first word, in seconds', 'Bis zum ersten Wort, in Sekunden'),
  cost: same('cost_usd', 'Cost in USD', 'Kosten in USD', ({ costUsd }) => money(costUsd)),
  saved: same('saved_usd', 'Saved by caches, in USD', 'Durch Caches gespart, in USD', ({ savedUsd }) => money(savedUsd)),
  tokens: same('tokens', 'Tokens', 'Tokens', ({ numbers }) => numbers.tokens),
  tokens_in: same('tokens_in', 'Tokens in', 'Tokens hinein', ({ numbers }) => numbers.tokens_in),
  tokens_cached: same('tokens_cached', 'Of these, from the cache', 'Davon aus dem Cache', ({ numbers }) => numbers.tokens_cached),
  tokens_out: same('tokens_out', 'Tokens out', 'Tokens heraus', ({ numbers }) => numbers.tokens_out),
  tokens_thinking: same('tokens_thinking', 'Of these, for thinking', 'Davon zum Nachdenken', ({ numbers }) => numbers.tokens_thinking),
  score: same('score', 'Mark of the judges, 1 to 5', 'Wertung der Gutachter, 1 bis 5', scoreOf),
  mark: { programs: [{ id: 'marks_good', of: ({ marks }) => marks?.good ?? null }, { id: 'marks_bad', of: ({ marks }) => marks?.bad ?? null }], people: [{ en: 'People: good', de: 'Personen: gut', of: ({ marks }) => marks?.good ?? null }, { en: 'People: not good', de: 'Personen: nicht gut', of: ({ marks }) => marks?.bad ?? null }] },
  severity: { programs: [{ id: 'severity', of: ({ severity }) => severity }], people: [{ en: 'Worst find of a rule', de: 'Schwerster Fund einer Regel', of: ({ severity }, words) => severity && words.severity[severity] }] },
  error: same('error', 'Error', 'Fehler', ({ errorCodes }) => errorCodes),
  started_by: {
    programs: [{ id: 'started_by', of: ({ startedBy }) => startedBy.map(({ kind, id }) => (id === NOBODY ? kind : `${kind}:${id}`)) }, { id: 'started_by_name', of: ({ startedBy }) => startedBy.map(({ kind, name, id }) => name ?? (id === NOBODY ? kind : id)) }],
    people: [{ en: 'Started by', de: 'Gestartet von', of: ({ startedBy }, words) => startedBy.map(({ kind, name }) => name ?? words.startedBy[kind]) }],
  },
  person: { programs: [{ id: 'person', of: ({ people }) => ids(people) }, { id: 'person_name', of: ({ people }) => people.map(({ id, name }) => name ?? id) }], people: [{ en: 'In the name of', de: 'Im Namen von', of: ({ people }) => people.map(({ id, name }) => name ?? id) }] },
  tags: same('tags', 'Tags', 'Stichwörter', ({ tags }) => tags),
  cost_centre: several('cost_centre', 'Cost centre', 'Kostenstelle', ({ costCentres }) => costCentres),
  choices: {
    programs: [{ id: 'choices', of: ({ choices }) => choices.map(({ name, key }) => `${name}=${key}`) }, { id: 'choices_title', of: ({ choices }) => choices.map(({ key, title }) => title ?? key) }],
    people: [{ en: 'Choice of a connection', de: 'Auswahl einer Verbindung', of: ({ choices }) => choices.map(({ name, nameTitle, key, title }) => `${nameTitle ?? name}: ${title ?? key}`) }],
  },
  channel: same('channel', 'Chat program', 'Chatprogramm', ({ channels }) => channels),
  language: same('language', 'Language', 'Sprache', ({ languages }) => languages),
  files: same('files', 'Files', 'Dateien', ({ files }) => files),
  case: { programs: [{ id: 'case', of: ({ run }) => run.caseKey }, { id: 'case_id', of: ({ caseId }) => caseId }], people: [{ en: 'Case', de: 'Fall', of: ({ run }) => run.caseKey }] },
  conversation: { programs: [{ id: 'conversation', of: ({ conversation }) => conversation?.id ?? null }], people: [{ en: 'Conversation', de: 'Gespräch', of: ({ conversation }) => conversation && (conversation.title ?? conversation.id) }] },
}

/** Which column a number stands in, where a file can say that it is not whole. */
const COLUMN_OF: Partial<Record<(typeof ROW_NUMBERS)[number], Column>> = { worked: 'worked', tokens: 'tokens', tokens_in: 'tokens_in', tokens_cached: 'tokens_cached', tokens_out: 'tokens_out', tokens_thinking: 'tokens_thinking', saved: 'saved' }
/** The last column, for a file with such numbers: which of them are at least so large, because a run has not told its own. */
function atLeast(columns: readonly Column[]): Array<{ programs: readonly ForPrograms[]; people: readonly ForPeople[] }> {
  const numbers = columns.filter((column) => Object.values(COLUMN_OF).includes(column))
  if (numbers.length === 0) return []
  const untold = (row: ShownRow): Column[] => numbers.filter((column) => row.untold.some((name) => COLUMN_OF[name] === column))
  const heading = (language: CsvLanguage) => (row: ShownRow): string[] => untold(row).map((column) => CELLS[column].people[0]![language])
  return [{ programs: [{ id: 'at_least', of: (row) => untold(row).flatMap((column) => CELLS[column].programs.map(({ id }) => id)) }], people: [{ en: 'At least, for not every run has told it', de: 'Mindestens, denn nicht jeder Lauf hat es gemeldet', of: (row, words) => heading(words === WORDS.de ? 'de' : 'en')(row) }] }]
}

const all = (columns: readonly Column[]) => [FIRST, ...columns.map((column) => CELLS[column]), ...atLeast(columns)]
/** The names of a file for programs. */
export const fileColumns = (columns: readonly Column[]): string[] => all(columns).flatMap(({ programs }) => programs.map(({ id }) => id))

export interface FileForm {
  columns: readonly Column[]
  format: FileFormat
  /** Null: for a program. */
  language: CsvLanguage | null
  separator: CsvSeparator | null
  /** In which a person reads the times. */
  timeZone: string
}

/** The heading and the lines of a file. */
export function fileLines({ columns, format, language, separator, timeZone }: FileForm): { head: string; line(row: ShownRow): string } {
  if (format === 'jsonl') {
    const cells = all(columns).flatMap(({ programs }) => programs)
    const plain = (value: Value): unknown => (value === null || typeof value !== 'object' || value instanceof Date || Array.isArray(value) ? value : 'decimal' in value ? value.decimal : 'seconds' in value ? value.seconds : value)
    return { head: '', line: (row) => `${JSON.stringify(Object.fromEntries(cells.map(({ id, of }) => [id, plain(of(row))])))}\n` }
  }
  const sign = separator ?? separatorFor(language)
  // a spreadsheet takes `2026-12-28 14:05:09` for a time in every country
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const cell = (value: Value): string | number | { decimal: string } => {
    if (value === null) return ''
    if (typeof value !== 'object') return value
    if (value instanceof Date) return language === null ? value.toISOString() : parts.format(value)
    if ('seconds' in value) return value.seconds === null ? '' : { decimal: String(value.seconds / 1000) }
    if ('decimal' in value) return value
    // the end of a line stands in none of these texts, so a program can tell them apart
    return value.join(language === null ? '\n' : ', ')
  }
  if (language === null) {
    const cells = all(columns).flatMap(({ programs }) => programs)
    return { head: csvRow(cells.map(({ id }) => id), sign), line: (row) => csvRow(cells.map(({ of }) => cell(of(row))), sign) }
  }
  const words = WORDS[language]
  const cells = all(columns).flatMap(({ people }) => people)
  // without this mark, Excel takes the letters of a file for those of its own country
  return { head: `\ufeff${csvRow(cells.map((one) => one[language]), sign)}`, line: (row) => csvRow(cells.map(({ of }) => cell(of(row, words))), sign) }
}
