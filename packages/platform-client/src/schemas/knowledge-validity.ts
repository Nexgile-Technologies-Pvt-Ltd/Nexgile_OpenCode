/**
 * TRC-4: from which and until which day what a knowledge file, or one passage of it, says holds. Both days belong to the
 * period, and are calendar days in the organisation's time zone (`orgs.timeZone.get`; without one, UTC). Apart from
 * `specs-knowledge.ts`, so that the sources of requirements can name them too.
 */
import { z } from 'zod'
import { Timestamp } from './common.ts'

/** So many days before its last day, and again on the day after it, the requirements that rest on a file are listed under Sources to check. */
export const KNOWLEDGE_VALIDITY_WARN_DAYS = 30
/** The words of a text that name its days, as a person is shown them. */
export const KNOWLEDGE_VALIDITY_WORDS_MAX_CHARS = 200
export const KNOWLEDGE_VALIDITY_FIRST_DAY = '1900-01-01'
export const KNOWLEDGE_VALIDITY_LAST_DAY = '2199-12-31'

const Day = z.iso.date()
const DayGiven = Day.refine((day) => day >= KNOWLEDGE_VALIDITY_FIRST_DAY && day <= KNOWLEDGE_VALIDITY_LAST_DAY, { message: 'must be between 1900 and 2199' })

/** Whether it holds today. */
export const KNOWLEDGE_HOLDS = ['now', 'not_yet', 'ended'] as const
export type KnowledgeHolds = (typeof KNOWLEDGE_HOLDS)[number]

/** `from: null`: it holds since ever, `to: null`: without an end. */
export const KnowledgeValidityMark = z.strictObject({ from: Day.nullable(), to: Day.nullable(), holds: z.enum(KNOWLEDGE_HOLDS) })
export type KnowledgeValidityMark = z.infer<typeof KnowledgeValidityMark>

/** Days that a text names, with the words that say so. Nothing uses them until a person confirms them. */
export const KnowledgeValidityFound = z.strictObject({ from: Day.nullable(), to: Day.nullable(), words: z.string().max(KNOWLEDGE_VALIDITY_WORDS_MAX_CHARS) })
export type KnowledgeValidityFound = z.infer<typeof KnowledgeValidityFound>

/** Of a file. A person can say that it has no such days (`by: person`, both null), although its source or its words name some. */
export const KnowledgeFileValidity = KnowledgeValidityMark.extend({
  /** Who says it; null while nobody does. */
  by: z.enum(['person', 'source']).nullable(),
  personName: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
  /** What the text's first page names, until a person answers it, or its source says the days. */
  found: KnowledgeValidityFound.nullable(),
})
export type KnowledgeFileValidity = z.infer<typeof KnowledgeFileValidity>

/** `ending`: its last day is at most `KNOWLEDGE_VALIDITY_WARN_DAYS` away, or today; `ended`: it is over. */
export const SOURCE_VALIDITY_STEPS = ['ending', 'ended'] as const
export type SourceValidityStep = (typeof SOURCE_VALIDITY_STEPS)[number]

/** Of a requirement's source. */
export const SourceValidity = KnowledgeValidityMark.extend({
  /** A person said these days of this passage; false: they are the file's. */
  own: z.boolean(),
  /** People are asked whether the place still holds: why, and since when. Null while they are not, or somebody answered. */
  asks: z.strictObject({ step: z.enum(SOURCE_VALIDITY_STEPS), since: Timestamp }).nullable(),
  /** What the quoted words name, while nobody said the passage's own days. */
  found: KnowledgeValidityFound.nullable(),
})
export type SourceValidity = z.infer<typeof SourceValidity>

/** `validity: null` takes back what a person said: what the source says counts again, or of a passage its file's days. */
export const KnowledgeValidityBody = z.strictObject({
  validity: z
    .strictObject({ from: DayGiven.nullable(), to: DayGiven.nullable() })
    .refine((v) => v.from === null || v.to === null || v.from <= v.to, { path: ['to'], message: 'is before the first day' })
    .nullable(),
})
export type KnowledgeValidityBody = z.infer<typeof KnowledgeValidityBody>
