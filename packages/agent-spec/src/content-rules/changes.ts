/** What is different between two versions of an organisation's rules, line by line, for whoever has to approve one. */
import { INFORMATION_CLASSES } from '../classes/index.ts'
import { onlyTopicsOf, senseRuleOf, type WrittenOnlyTopics } from './fit.ts'
import { judgedRulesOf, QUESTION_SETS, USUAL_JUDGED_PLACES } from './judged/format.ts'
import type { OrganizationRules } from './rules.ts'
import { SEVERITIES } from './severity.ts'
import { belowEmailsOf } from './below-emails.ts'
import { messagesRuleOf } from './messages-to-one.ts'
import { sourcesRuleOf, workRuleOf } from './sources.ts'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, type ContentHarm, type ContentPlace, FILE_EXTRAS, HARM_LEVELS, harmLevels, type HarmLevel, type HarmRule, KINDS_FOR_PEOPLE, ORDER_MARKS, USUAL_CHECK_PLACES, USUAL_TOPIC_PLACES } from './words.ts'

/** Which part of the rules a change is in. The words are stored nowhere, and the page has a sentence for each. */
export const RULES_PARTS = ['kind', 'mark', 'harm', 'harm_away', 'harm_says', 'harm_tell', 'own', 'topic', 'readable', 'shown', 'not_kept', 'hidden_as', 'outside', 'files_outside', 'sources', 'sources_below', 'what_was_done', 'every_question', 'messages', 'messages_over', 'messages_except', 'below_emails', 'below_emails_except', 'only_topic', 'only_topics', 'only_topics_sure', 'only_topics_several', 'only_topics_away', 'only_topics_says', 'sense', 'sense_least', 'sense_says', 'severity_then', 'severity_asks', 'severity_of', 'judged_question', 'judged_own', 'judged_places', 'judged_model', 'judged_away', 'judged_usd', 'judged_seconds', 'class_unmarked', 'class_connection', 'class_label', 'class_system', 'class_nowhere', 'class_role', 'check', 'model', 'label', 'maker_not', 'place_not', 'memory', 'memory_service', 'outside_places', 'outside_place', 'clouds', 'cloud_service', 'set', 'set_edition', 'set_answer', 'set_value', 'set_day', 'set_lawyer'] as const
export type RulesPart = (typeof RULES_PARTS)[number]

export interface RulesChange {
  part: RulesPart
  /** The kind of data, the mark, the subject, or the name that somebody gave a rule, a topic, a server or a model. Of a ready set: its id, and with an answer or a question the rule behind it, `gdpr/special`. Of a severity: its word. Of a class: its id, with the connection, label, system or role behind it, `protected/own-au`. */
  what?: string
  place?: ContentPlace
  level?: HarmLevel
  /** The word that says what follows. Null: nothing was said there. */
  before: string | null
  after: string | null
  /** What else of it is another one: `words`, `pattern`, `places`, `about`. */
  fields?: string[]
  /** So many entries of a list, such as words, came and went. The entries themselves are named nowhere: a list can be secret. */
  added?: number
  removed?: number
}

type Content = NonNullable<OrganizationRules['content']>
const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
/** The order of the fields says nothing. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, sorted(inner)]))
}

function came(before: readonly string[] = [], after: readonly string[] = []): { added: number; removed: number } {
  const [old, now] = [new Set(before), new Set(after)]
  return { added: now.difference(old).size, removed: old.difference(now).size }
}

/** By name, those of before in their order and then the new ones. */
function pairs<T extends { name: string }>(before: readonly T[] = [], after: readonly T[] = []): Array<[string, T | undefined, T | undefined]> {
  const [old, now] = [before, after].map((list) => new Map(list.map((one) => [one.name.trim(), one]))) as [Map<string, T>, Map<string, T>]
  return [...new Set([...old.keys(), ...now.keys()])].map((name) => [name, old.get(name), now.get(name)])
}

const inOrder = <T extends string>(order: readonly T[], places: readonly T[] | undefined): T[] => order.filter((one) => places?.includes(one))

/** From nothing (`{}`) on, every line of the first version is a change. */
export function changesOfRules(before: OrganizationRules, after: OrganizationRules): RulesChange[] {
  const [a, b]: [Content, Content] = [before.content ?? {}, after.content ?? {}]
  const changes: RulesChange[] = []
  const line = (change: Omit<RulesChange, 'before' | 'after'>, old: string | null | undefined, now: string | null | undefined): void => {
    if ((old ?? null) !== (now ?? null)) changes.push({ ...change, before: old ?? null, after: now ?? null })
  }
  const list = (part: RulesPart, old: readonly string[] | undefined, now: readonly string[] | undefined): void => {
    const { added, removed } = came(old, now)
    if (added + removed > 0) changes.push({ part, before: null, after: null, added, removed })
  }

  for (const what of CONTENT_SHAPES) for (const place of CONTENT_PLACES) line({ part: 'kind', what, place }, a.places?.[place]?.[what], b.places?.[place]?.[what])
  for (const what of ORDER_MARKS) line({ part: 'mark', what }, a.marks?.[what], b.marks?.[what])
  changesOfHarm(a.harm, b.harm, line, changes)

  for (const [what, old, now] of pairs(a.own, b.own)) {
    const [was, is] = [old && (old.then ?? 'hide'), now && (now.then ?? 'hide')]
    const fields = old && now ? [same(old.words, now.words) || 'words', old.pattern === now.pattern || 'pattern', same(old.places, now.places) || 'places', (old.secret ?? false) === (now.secret ?? false) || 'secret', old.severity === now.severity || 'severity'].filter((one) => one !== true) : []
    if (was === is && fields.length === 0) continue
    changes.push({ part: 'own', what, before: was ?? null, after: is ?? null, ...(fields.length > 0 && { fields }), ...((fields.includes('words') || !old || !now) && came(old?.words, now?.words)) })
  }
  for (const [what, old, now] of pairs(a.topics, b.topics)) {
    const [was, is] = [old && (old.then ?? 'refuse'), now && (now.then ?? 'refuse')]
    const fields = old && now ? [old.about.trim() === now.about.trim() || 'about', same(inOrder(CONTENT_PLACES, old.places ?? USUAL_TOPIC_PLACES), inOrder(CONTENT_PLACES, now.places ?? USUAL_TOPIC_PLACES)) || 'places', old.severity === now.severity || 'severity'].filter((one) => one !== true) : []
    if (was !== is || fields.length > 0) changes.push({ part: 'topic', what, before: was ?? null, after: is ?? null, ...(fields.length > 0 && { fields }) })
  }
  list('readable', a.readable, b.readable)
  for (const what of KINDS_FOR_PEOPLE) line({ part: 'shown', what }, a.shownToPeople?.some((one) => one === what) ? 'yes' : null, b.shownToPeople?.some((one) => one === what) ? 'yes' : null)
  for (const what of CONTENT_SHAPES) line({ part: 'not_kept', what }, a.notKept?.includes(what) ? 'yes' : null, b.notKept?.includes(what) ? 'yes' : null)
  for (const what of ['date', 'link'] as const) line({ part: 'hidden_as', what }, a.hiddenAs?.[what], b.hiddenAs?.[what])
  line({ part: 'outside' }, a.outsideCheckFails, b.outsideCheckFails)
  for (const what of FILE_EXTRAS) line({ part: 'files_outside', what }, a.filesToOutside?.[what], b.filesToOutside?.[what])
  const [asked, asks] = [a.sources && sourcesRuleOf(a.sources), b.sources && sourcesRuleOf(b.sources)]
  if (Number(asked?.least) !== Number(asks?.least)) line({ part: 'sources' }, asked?.least, asks?.least)
  line({ part: 'sources_below' }, asked?.below, asks?.below)
  line({ part: 'what_was_done' }, a.whatWasDone && workRuleOf(a.whatWasDone).below, b.whatWasDone && workRuleOf(b.whatWasDone).below)
  line({ part: 'every_question' }, a.everyQuestion && workRuleOf(a.everyQuestion).below, b.everyQuestion && workRuleOf(b.everyQuestion).below)
  const [counted, counts] = [a.messagesToOne && messagesRuleOf(a.messagesToOne), b.messagesToOne && messagesRuleOf(b.messagesToOne)]
  line({ part: 'messages' }, counted && String(counted.most), counts && String(counts.most))
  line({ part: 'messages_over' }, counted?.over, counts?.over)
  list('messages_except', counted?.except, counts?.except)
  const [stood, stands] = [a.belowEmails && belowEmailsOf(a.belowEmails), b.belowEmails && belowEmailsOf(b.belowEmails)]
  for (const what of new Set([...Object.keys(stood?.text ?? {}), ...Object.keys(stands?.text ?? {})])) line({ part: 'below_emails', what }, stood?.text[what], stands?.text[what])
  list('below_emails_except', stood?.except, stands?.except)
  changesOfFit(a, b, line, changes)
  changesOfSeverity(a.severity, b.severity, line)
  changesOfJudged(a.judged, b.judged, line, changes)
  changesOfClasses(a.classes, b.classes, line)

  const ids = [...new Set([...Object.keys(before.checks ?? {}), ...Object.keys(after.checks ?? {})])]
  for (const what of ids) {
    const [old, now] = [before.checks?.[what], after.checks?.[what]]
    const [was, is] = [old && (old.away ?? 'stop'), now && (now.away ?? 'stop')]
    const places = (check: typeof old) => inOrder(CONTENT_PLACES, check?.places ?? USUAL_CHECK_PLACES)
    const fields = old && now ? [same(places(old), places(now)) || 'places', old.found === now.found || 'found'].filter((one) => one !== true) : []
    if (was !== is || fields.length > 0) changes.push({ part: 'check', what, before: was ?? null, after: is ?? null, ...(fields.length > 0 && { fields }) })
  }
  for (const [part, old, now] of [['model', before.models?.names, after.models?.names], ['label', before.models?.labels, after.models?.labels], ['maker_not', before.models?.notFrom, after.models?.notFrom], ['place_not', before.models?.notIn, after.models?.notIn]] as ReadonlyArray<[RulesPart, readonly string[] | undefined, readonly string[] | undefined]>) {
    for (const what of new Set([...(old ?? []), ...(now ?? [])])) line({ part, what }, old?.includes(what) ? 'yes' : null, now?.includes(what) ? 'yes' : null)
  }
  // no word: each area decides. An empty list is a word of its own: nowhere outside
  for (const [whole, one, stays, goes] of [['memory', 'memory_service', before.memory?.services, after.memory?.services], ['outside_places', 'outside_place', before.outside?.places, after.outside?.places], ['clouds', 'cloud_service', before.clouds?.services, after.clouds?.services]] as const) {
    line({ part: whole }, whereOf(stays), whereOf(goes))
    for (const what of new Set([...(stays ?? []), ...(goes ?? [])])) line({ part: one, what }, stays?.includes(what) ? 'yes' : null, goes?.includes(what) ? 'yes' : null)
  }
  return changes
}
type Line = (change: Omit<RulesChange, 'before' | 'after'>, old: string | null | undefined, now: string | null | undefined) => void
/** The topics that an agent speaks about, and texts without sense (GRD-5). */
function changesOfFit(before: Content, after: Content, line: Line, changes: RulesChange[]): void {
  const [old, now] = [before, after].map(({ onlyTopics }) => onlyTopics && onlyTopicsOf(onlyTopics as WrittenOnlyTopics))
  line({ part: 'only_topics' }, old?.then, now?.then)
  for (const [what, was, is] of pairs([...(old?.topics ?? [])], [...(now?.topics ?? [])])) {
    const fields = was && is ? [was.about === is.about || 'about', same(was.examples, is.examples) || 'examples'].filter((one) => one !== true) : []
    if (!was || !is || fields.length > 0) changes.push({ part: 'only_topic', what, before: was ? 'yes' : null, after: is ? 'yes' : null, ...(fields.length > 0 && { fields }) })
  }
  line({ part: 'only_topics_sure' }, old?.sure, now?.sure)
  line({ part: 'only_topics_several' }, old?.several, now?.several)
  line({ part: 'only_topics_away' }, old?.away, now?.away)
  if (!same(old?.says ?? {}, now?.says ?? {})) changes.push({ part: 'only_topics_says', before: null, after: null })
  const [knew, knows] = [before, after].map(({ sense }) => sense && senseRuleOf(sense as Parameters<typeof senseRuleOf>[0]))
  line({ part: 'sense' }, knew?.then, knows?.then)
  if (Number(knew?.least) !== Number(knows?.least)) line({ part: 'sense_least' }, knew?.least, knows?.least)
  if (!same(knew?.says ?? {}, knows?.says ?? {})) changes.push({ part: 'sense_says', before: null, after: null })
}

/** What follows from a severity, who is asked, and which severity a ready kind has (GRD-4). */
function changesOfSeverity(before: Content['severity'], after: Content['severity'], line: Line): void {
  for (const what of SEVERITIES) line({ part: 'severity_then', what }, before?.then?.[what], after?.then?.[what])
  line({ part: 'severity_asks' }, before?.asks, after?.asks)
  for (const what of new Set([...Object.keys(before?.of ?? {}), ...Object.keys(after?.of ?? {})] as Array<keyof NonNullable<NonNullable<Content['severity']>['of']>>)) line({ part: 'severity_of', what }, before?.of?.[what], after?.of?.[what])
}
/** Which models read a class such as PROTECTED, where it goes, and who sees it (GRD-3). */
function changesOfClasses(before: Content['classes'], after: Content['classes'], line: Line): void {
  line({ part: 'class_unmarked' }, before?.unmarked, after?.unmarked)
  for (const from of INFORMATION_CLASSES) {
    const [was, is] = [before, after].map((rules) => rules?.rules.find((rule) => rule.from === from))
    const names = (part: RulesPart, old: readonly string[] = [], now: readonly string[] = []): void => {
      for (const what of new Set([...old, ...now])) line({ part, what: `${from}/${what}` }, old.includes(what) ? 'yes' : null, now.includes(what) ? 'yes' : null)
    }
    names('class_connection', was?.models?.connections, is?.models?.connections)
    names('class_label', was?.models?.labels, is?.models?.labels)
    // an empty list is a word of its own: it goes to no system
    line({ part: 'class_nowhere', what: from }, was?.systems?.length === 0 ? 'yes' : null, is?.systems?.length === 0 ? 'yes' : null)
    names('class_system', was?.systems, is?.systems)
    names('class_role', was?.roles, is?.roles)
  }
}
/** What a model judges (GRD-4). */
function changesOfJudged(before: Content['judged'], after: Content['judged'], line: Line, changes: RulesChange[]): void {
  const [old, now] = [before, after].map((written) => written && judgedRulesOf(written))
  for (const set of QUESTION_SETS) {
    const [was, is] = [old, now].map((rules) => rules?.questions.filter(({ sets }) => sets.includes(set)).map(({ id }) => id) ?? [])
    for (const what of new Set([...was!, ...is!])) line({ part: 'judged_question', what: `${set}/${what}` }, was!.includes(what) ? 'yes' : null, is!.includes(what) ? 'yes' : null)
  }
  for (const [what, was, is] of pairs([...(old?.own ?? [])], [...(now?.own ?? [])])) {
    const fields = was && is ? [was.rule === is.rule || 'rule', same(was.against, is.against) || 'against', same(was.fine, is.fine) || 'fine', same(was.places, is.places) || 'places'].filter((one) => one !== true) : []
    if (was?.severity !== is?.severity || fields.length > 0) changes.push({ part: 'judged_own', what, before: was?.severity ?? null, after: is?.severity ?? null, ...(fields.length > 0 && { fields }) })
  }
  // where all of them are asked, when somebody has said it. Without that each question says it itself, and its line above tells that it is asked
  const placesOf = (written: Content['judged']) => (place: ContentPlace) => (written?.places ? (written.places.includes(place) ? 'yes' : null) : written && USUAL_JUDGED_PLACES.includes(place) ? 'usual' : null)
  if (before?.places || after?.places) for (const place of CONTENT_PLACES) line({ part: 'judged_places', place }, placesOf(before)(place), placesOf(after)(place))
  line({ part: 'judged_model' }, old && (old.model ?? 'judge'), now && (now.model ?? 'judge'))
  line({ part: 'judged_away' }, old?.away, now?.away)
  line({ part: 'judged_usd' }, old?.most.usd, now?.most.usd)
  line({ part: 'judged_seconds' }, old && String(old.most.seconds), now && String(now.most.seconds))
}

const whereOf = (names: readonly string[] | undefined): string | null => (names === undefined ? null : names.length === 0 ? 'nowhere' : 'some')

type Harm = NonNullable<Content['harm']>
function changesOfHarm(before: Content['harm'], after: Content['harm'], line: (change: Omit<RulesChange, 'before' | 'after'>, old: string | null | undefined, now: string | null | undefined) => void, changes: RulesChange[]): void {
  const said = (harm: Content['harm'], place: ContentPlace, what: ContentHarm): Record<HarmLevel, HarmRule> | null => {
    const rule = harm?.places?.[place]?.[what]
    return rule === undefined ? null : harmLevels(rule)
  }
  // nobody looks (null), and the careful values with nothing else said ({}), are a word of their own
  line({ part: 'harm' }, wordOf(before), wordOf(after))
  for (const what of CONTENT_HARMS) {
    for (const place of CONTENT_PLACES) {
      const [old, now] = [said(before, place, what), said(after, place, what)]
      if (HARM_LEVELS.every((level) => old?.[level] === now?.[level])) continue
      const one = [old, now].every((levels) => levels === null || HARM_LEVELS.every((level) => levels[level] === levels.low))
      if (one) line({ part: 'harm', what, place }, old?.low, now?.low)
      else for (const level of HARM_LEVELS) line({ part: 'harm', what, place, level }, old?.[level], now?.[level])
    }
  }
  line({ part: 'harm_away' }, before?.away, after?.away)
  if (!same(before?.says ?? {}, after?.says ?? {})) changes.push({ part: 'harm_says', before: null, after: null })
  const tell = came(before?.tell, after?.tell)
  if (tell.added + tell.removed > 0) changes.push({ part: 'harm_tell', before: null, after: null, ...tell })
}
const wordOf = (harm: Harm | null | undefined): string | null => (harm === undefined ? null : harm === null ? 'off' : 'on')

/** The rules for somebody who may read them and not change them: a secret list keeps its name and says how long it is. */
export type ShownRules = Omit<OrganizationRules, 'content'> & { content?: Omit<Content, 'own'> & { own?: ShownOwnRule[] } }
export type ShownOwnRule = Partial<Omit<NonNullable<Content['own']>[number], 'name'>> & { name: string; /** Left out: the words stand here. */ hidden?: { words: number; pattern: boolean } }

export function withoutSecrets(rules: OrganizationRules): ShownRules {
  const own = rules.content?.own
  if (!own?.some(({ secret }) => secret)) return rules
  return {
    ...rules,
    content: {
      ...rules.content,
      own: own.map((rule) => {
        if (!rule.secret) return rule
        const { words, pattern, ...shown } = rule
        return { ...shown, hidden: { words: words?.length ?? 0, pattern: pattern !== undefined } }
      }),
    },
  }
}
