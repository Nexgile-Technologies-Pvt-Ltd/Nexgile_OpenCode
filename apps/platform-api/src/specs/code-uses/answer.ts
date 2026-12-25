/**
 * The runner's answer to `codeGraph:uses` (DBR-4, `@nexgile/protocol`'s code-uses.ts) as the route answers it: checked and
 * cut to the answer's limits, with each file's address on its host. A runner runs the code of the organisation it works
 * for, so nothing of its answer is taken as it is: an entry that does not read is left out, and an answer that does not
 * read at all is null.
 */
import { CODE_USE_KINDS, CODE_USES_LIMITS, CODE_USES_NO_GRAPH, type CodeUse, type CodeUsesAnswer, type CodeUsesThing } from '@nexgile/platform-client'
import { z } from 'zod'
import { fitText } from '../fit-text.ts'

const text = (max: number) => z.string().transform((s) => fitText(s, max))
const name = text(CODE_USES_LIMITS.nameChars)
/** A path inside the repository. */
const file = z.string().min(1).max(CODE_USES_LIMITS.fileChars).refine((p) => !/[\u0000-\u001f\u007f\\]/.test(p) && !p.split('/').some((part) => part === '' || part === '.' || part === '..'))
const count = z.number().int().nonnegative().max(2_147_483_647)

const Thing = z.object({
  match: z.string().min(1).max(CODE_USES_LIMITS.matchChars),
  name,
  what: text(40),
  file: file.nullable(),
  line: count.nullable(),
  in: name.nullable(),
  places: count,
  uses: count.optional(),
})
const Use = z.object({ name, what: text(40), file, line: count, how: z.enum(CODE_USE_KINDS), steps: count, through: name.nullable(), in: name.nullable(), test: z.boolean() })

/** The entries that read, at most `max` of them. */
const listOf = <S extends z.ZodType>(entry: S, max: number) =>
  z.array(z.unknown()).transform((all) =>
    all.slice(0, max).flatMap((one) => {
      const read = entry.safeParse(one)
      return read.success ? [read.data as z.output<S>] : []
    }),
  )

/** What the answer about a change's reach (IMP-1, `impact/answer.ts`) checks in the same way. */
export { count as countOfAnswer, file as fileOfAnswer, listOf, name as nameOfAnswer, text as textOfAnswer, Thing as ThingOfAnswer, Use as UseOfAnswer }

/** The graph is being made. `phase` says what is counted: a runner of before did not send it with every answer. */
export const GraphBuilding = z.object({ state: z.literal('building'), phase: z.string().optional().catch(undefined), current: count, total: count })

/** How many files are read. Past the reading, the counts are of links in the code and not of files, so none are told. */
export function filesRead({ phase, current, total }: z.output<typeof GraphBuilding>): { state: 'building'; current: number; total: number } {
  return phase === undefined || phase === 'parsing' ? { state: 'building', current, total } : { state: 'building', current: 0, total: 0 }
}

const RunnerAnswer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    graph: z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable().catch(null), builtAt: z.number().min(0).max(8.64e15), files: count, newer: z.boolean() }),
    name,
    target: Thing.nullable(),
    column: z.object({ name: text(CODE_USES_LIMITS.columnChars), without: count, cut: z.boolean() }).nullable(),
    matches: listOf(Thing, CODE_USES_LIMITS.maxMatches),
    matchesTotal: count,
    similar: listOf(Thing, CODE_USES_LIMITS.maxMatches),
    uses: listOf(Use, CODE_USES_LIMITS.pageSize),
    total: count,
    counts: z.object({ writes: count, reads: count, calls: count, runs: count, uses: count }),
    inTests: count,
    more: z.boolean(),
    /** A runner of before does not say it. */
    maybe: z.object({ uses: listOf(Use, CODE_USES_LIMITS.maxMaybe), total: count }).default({ uses: [], total: 0 }).catch({ uses: [], total: 0 }),
  }),
  GraphBuilding,
  z.object({ state: z.literal('failed'), code: z.enum(CODE_USES_NO_GRAPH).catch('engine_error') }),
  z.object({ state: z.literal('error'), code: z.enum(['timeout', 'engine_error']).catch('engine_error') }),
])

export interface UsesSource {
  /** The address of a line of a file at the graph's commit; null when there is none. */
  url: (file: string, line: number | null, commit: string | null) => string | null
  /** A push that the runner was told of or missed; the graph has it when it is of this commit. */
  pendingCommit: string | null
}

export function codeUsesAnswer(raw: unknown, source: UsesSource): CodeUsesAnswer | null {
  const read = RunnerAnswer.safeParse(raw)
  if (!read.success) return null
  const a = read.data
  if (a.state === 'building') return filesRead(a)
  if (a.state === 'failed') return { state: 'no_graph', reason: a.code }
  if (a.state === 'error') return { state: 'unavailable', reason: a.code === 'timeout' ? 'timeout' : 'no_answer' }
  const { commit } = a.graph
  const thing = (t: z.output<typeof Thing>): CodeUsesThing => ({ ...t, uses: t.uses ?? null, url: t.file === null ? null : source.url(t.file, t.line, commit) })
  const use = (u: z.output<typeof Use>): CodeUse => ({ ...u, url: source.url(u.file, u.line, commit) })
  return {
    ...a,
    graph: { ...a.graph, builtAt: new Date(a.graph.builtAt).toISOString(), newer: a.graph.newer || (source.pendingCommit !== null && source.pendingCommit !== commit) },
    target: a.target && thing(a.target),
    matches: a.matches.map(thing),
    similar: a.similar.map(thing),
    uses: a.uses.map(use),
    maybe: { uses: a.maybe.uses.map(use), total: a.maybe.total },
  }
}
