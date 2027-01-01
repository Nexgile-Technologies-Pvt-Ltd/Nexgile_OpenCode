/** The list as a table for a spreadsheet (SCN-1), with the words of the page. */
import { type CsvSeparator, csvFile, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'
import { amountText } from './rows.ts'
import type { FileRow } from './store.ts'

const W = 'web.security'

/** The English words of a kind, or its own name when a newer search brought one that has none. */
export function titleOfKind(area: string, kind: string, words: Words = englishWords): string {
  const key = `${W}.kind.${kind}`
  const found = words(key)
  return found === key ? `${area}: ${kind.replaceAll('_', ' ')}` : found
}

type Column = [name: string, value: (row: FileRow, words: Words, pageOf: (id: string) => string) => unknown]

const COLUMNS: readonly Column[] = [
  ['severity', (f, words) => words(`${W}.severity.${f.severity}`)],
  ['title', (f) => f.title],
  ['kind', (f, words) => titleOfKind(f.area, f.kind, words)],
  ['cwe', (f) => f.cwe.map((n) => `CWE-${n}`).join(', ')],
  ['repository', (f) => f.repositoryName],
  ['file', (f) => f.path],
  ['line', (f) => f.startLine],
  ['package', (f) => f.dependency && `${f.dependency.name} ${f.dependency.version}`],
  ['fixedIn', (f) => f.dependency?.fixedIn],
  ['advisories', (f) => f.advisories.join(', ')],
  ['foundBy', (f, words) => f.foundBy.map(({ kind, name, ref }) => [name === kind ? words(`${W}.source.${kind}`) : name, ref].filter((part) => part).join(' ')).join(', ')],
  ['amount', (f) => f.amount && amountText(f.amount)],
  ['confidence', (f, words) => words(`${W}.confidence.${f.confidence}`)],
  ['state', (f, words) => words(`${W}.state.${f.state}`)],
  ['acceptedUntil', (f) => f.acceptedUntil],
  ['reason', (f) => f.stateReason],
  ['assignee', (f) => f.assignee?.displayName],
  ['firstSeen', (f) => f.firstSeenAt],
  ['open', (f) => f.openedAt],
  ['closed', (f) => f.closedAt],
  ['why', (f) => f.description],
  ['proposal', (f) => f.proposal],
  ['page', (f, _words, pageOf) => pageOf(f.id)],
]

const TIMES: readonly string[] = ['firstSeen', 'open', 'closed']

/** `timeZone`: the clock of its times, which a spreadsheet can sort then. */
export function findingsCsv(rows: readonly FileRow[], { pageOf, separator, timeZone, words = englishWords }: { pageOf: (id: string) => string; separator?: CsvSeparator; timeZone?: string; words?: Words }): string {
  const time = csvTimes(timeZone)
  const cell = (value: unknown) => (value instanceof Date ? time(value.toISOString()) : (value ?? null))
  return csvFile([COLUMNS.map(([name]) => csvTimeHead(words(`${W}.file.columns.${name}`), TIMES.includes(name) ? timeZone : undefined)), ...rows.map((row) => COLUMNS.map(([, value]) => cell(value(row, words, pageOf))))], separator)
}
