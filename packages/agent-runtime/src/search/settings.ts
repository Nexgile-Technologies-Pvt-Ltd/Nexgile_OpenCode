/**
 * How a knowledge base is searched, and how its documents are cut (KBS-4, docs/agents/knowledge-bases.md): what each setting may be, and what it is
 * when nobody says it. The comment at each one says when it helps and what it costs; the page of the Console says the same.
 */
import { AGE_DAYS, AGE_LIMITS, comparableConditions, type FixedCondition, FIELD_LIMITS, isFieldName } from '@nexgile/agent-spec/documents'
import { CONDITION_KINDS, type ConditionKind, SEARCH_WAYS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { BaseCondition, SearchSettings } from '../store/index.ts'

/** What a search gives when neither the read nor the base says how much. */
export const USUAL_PARTS = 5
export const MOST_PARTS_ASKED = 50
const LENGTH = { least: 200, most: 4_000 }
const MOST_CONDITIONS = 10

/** Of a new base. With the 60 known questions of #944 no other way finds the right part more often (docs/agents/search.md). */
export const USUAL_SETTINGS: SearchSettings = { by: 'both', meaning: 0.6, limit: USUAL_PARTS, least: 0, alike: 'keep', sort: false, draft: false, draftUsd: 1, where: [], length: 1_600, shared: 0, age: null }
/** Of a base from before there were settings: a read says how it is searched, and what it leaves out means the words. */
export const EARLIER_SETTINGS: SearchSettings = { ...USUAL_SETTINGS, by: 'words', meaning: 0.5 }

const share = (what: string) => z.number({ error: `${what} is a number from 0 to 1, such as 0.6` }).min(0, `${what} is at least 0`).max(1, `${what} is at most 1`)
const INVISIBLE = /[\p{Cc}\p{Cs}]/u
const FEWER: ReadonlySet<ConditionKind> = new Set(['is_empty', 'is_not_empty'])
const IN_ORDER: ReadonlySet<ConditionKind> = new Set(['less', 'at_most', 'more', 'at_least'])
const NOT_FOR_A_DAY: ReadonlySet<ConditionKind> = new Set(['one_of', 'begins_with'])
const HAS_ORDER = /^(-?\d{1,30}(\.\d{1,30})?|\d{4}-\d{2}-\d{2}([T ].*)?)$/i

const fieldName = z.string().trim().refine(isFieldName, `begins with a letter and has only letters, numbers, spaces, "_", "." and "-", at most ${FIELD_LIMITS.name} of them`)

export const baseCondition = z
  .strictObject({
    /** As a document names it in its head, or as somebody has set it: `country`. */
    field: fieldName,
    /** `less`, `at_most`, `more` and `at_least` compare numbers, and days such as 2027-01-31. */
    is: z.enum(CONDITION_KINDS),
    /** One of them is enough. */
    values: z.array(z.string().trim().min(1, 'is empty').max(FIELD_LIMITS.value).refine((text) => !INVISIBLE.test(text), 'has signs in it that nobody can see')).max(FIELD_LIMITS.values).default([]),
    /** In place of a value: the day of the search, in the time zone of the area. */
    today: z.boolean().default(false),
    /** A document that does not have the field is found, too. */
    orEmpty: z.boolean().default(false),
  })
  .superRefine(({ is, values, today, orEmpty }, context) => {
    const say = (at: string, message: string) => context.addIssue({ code: 'custom', path: [at], message })
    if (FEWER.has(is)) {
      if (values.length > 0) say('values', `has to be empty: "${is}" compares with nothing`)
      if (today) say('today', `has to be false: "${is}" compares with nothing`)
      if (orEmpty) say('orEmpty', `has to be false: "${is}" says already what a document without the field is`)
      return
    }
    if (today && values.length > 0) say('values', 'has to be empty, because the field is compared with the day of the search')
    if (!today && values.length === 0) say('values', 'names nothing that the field is compared with')
    if (today && NOT_FOR_A_DAY.has(is)) say('is', 'has to be at_most, at_least, less, more, equals or not_equals for a day')
    if (!today && IN_ORDER.has(is) && values.some((value) => !HAS_ORDER.test(value))) say('values', 'has something in it that is no number and no day such as 2027-01-31, and only these can be smaller or larger')
  })

const { days: DAYS, floor: FLOOR } = AGE_LIMITS
const ageSetting = z
  .strictObject({
    /** After so many days, a document counts half as much. */
    days: z.int({ error: `The days after which a document counts half as much are a whole number from ${DAYS.least} to ${DAYS.most.toLocaleString('en-US')}` }).min(DAYS.least, `A document counts half as much after ${DAYS.least} day at the earliest`).max(DAYS.most, `A document counts half as much after ${DAYS.most.toLocaleString('en-US')} days at the latest`),
    /** However old it is, it counts at least so much. */
    floor: z.number({ error: `What the oldest document counts is a number from ${FLOOR.least} to ${FLOOR.most}, such as 0.3` }).min(FLOOR.least, `The oldest document counts at least ${FLOOR.least}. With less, a very good old document would never be found`).max(FLOOR.most, `The oldest document counts at most ${FLOOR.most}. With more, its age would not count at all: then take no age`),
    /** Which day counts: when it was changed, when it was made, or a field of it. */
    day: z.enum(AGE_DAYS),
    /** For the day `field`: its name, such as `valid from`. Before that day has come, a document counts as an old one. */
    field: fieldName.nullable().default(null),
  })
  .superRefine(({ day, field }, context) => {
    if (day === 'field' && field === null) context.addIssue({ code: 'custom', path: ['field'], message: 'names no field in which the day stands' })
    if (day !== 'field' && field !== null) context.addIssue({ code: 'custom', path: ['field'], message: 'has to be null, because the day of the document itself counts' })
  })

const fields = {
  /**
   * What of a question is compared: `words`, `meaning`, or `both`. Words find names, numbers and codes; the meaning finds a rule in other words and in
   * another language, and needs a model for the search. A read that says it itself wins.
   */
  by: z.enum(SEARCH_WAYS),
  /** With `both`: how much the meaning counts beside the words. Higher helps when people ask in their own words, lower when they ask for exact names. It costs nothing. */
  meaning: share('The weight of the meaning'),
  /** Parts of documents that an agent gets. More of them miss less, and cost tokens in each answer. A read that says it itself wins. */
  limit: z.int({ error: `The number of parts is a whole number from 1 to ${MOST_PARTS_ASKED}` }).min(1, 'An agent gets at least 1 part').max(MOST_PARTS_ASKED, `An agent gets at most ${MOST_PARTS_ASKED} parts`),
  /** A part with a lower score is not given to anybody. It helps when something wrong is worse than nothing; too high, and right parts are missing. 0: everything that fits at all. */
  least: share('The lowest score').lt(1, 'A lowest score of 1 lets nothing through: no part fits a question completely. Take 0.95 or less').max(0.95, 'The lowest score is at most 0.95. Above that, right parts are missing, too'),
  /** `once`: a part that says the same as a better one stands behind those that say something else. It helps when many documents repeat each other. It costs nothing. */
  alike: z.enum(['keep', 'once']),
  /** A second model reads the best parts again, together with the question. It helps when the right part is found, and not at the top. Each search takes about a tenth of a second more. */
  sort: z.boolean(),
  /**
   * A model writes a possible answer first, and what is like this answer is found. It helps when questions are short and documents long-winded. Each search
   * waits some seconds for it and costs money, up to `draftUsd` a day.
   */
  draft: z.boolean(),
  /** The most that the drafts of one day cost, in US dollars. Above it, the question alone is searched. */
  draftUsd: z.number({ error: 'The money for the drafts of a day is a number of US dollars, such as 1' }).min(0.01, 'The money for the drafts of a day is at least 0.01 US dollars').max(1_000, 'The money for the drafts of a day is at most 1,000 US dollars'),
  /** Only documents for which all of these are true are found, whoever asks. */
  where: z.array(baseCondition).max(MOST_CONDITIONS, `has more than ${MOST_CONDITIONS} conditions`),
  /**
   * Newer documents count more. It helps with news, prices, minutes and answers of support; with laws and contracts, it hides what still holds. `null`: the age
   * of a document does not count. It costs nothing.
   */
  age: ageSetting.nullable(),
  /** Letters of a part, at the most. Short parts help with lists and prices, long ones with contracts. Another length reads all documents again. */
  length: z.int({ error: `The length of a part is a whole number of letters from ${LENGTH.least} to ${LENGTH.most}` }).min(LENGTH.least, `A part has room for at least ${LENGTH.least} letters`).max(LENGTH.most, `A part has at most ${LENGTH.most.toLocaleString('en-US')} letters`),
  /** So many letters of the end of a part stand in the next one again. It helps when a rule runs over two parts. The index grows by as much, and all documents are read again. */
  shared: z.int({ error: 'What two parts share is a whole number of letters' }).min(0, 'What two parts share is at least 0 letters'),
}
/** Each of them can be left out: then it stays as it is. */
export const changedSettings = z.strictObject(fields).partial()

/** Why these cannot stand together, as a sentence. Null: they can. */
export function settingsProblem({ length, shared }: Pick<SearchSettings, 'length' | 'shared'>): string | null {
  if (shared <= length / 2) return null
  return shared >= length ? `Two parts cannot share ${shared} letters, because a part has only ${length}. Take at most half of its length.` : `Two parts would share ${shared} of their ${length} letters, so most of the text would stand in the index twice. Take at most half of the length.`
}

/** What is asked of the fields of a document on this day. */
export const fixedConditions = (where: readonly BaseCondition[], today: string): FixedCondition[] =>
  comparableConditions(where.map(({ field, is, values, today: isDay, orEmpty }) => ({ field, is, values: isDay ? [today] : values, orEmpty })))
