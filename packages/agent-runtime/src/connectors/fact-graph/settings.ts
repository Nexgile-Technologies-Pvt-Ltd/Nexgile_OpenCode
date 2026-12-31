/**
 * The settings of a connection of the kind `graph` (KNW-4, docs/agents/knowledge-facts.md, "In a Neo4j of your own"): where the facts of a knowledge base lie when they do not
 * only lie in the database of the Runtime, and what of a graph that is there already agents may see. The secret is no part of them.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { KeepsSchema, ReadsSchema } from '../../knowledge-facts/graph/said.ts'
import { MAP_LIMITS } from '../../knowledge-facts/map.ts'
import { MACHINE_NAME } from '../company-index/settings.ts'
import { AuthoritySchema, line, problemIn, TlsSchema } from '../settings.ts'

const Settings = z.strictObject({
  /** The knowledge base whose facts lie there, or are asked together with that graph. */
  base: z.string().min(1).max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Write the id of the knowledge base, such as "company-handbook".'),
  store: z.literal('neo4j', { error: 'Write "neo4j": no other database keeps facts yet.' }),
  host: MACHINE_NAME,
  /** Without one it is the name of a cluster, which says itself where its machines are. */
  port: z.int().min(1).max(65_535).optional(),
  database: z.string().min(1, 'Write the name of the database.').max(128).regex(/^[^\p{Cc}]*$/u, 'Write one line.'),
  user: line.min(1, 'Write the name of the account.'),
  tls: TlsSchema.optional(),
  ca: AuthoritySchema.optional(),
  /** The facts of the base lie there: the Runtime writes them. */
  keeps: KeepsSchema.optional(),
  /** What agents may see of the graph that is there already. Nothing of it is ever changed. */
  reads: ReadsSchema.optional(),
  at_once: z.int().min(1).max(200).optional(),
})

export const FactGraphSchema = Settings.superRefine(({ keeps, reads }, ctx) => {
  const say = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  if (!keeps && !reads) return say(['keeps'], 'Say that the facts lie there: { prefix: "Nx_" }. Or say in "reads" what agents may see of the graph that is there.')
  if (!reads) return
  const kinds = Object.entries(reads.kinds)
  const links = Object.entries(reads.links)
  if (kinds.length === 0) say(['reads', 'kinds'], 'Choose at least one label.')
  if (kinds.length > MAP_LIMITS.kinds) say(['reads', 'kinds'], `Choose at most ${MAP_LIMITS.kinds} labels.`)
  if (links.length > MAP_LIMITS.links) say(['reads', 'links'], `Choose at most ${MAP_LIMITS.links} relations.`)
  for (const [at, [id, { label, same_as: same }]] of kinds.entries()) {
    if (kinds.findIndex(([, other]) => other.label === label) < at) say(['reads', 'kinds', id, 'label'], `The label "${label}" stands here twice.`)
    if (same !== undefined && kinds.findIndex(([, other]) => other.same_as === same) < at) say(['reads', 'kinds', id, 'same_as'], `Two labels cannot both be the kind "${same}".`)
    if (keeps && label.startsWith(keeps.prefix)) say(['reads', 'kinds', id, 'label'], `A label that begins with "${keeps.prefix}" is one of ours. What lies there is asked anyway.`)
  }
  for (const [id, link] of links) for (const side of ['from', 'to'] as const) if (!Object.hasOwn(reads.kinds, link[side])) say(['reads', 'links', id, side], `There is no kind "${link[side]}" beside it.`)
})
export type FactGraphSettings = z.infer<typeof FactGraphSchema>

export const factGraphProblem = (settings: unknown): string | null => problemIn(FactGraphSchema, settings)

/** Under which name a page keeps the connection of a base. One base has one. */
export const graphOfBase = (base: string): string => {
  const whole = `facts-${base}`
  // the id of a base can be longer than what is left of the 63 letters of a name
  return whole.length <= 63 ? whole : `${whole.slice(0, 52).replace(/-+$/, '')}-${createHash('sha256').update(base).digest('hex').slice(0, 10)}`
}

/** What makes it another database, or signs in to it in another way. */
export const WAY_OF_GRAPH = ['store', 'host', 'port', 'database', 'user', 'tls', 'ca'] as const
