/**
 * Two sets of content rules for the same texts (BAS-2, #1981): what the settings file of the installation says, and what somebody has written on
 * top of it. The stricter one wins for each kind in each place, for each mark, word and subject. So nothing that is added makes a text freer.
 */
import { asksAsMuch, joinOnlyTopics, joinSenseRules, joinSourcesRules, looserSense, looserSources, MARK_RULES, type OnlyTopics, OUTSIDE_FAILS, TOPIC_RULES } from '@nexgile/agent-spec/content-rules'
import { CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentPlace, type ContentRule, type ContentShape, ORDER_MARKS } from '../contracts/index.ts'
import type { Json } from '../contracts/json.ts'
import { joinHarm, looserHarm, writeHarmPolicy } from './harm/rules.ts'
import type { OwnRule } from './own-rules.ts'
import type { ContentPolicy, Topic } from './policy.ts'
import { READABLE_KINDS } from './readable.ts'

/** Each list goes from what lets the most through to what lets the least. */
const TOPIC_ORDER = ['note', 'approval', 'refuse'] as const satisfies ReadonlyArray<(typeof TOPIC_RULES)[number]>
const MOST_NAME = 80

const stricter = <Rule>(order: readonly Rule[], a: Rule, b: Rule): Rule => (order.indexOf(a) >= order.indexOf(b) ? a : b)
export const stricterRule = (a: ContentRule, b: ContentRule): ContentRule => stricter(CONTENT_RULES, a, b)
const isLooser = <Rule>(order: readonly Rule[], from: Rule, to: Rule): boolean => order.indexOf(to) < order.indexOf(from)
const eachPlace = (rule: (place: ContentPlace) => ContentRule) => Object.fromEntries(CONTENT_PLACES.map((place) => [place, rule(place)])) as Record<ContentPlace, ContentRule>

/** Whether these rules do more with texts of one of these kinds than `rule`, somewhere. */
const doesMore = ({ places }: ContentPolicy, kinds: readonly ContentShape[], rule: ContentRule): boolean => CONTENT_PLACES.some((place) => kinds.some((kind) => isLooser(CONTENT_RULES, places[place][kind], rule)))
/** Where nothing is done with names, addresses and mailboxes, everybody reads all of them, and one more in the list of those that stay changes nothing. */
const mayStay = (policy: ContentPolicy) => {
  const isOpen = !doesMore(policy, READABLE_KINDS, 'let_through')
  return (entry: string): boolean => isOpen || policy.readable.includes(entry)
}
/** Where nothing of a kind is hidden, whoever decides reads its true values anyway. */
const maySee = (policy: ContentPolicy) => (kind: ContentShape): boolean => policy.shownToPeople.includes(kind) || !doesMore(policy, [kind], 'note')

/** Of two rules with one name, the second gets another one: each finds what it finds, and the record names both. */
function named<Rule extends { name: string }>(rules: readonly Rule[]): Rule[] {
  const taken = new Set<string>()
  return rules.map((rule) => {
    let name = rule.name
    for (let number = 2; taken.has(name); number++) name = `${rule.name.slice(0, MOST_NAME - 5)} (${number})`
    taken.add(name)
    return name === rule.name ? rule : { ...rule, name }
  })
}

/** Every rule of both, without those that another one does the work of. */
function both<Rule extends { name: string }>(one: readonly Rule[], other: readonly Rule[], isIn: (rule: Rule, larger: Rule) => boolean): Rule[] {
  const kept = one.filter((rule) => !other.some((larger) => isIn(rule, larger)))
  return named([...kept, ...other.filter((rule) => !kept.some((larger) => isIn(rule, larger)))])
}

/** `other` is written on top of `one`: what stays readable and what people see is its list, as far as `one` allows it. */
export function joinPolicies(one: ContentPolicy, other: ContentPolicy): ContentPolicy {
  return {
    places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, stricter(CONTENT_RULES, one.places[place][kind], other.places[place][kind])]))])) as ContentPolicy['places'],
    marks: Object.fromEntries(ORDER_MARKS.map((mark) => [mark, stricter(MARK_RULES, one.marks[mark], other.marks[mark])])) as ContentPolicy['marks'],
    own: both(one.own, other.own, findsAsMuch),
    topics: both(one.topics, other.topics, keepsAsMuch),
    readable: other.readable.filter(mayStay(one)),
    shownToPeople: other.shownToPeople.filter(maySee(one)),
    notKept: CONTENT_SHAPES.filter((kind) => one.notKept.includes(kind) || other.notKept.includes(kind)),
    harm: joinHarm(one.harm, other.harm),
    outsideCheckFails: stricter(OUTSIDE_FAILS, one.outsideCheckFails, other.outsideCheckFails),
    sources: joinSourcesRules(one.sources, other.sources),
    onlyTopics: joinOnlyTopics(one.onlyTopics, other.onlyTopics),
    sense: joinSenseRules(one.sense, other.sense),
  }
}

/**
 * The rules of the organisation (SAF-1) and those of one of its areas: nobody has written one on top of the other. What stays readable is what both
 * let stay, and people see behind a sign what both let them see. Of `one`, a list says something only where it hides something itself.
 */
export function joinEqual(one: ContentPolicy, other: ContentPolicy): ContentPolicy {
  const all = <Entry>(a: readonly Entry[], b: readonly Entry[]): Entry[] => [...new Set([...a, ...b])]
  const [stays, seen] = [[one, other].map(mayStay), [one, other].map(maySee)]
  const readable = doesMore(one, READABLE_KINDS, 'let_through') ? one.readable : []
  return {
    ...joinPolicies(one, other),
    readable: all(other.readable, readable).filter((entry) => stays.every((may) => may(entry))),
    shownToPeople: all(other.shownToPeople, one.shownToPeople.filter((kind) => doesMore(one, [kind], 'note'))).filter((kind) => seen.every((may) => may(kind))),
  }
}

/** The same policy, which does at least this with single kinds in single places. The caller has left out what this version does not know. */
export function withAtLeast(policy: ContentPolicy, rules: ReadonlyArray<{ kind: ContentShape; place: ContentPlace; rule: ContentRule }>): ContentPolicy {
  if (rules.length === 0) return policy
  const places = Object.fromEntries(CONTENT_PLACES.map((place) => [place, { ...policy.places[place] }])) as Record<ContentPlace, Record<ContentShape, ContentRule>>
  for (const { kind, place, rule } of rules) places[place][kind] = stricter(CONTENT_RULES, places[place][kind], rule)
  return { ...policy, places }
}

export interface LooserPlace {
  path: Array<string | number>
  message: string
}

/** Where `to` lets something through that `from` does not. Empty: `to` is as strict, or stricter. */
export function looserPlaces(from: ContentPolicy, to: ContentPolicy): LooserPlace[] {
  const places: LooserPlace[] = []
  const say = (path: Array<string | number>, message: string) => void places.push({ path, message })
  for (const place of CONTENT_PLACES) {
    for (const kind of CONTENT_SHAPES) {
      const [was, is] = [from.places[place][kind], to.places[place][kind]]
      if (isLooser(CONTENT_RULES, was, is)) say(['places', place, kind], `is "${is}", which lets more through than "${was}"`)
    }
  }
  for (const mark of ORDER_MARKS) if (isLooser(MARK_RULES, from.marks[mark], to.marks[mark])) say(['marks', mark], `is "${to.marks[mark]}", and "${from.marks[mark]}" asks for more`)
  if (isLooser(OUTSIDE_FAILS, from.outsideCheckFails, to.outsideCheckFails)) say(['outsideCheckFails'], `is "${to.outsideCheckFails}", and "${from.outsideCheckFails}" asks for more`)
  for (const part of looserSources(from.sources, to.sources)) {
    if (part === 'all') say(['sources'], 'is missing, so an answer would no longer need a source for each sentence')
    else say(['sources', part], `is "${to.sources![part]}", and "${from.sources![part]}" asks for more`)
  }
  for (const [index, list] of from.onlyTopics.entries()) if (!to.onlyTopics.some((one) => asksAsMuch(list, one))) say(['onlyTopics', index], 'is missing, or lets the agents speak about more than before')
  for (const part of looserSense(from.sense, to.sense)) {
    if (part === 'all') say(['sense'], 'is missing, so nobody would look for texts without sense')
    else say(['sense', part], `is "${to.sense![part]}", and "${from.sense![part]}" asks for more`)
  }
  for (const rule of from.own) if (!to.own.some((one) => findsAsMuch(rule, one))) say(['own', rule.name], 'is missing, or finds less than before')
  for (const topic of from.topics) if (!to.topics.some((one) => keepsAsMuch(topic, one))) say(['topics', topic.name], 'is missing, or keeps out less than before')
  const [stayed, seen] = [mayStay(from), maySee(from)]
  for (const [index, entry] of to.readable.entries()) if (!stayed(entry)) say(['readable', index], 'would stay readable, and before it did not')
  for (const { path, message } of looserHarm(from.harm, to.harm)) say(['harm', ...path], message)
  for (const kind of to.shownToPeople) if (!seen(kind)) say(['shownToPeople', kind], 'would be shown to people, and before it was not')
  for (const kind of from.notKept) if (!to.notKept.includes(kind)) say(['notKept', kind], 'is missing, so what is hidden of this kind would be kept, encrypted')
  return places
}

const findsAsMuch = (was: OwnRule, is: OwnRule): boolean =>
  (was.pattern === null || was.pattern === is.pattern) && was.words.every((word) => is.words.includes(word)) && CONTENT_PLACES.every((place) => !isLooser(CONTENT_RULES, was.places[place], is.places[place]))

// nobody can say of two sentences which one means more, so another one counts as another subject
const keepsAsMuch = (was: Topic, is: Topic): boolean => was.about === is.about && was.places.every((place) => is.places.includes(place)) && !isLooser(TOPIC_ORDER, was.then, is.then)

/** As the settings file writes it: `parseContentPolicy` gives the same again. */
export function writeContentPolicy({ places, marks, own, topics, readable, harm, shownToPeople, notKept, outsideCheckFails, sources, onlyTopics, sense }: ContentPolicy): { [name: string]: Json } {
  return {
    places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, { ...places[place] }])),
    marks: { ...marks },
    ...(own.length === 0 ? {} : { own: own.map((rule) => ({ name: rule.name, ...(rule.words.length === 0 ? {} : { words: [...rule.words] }), ...(rule.pattern === null ? {} : { pattern: rule.pattern }), places: eachPlace((place) => rule.places[place]) })) }),
    ...(topics.length === 0 ? {} : { topics: topics.map((topic) => ({ name: topic.name, about: topic.about, places: [...topic.places], then: topic.then })) }),
    ...(readable.length === 0 ? {} : { readable: [...readable] }),
    ...(harm === null ? {} : { harm: writeHarmPolicy(harm) }),
    shownToPeople: [...shownToPeople],
    ...(notKept.length === 0 ? {} : { notKept: [...notKept] }),
    outsideCheckFails,
    ...(sources === null ? {} : { sources: { ...sources } }),
    ...(onlyTopics.length === 0 ? {} : { onlyTopics: onlyTopics.length === 1 ? writeOnlyTopics(onlyTopics[0]!) : onlyTopics.map(writeOnlyTopics) }),
    ...(sense === null ? {} : { sense: { least: sense.least, then: sense.then, ...(sense.says && { says: { ...sense.says } }) } }),
  }
}
const writeOnlyTopics = ({ topics, says, ...rule }: OnlyTopics): { [name: string]: Json } => ({
  topics: topics.map(({ name, about, examples }) => ({ name, about, ...(examples.length > 0 && { examples: [...examples] }) })), ...rule, ...(says && { says: { ...says } }),
})
