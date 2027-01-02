/**
 * The numbers of all test reports as a file for a spreadsheet (QUA-6): a row for each report, the first version first, and two columns for each
 * judge. UTF-8 with a byte order mark and CRLF, each cell through `csvCell`, as the other exports.
 */
import type { StudioTrendReport } from '@nexgile/platform-client'
import { csvFile, csvNumber, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'

const COLUMNS = ['version', 'release', 'testedAt', 'addedAt', 'source', 'counts', 'result', 'tests', 'right', 'rightPercent', 'runs', 'rightRuns', 'costUsd', 'ms', 'since', 'testsChanged', 'fell', 'rose', 'names', 'id'] as const
type Column = (typeof COLUMNS)[number]
const TIMES: readonly string[] = ['testedAt', 'addedAt']
/** Judges that have columns: those of the newest reports. A project has a handful. */
const JUDGES = 50

const text = (value: number | null | undefined): string => (value === null || value === undefined ? '' : String(value))

function cellsOf({ id, version, release, source, addedAt, counts, read }: StudioTrendReport, words: Words, number: (value: number | string) => string, time: (at: string | null | undefined) => string): Record<Column, string> {
  const word = (key: string): string => words(`studio.trend.${key}`)
  const numbers = read?.numbers
  const changes = read?.changes
  return {
    id, version: String(version), addedAt: time(addedAt),
    release: release === null ? '' : release.takenBack ? word('csv.takenBack').replace('{{version}}', () => release.version) : release.version,
    testedAt: time(read?.testedAt),
    source: word(`source.${source}`),
    counts: word(counts ? 'csv.yes' : 'csv.no'),
    result: word(read ? `result.${read.result}` : 'csv.notRead'),
    tests: text(numbers?.tests), right: text(numbers?.right), rightPercent: numbers && numbers.tests > 0 ? number(Math.round((numbers.right / numbers.tests) * 1000) / 10) : '',
    runs: text(numbers?.runs), rightRuns: text(numbers?.rightRuns), costUsd: numbers?.costUsd == null ? '' : number(numbers.costUsd.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')), ms: text(numbers?.ms),
    since: text(changes?.since), testsChanged: changes ? word(changes.testsChanged ? 'csv.yes' : 'csv.no') : '', fell: text(changes?.fell), rose: text(changes?.rose),
    names: (changes?.fellNames ?? []).map((one) => one.title ?? one.id).join('; '),
  }
}

/** The same judge over its versions is one column: by its file, or by its title when it stands in a test. */
const keyOf = ({ file, title }: { file: string | null; title: string }): string => (file === null ? `title ${title}` : `file ${file}`)

export function trendCsv(reports: readonly StudioTrendReport[], { separator, timeZone }: { separator?: CsvSeparator; timeZone?: string } = {}, words: Words = englishWords): string {
  // the newest report first: its title is the one that the judge has now
  const judges = new Map<string, string>()
  for (const { read } of reports.toReversed()) for (const judge of read?.numbers.judges ?? []) if (judges.size < JUDGES && !judges.has(keyOf(judge))) judges.set(keyOf(judge), judge.title)
  const number = (value: number | string): string => csvNumber(value, separator)
  const lines = [[...COLUMNS.map((column) => csvTimeHead(words(`studio.trend.csv.${column}`), TIMES.includes(column) ? timeZone : undefined)), ...[...judges.values()].flatMap((title) => ['average', 'good'].map((what) => words(`studio.trend.csv.${what}`).replace('{{judge}}', () => title)))]]
  const time = csvTimes(timeZone)
  for (const report of reports) {
    const cells = cellsOf(report, words, number, time)
    const judged = new Map((report.read?.numbers.judges ?? []).map((judge) => [keyOf(judge), judge]))
    lines.push([
      ...COLUMNS.map((column) => cells[column]),
      ...[...judges.keys()].flatMap((key) => {
        const one = judged.get(key)
        return [one?.average == null ? '' : number(one.average), one && one.judged > 0 ? number(Math.round((one.good / one.judged) * 1000) / 10) : '']
      }),
    ])
  }
  return csvFile(lines, separator)
}
