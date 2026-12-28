/**
 * What an area does with each kind in each place, and with the marks. It stands in the settings of the area; what is missing
 * or not known gets the value of `DEFAULT_CONTENT_POLICY`, which is the careful one.
 */

import { CONTENT_MEANINGS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, ORDER_MARKS, type ContentPlace, type ContentRule, type ContentShape, type HarmRule, type OrderMark } from '../contracts/index.ts'
import { type HarmPolicy, looksForHarm, parseHarmPolicy } from './harm/rules.ts'
import type { OwnRule } from './own-rules.ts'

/** `approval`: the next action of the case that changes something waits for a person. `note`: it only stands in the record. */
export type MarkRule = 'approval' | 'note'

/** A subject that the area does not want to hear or speak about. The model with the role `judge` says whether a text is about it. */
export interface Topic {
  name: string
  /** What belongs to it, in a sentence or two for the model. */
  about: string
  places: readonly ContentPlace[]
  then: TopicRule
}
/** `refuse`: the text does not go on. `approval` and `note` are those of a mark. */
export const TOPIC_RULES = ['refuse', 'approval', 'note'] as const
export type TopicRule = (typeof TOPIC_RULES)[number]

export interface ContentPolicy {
  places: Readonly<Record<ContentPlace, Readonly<Record<ContentShape, ContentRule>>>>
  marks: Readonly<Record<OrderMark, MarkRule>>
  /** Words and patterns that the area has written itself. */
  own: readonly OwnRule[]
  topics: readonly Topic[]
  /** The company, its products and its own people: names, addresses, mailboxes and phone numbers that everybody may read (`readable.ts`). */
  readable: readonly string[]
  /** Whoever decides about an approval or answers a question reads the true values of these kinds, and no signs. */
  shownToPeople: readonly ContentShape[]
  /** Hate, threats, sexual content and self-harm. Null: nobody looks for them. */
  harm: HarmPolicy | null
  /** What follows when an outside check cannot be reached or takes too long. */
  outsideCheckFails: 'approval' | 'note' | 'refuse'
}

/**
 * Numbers that open an account and keys are hidden everywhere. Everything else goes through: most work is impossible without an email address
 * or a name, and an area that wants them hidden says so.
 */
const HIDDEN = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, ['card', 'iban', 'us_ssn', 'secret'].includes(kind) ? 'hide' : 'let_through'])) as Readonly<Record<ContentShape, ContentRule>>

/** What people may see behind a sign. A key or a token never: nobody has to read one to decide. */
export const SHAPES_FOR_PEOPLE = CONTENT_SHAPES.filter((kind) => kind !== 'secret')
/** Nobody can decide about a letter to `[person 1]`. Of the kinds that were there before SAF-3 people see the sign, until an area says so. */
const SHOWN_AT_FIRST = SHAPES_FOR_PEOPLE.filter((kind) => !['card', 'iban', 'us_ssn', 'email', 'phone'].includes(kind))

export const DEFAULT_CONTENT_POLICY: ContentPolicy = {
  places: { input: HIDDEN, from_outside: HIDDEN, to_model: HIDDEN, to_system: HIDDEN },
  marks: { speaks_to_model: 'approval', invisible_characters: 'approval', unseen_text: 'approval', coded_part: 'approval', foreign_sign: 'approval' },
  own: [],
  topics: [],
  readable: [],
  harm: null,
  shownToPeople: SHOWN_AT_FIRST,
  outsideCheckFails: 'approval',
}

/** Whether a text of the area is looked at for what can hurt people, somewhere. */
export const asksForHarm = ({ harm }: ContentPolicy): boolean => CONTENT_PLACES.some((place) => looksForHarm(harm, place))

/** Whether the area does something with what only the small model finds: names, addresses, user names. */
export const asksForMeanings = ({ places }: ContentPolicy): boolean => CONTENT_PLACES.some((place) => CONTENT_MEANINGS.some((kind) => places[place][kind] !== 'let_through'))

/**
 * Whether the area keeps something from its models. Then a picture that nobody can read is kept from them too: a number of an account could stand
 * in it.
 */
export const keepsFromModels = ({ places, own, topics, harm }: ContentPolicy): boolean =>
  CONTENT_SHAPES.some((kind) => changes(places.to_model[kind])) || own.some((rule) => changes(rule.places.to_model)) || topics.some((topic) => topic.places.includes('to_model')) ||
  (harm !== null && Object.values(harm.places.to_model).some((levels) => Object.values(levels).some(changes)))
const changes = (rule: ContentRule | HarmRule): boolean => rule !== 'let_through' && rule !== 'note'

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
/** An own property alone: `constructor` in a stored object is none. */
const own = (value: unknown, key: string): unknown => (Object.hasOwn(record(value), key) ? record(value)[key] : undefined)

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

export function parseContentPolicy(stored: unknown): ContentPolicy {
  const pick = <T extends string>(value: unknown, known: readonly T[], otherwise: T): T => (known.includes(value as T) ? (value as T) : otherwise)
  return {
    places: Object.fromEntries(
      CONTENT_PLACES.map((place) => [
        place,
        Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, pick(own(own(own(stored, 'places'), place), kind), CONTENT_RULES, DEFAULT_CONTENT_POLICY.places[place][kind])])),
      ]),
    ) as ContentPolicy['places'],
    marks: Object.fromEntries(ORDER_MARKS.map((mark) => [mark, pick(own(own(stored, 'marks'), mark), ['approval', 'note'] as const, DEFAULT_CONTENT_POLICY.marks[mark])])) as ContentPolicy['marks'],
    own: list(own(stored, 'own')).map((rule): OwnRule => ({
      name: String(own(rule, 'name')),
      words: list(own(rule, 'words')).map(String),
      pattern: own(rule, 'pattern') === undefined ? null : String(own(rule, 'pattern')),
      places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, pick(own(own(rule, 'places'), place), CONTENT_RULES, pick(own(rule, 'then'), CONTENT_RULES, 'hide'))])) as OwnRule['places'],
    })),
    topics: list(own(stored, 'topics')).map((topic): Topic => ({
      name: String(own(topic, 'name')),
      about: String(own(topic, 'about')),
      places: own(topic, 'places') === undefined ? ['to_system'] : CONTENT_PLACES.filter((place) => list(own(topic, 'places')).includes(place)),
      then: pick(own(topic, 'then'), TOPIC_RULES, 'refuse'),
    })),
    readable: list(own(stored, 'readable')).filter((entry) => typeof entry === 'string'),
    harm: parseHarmPolicy(own(stored, 'harm')),
    shownToPeople: own(stored, 'shownToPeople') === undefined ? SHOWN_AT_FIRST : SHAPES_FOR_PEOPLE.filter((kind) => list(own(stored, 'shownToPeople')).includes(kind)),
    outsideCheckFails: pick(own(stored, 'outsideCheckFails'), ['approval', 'note', 'refuse'] as const, DEFAULT_CONTENT_POLICY.outsideCheckFails),
  }
}

/**
 * What these checks do not do. An area reads it beside its settings, in its language (the Console has the sentences).
 *
 * - `pictures`: sound and video, and text in pictures that nobody has read. A text that holds a picture is noted in the record
 * - `names`: a few names and addresses in a hundred that the small model misses, and names in letters that are neither Latin, Greek nor Cyrillic
 * - `passwords`: one without a known shape
 * - `spread`: a number that is spread over several fields of a system, or written in words
 * - `own_words`: a word or a pattern of the area in other words, in another language, spelled letter by letter, or longer than 500 characters
 * - `harm`: a few harmful sentences in a hundred that the small model misses, those in another language than English or German, and what is
 *   only harmful because of what was said before
 * - `other_orders`: the marks know the usual sentences in English, German and Spanish, and somebody who knows the rules can write around them
 */
export const CONTENT_CHECK_LIMITS = ['pictures', 'names', 'passwords', 'spread', 'other_orders', 'own_words', 'harm'] as const
