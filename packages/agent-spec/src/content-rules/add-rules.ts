/** One set of rules on top of another one: of each kind the stricter holds, and nothing gets looser. For a ready beginning (SAF-2) or a ready set for a law (SAF-8) that somebody puts into the draft of an organisation. */
import { joinSenseRules, senseRuleOf } from './fit.ts'
import { joinJudged, JUDGED_LIMITS, judgedRulesOf, writeJudged } from './judged/format.ts'
import type { OrganizationRules } from './rules.ts'
import { FOLLOWS, joinSeverities, SEVERITIES } from './severity.ts'
import { joinMessagesRules, messagesRuleOf } from './messages-to-one.ts'
import { joinSourcesRules, joinWorkRules, sourcesRuleOf, workRuleOf } from './sources.ts'
import {
  CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentHarm, type ContentPlace, FILE_EXTRA_RULES, FILE_EXTRAS, HARM_LEVELS, HARM_RULES, type HarmLevel, harmLevels, type HarmRule, joinHiddenAs, MARK_RULES, ORDER_MARKS, OUTSIDE_FAILS,
} from './words.ts'

type Content = NonNullable<OrganizationRules['content']>
type Harm = NonNullable<Content['harm']>

/** The later of the two in an order from mild to strict. */
const stricter = <T extends string>(order: readonly T[], a: T | undefined, b: T | undefined): T | undefined => (a === undefined ? b : b === undefined ? a : order.indexOf(b) > order.indexOf(a) ? b : a)
const said = <T extends object>(of: T): T | undefined => (Object.values(of).some((value) => value !== undefined) ? (Object.fromEntries(Object.entries(of).filter(([, value]) => value !== undefined)) as T) : undefined)
const each = <K extends string, V>(names: readonly K[], value: (name: K) => V): Partial<Record<K, V & {}>> | undefined =>
  said(Object.fromEntries(names.map((name) => [name, value(name)])) as Partial<Record<K, V & {}>>)
const byName = <T extends { name: string }>(a: readonly T[] = [], b: readonly T[] = []): T[] | undefined => {
  const names = new Set(a.map(({ name }) => name.trim()))
  const all = [...a, ...b.filter(({ name }) => !names.has(name.trim()))]
  return all.length === 0 ? undefined : all
}

/** All levels alike is one word, as somebody would write it. */
function harmOf(a: NonNullable<NonNullable<Harm['places']>[ContentPlace]>[ContentHarm], b: typeof a): HarmRule | Partial<Record<HarmLevel, HarmRule>> | undefined {
  if (a === undefined || b === undefined) return a ?? b
  const [one, two] = [harmLevels(a), harmLevels(b)]
  const levels = HARM_LEVELS.map((level) => stricter(HARM_RULES, one[level], two[level])!)
  if (levels.every((rule) => rule === levels[0])) return levels[0]
  return Object.fromEntries(HARM_LEVELS.map((level, i) => [level, levels[i]!] as const).filter(([, rule], i) => rule !== (i === 0 ? 'let_through' : levels[i - 1])))
}

function joinHarm(a: Content['harm'], b: Content['harm']): Content['harm'] {
  // null: nobody looks, and that is no rule that could be stricter
  if (!a || !b) return b ?? a
  const away = stricter(['go_on', 'wait'] as const, a.away, b.away)
  return said({
    places: each(CONTENT_PLACES, (place) => each(CONTENT_HARMS, (harm) => harmOf(a.places?.[place]?.[harm], b.places?.[place]?.[harm]))),
    away, says: said({ ...b.says, ...a.says }), tell: a.tell || b.tell ? [...new Set([...(a.tell ?? []), ...(b.tell ?? [])])] : undefined,
  }) as Harm | undefined ?? {}
}

/** The words that somebody has written stay: they are for the people of this company. */
function senseOf(a: NonNullable<Content['sense']>, b: NonNullable<Content['sense']>): NonNullable<Content['sense']> {
  const { says: _, ...rule } = joinSenseRules(senseRuleOf(b as never), senseRuleOf(a as never))!
  const says = a.says ?? b.says
  return { ...rule, ...(says !== undefined && { says }) }
}

/** A rule in words whose name is there already stays as it is. A version has one list of places, so questions that `more` asks elsewhere are asked in all of them. */
function judgedOf(a: Content['judged'], b: Content['judged']): Content['judged'] {
  if (!a || !b) return a ?? b
  const [mine, theirs] = [judgedRulesOf(a), judgedRulesOf(b)]
  const names = new Set(mine.own.map(({ name }) => name.toLowerCase()))
  const { questions, own, ...rest } = joinJudged({ ...theirs, own: theirs.own.filter(({ name }) => !names.has(name.toLowerCase())) }, mine)!
  const places = CONTENT_PLACES.filter((place) => questions.some((one) => one.places.includes(place)))
  return writeJudged({ ...rest, questions: questions.map((one) => ({ ...one, places })), own: own.slice(0, JUDGED_LIMITS.own) })[0]
}

/** A kind that is hidden wholly needs no word. */
function hiddenAsOf(a: Content, b: Content): Content['hiddenAs'] {
  const [one, other] = [a, b].map(({ hiddenAs, places }) => ({ as: hiddenAs, hides: (kind: 'date' | 'link') => CONTENT_PLACES.some((place) => !['let_through', 'note', undefined].includes(places?.[place]?.[kind])) })) as [Parameters<typeof joinHiddenAs>[0], Parameters<typeof joinHiddenAs>[0]]
  const { date, link } = joinHiddenAs(one, other)
  return said({ date: a.hiddenAs?.date || b.hiddenAs?.date ? date : undefined, link: a.hiddenAs?.link || b.hiddenAs?.link ? link : undefined })
}

function messagesOf(a: NonNullable<Content['messagesToOne']>, b: NonNullable<Content['messagesToOne']>): Content['messagesToOne'] {
  const { most, over, except } = joinMessagesRules(messagesRuleOf(a), messagesRuleOf(b))!
  return { most, over, ...(except.length > 0 && { except: [...except] }) }
}

/**
 * `more` adds to `rules`. A rule or a subject whose name is there already stays as it is: somebody may have changed it on purpose. What would let more
 * through (`readable`, `shownToPeople`) and what belongs to one company alone (`classes`, `checks`, `models`, `memory`, `outside`, `clouds`) is not taken from `more`.
 */
export function addRules(rules: OrganizationRules, more: OrganizationRules): OrganizationRules {
  const [a, b]: [Content, Content] = [rules.content ?? {}, more.content ?? {}]
  const { places: _, marks: __, own: ___, topics: ____, outsideCheckFails: _____, filesToOutside: ________________, harm: ______, sources: _______, notKept: ________, onlyTopics: _________, sense: __________, judged: ___________, severity: ____________, hiddenAs: _____________, whatWasDone: ______________, messagesToOne: _______________, belowEmails: _________________, ...others } = a
  const content = said({
    places: each(CONTENT_PLACES, (place) => each(CONTENT_SHAPES, (kind) => stricter(CONTENT_RULES, a.places?.[place]?.[kind], b.places?.[place]?.[kind]))),
    marks: each(ORDER_MARKS, (mark) => stricter(MARK_RULES, a.marks?.[mark], b.marks?.[mark])),
    own: byName(a.own, b.own), topics: byName(a.topics, b.topics),
    ...others,
    notKept: a.notKept || b.notKept ? CONTENT_SHAPES.filter((kind) => a.notKept?.includes(kind) || b.notKept?.includes(kind)) : undefined,
    hiddenAs: a.hiddenAs || b.hiddenAs ? hiddenAsOf(a, b) : undefined,
    outsideCheckFails: stricter(OUTSIDE_FAILS, a.outsideCheckFails, b.outsideCheckFails),
    filesToOutside: each(FILE_EXTRAS, (what) => stricter(FILE_EXTRA_RULES, a.filesToOutside?.[what], b.filesToOutside?.[what])),
    harm: joinHarm(a.harm, b.harm),
    // a version has one list of topics, and two of them would say something else than either
    onlyTopics: a.onlyTopics ?? b.onlyTopics,
    sense: a.sense && b.sense ? senseOf(a.sense, b.sense) : (a.sense ?? b.sense),
    judged: judgedOf(a.judged, b.judged),
    severity: a.severity || b.severity
      ? said({
          then: each(SEVERITIES, (one) => stricter(FOLLOWS, a.severity?.then?.[one], b.severity?.then?.[one])), asks: a.severity?.asks ?? b.severity?.asks,
          of: a.severity?.of && b.severity?.of ? joinSeverities(a.severity.of, b.severity.of) : (a.severity?.of ?? b.severity?.of),
        }) ?? {}
      : undefined,
    sources: a.sources && b.sources ? joinSourcesRules(sourcesRuleOf(a.sources), sourcesRuleOf(b.sources))! : (a.sources ?? b.sources),
    whatWasDone: a.whatWasDone && b.whatWasDone ? joinWorkRules(workRuleOf(a.whatWasDone), workRuleOf(b.whatWasDone))! : (a.whatWasDone ?? b.whatWasDone),
    everyQuestion: a.everyQuestion && b.everyQuestion ? joinWorkRules(workRuleOf(a.everyQuestion), workRuleOf(b.everyQuestion))! : (a.everyQuestion ?? b.everyQuestion),
    messagesToOne: a.messagesToOne && b.messagesToOne ? messagesOf(a.messagesToOne, b.messagesToOne) : (a.messagesToOne ?? b.messagesToOne),
    // a company has one text there, and nobody writes another one over it
    belowEmails: a.belowEmails ?? b.belowEmails,
  }) as Content | undefined
  return { ...(content && { content }), ...(rules.checks && { checks: rules.checks }), ...(rules.models && { models: rules.models }), ...(rules.memory && { memory: rules.memory }), ...(rules.outside && { outside: rules.outside }), ...(rules.clouds && { clouds: rules.clouds }) }
}
