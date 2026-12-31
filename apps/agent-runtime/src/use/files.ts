/** A report of the use as a file (SEE-4, #2197): the route, the page and the reports that go out by themselves write the same one. */
import type { UseBy } from '@nexgile/agent-runtime/store'
import { type CsvLanguage, type UsageTitles, type UseColumn, type UseTable, useTable } from '@nexgile/agent-runtime/usage'
import type { MadeReport } from './reports.ts'

export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const CSV = 'text/csv; charset=utf-8; header=present'

/** `language` null: for a program, with everything that there is. */
export const tableOf = (report: MadeReport, { by, then, columns, language, titles }: { by: UseBy; then: UseBy | null; columns: readonly UseColumn[]; language: CsvLanguage | null; titles: UsageTitles }): UseTable =>
  useTable(report, { by, then, days: report.days, beside: report.beside?.isKnown ? report.beside.days : null, columns, titles, language })

export const fileName = (area: string, { from, to }: { from: string; to: string }, { by, then }: { by: UseBy; then: UseBy | null }, format: 'csv' | 'xlsx'): string =>
  `use-${area}-${from}-${to}-by-${[by, then].filter((one) => one !== null).join('-').replaceAll('_', '-')}.${format}`
