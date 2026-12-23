/**
 * The runner's answer to `codeGraph:reach` (IMP-1, `@nexgile/protocol`'s code-reach.ts), checked and cut as the one to
 * `codeGraph:uses` is: an entry that does not read is left out, and an answer that does not read at all is null.
 */
import { CODE_USES_NO_GRAPH, IMPACT_LIMITS, IMPACT_RISKS } from '@nexgile/platform-client'
import { CODE_REACH_LIMITS } from '@nexgile/shared/protocol'
import { z } from 'zod'
import { countOfAnswer as count, fileOfAnswer as file, listOf, nameOfAnswer as name, ThingOfAnswer, UseOfAnswer } from '../code-uses/answer.ts'

const Thing = ThingOfAnswer.omit({ places: true, uses: true }).extend({ end: count.nullable() })
const Match = ThingOfAnswer.omit({ places: true, uses: true })
const Start = z.object({
  state: z.enum(['found', 'choose', 'not_found', 'late']),
  things: listOf(Thing, IMPACT_LIMITS.things),
  column: z.object({ name, without: count }).nullable(),
  matches: listOf(Match, IMPACT_LIMITS.things),
  direct: count,
  total: count,
  /** Null from a runner that does not say. */
  tests: count.nullable().catch(null),
  risk: z.enum(IMPACT_RISKS).catch('unknown'),
})
const Reached = UseOfAnswer.extend({ print: z.string().max(100), from: z.array(count).max(10) })
const Group = z.object({ total: count, entries: listOf(Reached, IMPACT_LIMITS.entries) })
const Place = z.object({ file, start: count, end: count, steps: count })

const ReachAnswer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    graph: z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable().catch(null), builtAt: z.number().min(0).max(8.64e15), newer: z.boolean() }),
    starts: z.array(Start).max(CODE_REACH_LIMITS.maxStarts),
    groups: z.object({ code: Group, routes: Group, jobs: Group, tests: Group }),
    places: listOf(Place, CODE_REACH_LIMITS.maxPlaces),
    more: z.boolean(),
  }),
  z.object({ state: z.literal('building') }),
  z.object({ state: z.literal('failed'), code: z.enum(CODE_USES_NO_GRAPH).catch('engine_error') }),
  z.object({ state: z.literal('error'), code: z.enum(['timeout', 'engine_error']).catch('engine_error') }),
])
type ReachAnswer = z.output<typeof ReachAnswer>
export type Reach = Extract<ReachAnswer, { state: 'answered' }>
export type ReachedCode = z.output<typeof Reached>

/** `starts`: how many the question had; an answer about another number of them is none. */
export function reachAnswer(raw: unknown, starts: number): ReachAnswer | null {
  const read = ReachAnswer.safeParse(raw)
  if (!read.success || (read.data.state === 'answered' && read.data.starts.length !== starts)) return null
  return read.data
}
