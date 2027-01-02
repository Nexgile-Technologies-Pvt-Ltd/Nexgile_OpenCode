/**
 * What an area does with each kind in each place, and with the marks. It stands in the settings of the area; what is missing
 * or not known gets the value of `DEFAULT_CONTENT_POLICY`, which is the careful one. The rules of an organisation have the same form.
 */

import { type ClassRules, classRulesIn } from '@nexgile/agent-spec/classes'
import {
  AllowedTopicSchema, type BelowEmails, belowEmailsOf, BY_SEVERITY, EVERY_LANGUAGE, isExceptBelow, kindOfException, MESSAGES_LIMITS, MESSAGES_OVER, type MessagesRule, messagesRuleOf, FIT_AWAY, FIT_RULES, type FitWords, FOLLOWS, HIDDEN_DATES, HIDDEN_LINKS, type HiddenAs, isTableInOrder, joinJudged, JUDGED_AWAY, JudgedMostSchema, type JudgedRules, judgedRulesOf, LanguageKey, MARK_RULES, type MarkRule, ModelRole, type OnlyTopics,
  onlyTopicsOf, OUTSIDE_FAILS, type OutsideFails, FILE_EXTRA_RULES, FILE_EXTRAS, type FileExtra, type FileExtraRule, OwnJudgedSchema, QUESTION_SETS, questionOf, isQuestionId, SenseLeastSchema, type SenseRule, senseRuleOf, SEVERAL_TOPICS, SEVERITIES, type Severity, type SeverityRules, severityRulesOf, type KindForPeople, KINDS_FOR_PEOPLE,
  type SourcesRule, sourcesRuleOf, SURENESS, TOPIC_RULES, type TopicRule, USUAL_TOPIC_PLACES, WHOLLY_HIDDEN, type WorkRule, workRuleOf, whyNotBelow,
} from '@nexgile/agent-spec/content-rules'
import { BELOW, LeastSchema } from '@nexgile/agent-spec/schema'
import { CONTENT_MEANINGS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, ORDER_MARKS, PLACE_MEANINGS, SHAPES_BY_CHOICE, type ContentPlace, type ContentRule, type ContentShape, type HarmRule, type OrderMark } from '../contracts/index.ts'
import { type HarmPolicy, looksForHarm, parseHarmPolicy } from './harm/rules.ts'
import { withTable } from './follows.ts'
import type { OwnRule } from './own-rules.ts'

export { type KindForPeople, KINDS_FOR_PEOPLE, type MarkRule, TOPIC_RULES, type TopicRule }

/** A subject that the area does not want to hear or speak about. The model with the role `judge` says whether a text is about it. */
export interface Topic {
  name: string
  /** What belongs to it, in a sentence or two for the model. */
  about: string
  places: readonly ContentPlace[]
  then: TopicRule
  /** Left out: nobody has said how bad it is. */
  severity?: Severity
  /** The table of severities says what follows. */
  bySeverity?: true
}

export interface ContentPolicy {
  places: Readonly<Record<ContentPlace, Readonly<Record<ContentShape, ContentRule>>>>
  marks: Readonly<Record<OrderMark, MarkRule>>
  /** Words and patterns that the area has written itself. */
  own: readonly OwnRule[]
  topics: readonly Topic[]
  /** The company, its products and its own people: names, addresses, mailboxes and phone numbers that everybody may read (`readable.ts`). */
  readable: readonly string[]
  /** Whoever decides about an approval or answers a question reads the true values of these kinds, and no signs. */
  shownToPeople: readonly KindForPeople[]
  /** What a rule hides of these kinds is kept nowhere, not encrypted either: the sign stays, and nobody can put the value back. */
  notKept: readonly ContentShape[]
  /** What is left to read of a hidden date and of a hidden link (GRD-7). */
  hiddenAs: HiddenAs
  /** Hate, threats, sexual content and self-harm. Null: nobody looks for them. */
  harm: HarmPolicy | null
  /** What follows when an outside check cannot be reached or takes too long. */
  outsideCheckFails: OutsideFails
  /** What follows before a file goes to somebody outside with something in it that stands on none of its pages (#2215). */
  filesToOutside: Readonly<Record<FileExtra, FileExtraRule>>
  /** Every sentence of an answer needs a source, whatever the agent says of itself (SAF-5). Null: that is for each agent to say. */
  sources: SourcesRule | null
  /** What becomes of an answer that says that something was done, when nothing shows it. Null: nobody looks, unless an agent wants it. */
  whatWasDone: WorkRule | null
  /** What becomes of an answer that leaves out something that was asked. Null: nobody looks, unless an agent wants it. */
  everyQuestion: WorkRule | null
  /** So many messages of agents one person gets within 24 hours, from all of them together. Null: nobody counts them. */
  messagesToOne: MessagesRule | null
  /** What stands below each email. Null: nothing. */
  belowEmails: BelowEmails | null
  /** What the agents speak about (GRD-5): a text of a person has to belong to a topic of each list. Empty: about everything. */
  onlyTopics: readonly OnlyTopics[]
  /** What becomes of a text by which nobody means anything (GRD-5). Null: nobody looks. */
  sense: SenseRule | null
  /** How bad a find is, and what follows from it (GRD-4). Null: as usual, and nothing hangs on it but what says so. */
  severity: SeverityRules | null
  /** What a model of the area judges in a text (GRD-4). Null: nothing. */
  judged: JudgedRules | null
  /** Which models read a text of a class such as PROTECTED, where it may go, and who sees it (GRD-3). Each of them has to be kept. Empty: classes say nothing. */
  classes: readonly ClassRules[]
  /** Passwords and keys by the name before them too, as settings files and commands have them. For the texts of developers in Cowork; no area asks for it. */
  secretsByName?: true
  /** What everybody may read where it is the whole find, and not as a part of one. For the names of the product in Cowork. */
  readableAlone?: readonly string[]
}

/**
 * Numbers that open an account and keys are hidden everywhere. Everything else goes through: most work is impossible without an email address
 * or a name, and an area that wants them hidden says so.
 */
const HIDDEN = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, ['card', 'iban', 'us_ssn', 'secret'].includes(kind) ? 'hide' : 'let_through'])) as Readonly<Record<ContentShape, ContentRule>>

/** Nobody can decide about a letter to `[person 1]`. Of the kinds that were there before SAF-3 people see the sign, until an area says so. */
const SHOWN_AT_FIRST = KINDS_FOR_PEOPLE.filter((kind) => !['card', 'iban', 'us_ssn', 'email', 'phone', 'opened'].includes(kind))

export const DEFAULT_CONTENT_POLICY: ContentPolicy = {
  places: { input: HIDDEN, from_outside: HIDDEN, to_model: HIDDEN, to_system: HIDDEN },
  marks: { speaks_to_model: 'approval', invisible_characters: 'approval', unseen_text: 'approval', coded_part: 'approval', foreign_sign: 'approval' },
  own: [],
  topics: [],
  readable: [],
  harm: null,
  shownToPeople: SHOWN_AT_FIRST,
  notKept: [],
  hiddenAs: WHOLLY_HIDDEN,
  outsideCheckFails: 'approval',
  filesToOutside: { open_changes: 'approval', comments: 'approval', hidden: 'approval', speaker_notes: 'approval' },
  sources: null,
  whatWasDone: null,
  everyQuestion: null,
  messagesToOne: null,
  belowEmails: null,
  onlyTopics: [],
  sense: null,
  severity: null,
  judged: null,
  classes: [],
}

/** What the rules of an organisation leave to its areas: everything that they do not name (SAF-1). */
const LET_THROUGH = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'let_through'])) as Readonly<Record<ContentShape, ContentRule>>
export const NOTHING_ASKED: ContentPolicy = {
  ...DEFAULT_CONTENT_POLICY,
  places: { input: LET_THROUGH, from_outside: LET_THROUGH, to_model: LET_THROUGH, to_system: LET_THROUGH },
  marks: { speaks_to_model: 'note', invisible_characters: 'note', unseen_text: 'note', coded_part: 'note', foreign_sign: 'note' },
  outsideCheckFails: 'note',
  filesToOutside: { open_changes: 'note', comments: 'note', hidden: 'note', speaker_notes: 'note' },
}

/** The kinds of which the area keeps only the sign. One that it does nothing with, anywhere, stands in its texts as it came. */
export const kindsNotKept = ({ notKept, places }: ContentPolicy): ContentShape[] => notKept.filter((kind) => CONTENT_PLACES.some((place) => places[place][kind] !== 'let_through' && places[place][kind] !== 'note'))

type Chosen = Pick<ContentPolicy, 'places' | 'hiddenAs' | 'notKept' | 'classes'>
/** Where a rule stands for a kind that an area asks for by its name (GRD-7), and what else belongs to that: `hiddenAs`. And the rules for classes (GRD-3). */
export function chosenIn({ places, hiddenAs, notKept, classes }: Chosen): Array<Array<string>> {
  return [
    ...CONTENT_PLACES.flatMap((place) => SHAPES_BY_CHOICE.filter((kind) => places[place][kind] !== 'let_through').map((kind) => ['places', place, kind])),
    ...(['date', 'link'] as const).filter((kind) => hiddenAs[kind] !== WHOLLY_HIDDEN[kind]).map((kind) => ['hiddenAs', kind]),
    ...notKept.flatMap((kind, index) => (SHAPES_BY_CHOICE.some((one) => one === kind) ? [['notKept', String(index)]] : [])),
    ...(classes.length > 0 ? [['classes']] : []),
  ]
}
/** The same as the lines of the rules that nobody holds without this part: `content.places.input.date`, `content.hiddenAs`. */
export const chosenLines = (policy: Chosen): string[] =>
  [...new Set(chosenIn(policy).map(([part, place, kind]) => (part === 'places' ? `content.places.${place}.${kind}` : `content.${part}`)))]
const LEFT_OUT = Object.fromEntries(SHAPES_BY_CHOICE.map((kind) => [kind, 'let_through'])) as Record<(typeof SHAPES_BY_CHOICE)[number], ContentRule>
const without = new WeakMap<ContentPolicy, ContentPolicy>()
/** The rules without these kinds and without those for classes, for an area that does not have the part that holds them (`organization_rules`). The same object each time. */
export function withoutChosen(policy: ContentPolicy): ContentPolicy {
  // every text that is checked asks this
  const known = without.get(policy)
  if (known) return known
  if (chosenIn(policy).length === 0) {
    without.set(policy, policy)
    return policy
  }
  const made: ContentPolicy = { ...policy, classes: [], hiddenAs: WHOLLY_HIDDEN, places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, { ...policy.places[place], ...LEFT_OUT }])) as ContentPolicy['places'], notKept: policy.notKept.filter((kind) => !Object.hasOwn(LEFT_OUT, kind)) }
  without.set(policy, made)
  return made
}

/** Whether a model reads other days than those of the case (`days/kept.ts`). A day that nobody keeps can be put back nowhere, so its sign says nothing. */
export const movesDays = ({ places, hiddenAs, notKept }: ContentPolicy): boolean => hiddenAs.date === 'moved' && changes(places.to_model.date) && !notKept.includes('date')

/** Whether a text of the area is looked at for what can hurt people, somewhere. */
export const asksForHarm = ({ harm }: ContentPolicy): boolean => CONTENT_PLACES.some((place) => looksForHarm(harm, place))

/** Whether the area does something with what only the small models find: names, addresses, towns, jobs. */
export const asksForMeanings = ({ places }: ContentPolicy): boolean => CONTENT_PLACES.some((place) => CONTENT_MEANINGS.some((kind) => places[place][kind] !== 'let_through'))

/**
 * Whether the area keeps something from its models, or from the systems outside. Then a picture that nobody can read is kept from them too: a number of an
 * account could stand in it.
 */
export const keepsFrom = ({ places, own, topics, harm, judged }: ContentPolicy, place: 'to_model' | 'to_system'): boolean =>
  CONTENT_SHAPES.some((kind) => changes(places[place][kind])) || own.some((rule) => changes(rule.places[place])) || topics.some((topic) => topic.places.includes(place)) || judgedIn(place, judged) ||
  (harm !== null && Object.values(harm.places[place]).some((levels) => Object.values(levels).some(changes)))
export const keepsFromModels = (policy: ContentPolicy): boolean => keepsFrom(policy, 'to_model')
/**
 * What the rules of an area do to a file that goes to a system. `holds_back`: one refuses something there, or lets a person decide about it, so a file
 * that nobody can read needs a person too. `hides`: a value in the input of a call goes as it is and stands as a sign in the record. In a file no sign
 * can stand, so somebody looks into it, and a person decides when there is something. `nothing`: nobody looks into it.
 */
export type RulesForFiles = 'nothing' | 'hides' | 'holds_back'
export function rulesForFiles({ places, own, topics, harm, judged }: ContentPolicy): RulesForFiles {
  const rules = [...CONTENT_SHAPES.map((kind) => places.to_system[kind]), ...own.map((rule) => rule.places.to_system), ...(harm === null ? [] : Object.values(harm.places.to_system).flatMap((levels) => Object.values(levels)))]
  if (rules.some(holdsBack) || topics.some((topic) => topic.places.includes('to_system')) || judgedIn('to_system', judged)) return 'holds_back'
  return rules.some(changes) ? 'hides' : 'nothing'
}
/** Whether a model looks for sentences against a rule there. */
const judgedIn = (place: ContentPlace, judged: JudgedRules | null): boolean => judged !== null && [...judged.questions, ...judged.own].some(({ places }) => places.includes(place))
const holdsBack = (rule: ContentRule | HarmRule): boolean => rule === 'ask' || rule === 'refuse'
const changes = (rule: ContentRule | HarmRule): boolean => rule !== 'let_through' && rule !== 'note'

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
/** An own property alone: `constructor` in a stored object is none. */
const own = (value: unknown, key: string): unknown => (Object.hasOwn(record(value), key) ? record(value)[key] : undefined)

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** `otherwise`: what holds for a kind, a mark, an outside check and a file that `stored` does not name. */
export function parseContentPolicy(stored: unknown, otherwise: Pick<ContentPolicy, 'places' | 'marks' | 'outsideCheckFails' | 'filesToOutside'> = DEFAULT_CONTENT_POLICY): ContentPolicy {
  const pick = <T extends string>(value: unknown, known: readonly T[], missing: T): T => (known.includes(value as T) ? (value as T) : missing)
  return withTable({
    places: Object.fromEntries(
      CONTENT_PLACES.map((place) => [
        place,
        Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, pick(own(own(own(stored, 'places'), place), kind), CONTENT_RULES, otherwise.places[place][kind])])),
      ]),
    ) as ContentPolicy['places'],
    marks: Object.fromEntries(ORDER_MARKS.map((mark) => [mark, pick(own(own(stored, 'marks'), mark), MARK_RULES, otherwise.marks[mark])])) as ContentPolicy['marks'],
    own: list(own(stored, 'own')).map((rule): OwnRule => {
      const severity = SEVERITIES.find((one) => one === own(rule, 'severity'))
      const hangs = severity !== undefined && own(rule, 'then') === BY_SEVERITY
      const bySeverity = hangs ? CONTENT_PLACES.filter((place) => !CONTENT_RULES.some((one) => one === own(own(rule, 'places'), place))) : []
      return {
        name: String(own(rule, 'name')),
        words: list(own(rule, 'words')).map(String),
        pattern: own(rule, 'pattern') === undefined ? null : String(own(rule, 'pattern')),
        places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, pick(own(own(rule, 'places'), place), CONTENT_RULES, pick(own(rule, 'then'), CONTENT_RULES, 'hide'))])) as OwnRule['places'],
        ...(severity && { severity }), ...(bySeverity.length > 0 && { bySeverity }),
      }
    }),
    topics: list(own(stored, 'topics')).map((topic): Topic => {
      const severity = SEVERITIES.find((one) => one === own(topic, 'severity'))
      return {
        name: String(own(topic, 'name')),
        about: String(own(topic, 'about')),
        places: own(topic, 'places') === undefined ? USUAL_TOPIC_PLACES : CONTENT_PLACES.filter((place) => list(own(topic, 'places')).includes(place)),
        then: pick(own(topic, 'then'), TOPIC_RULES, 'refuse'),
        ...(severity && { severity }), ...(severity && own(topic, 'then') === BY_SEVERITY && { bySeverity: true as const }),
      }
    }),
    readable: list(own(stored, 'readable')).filter((entry) => typeof entry === 'string'),
    harm: parseHarmPolicy(own(stored, 'harm')),
    shownToPeople: own(stored, 'shownToPeople') === undefined ? SHOWN_AT_FIRST : KINDS_FOR_PEOPLE.filter((kind) => list(own(stored, 'shownToPeople')).includes(kind)),
    notKept: CONTENT_SHAPES.filter((kind) => list(own(stored, 'notKept')).includes(kind)),
    hiddenAs: { date: pick(own(own(stored, 'hiddenAs'), 'date'), HIDDEN_DATES, WHOLLY_HIDDEN.date), link: pick(own(own(stored, 'hiddenAs'), 'link'), HIDDEN_LINKS, WHOLLY_HIDDEN.link) },
    outsideCheckFails: pick(own(stored, 'outsideCheckFails'), OUTSIDE_FAILS, otherwise.outsideCheckFails),
    filesToOutside: Object.fromEntries(FILE_EXTRAS.map((what) => [what, pick(own(own(stored, 'filesToOutside'), what), FILE_EXTRA_RULES, otherwise.filesToOutside[what])])) as ContentPolicy['filesToOutside'],
    sources: sourcesIn(own(stored, 'sources')),
    whatWasDone: workIn(own(stored, 'whatWasDone')),
    everyQuestion: workIn(own(stored, 'everyQuestion')),
    messagesToOne: messagesIn(own(stored, 'messagesToOne')),
    belowEmails: belowEmailsIn(own(stored, 'belowEmails')),
    onlyTopics: (Array.isArray(own(stored, 'onlyTopics')) ? list(own(stored, 'onlyTopics')) : [own(stored, 'onlyTopics')]).flatMap(onlyTopicsIn),
    sense: senseIn(own(stored, 'sense')),
    severity: severityIn(own(stored, 'severity')),
    judged: (Array.isArray(own(stored, 'judged')) ? list(own(stored, 'judged')) : [own(stored, 'judged')]).map(judgedOf).reduce(joinJudged, null),
    classes: (Array.isArray(own(stored, 'classes')) ? list(own(stored, 'classes')) : [own(stored, 'classes')]).flatMap((rules) => classRulesIn(rules) ?? []),
  })
}

/** A word that cannot be read is as if nobody had written it, and the others stay. */
function severityIn(value: unknown): SeverityRules | null {
  if (value === undefined || value === null) return null
  const then = Object.fromEntries(SEVERITIES.flatMap((one) => FOLLOWS.filter((follow) => follow === own(own(value, 'then'), one)).map((follow) => [one, follow])))
  const of = Object.fromEntries(Object.entries(record(own(value, 'of'))).filter((entry): entry is [string, Severity] => SEVERITIES.some((one) => one === entry[1])))
  const asks = own(value, 'asks')
  return severityRulesOf({ then: isTableInOrder(then) ? then : {}, of, ...(typeof asks === 'string' && { asks }) })
}
function judgedOf(value: unknown): JudgedRules | null {
  if (value === undefined || value === null) return null
  const sets = Object.fromEntries(QUESTION_SETS.map((set) => [set, list(own(own(value, 'sets'), set)).filter((id): id is string => typeof id === 'string').filter(isQuestionId).filter((id) => questionOf(id).sets[set] !== undefined)]))
  const rules = list(own(value, 'own')).flatMap((rule) => {
    const read = OwnJudgedSchema.safeParse(rule)
    return read.success ? [read.data] : []
  })
  const places = CONTENT_PLACES.filter((place) => list(own(value, 'places')).includes(place))
  const [model, away, most] = [ModelRole.safeParse(own(value, 'model')), JUDGED_AWAY.find((one) => one === own(value, 'away')), JudgedMostSchema.safeParse(own(value, 'most'))]
  return judgedRulesOf({ sets, own: rules, ...(places.length > 0 && { places }), ...(model.success && { model: model.data }), ...(away && { away }), ...(most.success && { most: most.data }) })
}

/** The same for the topics: one that cannot be read lets nothing through, and the others stay. */
function onlyTopicsIn(value: unknown): OnlyTopics[] {
  if (value === undefined || value === null) return []
  const topics = list(own(value, 'topics')).flatMap((topic) => {
    const read = AllowedTopicSchema.safeParse(topic)
    return read.success ? [read.data] : []
  })
  const one = <T extends string>(name: string, known: readonly T[]): { [key: string]: T } => {
    const found = known.find((word) => word === own(value, name))
    return found === undefined ? {} : { [name]: found }
  }
  return [onlyTopicsOf({ topics, ...one('sure', SURENESS), ...one('several', SEVERAL_TOPICS), ...one('then', FIT_RULES), ...one('away', FIT_AWAY), ...saysIn(value) })]
}
function senseIn(value: unknown): SenseRule | null {
  if (value === undefined || value === null) return null
  const [least, then] = [SenseLeastSchema.safeParse(own(value, 'least')), FIT_RULES.find((one) => one === own(value, 'then'))]
  return senseRuleOf({ ...(least.success && { least: least.data }), ...(then && { then }), ...saysIn(value) })
}
function saysIn(value: unknown): { says?: FitWords } {
  const says = own(value, 'says')
  const texts = typeof says === 'string' ? { any: says } : Object.fromEntries(Object.entries(record(says)).filter(([language, text]) => LanguageKey.safeParse(language).success && typeof text === 'string' && text.trim() !== ''))
  return Object.keys(texts).length === 0 ? {} : { says: texts as FitWords }
}

/** One that is there asks, also when a part of it cannot be read: then with the usual word. */
function sourcesIn(value: unknown): SourcesRule | null {
  if (value === undefined || value === null) return null
  const [least, below] = [LeastSchema.safeParse(own(value, 'least')), BELOW.find((one) => one === own(value, 'below'))]
  return sourcesRuleOf({ ...(least.success && { least: least.data }), ...(below && { below }) })
}
function belowEmailsIn(value: unknown): BelowEmails | null {
  if (value === undefined || value === null) return null
  const [given, except] = [own(value, 'text'), own(value, 'except')]
  const texts = Object.entries(typeof given === 'string' ? { [EVERY_LANGUAGE]: given } : typeof given === 'object' && given !== null ? given : {}).filter((one): one is [string, string] => LanguageKey.safeParse(one[0]).success && typeof one[1] === 'string' && whyNotBelow(one[1]) === null)
  const [first] = texts
  if (!first) return null
  return belowEmailsOf({ text: { [EVERY_LANGUAGE]: first[1], ...Object.fromEntries(texts) }, ...(Array.isArray(except) && { except: except.filter((entry): entry is string => typeof entry === 'string' && isExceptBelow(entry)) }) })
}

function messagesIn(value: unknown): MessagesRule | null {
  if (value === undefined || value === null) return null
  const [most, over, except] = [own(value, 'most'), MESSAGES_OVER.find((one) => one === own(value, 'over')), own(value, 'except')]
  return messagesRuleOf({
    ...(typeof most === 'number' && Number.isInteger(most) && most >= 1 && most <= MESSAGES_LIMITS.most && { most }), ...(over && { over }),
    ...(Array.isArray(except) && { except: except.filter((entry): entry is string => typeof entry === 'string' && kindOfException(entry) !== null) }),
  })
}
function workIn(value: unknown): WorkRule | null {
  if (value === undefined || value === null) return null
  const below = BELOW.find((one) => one === own(value, 'below'))
  return workRuleOf({ ...(below && { below }) })
}

/**
 * What these checks do not do. An area reads it beside its settings, in its language (the Console has the sentences).
 *
 * - `pictures`: sound and video, and text in pictures that nobody has read. A text that holds a picture is noted in the record
 * - `names`: a few names and addresses in a hundred that the small model misses, and names in letters that are neither Latin, Greek nor Cyrillic
 * - `places`: about one in ten regions, organisations and jobs that the small model misses, and a few towns. Only for an area that asks for one of them (`limitsOf`)
 * - `passwords`: one without a known shape
 * - `spread`: a number that is spread over several fields of a system, or written in words
 * - `own_words`: a word or a pattern of the area in other words, in another language, spelled letter by letter, or longer than 500 characters
 * - `harm`: a few harmful sentences in a hundred that the small model misses, those in another language than English or German, and what is
 *   only harmful because of what was said before
 * - `other_orders`: the marks know the usual sentences in English, German and Spanish, and somebody who knows the rules can write around them
 */
export const CONTENT_CHECK_LIMITS = ['pictures', 'names', 'places', 'passwords', 'spread', 'other_orders', 'own_words', 'harm'] as const
/** Those of an area with these rules. */
export const limitsOf = ({ places }: Pick<ContentPolicy, 'places'>): Array<(typeof CONTENT_CHECK_LIMITS)[number]> =>
  CONTENT_CHECK_LIMITS.filter((limit) => limit !== 'places' || CONTENT_PLACES.some((place) => PLACE_MEANINGS.some((kind) => places[place][kind] !== 'let_through')))
