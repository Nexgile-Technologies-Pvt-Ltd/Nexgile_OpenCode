/**
 * Where an answer over several sources comes from, and which rows found no partner there (ACR-6 #2461, docs/cloud/data-questions.md). A program counts it. `packages/shared/src/databases/missing.ts`
 * has the same shape for the app and the words for it.
 */
import { z } from 'zod'

const Count = z.number().int().min(0)
const Name = z.string().max(300)
export const AnswerFrom = z.strictObject({
  source: Name,
  /** What it was asked about, in the words of the map. */
  about: Name,
  rows: Count,
  /** When it was asked last. */
  at: z.string().max(40),
  /** It gave sums, so its rows are groups. */
  isAddedUp: z.literal(true).optional(),
  /** It is a copy, and so many seconds behind. `unknown`: a little. */
  behind: z.union([z.number().min(0), z.literal('unknown')]).optional(),
})
export type AnswerFrom = z.infer<typeof AnswerFrom>
const Sides = {
  /** What people call the rows that look for a partner, and where they lie. */
  of: Name, in: Name, partner: Name, partnerIn: Name,
}
export const AnswerMissing = z.strictObject({
  /** `lost`: such a row is not in the answer. `empty`: it is, and what would come from the partner is empty. */
  kind: z.enum(['lost', 'empty']),
  ...Sides,
  rows: Count,
  without: Count,
  /** Different keys that the other source does not have. */
  keys: Count,
  /** `below`: a few, said below the number. `beside`: it stands beside it. `no_number`: so many that there is none. */
  level: z.enum(['below', 'beside', 'no_number']),
})
export type AnswerMissing = z.infer<typeof AnswerMissing>
/** Nobody counted it, and why. */
export const AnswerNotCounted = z.strictObject({ ...Sides, why: z.enum(['rights', 'too_large', 'not_possible', 'failed']) })
export type AnswerNotCounted = z.infer<typeof AnswerNotCounted>
/** Beside why there is no number: what has one. */
export const AnswerInstead = z.strictObject({
  /** So many rows without a partner that there is none. */
  missing: AnswerMissing.optional(),
  /** What the same question can be asked about by itself: what each of the others holds of it. */
  alone: z.array(z.strictObject({ of: Name, in: Name })).max(20),
})
export type AnswerInstead = z.infer<typeof AnswerInstead>
