/**
 * REG-3: whether a knowledge file is a draft, valid or replaced, and who says so. Apart from `specs-knowledge.ts`, so that
 * the sources of requirements and the connections can name a state too. `specs.knowledge.state.set` sets it.
 */
import { z } from 'zod'
import { Timestamp } from './common.ts'

/** REG-3: what a file is, as a person or its source says; `unknown`: nobody says it is one of the others. */
export const KNOWLEDGE_DOCUMENT_STATES = ['unknown', 'draft', 'valid', 'replaced'] as const
export type KnowledgeDocumentStateName = (typeof KNOWLEDGE_DOCUMENT_STATES)[number]
/** Where a file says of itself what it is: a page header, footer or watermark, the text of its first page, its name, the status in its properties. */
export const KNOWLEDGE_STATE_PLACES = ['header', 'first_page', 'name', 'properties'] as const
export type KnowledgeStatePlace = (typeof KNOWLEDGE_STATE_PLACES)[number]
/** Characters of a word a source uses for a state (SharePoint's approval state, Confluence's status or a label). */
export const KNOWLEDGE_STATE_WORD_MAX_CHARS = 100

export const KnowledgeDocumentState = z.strictObject({
  state: z.enum(KNOWLEDGE_DOCUMENT_STATES),
  /** Who says it; null while nobody does. A person can say `unknown`: the file is no draft although its words say so. */
  by: z.enum(['person', 'source']).nullable(),
  /** The version of the file that a person said it of, by name and when. A newer version keeps the state. Null where the source says it. */
  version: z.number().int().min(1).nullable(),
  personName: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
  /** The source's own word for it. */
  word: z.string().max(KNOWLEDGE_STATE_WORD_MAX_CHARS).nullable(),
  /** What the file seems to say of itself, with the words that say so, until a person or the source says what it is. */
  found: z.strictObject({ state: z.enum(['draft', 'replaced']), words: z.string().max(200), place: z.enum(KNOWLEDGE_STATE_PLACES) }).nullable(),
})
export type KnowledgeDocumentState = z.infer<typeof KnowledgeDocumentState>

/** REG-3: a file's state in one word, where it is only named. `likely`: its own words say so, and nobody has confirmed it. */
export const KnowledgeStateMark = z.strictObject({ state: z.enum(['draft', 'valid', 'replaced']), likely: z.boolean() })
export type KnowledgeStateMark = z.infer<typeof KnowledgeStateMark>
