/**
 * The words of the content checks (docs/agents/content-checks.md) for whoever shows or writes them: the page of a unit and the content rules in Studio
 * (ORG-3, SAF-1), and the Console. Nothing here needs a library. The rules as people write them, with their checks, are in `content-rules`. The
 * Runtime's own list is in `packages/agent-runtime/src/contracts/content.ts`, which imports nothing; a test there says when the two are not the same.
 */
import { CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentRule, type ContentShape } from '../content-rules/words.ts'

export {
  AWAY_RULES, type AwayRule, CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentHarm, type ContentPlace, type ContentRule, type ContentShape, FOUND_RULES, type FoundRule, HARM_ANSWERS, HARM_LEVELS,
  HARM_RULES, type HarmAnswer, type HarmLevel, type HarmLevels, type HarmRule, LONGEST_OWN, LONGEST_READABLE, MARK_RULES, type MarkRule, ORDER_MARKS, type OrderMark, OUTSIDE_FAILS, type OutsideFails, FILE_EXTRAS, type FileExtra, FILE_EXTRA_RULES, type FileExtraRule, READABLE_MOST,
  HIDDEN_DATES, HIDDEN_LINKS, type HiddenAs, SHAPES_BY_CHOICE, type KindForPeople, KINDS_FOR_PEOPLE, TOPIC_RULES, type TopicRule, USUAL_CHECK_PLACES, USUAL_TOPIC_PLACES, WHOLLY_HIDDEN,
} from '../content-rules/words.ts'
export * from './harm-choices.ts'
/** The ready rules in words by name, without what a model reads of them: that is long, and stands in `content-rules`. */
export { isQuestionId, nameOfQuestion, type QuestionId } from '../content-rules/judged/names.ts'
export { checkIn, JUDGED_CHECK } from '../content-rules/judged/without.ts'
export { messagesIn } from '../content-rules/messages-words.ts'
export { saidNoIn } from '../content-rules/said-no.ts'
export { countryIn, phonesIn } from '../telephones/words.ts'
export { type RealNow, realNow } from '../tests-reach/now.ts'
export { REAL_PEOPLE_CHECK } from '../tests-reach/check.ts'

/** The kinds that are personal data, in the order in which people ask for them. A key or a token is none, and those of `SHAPES_BY_CHOICE` are asked for one by one. */
export const PERSONAL_SHAPES = [
  'name', 'address', 'birth_date', 'user_name', 'passport', 'national_id', 'tax_id', 'health_id', 'us_ssn', 'driving_licence', 'number_plate',
  'card', 'iban', 'bank_code', 'email', 'phone', 'ip_address', 'mac_address', 'location',
] as const satisfies readonly ContentShape[]

/** What somebody can write on top of the rules of a Runtime. To let something through adds nothing. */
export const STRICTER_RULES = ['note', 'hide', 'ask', 'refuse'] as const satisfies readonly ContentRule[]

/** Whether `a` lets less through than `b`. A word that nobody knows lets nothing through. */
export function isStricter(a: string, b: string): boolean {
  const order = (rule: string): number => {
    const at = (CONTENT_RULES as readonly string[]).indexOf(rule)
    return at === -1 ? CONTENT_RULES.length : at
  }
  return order(a) > order(b)
}

const isIn = (list: readonly string[], word: string): boolean => list.includes(word)
/** What is wrong with a rule for a kind of data in a place: the field that nobody knows. Null: nothing. */
export const contentProblem = ({ kind, place, rule }: { kind: string; place: string; rule: string }): 'kind' | 'place' | 'rule' | null =>
  !isIn(CONTENT_SHAPES, kind) ? 'kind' : !isIn(CONTENT_PLACES, place) ? 'place' : !isIn(STRICTER_RULES, rule) ? 'rule' : null
