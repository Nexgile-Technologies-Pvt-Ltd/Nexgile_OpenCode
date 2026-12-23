/**
 * DBR-2: tables of a repository that look like settings, from the code graph on the project's agent machine
 * (`codeGraph:settingTables`, `@nexgile/protocol`'s code-settings.ts), each with a `select` that a person can run.
 *
 * As the answers about uses (code-uses/answer.ts): a runner runs the organisation's code, so nothing of its answer is taken
 * as it is. Nexgile never runs the statement. Columns whose names say that they hold personal data or a password are not
 * in it: what is not exported cannot be uploaded by mistake.
 */
import { CODE_USES_NO_GRAPH, CONFIG_CANDIDATE_REASONS, CONFIG_TABLE_LIMITS, type ConfigTableCandidate, type ConfigTableCandidates } from '@nexgile/platform-client'
import { headingKind } from '@nexgile/shared/personal-data'
import { z } from 'zod'
import { countOfAnswer as count, fileOfAnswer as file, listOf, nameOfAnswer as name, textOfAnswer as text } from '../code-uses/answer.ts'
import { foldName } from './file.ts'
import { namesSecret } from './privacy.ts'

const L = CONFIG_TABLE_LIMITS

const Candidate = z.object({
  name: name.refine((s) => s.trim() !== ''),
  why: z.array(z.enum(CONFIG_CANDIDATE_REASONS)).min(1).max(CONFIG_CANDIDATE_REASONS.length),
  file: file.nullable(),
  line: count.nullable(),
  columns: listOf(text(L.columnChars).refine((s) => s.trim() !== ''), L.columns),
  readers: count,
  readBy: listOf(z.object({ name, file, line: count }), 3),
})

const RunnerAnswer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    graph: z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable().catch(null) }),
    tables: count,
    candidates: listOf(Candidate, L.candidates),
    more: count,
  }),
  z.object({ state: z.literal('building'), current: count, total: count }),
  z.object({ state: z.literal('failed'), code: z.enum(CODE_USES_NO_GRAPH).catch('engine_error') }),
  z.object({ state: z.literal('error'), code: z.enum(['timeout', 'engine_error']).catch('engine_error') }),
])

/** A name as SQL has it: as it is when it is a plain one, otherwise in quotes. */
const quoted = (part: string) => (/^[\p{L}_][\p{L}\p{N}_$#]*$/u.test(part) ? part : `"${part.replace(/\p{Cc}/gu, ' ').replace(/"/g, '""')}"`)

/** Whether a column's name alone says that it is better not exported. */
export const looksPrivate = (column: string): boolean => Boolean(headingKind(column)?.kind) || namesSecret(column)

/** The statement for a table, and the columns that are not in it. Without known columns it is all of them. */
export function selectOf(table: string, columns: readonly string[]): { select: string; without: string[] } {
  const without = columns.filter(looksPrivate)
  const named = columns.filter((c) => !without.includes(c))
  const from = table.split('.').map(quoted).join('.')
  // nothing to name: the person decides what of it to export
  return named.length === 0 ? { select: `select *\nfrom ${from}`, without: [] } : { select: `select ${named.map(quoted).join(', ')}\nfrom ${from}`, without }
}

export interface CandidatesSource {
  url: (file: string, line: number | null, commit: string | null) => string | null
  /** The project's tables. */
  tables: ReadonlyArray<{ id: string; name: string }>
}

export function candidatesAnswer(raw: unknown, source: CandidatesSource): ConfigTableCandidates | null {
  const read = RunnerAnswer.safeParse(raw)
  if (!read.success) return null
  const a = read.data
  if (a.state === 'building') return { state: 'building', current: a.current, total: a.total }
  if (a.state === 'failed') return { state: 'no_graph', reason: a.code }
  if (a.state === 'error') return { state: 'unavailable', reason: a.code === 'timeout' ? 'timeout' : 'no_answer' }
  const { commit } = a.graph
  // the code may write the schema before the name, and the person not
  const last = (table: string) => foldName(table.split('.').at(-1)!.trim())
  const here = new Map(source.tables.map((t) => [last(t.name), t.id]))
  return {
    state: 'answered',
    commit,
    tables: a.tables,
    items: a.candidates.map((c): ConfigTableCandidate => ({
      name: c.name,
      why: [...new Set(c.why)],
      made: c.file !== null && c.line !== null ? { file: c.file, line: c.line, url: source.url(c.file, c.line, commit) } : null,
      columns: c.columns,
      readers: c.readers,
      readBy: c.readBy.map((r) => ({ ...r, url: source.url(r.file, r.line, commit) })),
      ...selectOf(c.name, c.columns),
      tableId: here.get(last(c.name)) ?? null,
    })),
    more: a.more,
  }
}
