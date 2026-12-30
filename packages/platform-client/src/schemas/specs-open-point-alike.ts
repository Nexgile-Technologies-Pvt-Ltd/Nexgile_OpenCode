/**
 * Several open points about one sentence: the same sentence of a file, a page or a ticket beside this rule, that rule and a design. Each is
 * a point of its own, because each is about another place, but whoever says that the sentence is out of date has answered all of them.
 *
 * `alike` of a point names the others, with what was decided there. `also` of a decision says which of them it answers too: as the person
 * saw them, so that one that somebody else changed or decided meanwhile refuses the whole press (409 `conflict`, `alike_changed`).
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { OPEN_POINT_KINDS, OPEN_POINT_STATES, RULE_WORDS_CHARS, type OpenPointKind } from './specs-open-point-kinds.ts'
import type { OpenPointSideKind } from './specs-open-points.ts'

/** Points about the same sentence that one point names, and that one decision answers. */
export const ALIKE_POINTS_MAX = 20

/**
 * What an answer says of the sentence: what the project says `stays`, so the sentence is out of date; it is `right`, or what is said in
 * its place; a third thing holds (`other`).
 */
export const SENTENCE_ANSWERS = ['stays', 'right', 'other'] as const
export type SentenceAnswer = (typeof SENTENCE_ANSWERS)[number]

const PointNumber = z.number().int().min(1).max(999_999_999)
const RuleWords = z.string().max(RULE_WORDS_CHARS)

export const OpenPointAlike = z.strictObject({
  number: PointNumber,
  key: z.string().max(20),
  kind: z.enum(OPEN_POINT_KINDS),
  state: z.enum(OPEN_POINT_STATES),
  title: z.string().max(4000),
  updatedAt: Timestamp,
  /** The side of the point that was asked for that has the sentence. */
  sideId: Id,
  /** Of a rule that looks wrong: the rule as its feature has it now; null when it is gone from the text, and for a contradiction. */
  rule: z.strictObject({ ref: z.string().max(80).nullable(), text: RuleWords }).nullable(),
  /** Of a contradiction between the sentence and one document of the project: what the document says. */
  today: z.string().max(4000).nullable(),
  /** What was decided there; null while it waits, and for one that was dismissed. */
  decision: z
    .strictObject({ says: z.enum(SENTENCE_ANSWERS), text: z.string().max(16_000).nullable(), reason: z.string().max(16_000).nullable(), byName: z.string().max(200).nullable(), at: Timestamp })
    .nullable(),
})
export type OpenPointAlike = z.infer<typeof OpenPointAlike>

/** One that the decision answers too, as the person saw it: `rule` are the words of its rule, when it is about one. */
export const AnsweredToo = z.array(z.strictObject({ number: PointNumber, updatedAt: Timestamp, rule: RuleWords.optional() })).max(ALIKE_POINTS_MAX)
export type AnsweredToo = z.infer<typeof AnsweredToo>

/**
 * What the answer to a point says of the sentence that its side `sideId` has; `dismissed`: there is nothing to decide about it. Null for
 * an answer that says nothing of it. `sides`: those of the point. A ticket that is right against a handbook and a design says of neither
 * that the project stays as it is.
 */
export function sentenceAnswer(answer: { outcome: string; sideId?: string | null | undefined }, sideId: string, sides: ReadonlyArray<{ id: string; kind: OpenPointSideKind }>): SentenceAnswer | 'dismissed' | null {
  if (answer.outcome === 'keep') return 'stays'
  if (answer.outcome === 'fix') return 'right'
  if (answer.outcome === 'dismissed') return 'dismissed'
  if (answer.outcome !== 'decided') return null
  if (answer.sideId === sideId) return 'right'
  return sides.find((s) => s.id === answer.sideId)?.kind === 'document' ? 'stays' : 'other'
}

/** Whether it answers another point about the sentence too. A third answer to two sources does not say whether a rule of the product stays. */
export function answersToo(answer: SentenceAnswer | 'dismissed', other: { kind: OpenPointKind; rule: unknown }): boolean {
  if (other.kind === 'contradiction' || answer === 'dismissed') return true
  return other.kind === 'behaviour' && other.rule !== null && answer !== 'other'
}
