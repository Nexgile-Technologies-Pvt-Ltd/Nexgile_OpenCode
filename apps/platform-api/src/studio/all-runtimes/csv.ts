/** The lines of the page over all Runtimes as a file for a spreadsheet (OBS-5): one row for each Runtime and area. UTF-8 with a byte order mark and CRLF, each cell through `csvCell`, as the other exports. */
import type { StudioAllRuntimes, StudioAreaLine, StudioTold } from '@nexgile/platform-client'
import { csvCell } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'

const BOM = '\uFEFF'
const EOL = '\r\n'
const COLUMNS = [
  'runtime', 'area', 'kind', 'unit', 'state', 'lastHeard', 'from', 'to', 'agents', 'runs', 'failed', 'costUsd', 'quality', 'judged', 'waiting', 'waitingSince', 'budgetPer', 'budgetFrom', 'budgetTo', 'budgetUsedUsd', 'budgetMostUsd', 'owners',
] as const
type Column = (typeof COLUMNS)[number]

function cellsOf(line: StudioAreaLine, { from, to }: Pick<StudioAllRuntimes, 'from' | 'to'>, words: Words): Record<Column, string> {
  const word = (key: string): string => words(`studio.allRuntimes.${key}`)
  // a cell without a number says why, so that nobody adds it up as 0
  const cell = <T>({ value, why }: StudioTold<T>, text: (value: T) => string = String): string => (value !== null ? text(value) : why ? word(`why.${why}`) : '')
  const { budget, waiting } = line
  const ofBudget = (text: (value: NonNullable<typeof budget.value>) => string): string => (budget.value ? text(budget.value) : '')
  return {
    runtime: line.runtime.name, area: line.area ?? '', kind: line.isTest ? word('state.test') : line.isGone ? word('state.gone') : '', unit: line.unit?.name ?? '', state: words(`studio.runtimes.state.${line.runtime.state === 'taken_back' ? 'takenBack' : line.runtime.state}`), lastHeard: line.heardAt ?? '', from, to,
    agents: cell(line.agents), runs: cell(line.runs), failed: cell(line.failed), costUsd: cell(line.costUsd), quality: cell(line.quality), judged: line.quality.value === null ? '' : String(line.quality.judged),
    waiting: cell(waiting, ({ runs }) => String(runs)), waitingSince: waiting.value?.since ?? '',
    budgetPer: budget.value ? word(`per.${budget.value.per}`) : cell(budget, () => ''), budgetFrom: ofBudget((one) => one.from), budgetTo: ofBudget((one) => one.to), budgetUsedUsd: ofBudget((one) => one.usedUsd), budgetMostUsd: ofBudget((one) => one.mostUsd),
    owners: [...line.owners.map(({ name }) => name ?? words('studio.registry.unnamed')), ...(line.moreOwners > 0 ? [`+${line.moreOwners}`] : [])].join(', '),
  }
}

export function allRuntimesCsv(page: StudioAllRuntimes, words: Words = englishWords): string {
  const row = (cells: readonly string[]): string => cells.map((cell) => csvCell(cell)).join(',')
  const lines = [row(COLUMNS.map((column) => words(`studio.allRuntimes.csv.${column}`)))]
  for (const line of page.lines) {
    const cells = cellsOf(line, page, words)
    lines.push(row(COLUMNS.map((column) => cells[column])))
  }
  return `${BOM}${lines.join(EOL)}${EOL}`
}
