/**
 * TRC-8: a map of a long knowledge file. What an answer of the agent read of its chapters and what not (`KnowledgeRead`), as
 * platform-api saw it; the outline itself is an answer of the tool `read_knowledge_outline` (mcp-tools.ts).
 */
import { z } from 'zod'
import { Id } from './common.ts'

/** Files an answer names, and the chapters it names of each. */
export const KNOWLEDGE_READ_FILES_MAX = 10
export const KNOWLEDGE_READ_NAMED_MAX = 12
/** What an agent writes of a chapter. */
export const KNOWLEDGE_CHAPTER_ABOUT_CHARS = 300

export const KnowledgeRead = z.strictObject({
  fileId: Id,
  name: z.string(),
  version: z.number().int().min(1),
  /** Chapters of the file, those that were read whole, and those that were read in part. */
  chapters: z.number().int().min(2),
  read: z.number().int().min(0),
  partly: z.number().int().min(0),
  /** The first chapters that were not read, in the file's order; '' for one without a name. */
  unread: z.array(z.string().max(200)).max(KNOWLEDGE_READ_NAMED_MAX),
  /** Chapters that were not read beyond those. */
  unreadMore: z.number().int().min(0),
})
export type KnowledgeRead = z.infer<typeof KnowledgeRead>
