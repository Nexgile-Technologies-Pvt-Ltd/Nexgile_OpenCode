/** TRC-5: what a comment thread says of the question it was made for. Apart from specs-source-questions.ts, which names threads itself. */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { KNOWLEDGE_OWNER_LABEL_MAX_CHARS } from './knowledge-owners.ts'

/**
 * Why a question went to the person it went to. `owner`: they keep the file. The others went to who looks after the
 * document: its owner has no account here (`no_account`), may not read or comment in this project (`no_access`), or is not
 * known (`no_owner`).
 */
export const SOURCE_QUESTION_REASONS = ['owner', 'no_account', 'no_access', 'no_owner'] as const
export type SourceQuestionReason = (typeof SOURCE_QUESTION_REASONS)[number]

export const ThreadQuestion = z.strictObject({
  sourceId: Id,
  /** The place of the text it is about. */
  anchor: z.string().max(200),
  askedAt: Timestamp,
  to: z.strictObject({ userId: Id, name: z.string().max(200).nullable() }).nullable(),
  reason: z.enum(SOURCE_QUESTION_REASONS),
  ownerName: z.string().max(KNOWLEDGE_OWNER_LABEL_MAX_CHARS).nullable(),
  /** The replies that are sources of the requirement already. */
  taken: z.array(Id).max(200),
})
export type ThreadQuestion = z.infer<typeof ThreadQuestion>
