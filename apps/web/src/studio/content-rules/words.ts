/** What the page about the content rules says, without React (SAF-1). */
import type { TFunction } from 'i18next'
import { CONTENT_PLACES, type ContentPlace, type ContentRule, type ContentShape, HARM_LEVELS, harmChoiceOf, type HarmLevels, type KindForPeople, type OrderMark, ORDER_MARKS } from '@nexgile/agent-spec/content'
import { type ClassRule, INFORMATION_CLASSES, isInformationClass, nameOfClass } from '@nexgile/agent-spec/classes'
import { EVERY_LANGUAGE, type FactWords, findLawSet, isLawSetId, type LawSetId, pointsOfSet, answerOfPoint, wantedOf, type Severity, USUAL_FOLLOWS, withNumber, wordsOfBound, wordsOfPoint, wordsOfRule } from '@nexgile/agent-spec/content-rules'
import { type MakerOfRules, MAKERS_OF_RULES, nameOfMaker } from '@nexgile/agent-spec/model-makers'
import { written } from '@nexgile/agent-spec/signs'
import { StudioContentRulesConflict, type StudioContentRulesChange, type StudioContentRulesPage, type StudioContentRulesRefusal, type StudioContentRulesRuntime, type StudioContentRulesVersion } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDate, formatDateTime, formatDollars, formatLanguageName, formatList, formatNumber, formatPercent } from '../../format'
import { codeOf, detailsOf, reasonOf } from '../../shell/errors'
import { lockedOf, studioProblem, type StudioProblem } from '../studio-errors'
import { whoWords, type Who } from '../who'
import { awayWord, findName, followWord, lawTitle, questionName, roleWord, severityWord } from './severity-words'
import { findsPeopleOnly, isCloud, isOwnKind, KNOWN_OF, type ListedChoice, type ListedPart, type OneCheck, type OwnKind } from './rules'

export const nameOr = (t: TFunction, person: Who | null): string => whoWords(t, person, t('studio.releases.somebody'))
export const kindWord = (t: TFunction, kind: string): string => t(`studio.unit.contentKind.${kind}`, { defaultValue: kind })
export const ruleWord = (t: TFunction, rule: string): string => (rule === 'let_through' ? t('studio.contentRules.areasDecide') : t(`studio.unit.contentRule.${rule}`, { defaultValue: rule }))

/** Nobody writes `iP addresses` or `uS social security numbers`. */
const inSentence = (word: string): string => (word === '' || /^\p{Lu}{2}/u.test(word) ? word : word[0]!.toLowerCase() + word.slice(1))

/** "Names of people, postal addresses, IP addresses": a list in a sentence. */
export function kindsInWords(t: TFunction, kinds: readonly KindForPeople[]): string {
  return formatList(kinds.map((kind, at) => (at === 0 ? kindWord(t, kind) : inSentence(kindWord(t, kind)))), { style: 'narrow' })
}
/** "All texts", or "What comes in, documents and systems". */
export const placesWord = (t: TFunction, at: readonly string[]): string =>
  at.length === 0 ? '' : at.length === CONTENT_PLACES.length ? t('studio.contentRules.at.all') : formatList(CONTENT_PLACES.filter((place) => at.includes(place)).map((place, i) => (i === 0 ? t(`studio.contentRules.at.${place}`) : inSentence(t(`studio.contentRules.at.${place}`)))))
export function happensWord(t: TFunction, rule: ContentRule, at: readonly ContentPlace[]): string {
  if (rule === 'hide' && at.length === CONTENT_PLACES.length) return t('studio.contentRules.kinds.choice.hide')
  return rule === 'hide' && at.length === 1 && at[0] === 'to_model' ? t('studio.contentRules.kinds.choice.models') : ruleWord(t, rule)
}

/** `Stop from “medium”`, or each level: `“low”: Note, “high”: Stop`. */
export function levelsWord(t: TFunction, levels: HarmLevels): string {
  const choice = harmChoiceOf(levels)
  return choice === null ? formatList(HARM_LEVELS.map((level) => t('studio.contentRules.harm.oneLevel', { level: t(`studio.contentRules.harm.level.${level}`), what: t(`studio.contentRules.harm.rule.${levels[level]}`) }))) : t(`studio.contentRules.harm.choice.${choice}`)
}

const KIND_NAMES: Readonly<Record<OwnKind, string>> = { http: 'studio.contentRules.checks.allHttp', opa: 'studio.contentRules.checks.allOpa' }
export const checkName = (t: TFunction, id: string): string => (isCloud(id) ? listedName('clouds', id) : isOwnKind(id) ? t(KIND_NAMES[id]) : written(id))
/** What follows for a check: where it is asked, what its finds lead to, and, unless a list beside it says so, what happens while it is away. */
export function checkWords(t: TFunction, id: string, { places, away, found }: OneCheck, saysAway = true): string {
  const line = id === 'opa' ? t('studio.contentRules.checks.line.opa') : t(findsPeopleOnly(id) ? 'studio.contentRules.checks.line.people' : isCloud(id) ? 'studio.contentRules.checks.line.cloud' : 'studio.contentRules.checks.line.own', { places: placesWord(t, places), found: t(`studio.contentRules.checks.found.${found}`) })
  return saysAway ? `${line} ${t('studio.contentRules.checks.line.away', { away: t(`studio.contentRules.checks.away.${away}`) })}` : line
}

/** "At least 80%", as the choice says it. A share that is none is shown as it is. */
export const leastWord = (t: TFunction, least: string): string => (Number(least) === 1 ? t('studio.contentRules.sources.whole') : Number.isFinite(Number(least)) ? t('studio.contentRules.sources.atLeast', { least: formatPercent(Number(least) * 100) }) : least)
/** The same for an answer that says that something was done, when nothing shows it. */
export const workWord = (t: TFunction, below: string): string => (below === 'say_so' ? t('studio.contentRules.work.saySo') : belowWord(t, below))
/** The same for an answer that leaves out something that was asked. */
export const askedWord = (t: TFunction, below: string): string => (below === 'say_so' ? t('studio.contentRules.asked.saySo') : belowWord(t, below))
/** What follows when one person has had enough messages of agents. */
export const overWord = (t: TFunction, over: string): string => t(`studio.contentRules.messages.${over}`, { defaultValue: over })
export const belowWord = (t: TFunction, below: string): string => t(`studio.contentRules.sources.then.${below}`, { defaultValue: below })

/** A maker or a place that this page does not know has its id. */
export const makerWord = (id: string): string => (MAKERS_OF_RULES.some((one) => one === id) ? nameOfMaker(id as MakerOfRules) : written(id))
export const wherePlaceWord = (t: TFunction, place: string): string => t(`studio.contentRules.where.${place}`, { defaultValue: written(place) })

/** One that this page does not know has its id. */
export const listedName = (part: ListedPart, id: string): string => (Object.hasOwn(KNOWN_OF[part], id) ? KNOWN_OF[part][id]! : written(id))
export const listedWord = (t: TFunction, part: ListedPart, choice: ListedChoice): string =>
  choice === 'areas' ? t('studio.contentRules.areasDecide') : part === 'outside' ? t(`studio.contentRules.runs.${choice}`) : t(`studio.contentRules.${part}.${choice}`)

// ── ready sets for laws ──────────────────────────────────────────────────────

/** A set or a rule that this page does not know has its id. */
export const setTitle = (t: TFunction, set: string): string => t(`studio.contentRules.sets.of.${set}.title`, { defaultValue: set })
export function setRuleTitle(t: TFunction, set: string, id: string): string {
  if (!isLawSetId(set)) return id
  const law = findLawSet(set)
  const rule = law.rules.find((one) => one.id === id)
  if (rule) return t(wordsOfRule(set, rule, 'title'))
  const point = pointsOfSet(law).find((one) => answerOfPoint(one.id) === id)
  return point ? pointWords(t, set, point.id) : id
}
/** "CC1.4: Your people are trained": a point of a standard in our words. */
export const pointWords = (t: TFunction, set: LawSetId, point: string): string => t('studio.contentRules.difference.kind', { kind: point, place: t(wordsOfPoint(set, point)) })
/** A number of an area, or what a rule wants it to be: "after 15 minutes". */
export const factWords = (t: TFunction, { key, count }: FactWords): string => t(key, count === undefined ? {} : { count, number: formatNumber(count) })
/** "after 6 hours at the latest": the number that somebody wrote in place of the one of a set. */
function ownNumberWords(t: TFunction, what: string, value: string): string {
  const [set = '', id = ''] = what.split('/')
  const rule = isLawSetId(set) ? findLawSet(set).rules.find((one) => one.id === id) : undefined
  const wanted = rule && wantedOf(rule, undefined)
  return wanted ? factWords(t, wordsOfBound(wanted.fact, withNumber(wanted.bound, Number(value)))) : value
}

// ── only these topics, and texts without sense ──────────────────────────────
type FitWords = 'sure' | 'several' | 'then' | 'away'
export const fitWord = (t: TFunction, group: FitWords, value: string): string => t(`studio.contentRules.fit.${group}.${value}`, { defaultValue: value })
/** The chance from which on a text has no sense, as a percentage. */
export const chanceWord = (t: TFunction, least: string): string => (Number.isFinite(Number(least)) ? t('studio.contentRules.fit.from', { least: formatPercent(Number(least) * 100) }) : least)

// ── classes of information ───────────────────────────────────────────────────

/** "PROTECTED", as it stands on a page. One that this page does not know has its id. */
export const classWord = (one: string): string => (isInformationClass(one) ? nameOfClass(one) : written(one))
const quoted = (t: TFunction, names: readonly string[]): string => formatList(names.map((name) => t('studio.contentRules.classes.name', { name: written(name) })))
/** `PROTECTED and higher: only models of “own-au”, no other system, only the role case-officer.` */
export function classRuleWords(t: TFunction, { from, models, systems, roles }: ClassRule): string {
  const says = [
    ...(models?.connections ? [t('studio.contentRules.classes.says.connections', { count: models.connections.length, names: quoted(t, models.connections) })] : []),
    ...(models?.labels ? [t('studio.contentRules.classes.says.labels', { count: models.labels.length, names: quoted(t, models.labels) })] : []),
    ...(systems ? [systems.length === 0 ? t('studio.contentRules.classes.says.noSystem') : t('studio.contentRules.classes.says.systems', { count: systems.length, names: quoted(t, systems) })] : []),
    ...(roles ? [t('studio.contentRules.classes.says.roles', { count: roles.length, names: formatList(roles.map((role) => roleWord(t, role))) })] : []),
  ]
  return t(from === INFORMATION_CLASSES.at(-1) ? 'studio.contentRules.classes.says.line' : 'studio.contentRules.classes.says.lineUp', { class: nameOfClass(from), says: formatList(says, { style: 'narrow' }) })
}
const CLASS_LINES = {
  class_connection: 'studio.contentRules.difference.classModel', class_label: 'studio.contentRules.difference.classLabel', class_system: 'studio.contentRules.difference.classSystem', class_role: 'studio.contentRules.difference.classRole',
} as const

// ── what is different ────────────────────────────────────────────────────────

export interface Difference { key: string; what: string; before: string; after: string }

const MARKS: readonly string[] = ORDER_MARKS
export const markWord = (t: TFunction, mark: OrderMark): string => t(`studio.contentRules.marks.${mark}`)
const isMark = (what: string): what is OrderMark => MARKS.includes(what)

/** The word that says what follows, in the words of its part of the page. */
function valueWord(t: TFunction, { part, what }: StudioContentRulesChange, value: string | null): string {
  if (value === null && part === 'set_value') return t('studio.contentRules.difference.setsNumber')
  if (value === null && part === 'not_kept') return t('studio.contentRules.difference.kept')
  if (value === null && part.startsWith('set')) return t(part === 'set' ? 'studio.contentRules.sets.off' : part === 'set_lawyer' ? 'studio.contentRules.difference.noLawyer' : part === 'set_day' ? 'studio.contentRules.difference.noDay' : 'studio.contentRules.sets.noAnswer')
  if (value === null && part === 'severity_then') return followWord(t, USUAL_FOLLOWS[what as Severity] ?? '')
  if (value === null && part === 'severity_asks') return t('studio.contentRules.severity.nobody')
  if (value === null && part === 'severity_of') return t('studio.contentRules.severity.usual')
  if (value === null && (part === 'judged_question' || part === 'judged_places')) return t('studio.contentRules.judged.notAsked')
  // whoever hides a date and does not say how hides all of it
  if (value === null && part === 'hidden_as') return t(`studio.contentRules.hiddenAs.${what}.whole`)
  if (value === null && (part === 'sources' || part === 'sources_below' || part === 'what_was_done' || part === 'every_question')) return t('studio.contentRules.sources.agents')
  if (value === null && (part === 'messages' || part === 'messages_over')) return t('studio.contentRules.areasDecide')
  if (value === null && part === 'below_emails') return t(what === EVERY_LANGUAGE ? 'studio.contentRules.areasDecide' : 'studio.contentRules.difference.asOthers')
  if (value === null && part === 'class_unmarked') return t('studio.contentRules.classes.noClass')
  if (value === null && part.startsWith('class')) return t('studio.contentRules.difference.notNamed')
  if (value === null) return t(part === 'kind' || part === 'mark' || part === 'outside' || part === 'files_outside' || part === 'memory' || part === 'outside_places' || part === 'clouds' || (part === 'harm' && what !== undefined) || part === 'harm_away' ? 'studio.contentRules.areasDecide' : 'studio.contentRules.difference.nothing')
  switch (part) {
    case 'harm': return what === undefined ? t(value === 'on' ? 'studio.contentRules.difference.looks' : 'studio.contentRules.difference.nothing') : t(`studio.contentRules.harm.rule.${value}`, { defaultValue: value })
    case 'harm_away': return t(`studio.contentRules.harm.away.${value}`, { defaultValue: value })
    case 'mark': return t(`studio.contentRules.marks.then.${value}`, { defaultValue: value })
    case 'outside': return t(`studio.contentRules.outside.${value}`, { defaultValue: value })
    case 'files_outside': return t(`studio.contentRules.filesOutside.then.${value}`, { defaultValue: value })
    case 'memory': case 'clouds': case 'outside_places': return value === 'nowhere' || value === 'some' ? listedWord(t, part === 'outside_places' ? 'outside' : part, value) : value
    case 'memory_service': case 'cloud_service': case 'outside_place': return t('studio.contentRules.difference.allowed')
    case 'sources': return leastWord(t, value)
    case 'sources_below': return belowWord(t, value)
    case 'what_was_done': return workWord(t, value)
    case 'every_question': return askedWord(t, value)
    case 'messages': return formatNumber(Number(value))
    case 'messages_over': return overWord(t, value)
    case 'below_emails': return value.replace(/\n+/g, ' · ')
    case 'only_topic': return t('studio.contentRules.difference.allowed')
    case 'only_topics': case 'sense': return fitWord(t, 'then', value)
    case 'only_topics_sure': return fitWord(t, 'sure', value)
    case 'only_topics_several': return fitWord(t, 'several', value)
    case 'only_topics_away': return fitWord(t, 'away', value)
    case 'sense_least': return chanceWord(t, value)
    case 'severity_then': return followWord(t, value)
    case 'severity_asks': return roleWord(t, value)
    case 'severity_of': case 'judged_own': return severityWord(t, value)
    case 'judged_question': return t('studio.contentRules.judged.asked')
    case 'judged_places': return t(value === 'usual' ? 'studio.contentRules.judged.asUsual' : 'studio.contentRules.judged.asked')
    case 'judged_away': return awayWord(t, value)
    case 'judged_usd': return formatDollars(Number(value))
    case 'judged_seconds': return t('studio.contentRules.judged.seconds', { count: Number(value), number: formatNumber(Number(value)) })
    case 'judged_model': return written(value)
    case 'topic': return t(`studio.contentRules.topics.then.${value}`, { defaultValue: value })
    case 'check': return t(`studio.contentRules.checks.away.${value}`, { defaultValue: value })
    case 'shown': return t('studio.contentRules.difference.shown')
    case 'set': return t('studio.contentRules.sets.inUse')
    case 'set_answer': return t(`studio.contentRules.sets.says.${value}`, { defaultValue: value })
    case 'set_edition': return value
    case 'set_value': return ownNumberWords(t, what ?? '', value)
    case 'set_day': return formatDate(`${value}T12:00:00`)
    case 'not_kept': return t('studio.contentRules.difference.notKept')
    case 'hidden_as': return t(`studio.contentRules.hiddenAs.${what}.${value}`, { defaultValue: value })
    case 'set_lawyer': {
      const [, name, on] = /^(.*), (\d{4}-\d\d-\d\d)$/.exec(value) ?? []
      return name && on ? t('studio.contentRules.sets.lawyer.yes', { name, date: formatDate(`${on}T12:00:00`) }) : value
    }
    case 'model': case 'label': return t(part === 'model' ? 'studio.contentRules.difference.allowed' : 'studio.contentRules.difference.needed')
    case 'maker_not': case 'place_not': return t('studio.contentRules.difference.noText')
    case 'class_unmarked': return classWord(value)
    case 'class_connection': case 'class_label': case 'class_system': case 'class_role': case 'class_nowhere': return t('studio.contentRules.difference.named')
    default: return ruleWord(t, value)
  }
}

function subjectOf(t: TFunction, { part, what = '', level }: StudioContentRulesChange, places: readonly string[]): string {
  // a place that this page does not know has its own word
  const where = places.every((place) => CONTENT_PLACES.some((one) => one === place)) ? inSentence(placesWord(t, places)) : formatList(places)
  switch (part) {
    case 'kind': return t('studio.contentRules.difference.kind', { kind: kindWord(t, what), place: where })
    case 'mark': return isMark(what) ? markWord(t, what) : what
    case 'files_outside': return t('studio.contentRules.difference.filesOutside', { what: t(`studio.contentRules.filesOutside.${what}`, { defaultValue: what }) })
    case 'harm': {
      if (what === '') return t('studio.contentRules.harm.title')
      const subject = t(`studio.contentRules.harm.${what}`, { defaultValue: what })
      return level === undefined ? t('studio.contentRules.difference.kind', { kind: subject, place: where }) : t('studio.contentRules.difference.level', { kind: subject, place: where, level: t(`studio.contentRules.harm.level.${level}`, { defaultValue: level }) })
    }
    case 'own': return t('studio.contentRules.difference.own', { name: written(what) })
    case 'topic': return t('studio.contentRules.difference.topic', { name: written(what) })
    case 'only_topic': return t('studio.contentRules.difference.onlyTopic', { name: written(what) })
    case 'shown': return t('studio.contentRules.difference.shownKind', { kind: kindWord(t, what) })
    case 'below_emails': return what === EVERY_LANGUAGE ? t('studio.contentRules.below.title') : t('studio.contentRules.difference.belowIn', { language: formatLanguageName(what) })
    case 'severity_then': return t('studio.contentRules.difference.severity', { severity: severityWord(t, what) })
    case 'severity_of': return t('studio.contentRules.difference.severityOf', { name: findName(t, what) })
    case 'judged_question': {
      const [set = '', question = ''] = what.split('/')
      return t('studio.contentRules.difference.question', { name: lawTitle(t, set), question: questionName(question) })
    }
    case 'judged_own': return t('studio.contentRules.difference.ruleInWords', { name: written(what) })
    case 'judged_places': return t('studio.contentRules.difference.judgedPlaces', { place: where })
    case 'check': return t('studio.contentRules.difference.check', { name: checkName(t, what) })
    case 'model': return t('studio.contentRules.difference.model', { name: written(what) })
    case 'label': return t('studio.contentRules.difference.label', { name: written(what) })
    case 'maker_not': return t('studio.contentRules.difference.maker', { name: makerWord(what) })
    case 'place_not': return t('studio.contentRules.difference.place', { place: wherePlaceWord(t, what) })
    case 'memory_service': return t('studio.contentRules.difference.memoryService', { name: listedName('memory', what) })
    case 'outside_place': return t('studio.contentRules.difference.outsidePlace', { name: listedName('outside', what) })
    case 'cloud_service': return t('studio.contentRules.difference.cloudService', { name: listedName('clouds', what) })
    case 'class_connection': case 'class_label': case 'class_system': case 'class_role': {
      const [from = '', ...name] = what.split('/')
      return t(CLASS_LINES[part], { class: classWord(from), name: part === 'class_role' ? roleWord(t, name.join('/')) : written(name.join('/')) })
    }
    case 'class_nowhere': return t('studio.contentRules.difference.classNowhere', { class: classWord(what) })
    case 'set': return t('studio.contentRules.difference.set', { name: setTitle(t, what) })
    case 'set_edition': return t('studio.contentRules.difference.setEdition', { name: setTitle(t, what) })
    case 'set_lawyer': return t('studio.contentRules.difference.setLawyer', { name: setTitle(t, what) })
    case 'set_answer': case 'set_value': case 'set_day': {
      const [set = '', rule = ''] = what.split('/')
      const words = t('studio.contentRules.difference.setAnswer', { name: setTitle(t, set), rule: setRuleTitle(t, set, rule) })
      return part === 'set_day' ? t('studio.contentRules.difference.setDay', { what: words }) : words
    }
    case 'not_kept': return kindWord(t, what)
    case 'hidden_as': return t(`studio.contentRules.hiddenAs.${what}`, { defaultValue: what })
    default: return t(`studio.contentRules.difference.part.${part}`, { defaultValue: part })
  }
}

/** How many entries of a list came and went, or which fields of it are others now. */
function moreOf(t: TFunction, { added = 0, removed = 0, fields = [] }: StudioContentRulesChange): string {
  const counts = [
    ...(added > 0 ? [t('studio.contentRules.difference.added', { count: added, number: formatNumber(added) })] : []),
    ...(removed > 0 ? [t('studio.contentRules.difference.removed', { count: removed, number: formatNumber(removed) })] : []),
  ]
  const others = fields.filter((field) => field !== 'words' || counts.length === 0).map((field) => t(`studio.contentRules.difference.field.${field}`, { defaultValue: field }))
  return formatList([...counts, ...others])
}

/** "Yes" beside a number of their own says nothing that the number does not. */
function withoutPlainYes(changes: readonly StudioContentRulesChange[]): readonly StudioContentRulesChange[] {
  const numbers = new Set(changes.filter(({ part }) => part === 'set_value').map(({ what }) => what))
  return numbers.size === 0 ? changes : changes.filter(({ part, what, before, after, fields }) => part !== 'set_answer' || !numbers.has(what) || fields !== undefined || [before, after].some((says) => says !== null && says !== 'yes'))
}

/** The table of differences. What is the same in several places is one line. */
export const differenceLines = (t: TFunction, changes: readonly StudioContentRulesChange[]): Difference[] =>
  [...Map.groupBy(withoutPlainYes(changes), ({ part, what, place, level, before, after }, at) => (place === undefined ? at : JSON.stringify([part, what, level, before, after]))).values()].map((same, at) => lineOf(t, same, at))

function lineOf(t: TFunction, same: readonly StudioContentRulesChange[], at: number): Difference {
  const change = same[0]!
  const { part, before, after } = change
  const more = moreOf(t, change)
  const isList = before === null && after === null
  const value = (word: string | null) => valueWord(t, change, word)
  return {
    key: `${at}`, what: subjectOf(t, change, same.flatMap(({ place }) => place ?? [])),
    before: isList ? '' : value(before),
    after: isList ? more || t('studio.contentRules.difference.others') : more === '' || part === 'kind' ? value(after) : t('studio.contentRules.difference.with', { value: value(after), more }),
  }
}

/** One answer can be other words, another number and another day. */
const ANSWER_PARTS: readonly string[] = ['set_answer', 'set_value', 'set_day']
/** So many things are named in a sentence about a version. */
const NAMED = 3

/** "“Dates of birth” from only counted to hidden, one topic added". Empty: nothing is different. */
export function summaryOf(t: TFunction, changes: readonly StudioContentRulesChange[], moreChanges = 0): string {
  const words: string[] = changes.filter(({ part }) => part === 'set').map(({ what = '', after }) => t(after === null ? 'studio.contentRules.summary.setGone' : 'studio.contentRules.summary.setNew', { name: setTitle(t, what) }))
  for (const [kind, all] of Map.groupBy(changes.filter(({ part }) => part === 'kind'), ({ what }) => what!)) {
    const name = kindWord(t, kind)
    const [first] = all
    const isOne = all.every(({ before, after }) => before === first!.before && after === first!.after)
    if (!isOne) words.push(t('studio.contentRules.summary.kindOther', { name }))
    else if (first!.before === null) words.push(t('studio.contentRules.summary.kindNew', { name, after: inSentence(ruleWord(t, first!.after!)) }))
    else if (first!.after === null) words.push(t('studio.contentRules.summary.kindGone', { name }))
    else words.push(t('studio.contentRules.summary.kind', { name, before: inSentence(ruleWord(t, first!.before)), after: inSentence(ruleWord(t, first!.after)) }))
  }
  for (const part of ['topic', 'own', 'check', 'model', 'only_topic'] as const) {
    const of = changes.filter((change) => change.part === part)
    const count = { added: of.filter(({ before }) => before === null).length, removed: of.filter(({ after }) => after === null).length, changed: of.filter(({ before, after }) => before !== null && after !== null).length }
    for (const how of ['added', 'changed', 'removed'] as const) if (count[how] > 0) words.push(t(`studio.contentRules.summary.${part}.${how}`, { count: count[how], number: formatNumber(count[how]) }))
  }
  const has = (...parts: string[]) => changes.some(({ part }) => parts.includes(part))
  if (has('harm', 'harm_away', 'harm_says', 'harm_tell')) words.push(t('studio.contentRules.summary.harm'))
  if (has(...ANSWER_PARTS)) {
    const count = new Set(changes.filter(({ part }) => ANSWER_PARTS.includes(part)).map(({ what }) => what)).size
    words.push(t('studio.contentRules.summary.setAnswers', { count, number: formatNumber(count) }))
  }
  if (has('set_lawyer')) words.push(t('studio.contentRules.summary.setLawyer'))
  if (has('only_topics', 'only_topics_sure', 'only_topics_several', 'only_topics_away', 'only_topics_says')) words.push(t('studio.contentRules.summary.onlyTopics'))
  if (has('sense', 'sense_least', 'sense_says')) words.push(t('studio.contentRules.summary.sense'))
  if (has('severity_then', 'severity_asks', 'severity_of')) words.push(t('studio.contentRules.summary.severity'))
  if (changes.some(({ part }) => part.startsWith('class_'))) words.push(t('studio.contentRules.summary.classes'))
  if (changes.some(({ part }) => part.startsWith('judged_'))) words.push(t('studio.contentRules.summary.judged'))
  if (has('sources', 'sources_below')) words.push(t('studio.contentRules.summary.sources'))
  if (has('what_was_done')) words.push(t('studio.contentRules.summary.work'))
  if (has('every_question')) words.push(t('studio.contentRules.summary.asked'))
  if (has('messages', 'messages_over', 'messages_except')) words.push(t('studio.contentRules.summary.messages'))
  if (has('below_emails', 'below_emails_except')) words.push(t('studio.contentRules.summary.below'))
  if (has('memory', 'memory_service')) words.push(t('studio.contentRules.summary.memory'))
  if (has('outside_places', 'outside_place')) words.push(t('studio.contentRules.summary.runs'))
  if (has('clouds', 'cloud_service')) words.push(t('studio.contentRules.summary.clouds'))
  for (const part of ['readable', 'mark', 'shown', 'outside', 'files_outside', 'label'] as const) if (has(part)) words.push(t(`studio.contentRules.summary.${part}`))
  if (has('maker_not', 'place_not')) words.push(t('studio.contentRules.summary.noText'))
  if (has('not_kept')) words.push(t('studio.contentRules.summary.notKept'))
  if (has('hidden_as')) words.push(t('studio.contentRules.summary.hiddenAs'))
  const rest = Math.max(0, words.length - NAMED) + (moreChanges > 0 ? 1 : 0)
  return formatList(rest > 0 ? [...words.slice(0, NAMED), t('studio.contentRules.summary.more')] : words)
}

// ── where a version works ────────────────────────────────────────────────────

/** "02:10" today, or the whole date. */
export const momentWord = (at: string, now: number): string => (formatDate(at) === formatDate(now) ? dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(new Date(at)) : formatDateTime(at))

export const isWell = ({ reach, notHeld }: StudioContentRulesRuntime): boolean => reach === 'holds' && notHeld.length === 0

const PROBLEMS = ['bad_signature', 'format_too_new', 'key_expired', 'key_revoked', 'not_found', 'not_rules', 'older_number', 'other_organization', 'unknown_key'] as const
/** Beside the number of the version that works there: "not reached since 02:10". Null: it is the newest, and all of it holds. */
export function reachWords(t: TFunction, { reach, lastSeenAt, problem }: StudioContentRulesRuntime, now: number): string | null {
  if (reach === 'holds') return null
  if (reach === 'silent') return lastSeenAt === null ? t('studio.contentRules.reach.never') : t('studio.contentRules.reach.silent', { time: momentWord(lastSeenAt, now) })
  if (reach === 'refused') return problem !== null && (PROBLEMS as readonly string[]).includes(problem) ? t(`studio.contentRules.reach.problem.${problem}`) : t('studio.contentRules.reach.problem.other', { code: problem ?? '' })
  return t(`studio.contentRules.reach.${reach}`)
}

const WHYS = ['not_known', 'not_allowed', 'no_server', 'no_places', 'no_judge', 'no_part'] as const
const PARTS: Readonly<Record<string, string>> = { 'content.topics': 'studio.contentRules.topics.title', 'content.sources': 'studio.contentRules.sources.title', 'content.whatWasDone': 'studio.contentRules.work.title', 'content.everyQuestion': 'studio.contentRules.asked.title', 'content.onlyTopics': 'studio.contentRules.onlyTopics.title', 'content.sense': 'studio.contentRules.sense.title', 'content.severity': 'studio.contentRules.severity.title', 'content.judged': 'studio.contentRules.judged.title', memory: 'studio.contentRules.memory.title', outside: 'studio.contentRules.runs.title', clouds: 'studio.contentRules.clouds.title' }
/** A part of the rules by the title of its card, and everything else by its own name. */
export const partName = (t: TFunction, what: string): string => (PARTS[what] ? t(PARTS[what]) : written(what))
export function notHeldWords(t: TFunction, { what, why }: StudioContentRulesRuntime['notHeld'][number]): string {
  const check = /^checks\.(.+)$/.exec(what)?.[1]
  const name = check === undefined ? partName(t, what) : checkName(t, check)
  return (WHYS as readonly string[]).includes(why) ? t(`studio.contentRules.notHeld.${why}`, { what: name }) : t('studio.contentRules.notHeld.other', { what: name, why })
}

/** The words of the badge beside the title. Null: no version was signed yet. */
export function everywhereWords(t: TFunction, { newest, runtimes }: Pick<StudioContentRulesPage, 'newest' | 'runtimes'>): { text: string; tone: 'good' | 'attention' | 'quiet' } | null {
  if (!newest) return null
  const { number } = newest.version
  if (runtimes.length === 0) return { text: t('studio.contentRules.badge.none', { number }), tone: 'quiet' }
  const well = runtimes.filter(isWell).length
  if (well === runtimes.length) return { text: t('studio.contentRules.badge.everywhere', { number }), tone: 'good' }
  return { text: t('studio.contentRules.badge.some', { number, well: formatNumber(well), all: formatNumber(runtimes.length) }), tone: 'attention' }
}

// ── what was refused ─────────────────────────────────────────────────────────

const REFUSED: Readonly<Record<StudioContentRulesRefusal, string>> = {
  changed: 'studio.contentRules.refused.changed', has_draft: 'studio.contentRules.refused.hasDraft', is_asked: 'studio.contentRules.refused.isAsked', not_open: 'studio.contentRules.refused.notOpen',
  no_change: 'studio.contentRules.refused.noChange', nobody_else: 'studio.contentRules.refused.nobodyElse', no_key: 'studio.contentRules.refused.noKey', key_changed: 'studio.releases.refused.keyChanged', signature: 'studio.releases.refused.signature',
  examples_broken: 'studio.contentRules.refused.examplesBroken',
}
const NOT_YOURS: Readonly<Record<string, string>> = { edited_by_you: 'studio.contentRules.review.not.edited_by_you', asked_by_you: 'studio.contentRules.review.not.asked_by_you', cannot_approve: 'studio.contentRules.review.not.role' }

export function rulesProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  // a project that is locked is refused with the same code, and has words of its own
  if (codeOf(error) === 'conflict' && !lockedOf(error)) {
    const { data } = StudioContentRulesConflict.safeParse(detailsOf(error))
    return { text: t(REFUSED[data?.reason ?? 'changed']) }
  }
  const notYours = NOT_YOURS[reasonOf(error) ?? '']
  if (notYours) return { text: t(notYours) }
  if (codeOf(error) === 'payload_too_large') return { text: t('studio.contentRules.refused.tooLarge') }
  if (codeOf(error) === 'validation_failed') return { text: t('studio.contentRules.refused.wrong') }
  return studioProblem(error)
}

/** What a version is called at the head of its card: "Version 9, a draft". */
export const titleOf = (t: TFunction, { number, state }: Pick<StudioContentRulesVersion, 'number' | 'state'>): string => t(`studio.contentRules.title.${state}`, { number })
