/** A list of starts as a file (#2215): the table back, with what came of each of its lines. docs/agents/start-lists.md#the-table-back is the page. */
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { EndOfRun, StartLineState, StartListRow } from '@nexgile/agent-runtime/store'
import { type CsvLanguage, csvRow, type CsvSeparator } from '@nexgile/agent-runtime/usage'
import { startOf } from '@nexgile/agent-spec/cut'
import { writeRows } from '@nexgile/agent-spec/file-templates'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { toldOf } from '../runs/told.ts'
import type { ShownLine } from './start-lists.ts'

/** Without a language. Those of the table and of the result stand between and behind them. */
export const COLUMNS = ['line', 'state', 'reason', 'problems', 'case', 'ended_at', 'cost_usd', 'run', 'address'] as const

const HEADS: Record<CsvLanguage, Record<(typeof COLUMNS)[number], string>> = {
  en: { line: 'Line', state: 'State', reason: 'Why no run began', problems: 'What does not fit', case: 'Case', ended_at: 'Ended', cost_usd: 'Cost (US$)', run: 'Run', address: 'Page of the run' },
  de: { line: 'Zeile', state: 'Stand', reason: 'Warum kein Lauf begann', problems: 'Was nicht passt', case: 'Vorgang', ended_at: 'Beendet', cost_usd: 'Kosten (US$)', run: 'Lauf', address: 'Seite des Laufs' },
}
const STATES: Record<CsvLanguage, Record<StartLineState, string>> = {
  en: { not_begun: 'Not begun yet', working: 'Under way', waits: 'Waiting', done: 'Done', failed: 'Failed', canceled: 'Broken off', refused: 'No run began', left_out: 'Left out' },
  de: { not_begun: 'Noch nicht begonnen', working: 'Läuft', waits: 'Wartet', done: 'Fertig', failed: 'Fehlgeschlagen', canceled: 'Abgebrochen', refused: 'Kein Lauf hat begonnen', left_out: 'Ausgelassen' },
}
const REASONS: Record<CsvLanguage, Readonly<Record<string, string>>> = {
  en: {
    input_wrong: 'The line does not fit the form', no_case_key: 'The value that names the case is missing', case_key_hidden: 'The value that names the case is one that this area hides', content_refused: 'A check of the area refused it',
    case_taken: 'The case has a run of somebody else', other_choice: 'The case began with another connection', other_input: 'The case began with other values',
  },
  de: {
    input_wrong: 'Die Zeile passt nicht zum Formular', no_case_key: 'Der Wert fehlt, nach dem der Vorgang heißt', case_key_hidden: 'Den Wert, nach dem der Vorgang heißt, verbirgt dieser Bereich', content_refused: 'Eine Prüfung des Bereichs hat sie abgelehnt',
    case_taken: 'Der Vorgang hat einen Lauf von jemand anderem', other_choice: 'Der Vorgang begann mit einer anderen Verbindung', other_input: 'Der Vorgang begann mit anderen Werten',
  },
}
const PROBLEMS: Record<CsvLanguage, Readonly<Record<string, string>>> = {
  en: {
    formula: 'a formula or an error of the spreadsheet', not_a_number: 'no number', not_whole: 'no whole number', not_yes_no: 'neither yes nor no', not_an_option: 'none of the values that are possible', not_a_day: 'no day', not_a_moment: 'no day with a time',
    not_a_list: 'no list', other_currency: 'another currency', digits_lost: 'the last digits are lost', too_many_cells: 'more cells than headings', missing: 'missing', wrong_kind: 'another kind of value', too_small: 'too small', too_large: 'too large',
    too_short: 'too short', too_long: 'too long', not_possible: 'not possible', wrong_digit: 'the check digits do not fit', hidden: 'hidden in this area',
  },
  de: {
    formula: 'eine Formel oder ein Fehler der Tabelle', not_a_number: 'keine Zahl', not_whole: 'keine ganze Zahl', not_yes_no: 'weder ja noch nein', not_an_option: 'keiner der möglichen Werte', not_a_day: 'kein Tag', not_a_moment: 'kein Tag mit Uhrzeit',
    not_a_list: 'keine Liste', other_currency: 'eine andere Währung', digits_lost: 'die letzten Ziffern sind verloren', too_many_cells: 'mehr Zellen als Überschriften', missing: 'fehlt', wrong_kind: 'eine andere Art von Wert', too_small: 'zu klein',
    too_large: 'zu groß', too_short: 'zu kurz', too_long: 'zu lang', not_possible: 'nicht möglich', wrong_digit: 'die Prüfziffern passen nicht', hidden: 'in diesem Bereich verborgen',
  },
}
const NAMES: Record<CsvLanguage, string> = { en: 'Starts', de: 'Starts' }

/** So many runs are read at the same time. */
const AT_ONCE = 8
/** Of what a run began with and of what it has given. A file for a person is no place for more. */
const MOST_BYTES = 256 * 1024
/** A cell of Excel holds no more. */
const MOST_SIGNS = 32_000

interface Values {
  input: JsonObject
  output: Json
}
const NOTHING: Values = { input: {}, output: null }
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const at = (value: Json | undefined, path: readonly string[]): Json | undefined => path.reduce<Json | undefined>((inside, name) => (isObject(inside) && Object.hasOwn(inside, name) ? inside[name] : undefined), value)
const textOf = (value: Json | undefined): string => (value === undefined || value === null ? '' : typeof value === 'string' ? value : Array.isArray(value) && value.every((one) => typeof one !== 'object') ? value.join('; ') : typeof value === 'object' ? JSON.stringify(value) : String(value))

/** What each of these runs began with and has given, as far as this caller may read it. */
async function valuesOf(runtime: Runtime, { area, runs, ends, caller }: { area: string; runs: readonly string[]; ends: ReadonlyMap<string, EndOfRun>; caller: Caller }): Promise<Map<string, Values>> {
  const values = new Map<string, Values>()
  const left = [...runs]
  const work = async (): Promise<void> => {
    for (let run = left.shift(); run !== undefined; run = left.shift()) {
      const end = ends.get(run)?.number
      const kept = await runtime.record.withNumbers({ areaId: area, runId: run, numbers: [1, ...(end === undefined ? [] : [end])], size: { ofOne: MOST_BYTES, ofAll: 2 * MOST_BYTES } })
      const { events } = await toldOf(runtime, { area, runId: run }, kept, caller)
      const found: Values = { ...NOTHING }
      for (const { event, values: how } of events) {
        if (how !== 'shown') continue
        const { type, input, output } = event as { type: string; input?: Json; output?: Json }
        if (type === 'run.started' && isObject(input)) found.input = input
        if (type === 'run.finished') found.output = output ?? null
      }
      values.set(run, found)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return values
}

export interface ListFileAsked {
  area: string
  list: StartListRow
  lines: readonly ShownLine[]
  ends: ReadonlyMap<string, EndOfRun>
  caller: Caller
  as: 'csv' | 'xlsx'
  language: CsvLanguage | null
  separator: CsvSeparator
  timeZone: string
}

export async function listFile(runtime: Runtime, { area, list, lines, ends, caller, as, language, separator, timeZone }: ListFileAsked): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string }> {
  const runOf = ({ run, repeat }: ShownLine): string | null => repeat ?? run
  const values = await valuesOf(runtime, { area, runs: [...new Set(lines.flatMap((line) => runOf(line) ?? []))], ends, caller })
  const { origin, path } = runtime.settings.address
  const words = language ?? 'en'
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' })
  const time = (is: string | Date | null): string => (is === null ? '' : language ? clock.format(new Date(is)) : new Date(is).toISOString())
  const columnOf = new Map(list.columns.map(({ field, column }) => [field, column]))
  const problemsOf = ({ problems }: ShownLine): string => problems.map(({ field, code }) => {
    const what = language ? PROBLEMS[words][code] ?? code : code
    return field === '' ? what : `${language ? columnOf.get(field) ?? field : field}: ${what}`
  }).join('; ')
  const outputs = new Set<string>()
  for (const { output } of values.values()) if (isObject(output)) for (const name of Object.keys(output)) outputs.add(name)
  // what a workflow gives can also be one value alone
  const isOneValue = outputs.size === 0 && [...values.values()].some(({ output }) => output !== null)

  const cellsOf = (line: ShownLine): string[] => {
    const run = runOf(line)
    const { input, output } = (run === null ? undefined : values.get(run)) ?? NOTHING
    return [
      String(line.line),
      ...list.columns.map(({ field }) => textOf(at(input, field.split('.')))),
      language ? STATES[words][line.state] : line.state,
      line.says ?? (line.reason === null ? '' : language ? REASONS[words][line.reason] ?? line.reason : line.reason),
      problemsOf(line),
      line.subject ?? line.caseKey,
      time(line.endedAt as string | Date | null),
      line.costUsd ?? '',
      run ?? '',
      run === null ? '' : `${origin}${path}/areas/${area}/runs/${run}`,
      ...[...outputs].map((name) => textOf(at(output, [name]))),
      ...(isOneValue ? [textOf(output)] : []),
    ]
  }
  const named = (name: (typeof COLUMNS)[number]): string => (language ? HEADS[language][name] : name)
  const heads = [
    named('line'), ...list.columns.map(({ field, column }) => (language ? column : `input.${field}`)), ...COLUMNS.slice(1).map(named),
    ...[...outputs].map((name) => (language ? name : `output.${name}`)), ...(isOneValue ? [language === 'de' ? 'Ergebnis' : language ? 'Result' : 'output'] : []),
  ]
  const rows = lines.map(cellsOf)
  if (as === 'csv') {
    // without this mark, Excel takes the letters of a file for those of its own country
    const text = `${language ? '\ufeff' : ''}${csvRow(heads, separator)}${rows.map((row) => csvRow(row, separator)).join('')}`
    return { bytes: new TextEncoder().encode(text), type: 'text/csv; charset=utf-8; header=present' }
  }
  const isNumber = (index: number): boolean => index === 0 || heads[index] === named('cost_usd')
  const written = writeRows('xlsx', {
    name: NAMES[words],
    rows: rows.map((row) => Object.fromEntries(row.map((cell, index) => [`c${index}`, isNumber(index) ? (cell === '' ? null : Number(cell)) : cell.length > MOST_SIGNS ? `${startOf(cell, MOST_SIGNS)}…` : cell]))),
    fields: heads.map((heading, index) => ({ field: `c${index}`, heading, type: isNumber(index) ? { kind: 'decimal' } : { kind: 'text' } })),
  }, { language: words, timeZone })
  if (!written.ok) throw new HttpError('unprocessable', `This list does not fit into a file for Excel. Take it as CSV. ${written.message}`, { reason: 'too_large_for_excel' })
  return { bytes: written.bytes as Uint8Array<ArrayBuffer>, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
}
