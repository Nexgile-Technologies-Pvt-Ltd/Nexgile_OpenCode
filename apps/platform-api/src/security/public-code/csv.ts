/** The record as a table for the legal department (SCN-7), with the words of the page: one line for each passage, and one for a check without any. */
import { type CsvSeparator, csvFile, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import type { PublicCodeCheck, PublicCodeHit } from '@nexgile/platform-client'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'

const W = 'web.publicCode'

type Column = [name: string, value: (check: PublicCodeCheck, hit: PublicCodeHit | null, words: Words, time: (at: string) => string) => unknown]

const place = (from: number, to: number): string => (from > 0 ? `${from}-${to}` : '')

const COLUMNS: readonly Column[] = [
  ['when', (c, _h, _words, time) => time(c.createdAt)],
  ['repository', (c) => c.repository.fullName],
  ['branch', (c) => c.branch],
  ['pullRequest', (c) => c.pullRequest?.url],
  ['commit', (c) => c.commit],
  ['outcome', (c, _h, words) => words(`${W}.outcome.${c.outcome}`)],
  ['compared', (c, _h, words) => [words(`${W}.state.${c.state}`), ...c.whys.map((why) => words(`${W}.why.${why}`))].join(' ')],
  ['with', (c) => [c.comparedWith.set, c.comparedWith.service].filter(Boolean).join(', ')],
  ['newLines', (c) => c.lines],
  ['file', (_c, h) => h?.path],
  ['lines', (_c, h) => h && place(h.from, h.to)],
  ['alike', (_c, h) => h && `${h.alike} %`],
  ['project', (_c, h) => h && [h.project.name, h.project.version].filter(Boolean).join(' ')],
  ['licence', (_c, h) => h?.project.licence],
  ['theirFile', (_c, h) => h && [h.theirPath, place(h.theirFrom, h.theirTo)].filter(Boolean).join(':')],
  ['alsoIn', (_c, h) => h?.also.map((p) => `${p.name} (${p.licence})`).join(', ')],
  ['rule', (_c, h, words) => h && (h.isAllowed ? words(`${W}.allowed`) : words(`${W}.action.${h.action}`))],
  ['address', (_c, h) => h?.project.url],
]

export const checksCsv = (checks: readonly PublicCodeCheck[], { separator, timeZone, words = englishWords }: { separator?: CsvSeparator; /** The clock of its times. */ timeZone?: string; words?: Words } = {}): string =>
  csvFile([COLUMNS.map(([name]) => csvTimeHead(words(`${W}.file.${name}`), name === 'when' ? timeZone : undefined)), ...checks.flatMap((check) => (check.hits.length ? check.hits : [null]).map((hit) => COLUMNS.map(([, value]) => value(check, hit, words, csvTimes(timeZone)) ?? null)))], separator)
