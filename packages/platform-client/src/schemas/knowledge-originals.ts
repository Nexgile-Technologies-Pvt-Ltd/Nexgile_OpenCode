/**
 * SRC-11: of a version whose text alone is kept here, where the file itself is. Apart from `specs-knowledge.ts`, so that the
 * sources of requirements, the sides of open points and the proofs of past versions can say it too.
 */
import { z } from 'zod'

export const KnowledgeOriginalPlace = z.strictObject({
  /** The original's address (`https`), or null when the source gave none. */
  url: z.string().max(2048).nullable(),
  /** The connected source by its name and kind (a `SourceWord`); null for a file that is attached to an email or a PDF there. */
  source: z.strictObject({ name: z.string().max(100), kind: z.string().max(40) }).nullable(),
  /** The name of the email or PDF it is attached to, whose address `url` is. */
  email: z.string().max(255).nullable(),
})
export type KnowledgeOriginalPlace = z.infer<typeof KnowledgeOriginalPlace>
