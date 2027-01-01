/** The lines of the page over all Runtimes as a file for a spreadsheet (OBS-5): one row for each Runtime and area. UTF-8 with a byte order mark and CRLF, each cell through `csvCell`, as the other exports. */
import type { StudioAllRuntimes, StudioAreaLine, StudioTold } from '@nexgile/platform-client'
import { csvFile, csvNumber, csvTimeHead, csvTimes, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'

const COLUMNS = [
  'runtime', 'area', 'kind', 'unit', 'state', 'lastHeard', 'from', 'to', 'agents', 'runs', 'failed', 'costUsd', 'quality', 'judged', 'waiting', 'waitingSince', 'budgetPer', 'budgetFrom', 'budgetTo', 'budgetUsedUsd', 'budgetMostUsd', 'owners',
] as const
type Column = (typeof COLUMNS)[number]
const TIMES: readonly Column[] = ['lastHeard', 'waitingSince']

function cellsOf(line: StudioAreaLine, { from, to }: Pick<StudioAllRuntimes, 'from' | 'to'>, words: Words, time: (at: string | null | undefined) => string, separator?: CsvSeparator): Record<Column, string> {
  const word = (key: string): string => words(`studio.allRuntimes.${key}`)
  // a cell without a number says why, so that nobody adds it up as 0
  const cell = <T>({ value, why }: StudioTold<T>, text: (value: T) => string = String): string => (value !== null ? text(value) : why ? word(`why.${why}`) : '')
  const number = (value: string): string => csvNumber(value, separator)
  const { budget, waiting } = line
  const ofBudget = (text: (value: NonNullable<typeof budget.value>) => string): string => (budget.value ? text(budget.value) : '')
  return {
    runtime: line.runtime.name, area: line.area ?? '', kind: line.isTest ? word('state.test') : line.isGone ? word('state.gone') : '', unit: line.unit?.name ?? '', state: words(`studio.runtimes.state.${line.runtime.state === 'taken_back' ? 'takenBack' : line.runtime.state}`), lastHeard: time(line.heardAt), from, to,
    agents: cell(line.agents), runs: cell(line.runs), failed: cell(line.failed), costUsd: cell(line.costUsd, number), quality: cell(line.quality, number), judged: line.quality.value === null ? '' : String(line.quality.judged),
    waiting: cell(waiting, ({ runs }) => String(runs)), waitingSince: time(waiting.value?.since),
    budgetPer: budget.value ? word(`per.${budget.value.per}`) : cell(budget, () => ''), budgetFrom: ofBudget((one) => one.from), budgetTo: ofBudget((one) => one.to), budgetUsedUsd: ofBudget((one) => number(one.usedUsd)), budgetMostUsd: ofBudget((one) => number(one.mostUsd)),
    owners: [...line.owners.map(({ name }) => name ?? words('studio.registry.unnamed')), ...(line.moreOwners > 0 ? [`+${line.moreOwners}`] : [])].join(', '),
  }
}

export const allRuntimesCsv = (page: StudioAllRuntimes, { separator, timeZone }: { separator?: CsvSeparator; timeZone?: string } = {}, words: Words = englishWords): string => {
  const time = csvTimes(timeZone)
  return csvFile([
    COLUMNS.map((column) => csvTimeHead(words(`studio.allRuntimes.csv.${column}`), TIMES.includes(column) ? timeZone : undefined)),
    ...page.lines.map((line) => cellsOf(line, page, words, time, separator)).map((cells) => COLUMNS.map((column) => cells[column])),
  ], separator)
}
