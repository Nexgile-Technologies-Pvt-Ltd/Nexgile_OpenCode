/**
 * TRC-3: a knowledge file whose original was archived, deleted or taken out of reach. It stays with its versions, and no
 * longer counts as what holds now: the search has it after the others, an agent finds it only when it asks for withdrawn
 * files, and the requirements that rest on it are listed under Sources to check. Apart from `specs-knowledge.ts`, so that
 * the sources of requirements can name it too.
 */
import { z } from 'zod'
import { Timestamp } from './common.ts'

/**
 * Why a file is withdrawn. `archived` and `deleted`: its original was. `out_of_scope`: the original is still there, but no
 * longer among the files that were chosen for its source. `no_access`: the connection may not read it any more, which does
 * not say that it was deleted. `no_longer_applies`: a person says so.
 */
export const KNOWLEDGE_WITHDRAWAL_REASONS = ['archived', 'deleted', 'out_of_scope', 'no_access', 'no_longer_applies'] as const
export type KnowledgeWithdrawalReason = (typeof KNOWLEDGE_WITHDRAWAL_REASONS)[number]
/** Those a person can give for a file that was uploaded. */
export const KNOWLEDGE_REASONS_BY_HAND = ['no_longer_applies', 'archived', 'deleted'] as const satisfies readonly KnowledgeWithdrawalReason[]
export type KnowledgeReasonByHand = (typeof KNOWLEDGE_REASONS_BY_HAND)[number]
/** What a person writes about it. */
export const KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS = 500
/** For so long nobody is asked about requirements that rest on a file with the reason `no_access`: a right often comes back. */
export const KNOWLEDGE_NO_ACCESS_DAYS = 7

/** Where a withdrawn file is named: since when, and why (null: its source only says that the original is not there any more). */
export const KnowledgeWithdrawnMark = z.strictObject({
  at: Timestamp,
  reason: z.enum(KNOWLEDGE_WITHDRAWAL_REASONS).nullable(),
})
export type KnowledgeWithdrawnMark = z.infer<typeof KnowledgeWithdrawnMark>

const DAY_MS = 86_400_000
/** From when on people are asked whether what rests on the file still holds. */
export const withdrawalAsksFrom = (mark: KnowledgeWithdrawnMark): Date => new Date(Date.parse(mark.at) + (mark.reason === 'no_access' ? KNOWLEDGE_NO_ACCESS_DAYS * DAY_MS : 0))

export const KnowledgeFileWithdrawn = KnowledgeWithdrawnMark.extend({
  /** What the person wrote who marked it by hand. */
  note: z.string().max(KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS).nullable(),
  /** Who that was; null when its source did it, or the person has left. */
  byName: z.string().max(200).nullable(),
})
export type KnowledgeFileWithdrawn = z.infer<typeof KnowledgeFileWithdrawn>

/** `withdrawn: null` takes the mark back: the file counts again. */
export const KnowledgeMarkWithdrawnBody = z.strictObject({
  withdrawn: z
    .strictObject({
      reason: z.enum(KNOWLEDGE_REASONS_BY_HAND),
      note: z.string().trim().min(1).max(KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS).optional(),
    })
    .nullable(),
  /** What the person saw (null: no mark). When somebody else said something else since, nothing changes: 409 `conflict`, reason `changed_meanwhile`, and what they said as `now`. */
  was: z.strictObject({ withdrawn: z.strictObject({ reason: z.string().max(40).nullable(), note: z.string().max(KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS * 4).nullable() }).nullable() }).optional(),
})
export type KnowledgeMarkWithdrawnBody = z.infer<typeof KnowledgeMarkWithdrawnBody>
