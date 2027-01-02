/**
 * Two sets of content rules for the same texts (BAS-2, #1981): what the settings file of the installation says, and what somebody has written on
 * top of it. The stricter one wins for each kind in each place, for each mark, word and subject. So nothing that is added makes a text freer.
 */
import { asksAsMuch, BY_SEVERITY, FILE_EXTRA_RULES, FILE_EXTRAS, hidesMore, joinBelowEmails, joinHiddenAs, joinJudged, joinOnlyTopics, joinMessagesRules, joinSenseRules, joinSeverityRules, looserBelowEmails, looserMessages, looserJudged, milderFollows, severerOf, type Severity, writeJudged, WHOLLY_HIDDEN, joinSourcesRules, joinWorkRules, looserSense, looserWork, looserSources, MARK_RULES, type OnlyTopics, OUTSIDE_FAILS, TOPIC_RULES, writtenBelow } from '@nexgile/agent-spec/content-rules'
import { joinClassRules, looserClasses, nameOfClass } from '@nexgile/agent-spec/classes'
import { startOf } from '@nexgile/agent-spec/cut'
import { CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentPlace, type ContentRule, type ContentShape, ORDER_MARKS } from '../contracts/index.ts'
import type { Json } from '../contracts/json.ts'
import { tableOf, withTable } from './follows.ts'
import { joinHarm, looserHarm, writeHarmPolicy } from './harm/rules.ts'
import type { OwnRule } from './own-rules.ts'
import type { ContentPolicy, KindForPeople, Topic } from './policy.ts'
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
/** Where nothing of a kind is hidden, whoever decides reads its true values anyway. What a step has decrypted is always hidden, so there each side has to say it. */
const maySee = (policy: ContentPolicy) => (kind: KindForPeople): boolean => policy.shownToPeople.includes(kind) || (kind !== 'opened' && !doesMore(policy, [kind], 'note'))

type HidesAs = Parameters<typeof joinHiddenAs>[0]

/** Of two rules with one name, the second gets another one: each finds what it finds, and the record names both. */
function named<Rule extends { name: string }>(rules: readonly Rule[]): Rule[] {
  const taken = new Set<string>()
  return rules.map((rule) => {
    let name = rule.name
    for (let number = 2; taken.has(name); number++) name = `${startOf(rule.name, MOST_NAME - 5)} (${number})`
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
export function joinPolicies(first: ContentPolicy, second: ContentPolicy): ContentPolicy {
  // the rules of both hang on the table of both
  const severity = joinSeverityRules(first.severity, second.severity)
  const [one, other] = [first, second].map((policy) => withTable({ ...policy, severity })) as [ContentPolicy, ContentPolicy]
  return {
    places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, stricter(CONTENT_RULES, one.places[place][kind], other.places[place][kind])]))])) as ContentPolicy['places'],
    marks: Object.fromEntries(ORDER_MARKS.map((mark) => [mark, stricter(MARK_RULES, one.marks[mark], other.marks[mark])])) as ContentPolicy['marks'],
    own: both(one.own, other.own, findsAsMuch),
    topics: both(one.topics, other.topics, keepsAsMuch),
    readable: other.readable.filter(mayStay(one)),
    shownToPeople: other.shownToPeople.filter(maySee(one)),
    notKept: CONTENT_SHAPES.filter((kind) => one.notKept.includes(kind) || other.notKept.includes(kind)),
    hiddenAs: joinHiddenAs(...([one, other].map((policy) => ({ as: policy.hiddenAs, hides: (kind: 'date' | 'link') => doesMore(policy, [kind], 'note') })) as [HidesAs, HidesAs])),
    harm: joinHarm(one.harm, other.harm),
    outsideCheckFails: stricter(OUTSIDE_FAILS, one.outsideCheckFails, other.outsideCheckFails),
    filesToOutside: Object.fromEntries(FILE_EXTRAS.map((what) => [what, stricter(FILE_EXTRA_RULES, one.filesToOutside[what], other.filesToOutside[what])])) as ContentPolicy['filesToOutside'],
    sources: joinSourcesRules(one.sources, other.sources),
    whatWasDone: joinWorkRules(one.whatWasDone, other.whatWasDone),
    everyQuestion: joinWorkRules(one.everyQuestion, other.everyQuestion),
    messagesToOne: joinMessagesRules(one.messagesToOne, other.messagesToOne),
    belowEmails: joinBelowEmails(one.belowEmails, other.belowEmails),
    onlyTopics: joinOnlyTopics(one.onlyTopics, other.onlyTopics),
    sense: joinSenseRules(one.sense, other.sense),
    severity,
    judged: joinJudged(one.judged, other.judged),
    classes: joinClassRules(one.classes, other.classes),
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
    shownToPeople: all(other.shownToPeople, one.shownToPeople.filter((kind) => kind === 'opened' || doesMore(one, [kind], 'note'))).filter((kind) => seen.every((may) => may(kind))),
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
  for (const what of FILE_EXTRAS) if (isLooser(FILE_EXTRA_RULES, from.filesToOutside[what], to.filesToOutside[what])) say(['filesToOutside', what], `is "${to.filesToOutside[what]}", and "${from.filesToOutside[what]}" asks for more`)
  for (const part of looserSources(from.sources, to.sources)) {
    if (part === 'all') say(['sources'], 'is missing, so an answer would no longer need a source for each sentence')
    else say(['sources', part], `is "${to.sources![part]}", and "${from.sources![part]}" asks for more`)
  }
  for (const part of looserWork(from.whatWasDone, to.whatWasDone)) {
    if (part === 'all') say(['whatWasDone'], 'is missing, so nobody would look whether it is true what an answer says was done')
    else say(['whatWasDone', part], `is "${to.whatWasDone![part]}", and "${from.whatWasDone![part]}" asks for more`)
  }
  for (const part of looserWork(from.everyQuestion, to.everyQuestion)) {
    if (part === 'all') say(['everyQuestion'], 'is missing, so nobody would look whether an answer leaves out something that was asked')
    else say(['everyQuestion', part], `is "${to.everyQuestion![part]}", and "${from.everyQuestion![part]}" asks for more`)
  }
  for (const part of looserBelowEmails(from.belowEmails, to.belowEmails)) {
    if (part === 'all') say(['belowEmails'], 'is missing, so no email would say any more which company writes')
    else say(['belowEmails', part], 'names somebody whose emails had it before')
  }
  for (const part of looserMessages(from.messagesToOne, to.messagesToOne)) {
    if (part === 'all') say(['messagesToOne'], 'is missing, so nobody would count any more what one person gets from agents')
    else if (part === 'except') say(['messagesToOne', part], 'names somebody whose messages were counted before')
    else say(['messagesToOne', part], `is ${JSON.stringify(to.messagesToOne![part])}, and ${JSON.stringify(from.messagesToOne![part])} lets less through`)
  }
  for (const [index, list] of from.onlyTopics.entries()) if (!to.onlyTopics.some((one) => asksAsMuch(list, one))) say(['onlyTopics', index], 'is missing, or lets the agents speak about more than before')
  for (const part of looserSense(from.sense, to.sense)) {
    if (part === 'all') say(['sense'], 'is missing, so nobody would look for texts without sense')
    else say(['sense', part], `is "${to.sense![part]}", and "${from.sense![part]}" asks for more`)
  }
  for (const rule of from.own) if (!to.own.some((one) => findsAsMuch(rule, one))) say(['own', rule.name], 'is missing, or finds less than before')
  for (const topic of from.topics) if (!to.topics.some((one) => keepsAsMuch(topic, one))) say(['topics', topic.name], 'is missing, or keeps out less than before')
  for (const one of milderFollows(tableOf(from), tableOf(to))) if (from.severity) say(['severity', 'then', one], `is "${tableOf(to)[one]}", and "${tableOf(from)[one]}" asks for more`)
  for (const [what, was] of Object.entries(from.severity?.of ?? {})) {
    const is = to.severity?.of[what]
    if (is === undefined || severerOf(is, was) !== is) say(['severity', 'of', what], is === undefined ? `is missing, and it was "${was}"` : `is "${is}", and it was "${was}"`)
  }
  for (const { path, message } of looserJudged(from.judged, to.judged)) say(['judged', ...path], message)
  for (const one of looserClasses(from.classes, to.classes)) say(['classes'], `asks less of ${nameOfClass(one)} than before: more models, systems or people could have such a text`)
  const [stayed, seen] = [mayStay(from), maySee(from)]
  for (const [index, entry] of to.readable.entries()) if (!stayed(entry)) say(['readable', index], 'would stay readable, and before it did not')
  for (const { path, message } of looserHarm(from.harm, to.harm)) say(['harm', ...path], message)
  for (const kind of to.shownToPeople) if (!seen(kind)) say(['shownToPeople', kind], 'would be shown to people, and before it was not')
  for (const kind of ['date', 'link'] as const) if (doesMore(from, [kind], 'note') && hidesMore(kind, to.hiddenAs[kind], from.hiddenAs[kind])) say(['hiddenAs', kind], `is "${to.hiddenAs[kind]}", which leaves more to read than "${from.hiddenAs[kind]}"`)
  for (const kind of from.notKept) if (!to.notKept.includes(kind)) say(['notKept', kind], 'is missing, so what is hidden of this kind would be kept, encrypted')
  return places
}

/** Whoever said how bad it is wants to read it so. */
const isAsBad = (was: { severity?: Severity }, is: { severity?: Severity }): boolean => was.severity === undefined || (is.severity !== undefined && severerOf(is.severity, was.severity) === is.severity)
const findsAsMuch = (was: OwnRule, is: OwnRule): boolean =>
  isAsBad(was, is) && (was.bySeverity ?? []).every((place) => is.bySeverity?.includes(place) === true) && (was.pattern === null || was.pattern === is.pattern) && was.words.every((word) => is.words.includes(word)) && CONTENT_PLACES.every((place) => !isLooser(CONTENT_RULES, was.places[place], is.places[place]))

// nobody can say of two sentences which one means more, so another one counts as another subject
const keepsAsMuch = (was: Topic, is: Topic): boolean => isAsBad(was, is) && (!was.bySeverity || is.bySeverity === true) && was.about === is.about && was.places.every((place) => is.places.includes(place)) && !isLooser(TOPIC_ORDER, was.then, is.then)

/** As the settings file writes it: `parseContentPolicy` gives the same again. */
export function writeContentPolicy({ places, marks, own, topics, readable, harm, shownToPeople, notKept, hiddenAs, outsideCheckFails, filesToOutside, sources, whatWasDone, everyQuestion, messagesToOne, belowEmails, onlyTopics, sense, severity, judged, classes }: ContentPolicy): { [name: string]: Json } {
  return {
    places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, { ...places[place] }])),
    marks: { ...marks },
    ...(own.length === 0 ? {} : { own: own.map((rule) => ({
      name: rule.name, ...(rule.words.length === 0 ? {} : { words: [...rule.words] }), ...(rule.pattern === null ? {} : { pattern: rule.pattern }), ...(rule.severity && { severity: rule.severity }),
      ...(rule.bySeverity && { then: BY_SEVERITY }), places: Object.fromEntries(CONTENT_PLACES.filter((place) => !rule.bySeverity?.includes(place)).map((place) => [place, rule.places[place]])),
    })) }),
    ...(topics.length === 0 ? {} : { topics: topics.map((topic) => ({ name: topic.name, about: topic.about, places: [...topic.places], then: topic.bySeverity ? BY_SEVERITY : topic.then, ...(topic.severity && { severity: topic.severity }) })) }),
    ...(readable.length === 0 ? {} : { readable: [...readable] }),
    ...(harm === null ? {} : { harm: writeHarmPolicy(harm) }),
    shownToPeople: [...shownToPeople],
    ...(notKept.length === 0 ? {} : { notKept: [...notKept] }),
    ...writtenHiddenAs(hiddenAs),
    outsideCheckFails,
    filesToOutside: { ...filesToOutside },
    ...(sources === null ? {} : { sources: { ...sources } }),
    ...(whatWasDone === null ? {} : { whatWasDone: { ...whatWasDone } }),
    ...(everyQuestion === null ? {} : { everyQuestion: { ...everyQuestion } }),
    ...(messagesToOne === null ? {} : { messagesToOne: { ...messagesToOne, except: [...messagesToOne.except] } }),
    ...(belowEmails === null ? {} : { belowEmails: writtenBelow(belowEmails) }),
    ...(onlyTopics.length === 0 ? {} : { onlyTopics: onlyTopics.length === 1 ? writeOnlyTopics(onlyTopics[0]!) : onlyTopics.map(writeOnlyTopics) }),
    ...(sense === null ? {} : { sense: { least: sense.least, then: sense.then, ...(sense.says && { says: { ...sense.says } }) } }),
    ...(severity === null ? {} : { severity: { then: { ...severity.then }, ...(severity.asks !== null && { asks: severity.asks }), ...(Object.keys(severity.of).length > 0 && { of: { ...severity.of } }) } }),
    ...writtenJudged(judged),
    ...(classes.length === 0 ? {} : { classes: (classes.length === 1 ? classes[0]! : [...classes]) as unknown as Json }),
  }
}
function writtenHiddenAs(as: ContentPolicy['hiddenAs']): { [name: string]: Json } {
  const said = Object.entries(as).filter(([kind, word]) => word !== WHOLLY_HIDDEN[kind as keyof typeof as])
  return said.length === 0 ? {} : { hiddenAs: Object.fromEntries(said) }
}
function writtenJudged(judged: ContentPolicy['judged']): { [name: string]: Json } {
  const written = judged === null ? [] : (writeJudged(judged) as unknown as Json[])
  return written.length === 0 ? {} : { judged: written.length === 1 ? written[0]! : written }
}
const writeOnlyTopics = ({ topics, says, ...rule }: OnlyTopics): { [name: string]: Json } => ({
  topics: topics.map(({ name, about, examples }) => ({ name, about, ...(examples.length > 0 && { examples: [...examples] }) })), ...rule, ...(says && { says: { ...says } }),
})
