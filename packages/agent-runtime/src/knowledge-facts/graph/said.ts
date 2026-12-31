/** What a connection says about the graph beside its place (KNW-4, docs/agents/knowledge-facts.md): how ours is called there, and what of a graph of the company agents may see. */
import { z } from 'zod'
import { FactId, MAP_LIMITS } from '../map.ts'

export const GRAPH_LIMITS = { names: 200, shows: 20 } as const
/** As the database has it. It is put between two strokes, so every sign may stand in it. */
const named = (what: string) => z.string().min(1, `Write ${what}.`).max(GRAPH_LIMITS.names).regex(/^[^\p{Cc}]+$/u, `Write ${what} in one line.`)
const Title = z.string().trim().min(1).max(MAP_LIMITS.title)

/** Our labels begin with it, so that nobody takes them for those of the company. */
const PrefixSchema = z.string().max(20).regex(/^\p{L}[\p{L}\p{N}_]*$/u, 'Write letters, numbers and "_", and begin with a letter, such as "Nx_".')

export const KeepsSchema = z.strictObject({
  prefix: PrefixSchema,
  /** What a kind or a link is called there, by its id. Without one it is called like its title. */
  names: z.strictObject({ kinds: z.record(FactId, named('a label')).optional(), links: z.record(FactId, named('a type')).optional() }).optional(),
})

export const TheirKindSchema = z.strictObject({
  label: named('the label as the graph has it'),
  /** The property by which people call such a node: "serial". */
  name: named('the property with the name'),
  /** What people call the kind. Without it, the label. */
  title: Title.optional(),
  /** For the model that turns a question into a path. */
  about: z.string().trim().max(MAP_LIMITS.about).optional(),
  /** Properties that agents and people see beside the name. */
  shows: z.array(named('a property')).max(GRAPH_LIMITS.shows).optional(),
  /** The kind of our own facts whose things are the same ones: two with the same name are one thing. */
  same_as: FactId.optional(),
})
export const TheirLinkSchema = z.strictObject({
  type: named('the type as the graph has it'),
  from: FactId,
  to: FactId,
  title: Title.optional(),
  back: z.string().trim().max(MAP_LIMITS.title).optional(),
  about: z.string().trim().max(MAP_LIMITS.about).optional(),
  shows: z.array(named('a property')).max(GRAPH_LIMITS.shows).optional(),
})
export const ReadsSchema = z.strictObject({ kinds: z.record(FactId, TheirKindSchema), links: z.record(FactId, TheirLinkSchema).default({}) })
export type GraphKeeps = z.infer<typeof KeepsSchema>
export type GraphReads = z.infer<typeof ReadsSchema>
