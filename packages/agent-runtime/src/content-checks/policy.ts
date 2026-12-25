/**
 * What an area does with each kind in each place, and with the marks. It stands in the settings of the area; what is missing
 * or not known gets the value of `DEFAULT_CONTENT_POLICY`, which is the careful one.
 */

import { CONTENT_KINDS, CONTENT_MARKS, CONTENT_PLACES, CONTENT_RULES, type ContentKind, type ContentMarkKind, type ContentPlace, type ContentRule } from '../contracts/index.ts'

/** `approval`: the next action of the case that changes something waits for a person. `note`: it only stands in the record. */
export type MarkRule = 'approval' | 'note'

export interface ContentPolicy {
  places: Readonly<Record<ContentPlace, Readonly<Record<ContentKind, ContentRule>>>>
  marks: Readonly<Record<ContentMarkKind, MarkRule>>
  /** What follows when an outside check cannot be reached or takes too long. */
  outsideCheckFails: 'approval' | 'note' | 'refuse'
}

/**
 * Numbers that open an account and keys are hidden everywhere. An email address and a phone number go through: most work is
 * impossible without them, and an area that wants them hidden says so.
 */
const HIDDEN: Readonly<Record<ContentKind, ContentRule>> = { card: 'hide', iban: 'hide', us_ssn: 'hide', email: 'let_through', phone: 'let_through', secret: 'hide' }

export const DEFAULT_CONTENT_POLICY: ContentPolicy = {
  places: { input: HIDDEN, from_outside: HIDDEN, to_model: HIDDEN, to_system: HIDDEN },
  marks: { speaks_to_model: 'approval', invisible_characters: 'approval', unseen_text: 'approval', coded_part: 'approval', foreign_sign: 'approval' },
  outsideCheckFails: 'approval',
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
/** An own property alone: `constructor` in a stored object is none. */
const own = (value: unknown, key: string): unknown => (Object.hasOwn(record(value), key) ? record(value)[key] : undefined)

export function parseContentPolicy(stored: unknown): ContentPolicy {
  const pick = <T extends string>(value: unknown, known: readonly T[], otherwise: T): T => (known.includes(value as T) ? (value as T) : otherwise)
  return {
    places: Object.fromEntries(
      CONTENT_PLACES.map((place) => [
        place,
        Object.fromEntries(CONTENT_KINDS.map((kind) => [kind, pick(own(own(own(stored, 'places'), place), kind), CONTENT_RULES, DEFAULT_CONTENT_POLICY.places[place][kind])])),
      ]),
    ) as ContentPolicy['places'],
    marks: Object.fromEntries(CONTENT_MARKS.map((mark) => [mark, pick(own(own(stored, 'marks'), mark), ['approval', 'note'] as const, DEFAULT_CONTENT_POLICY.marks[mark])])) as ContentPolicy['marks'],
    outsideCheckFails: pick(own(stored, 'outsideCheckFails'), ['approval', 'note', 'refuse'] as const, DEFAULT_CONTENT_POLICY.outsideCheckFails),
  }
}

/**
 * What these checks do not do. An area reads it beside its settings, in its language (the Console has the sentences).
 *
 * - `pictures`: text in pictures, scans, sound and video. A text that holds a picture is noted in the record
 * - `names`: names, postal addresses and dates of birth have no shape that a rule can check
 * - `passwords`: one without a known shape
 * - `spread`: a number that is spread over several fields of a system, or written in words
 * - `other_orders`: the marks know the usual sentences in English, German and Spanish, and somebody who knows the rules can write around them
 */
export const CONTENT_CHECK_LIMITS = ['pictures', 'names', 'passwords', 'spread', 'other_orders'] as const
