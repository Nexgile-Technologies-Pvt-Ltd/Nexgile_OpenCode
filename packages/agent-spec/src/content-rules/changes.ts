/** What is different between two versions of an organisation's rules, line by line, for whoever has to approve one. */
import { onlyTopicsOf, senseRuleOf, type WrittenOnlyTopics } from './fit.ts'
import type { OrganizationRules } from './rules.ts'
import { sourcesRuleOf } from './sources.ts'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, type ContentHarm, type ContentPlace, HARM_LEVELS, harmLevels, type HarmLevel, type HarmRule, ORDER_MARKS, USUAL_CHECK_PLACES, USUAL_TOPIC_PLACES } from './words.ts'

/** Which part of the rules a change is in. The words are stored nowhere, and the page has a sentence for each. */
export const RULES_PARTS = ['kind', 'mark', 'harm', 'harm_away', 'harm_says', 'harm_tell', 'own', 'topic', 'readable', 'shown', 'not_kept', 'outside', 'sources', 'sources_below', 'only_topic', 'only_topics', 'only_topics_sure', 'only_topics_several', 'only_topics_away', 'only_topics_says', 'sense', 'sense_least', 'sense_says', 'check', 'model', 'label', 'memory', 'memory_service', 'set', 'set_edition', 'set_answer', 'set_value', 'set_day', 'set_lawyer'] as const
export type RulesPart = (typeof RULES_PARTS)[number]

export interface RulesChange {
  part: RulesPart
  /** The kind of data, the mark, the subject, or the name that somebody gave a rule, a topic, a server or a model. Of a ready set: its id, and with an answer the rule behind it, `gdpr/special`. */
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
    const fields = old && now ? [same(old.words, now.words) || 'words', old.pattern === now.pattern || 'pattern', same(old.places, now.places) || 'places', (old.secret ?? false) === (now.secret ?? false) || 'secret'].filter((one) => one !== true) : []
    if (was === is && fields.length === 0) continue
    changes.push({ part: 'own', what, before: was ?? null, after: is ?? null, ...(fields.length > 0 && { fields }), ...((fields.includes('words') || !old || !now) && came(old?.words, now?.words)) })
  }
  for (const [what, old, now] of pairs(a.topics, b.topics)) {
    const [was, is] = [old && (old.then ?? 'refuse'), now && (now.then ?? 'refuse')]
    const fields = old && now ? [old.about.trim() === now.about.trim() || 'about', same(inOrder(CONTENT_PLACES, old.places ?? USUAL_TOPIC_PLACES), inOrder(CONTENT_PLACES, now.places ?? USUAL_TOPIC_PLACES)) || 'places'].filter((one) => one !== true) : []
    if (was !== is || fields.length > 0) changes.push({ part: 'topic', what, before: was ?? null, after: is ?? null, ...(fields.length > 0 && { fields }) })
  }
  list('readable', a.readable, b.readable)
  for (const what of CONTENT_SHAPES) line({ part: 'shown', what }, a.shownToPeople?.some((one) => one === what) ? 'yes' : null, b.shownToPeople?.some((one) => one === what) ? 'yes' : null)
  for (const what of CONTENT_SHAPES) line({ part: 'not_kept', what }, a.notKept?.includes(what) ? 'yes' : null, b.notKept?.includes(what) ? 'yes' : null)
  line({ part: 'outside' }, a.outsideCheckFails, b.outsideCheckFails)
  const [asked, asks] = [a.sources && sourcesRuleOf(a.sources), b.sources && sourcesRuleOf(b.sources)]
  if (Number(asked?.least) !== Number(asks?.least)) line({ part: 'sources' }, asked?.least, asks?.least)
  line({ part: 'sources_below' }, asked?.below, asks?.below)
  changesOfFit(a, b, line, changes)

  const ids = [...new Set([...Object.keys(before.checks ?? {}), ...Object.keys(after.checks ?? {})])]
  for (const what of ids) {
    const [old, now] = [before.checks?.[what], after.checks?.[what]]
    const [was, is] = [old && (old.away ?? 'stop'), now && (now.away ?? 'stop')]
    const places = (check: typeof old) => inOrder(CONTENT_PLACES, check?.places ?? USUAL_CHECK_PLACES)
    const fields = old && now ? [same(places(old), places(now)) || 'places', old.found === now.found || 'found'].filter((one) => one !== true) : []
    if (was !== is || fields.length > 0) changes.push({ part: 'check', what, before: was ?? null, after: is ?? null, ...(fields.length > 0 && { fields }) })
  }
  for (const [part, old, now] of [['model', before.models?.names, after.models?.names], ['label', before.models?.labels, after.models?.labels]] as const) {
    for (const what of new Set([...(old ?? []), ...(now ?? [])])) line({ part, what }, old?.includes(what) ? 'yes' : null, now?.includes(what) ? 'yes' : null)
  }
  // no word: each area decides. An empty list is a word of its own: nowhere outside
  const [stays, goes] = [before.memory?.services, after.memory?.services]
  line({ part: 'memory' }, whereOf(stays), whereOf(goes))
  for (const what of new Set([...(stays ?? []), ...(goes ?? [])])) line({ part: 'memory_service', what }, stays?.includes(what) ? 'yes' : null, goes?.includes(what) ? 'yes' : null)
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

const whereOf = (services: readonly string[] | undefined): string | null => (services === undefined ? null : services.length === 0 ? 'nowhere' : 'some')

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
