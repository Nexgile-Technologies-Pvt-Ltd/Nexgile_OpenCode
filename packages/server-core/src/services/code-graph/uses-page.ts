/** The page of an answer to who uses something (DBR-4), of the rows of a graph: the same in a workspace (uses.ts) and on the platform (WIS-1). */
import { CODE_USE_KINDS, CODE_USES_LIMITS, type CodeUse, type CodeUseKind, type CodeUsesAnswer, type CodeUsesRequest } from '@nexgile/shared/protocol'

type Page = Required<Pick<CodeUsesRequest, 'tests' | 'offset' | 'limit'>> & Pick<CodeUsesRequest, 'kind'>

type Answered = Extract<CodeUsesAnswer, { state: 'answered' }>

/** The part of an answer that depends on what was asked for of all the uses. */
export const usesPage = (rows: readonly CodeUse[], maybe: readonly CodeUse[], request: Page): Pick<Answered, 'uses' | 'total' | 'counts' | 'inTests' | 'maybe'> => ({ ...pageOf(rows, request), maybe: maybeOf(maybe, request) })

/** The first of the calls that may be of the thing, in the host's order. They are calls, so another kind has none. */
function maybeOf(rows: readonly CodeUse[], { tests, kind }: Pick<Page, 'tests' | 'kind'>): { uses: CodeUse[]; total: number } {
  const wanted = kind !== undefined && kind !== 'calls' ? [] : tests ? rows : rows.filter(row => !row.test)
  return { uses: wanted.slice(0, CODE_USES_LIMITS.maxMaybe), total: wanted.length }
}

const folderOf = (file: string) => file.slice(0, file.lastIndexOf('/') + 1)
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The uses a request asks for. The nearest come first, so what names the thing itself is on the first page however many
 * uses there are; at one distance they go by kind, then folder, file and line.
 */
export function pageOf(rows: readonly CodeUse[], request: Page): { uses: CodeUse[]; total: number; counts: Record<CodeUseKind, number>; inTests: number } {
  const counted = request.tests ? rows : rows.filter(row => !row.test)
  const counts = Object.fromEntries(CODE_USE_KINDS.map(kind => [kind, 0])) as Record<CodeUseKind, number>
  for (const row of counted) counts[row.how]++
  const wanted = request.kind ? counted.filter(row => row.how === request.kind) : [...counted]
  wanted.sort((a, b) => a.steps - b.steps || CODE_USE_KINDS.indexOf(a.how) - CODE_USE_KINDS.indexOf(b.how) || compare(folderOf(a.file), folderOf(b.file)) || compare(a.file, b.file) || a.line - b.line || compare(a.name, b.name))
  return { uses: wanted.slice(request.offset, request.offset + request.limit), total: wanted.length, counts, inTests: rows.reduce((sum, row) => sum + Number(row.test), 0) }
}
