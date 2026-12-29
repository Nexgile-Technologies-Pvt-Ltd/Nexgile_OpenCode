/**
 * What is read out of a file that somebody uploads as a table: a workbook of 10 MB takes seconds, so `thread.ts` reads a large one beside
 * the event loop. Each reader is pure (bytes in, plain values out) and says why it refuses a file with an error of its own, which goes
 * from the thread to the caller as its reason and place, never with words of the file that are not in them.
 */
import { tableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { AiFileRefused, readAiTable } from '../../testing/ai-sets/file.ts'
import { isCaseTable } from '../../testing/imports/columns.ts'
import { readImportFile, TestImportRefused } from '../../testing/imports/table.ts'
import { readResults, ResultsFault } from '../../testing/results-file.ts'
import { ApiLogRefused, readLogFile } from '../api-callers/log-file.ts'
import { readUsageFile, UsageListRefused } from '../unused-code/list-file.ts'

const readTestCases = (bytes: Uint8Array, { tool, ...wanted }: { sheet?: string | undefined; all?: boolean; tool?: string | undefined }) => readImportFile(bytes, { ...wanted, fits: isCaseTable(tool) })

export const READERS = {
  text: { read: tableAsText, refused: 'table' },
  usageList: { read: readUsageFile, refused: 'usage' },
  apiLog: { read: readLogFile, refused: 'log' },
  testCases: { read: readTestCases, refused: 'cases' },
  testResults: { read: readResults, refused: 'results' },
  aiTable: { read: readAiTable, refused: 'ai' },
} as const

export type ReaderName = keyof typeof READERS
type Rest<T extends unknown[]> = T extends [unknown, ...infer R] ? R : never
export type ArgsOf<N extends ReaderName> = Rest<Parameters<(typeof READERS)[N]['read']>>
export type ReadBy<N extends ReaderName> = ReturnType<(typeof READERS)[N]['read']>

/** The errors that say why a file is refused: what goes over to the caller, and how it is made again there. */
const REFUSALS = {
  table: { is: TableFileFault, said: (err: TableFileFault) => [err.fault], again: (...said: ConstructorParameters<typeof TableFileFault>) => new TableFileFault(...said) },
  usage: { is: UsageListRefused, said: (err: UsageListRefused) => [err.reason, err.at], again: (...said: ConstructorParameters<typeof UsageListRefused>) => new UsageListRefused(...said) },
  log: { is: ApiLogRefused, said: (err: ApiLogRefused) => [err.fault, err.at], again: (...said: ConstructorParameters<typeof ApiLogRefused>) => new ApiLogRefused(...said) },
  cases: { is: TestImportRefused, said: (err: TestImportRefused) => [err.fault, err.at], again: (...said: ConstructorParameters<typeof TestImportRefused>) => new TestImportRefused(...said) },
  results: { is: ResultsFault, said: (err: ResultsFault) => [err.fault, err.column], again: (...said: ConstructorParameters<typeof ResultsFault>) => new ResultsFault(...said) },
  ai: { is: AiFileRefused, said: (err: AiFileRefused) => [err.fault, err.at], again: (...said: ConstructorParameters<typeof AiFileRefused>) => new AiFileRefused(...said) },
} as const

/** Null for an error that is no refusal. */
export function refusalOf(reader: ReaderName, err: unknown): unknown[] | null {
  const { is, said } = REFUSALS[READERS[reader].refused] as { is: new (...args: never[]) => Error; said: (err: never) => unknown[] }
  return err instanceof is ? said(err as never) : null
}

export const refusedAgain = (reader: ReaderName, said: readonly unknown[]): Error => (REFUSALS[READERS[reader].refused].again as (...said: unknown[]) => Error)(...said)
