/**
 * What a Confluence source is (SRC-4, #900). In a file of its own: the reader names the type, and the relay of a company's network
 * (apps/relay, SRC-10) shares the reader, so what stands here is checked with the relay, and nothing of the database is.
 */
import { z } from 'zod'

const Id = z.string().regex(/^\d{1,30}$/)
/**
 * `knowledge_sources.settings` of a Confluence source: a space, and of it all, one page with those below, or a label's pages.
 * The names are what they were called when they were chosen, to show a person.
 */
export const ConfluenceSettings = z.strictObject({
  space: z.strictObject({ id: Id, key: z.string().min(1).max(255), name: z.string().max(255).optional() }),
  page: z.strictObject({ id: Id, title: z.string().max(255).optional() }).optional(),
  /** Its name; Cloud also has an id for it, which saves looking the name up. */
  label: z.strictObject({ name: z.string().min(1).max(255), id: Id.optional() }).optional(),
}).refine((s) => !(s.page && s.label), 'a page or a label')
export type ConfluenceSettings = z.infer<typeof ConfluenceSettings>
