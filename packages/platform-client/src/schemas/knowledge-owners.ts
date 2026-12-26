/**
 * TRC-5: who keeps a knowledge file, and so can say what its words mean. A member, or a role, a team or the name of
 * somebody who has no account here. It comes from the source (the owner of a page in Confluence, the team of a SharePoint
 * site or a column an Admin named) or from a person, whose word counts first. An address of the source is never shown.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

export const KNOWLEDGE_OWNER_LABEL_MAX_CHARS = 200

const Name = z.string().max(KNOWLEDGE_OWNER_LABEL_MAX_CHARS)

export const KnowledgeFileOwner = z.strictObject({
  /** The member who keeps it. Null with a `name`: a role, a team, or somebody without an account here; both null: nobody is known. */
  userId: Id.nullable(),
  /** The member's own name, which may be missing, or the role, team or name. */
  name: Name.nullable(),
  /** Who says it; null while nobody does. */
  by: z.enum(['person', 'source']).nullable(),
  /** `by: person`: who said it, and when. */
  personName: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
  /** `by: person`: whom the source names instead; null when it names nobody. */
  sourceName: Name.nullable(),
})
export type KnowledgeFileOwner = z.infer<typeof KnowledgeFileOwner>

/** A member, or a role, team or name in words; null takes back what a person said: the source's owner counts again. */
export const KnowledgeOwnerBody = z.strictObject({
  owner: z.union([z.strictObject({ userId: Id }), z.strictObject({ label: z.string().trim().min(1).max(KNOWLEDGE_OWNER_LABEL_MAX_CHARS).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }) })]).nullable(),
})
export type KnowledgeOwnerBody = z.infer<typeof KnowledgeOwnerBody>
