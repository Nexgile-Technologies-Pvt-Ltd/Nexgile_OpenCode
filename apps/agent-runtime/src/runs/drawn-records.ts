/**
 * The records of runs that were drawn by lot, in one archive for an auditor: the whole record of each one, the results of their checks, the list, and how
 * somebody else draws the same runs again. docs/agents/console.md#a-sample-by-lot is the page.
 */
import { archiveOf } from '@nexgile/agent-runtime/evidence'
import { type CsvLanguage, csvRow, type CsvSeparator } from '@nexgile/agent-runtime/usage'
import type { RowsBy, RunFileLot } from '@nexgile/agent-runtime/store'

export interface DrawnRecord {
  caseKey: string
  check: { events: number; notListed: number; isDeleted: boolean; problem: { message: string } | null }
  file(): ReadableStream<Uint8Array>
}
export interface DrawnQuestion {
  area: { id: string; name: string }
  by: RowsBy
  /** What they were drawn out of, as it was asked for. Null: nobody knows it any more. */
  filter: Readonly<Record<string, string>> | null
  timeZone: string
  lot: RunFileLot
  /** So many rows were drawn: fewer than somebody wanted when there are no more. */
  drawn: number
  askedAt: Date
  at: Date
  /** Who saves it. */
  person: string | null
  language: CsvLanguage
  separator: CsvSeparator
  list: { name: string; texts(): AsyncIterable<Uint8Array> }
  /** Each row that was drawn, with its runs. */
  rows: ReadonlyArray<{ id: string; number: string; runs: readonly string[] }>
  /** Null: there is no such run any more. */
  recordOf(run: string): Promise<DrawnRecord | null>
  nameOf(run: string): string
}

interface Words {
  columns: readonly [place: string, number: string, run: string, case_: string, file: string, events: string, result: string]
  good: string
  deleted: string
  gone: string
  notListed(count: number): string
  readme(about: Pick<DrawnQuestion, 'area' | 'lot' | 'drawn' | 'person' | 'by' | 'filter' | 'timeZone'> & { list: string; askedAt: string; at: string }): string[]
}
const ROWS = { en: { run: 'runs', conversation: 'conversations', case: 'cases' }, de: { run: 'Läufen', conversation: 'Gesprächen', case: 'Fällen' } } as const
const WORDS: Record<CsvLanguage, Words> = {
  en: {
    columns: ['Place', 'Number of the lot', 'Run', 'Case', 'File', 'Events', 'Result of the check'],
    good: 'As it was written', deleted: 'The record was deleted after its time', gone: 'There is no such run any more',
    notListed: (count) => `As it was written. ${count} events are on no signed list yet`,
    readme: ({ area, lot, drawn, person, by, filter, timeZone, list, askedAt, at }) => [
      `${drawn} of ${lot.of} ${ROWS.en[by]}, drawn by lot`,
      `Area "${area.name}" (${area.id}). Drawn on ${askedAt}. Saved on ${at}${person === null ? '' : ` by ${person}`}.`,
      '',
      ...(filter ? [`Out of all that this filter found then: ${JSON.stringify(filter)}. Its days are those of the time zone ${timeZone}`] : []),
      `Word of the draw: ${lot.word}`,
      `SHA-256 of the numbers of all ${lot.of}: ${lot.digest}`,
      '',
      'The records hold what came in with the cases and the names of people. Give them only to somebody who has to know.',
      '',
      `${list}: one line for each of the ${drawn}`,
      'checks.csv: each run, the number of its lot, and whether its record is still as it was written',
      'runs/: the whole record of each run, as the Console saves it',
      'SHA256SUMS: the digest of each file. "sha256sum --check SHA256SUMS" compares them',
      '',
      'To draw the same again: the lot of each one is the SHA-256 of the word, a colon and its number, and the smallest lots are drawn.',
      'Save all that the same filter finds as a file for programs (JSON lines), and run in the folder of that file, with its name:',
      '',
      '  jq -r .id runs.jsonl > ids.txt',
      '  LC_ALL=C sort ids.txt | sha256sum',
      `  while read -r id; do echo "$(printf '%s' "${lot.word}:$id" | sha256sum | cut -c1-64) $id"; done < ids.txt | LC_ALL=C sort | head -n ${lot.count}`,
      '',
      'The second line gives the SHA-256 above when these are all of them. The third one gives what was drawn.',
    ],
  },
  de: {
    columns: ['Platz', 'Zahl des Loses', 'Lauf', 'Fall', 'Datei', 'Ereignisse', 'Ergebnis der Prüfung'],
    good: 'So, wie es geschrieben wurde', deleted: 'Das Protokoll wurde nach seiner Zeit gelöscht', gone: 'Diesen Lauf gibt es nicht mehr',
    notListed: (count) => `So, wie es geschrieben wurde. ${count} Ereignisse stehen noch auf keiner unterschriebenen Liste`,
    readme: ({ area, lot, drawn, person, by, filter, timeZone, list, askedAt, at }) => [
      `${drawn} von ${lot.of} ${ROWS.de[by]}, durch das Los gezogen`,
      `Bereich „${area.name}“ (${area.id}). Gezogen am ${askedAt}. Gespeichert am ${at}${person === null ? '' : ` von ${person}`}.`,
      '',
      ...(filter ? [`Aus allem, was dieser Filter damals fand: ${JSON.stringify(filter)}. Seine Tage sind die der Zeitzone ${timeZone}`] : []),
      `Wort der Ziehung: ${lot.word}`,
      `SHA-256 der Nummern von allen ${lot.of}: ${lot.digest}`,
      '',
      'In den Protokollen steht, was mit den Fällen kam, und die Namen von Personen. Geben Sie sie nur jemandem, der es wissen muss.',
      '',
      `${list}: eine Zeile für jeden der ${drawn}`,
      'checks.csv: jeder Lauf, die Zahl seines Loses, und ob sein Protokoll noch so ist, wie es geschrieben wurde',
      'runs/: das ganze Protokoll jedes Laufs, wie die Konsole es speichert',
      'SHA256SUMS: die Prüfsumme jeder Datei. „sha256sum --check SHA256SUMS“ vergleicht sie',
      '',
      'So ziehen Sie dasselbe noch einmal: Das Los ist jeweils die SHA-256 aus dem Wort, einem Doppelpunkt und der Nummer, und die kleinsten Lose werden gezogen.',
      'Speichern Sie alles, was derselbe Filter findet, als Datei für Programme (JSON-Zeilen), und starten Sie im Ordner dieser Datei, mit ihrem Namen:',
      '',
      '  jq -r .id runs.jsonl > ids.txt',
      '  LC_ALL=C sort ids.txt | sha256sum',
      `  while read -r id; do echo "$(printf '%s' "${lot.word}:$id" | sha256sum | cut -c1-64) $id"; done < ids.txt | LC_ALL=C sort | head -n ${lot.count}`,
      '',
      'Die zweite Zeile ergibt die SHA-256 oben, wenn das alle sind. Die dritte ergibt, was gezogen wurde.',
    ],
  },
}

/** The archive, piece by piece: no more than one record is on its way. */
export async function* drawnRecords(question: DrawnQuestion): AsyncGenerator<Uint8Array> {
  const { area, by, filter, timeZone, lot, drawn, askedAt, at, person, language, separator, list, rows, recordOf, nameOf } = question
  const words = WORDS[language]
  const { add, end } = archiveOf(at)
  const readme = words.readme({ area, by, filter, timeZone, lot, drawn, person, list: list.name, askedAt: askedAt.toISOString(), at: at.toISOString() })
  yield* add('README.txt', [`${readme.join('\r\n')}\r\n`])
  yield* add(list.name, textsOf(list.texts()))
  // without this mark, Excel takes the letters of a file for those of its own country
  const checks = [`\ufeff${csvRow(words.columns, separator)}`]
  const digits = String(rows.length).length
  for (const [index, { number, runs }] of rows.entries()) {
    for (const run of runs) {
      const record = await recordOf(run)
      const name = `runs/${String(index + 1).padStart(digits, '0')}-${nameOf(run)}`
      const { events, notListed, isDeleted, problem } = record?.check ?? { events: 0, notListed: 0, isDeleted: false, problem: null }
      const result = !record ? words.gone : problem ? problem.message : isDeleted ? words.deleted : notListed > 0 ? words.notListed(notListed) : words.good
      checks.push(csvRow([index + 1, number, run, record?.caseKey ?? '', record ? name : '', events, result], separator))
      if (record) yield* add(name, textsOf(record.file()))
    }
  }
  yield* add('checks.csv', checks)
  yield* end()
}

/** The letters of these bytes, also where a piece ends in the middle of one. */
async function* textsOf(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  for await (const piece of pieces) yield decoder.decode(piece, { stream: true })
  yield decoder.decode()
}
