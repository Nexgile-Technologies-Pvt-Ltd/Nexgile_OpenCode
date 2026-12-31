/**
 * What the map and the list of connections show (LNK-2), without React: which things and groups there are, the words of each, what is
 * not proved, and where each opens. Map and list are made from the same `shownConnections`, so they hold the same things.
 */
import { parseStableCriterionId, parseStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import { OPEN_POINT_KEY_PATTERN, type ConnectionEdge, type ConnectionGroup, type ConnectionKind, type ConnectionMeaning, type ConnectionNode, type ConnectionPart, type Connections, type FeedbackStatus, type OpenConnectionNode, type ThemeStatus, type WorkItemStatus } from '@nexgile/platform-client'
import { formatDate, formatNumber, lowerCase } from '../../format'
import { nameAndTell, tellTwins } from '../by-name'
import { STATUS_KEYS as FEEDBACK_STATUS_KEYS, THEME_STATUS_KEYS } from '../feedback/model'
import { statusLabel } from '../items/statuses'
import { feedbackItemPath, knowledgeFilePath, openPointPath, ownDocPath, placeHref, specPartPath, specPath, testCasePath, themePath, workItemPath } from '../paths'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { SOURCE_KIND_KEYS } from '../sources/model'
import { KIND_ORDER, type MapThing, type MapTie } from './map-layout'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Of one kind so many stand by themselves; more are one box that unfolds in place. */
export const GROUP_FROM = 7

export const KIND_KEYS: Readonly<Record<ConnectionKind, string>> = {
  knowledge: 'specs.connections.kind.knowledge',
  source: 'specs.connections.kind.source',
  theme: 'specs.connections.kind.theme',
  feedback: 'specs.connections.kind.feedback',
  feature: 'specs.connections.kind.feature',
  spec: 'specs.connections.kind.spec',
  page: 'specs.connections.kind.page',
  requirement: 'specs.connections.kind.requirement',
  criterion: 'specs.connections.kind.criterion',
  design: 'specs.connections.kind.design',
  work_item: 'specs.connections.kind.workItem',
  pull_request: 'specs.connections.kind.pullRequest',
  code: 'specs.connections.kind.code',
  test: 'specs.connections.kind.test',
}
/** The kind as the heading of a group: "Tests". */
export const KINDS_KEYS: Readonly<Record<ConnectionKind, string>> = {
  knowledge: 'specs.connections.kinds.knowledge',
  source: 'specs.connections.kinds.source',
  theme: 'specs.connections.kinds.theme',
  feedback: 'specs.connections.kinds.feedback',
  feature: 'specs.connections.kinds.feature',
  spec: 'specs.connections.kinds.spec',
  page: 'specs.connections.kinds.page',
  requirement: 'specs.connections.kinds.requirement',
  criterion: 'specs.connections.kinds.criterion',
  design: 'specs.connections.kinds.design',
  work_item: 'specs.connections.kinds.workItem',
  pull_request: 'specs.connections.kinds.pullRequest',
  code: 'specs.connections.kinds.code',
  test: 'specs.connections.kinds.test',
}

/** Read from the thing at the start of the link, and from the one at its end: "Proved by" and "Proves". */
export const MEANING_KEYS: Readonly<Record<ConnectionMeaning, { out: string; in: string }>> = {
  decided_in: { out: 'specs.connections.meaning.decidedIn', in: 'specs.connections.meaning.decides' },
  asked_by: { out: 'specs.connections.meaning.askedBy', in: 'specs.connections.meaning.asksFor' },
  designed_in: { out: 'specs.connections.meaning.designedIn', in: 'specs.connections.meaning.designs' },
  built_by: { out: 'specs.connections.meaning.builtBy', in: 'specs.connections.meaning.builds' },
  proved_by: { out: 'specs.connections.meaning.provedBy', in: 'specs.connections.meaning.proves' },
  changed_by: { out: 'specs.connections.meaning.changedBy', in: 'specs.connections.meaning.changes' },
  contradicts: { out: 'specs.connections.meaning.contradicts', in: 'specs.connections.meaning.contradicts' },
  refers_to: { out: 'specs.connections.meaning.refersTo', in: 'specs.connections.meaning.namedIn' },
}

export const PART_KEYS: Readonly<Record<ConnectionPart, string>> = {
  documents: 'specs.connections.part.documents',
  sources: 'specs.connections.part.sources',
  feedback: 'specs.connections.part.feedback',
  work: 'specs.connections.part.work',
  tests: 'specs.connections.part.tests',
  code: 'specs.connections.part.code',
}

/** What a state says that the fact of a thing does not. Where there is none here, the state is not worth a word. */
const STATE_KEYS: Readonly<Record<string, string>> = {
  failed: 'specs.connections.state.failed',
  proved: 'specs.connections.state.proved',
  was_proved: 'specs.connections.state.wasProved',
  not_run: 'specs.connections.state.notRun',
  no_test: 'specs.connections.state.noTest',
  draft: 'specs.connections.state.draft',
  approved: 'specs.connections.state.approved',
  empty: 'specs.connections.state.empty',
  retired: 'specs.connections.state.retired',
  finished: 'specs.connections.state.finished',
  ok: 'specs.connections.state.codeFound',
  unchecked: 'specs.connections.state.codeUnchecked',
  earlier: 'specs.connections.state.codeEarlier',
  changed: 'specs.connections.state.codeChanged',
  gone: 'specs.connections.state.codeGone',
  deleted: 'specs.connections.state.deleted',
  removed: 'specs.connections.state.removed',
  not_in_project: 'specs.connections.state.notInProject',
  withdrawn: 'specs.connections.state.withdrawn',
}
const PULL_REQUEST_KEYS: Readonly<Record<string, string>> = {
  open: 'specs.workItems.pr.open',
  draft: 'specs.workItems.pr.draft',
  merged: 'specs.workItems.pr.merged',
  closed: 'specs.workItems.pr.closed',
}
/** A state that says more than the fact beside it: what is wrong with the thing. */
const COMES_FIRST = new Set(['was_proved', 'earlier', 'changed', 'gone', 'deleted', 'removed', 'not_in_project', 'withdrawn', 'retired', 'empty'])

const PLACES: ReadonlySet<ConnectionKind> = new Set(['requirement', 'criterion'])
/** What something rested on, and that is not as it was. */
const DOUBTFUL = new Set(['earlier', 'changed', 'gone', 'withdrawn', 'deleted', 'removed', 'not_in_project'])
const isDoubt = (kind: ConnectionKind, state: string): boolean => (PLACES.has(kind) || kind === 'test' ? state !== 'proved' : (kind === 'code' || kind === 'knowledge') && DOUBTFUL.has(state))
/**
 * Whether nothing proves it today: no test, one that never ran or failed, or one that ran on what it said before; code that was
 * named for what it said before; code or a file that it rests on and that is not as it was.
 */
export const isUnproved = (node: Pick<OpenConnectionNode, 'kind' | 'state'>): boolean => node.state !== null && isDoubt(node.kind, node.state)

// ── the words ───────────────────────────────────────────────────────────────

export interface WordsAt {
  t: Translate
  locale: string
  /** The time by the platform's clock. */
  now: number
}

const dayOf = (time: number) => new Date(time).toDateString()
const DAY_MS = 86_400_000

/** "today", "yesterday" or "on 12 Dec 2026". */
export function dayWords(at: string, { t, locale, now }: WordsAt): string {
  const time = Date.parse(at)
  if (dayOf(time) === dayOf(now)) return t('specs.connections.day.today')
  if (dayOf(time) === dayOf(now - DAY_MS)) return t('specs.connections.day.yesterday')
  return t('specs.connections.day.on', { date: formatDate(time, { locale }) })
}

export const RESULT_KEYS = { pass: 'specs.connections.fact.passed', fail: 'specs.connections.fact.failed', blocked: 'specs.connections.fact.blocked' } as const

function stateWords(node: OpenConnectionNode, { t, locale }: WordsAt): string | null {
  const { kind, state } = node
  if (state === null) return null
  const small = (words: string) => lowerCase(words, locale)
  if (kind === 'work_item') return small(statusLabel(t, { status: state as WorkItemStatus }))
  if (kind === 'theme') return state in THEME_STATUS_KEYS ? small(t(THEME_STATUS_KEYS[state as ThemeStatus])) : null
  if (kind === 'feedback') return state in FEEDBACK_STATUS_KEYS ? small(t(FEEDBACK_STATUS_KEYS[state as FeedbackStatus])) : null
  if (kind === 'pull_request') return PULL_REQUEST_KEYS[state] ? small(t(PULL_REQUEST_KEYS[state])) : null
  return STATE_KEYS[state] ? t(STATE_KEYS[state]) : null
}

/** The one thing a box says besides its title, in small words; null when there is nothing to say. */
export function factWords(node: OpenConnectionNode, at: WordsAt): string | null {
  const { t, locale } = at
  const { fact, state } = node
  if (state !== null && COMES_FIRST.has(state)) return stateWords(node, at)
  switch (fact?.code) {
    case 'result':
      return t(RESULT_KEYS[fact.result], { day: dayWords(fact.at, at) })
    case 'tests':
      if (fact.total === 0) return fact.drafts === undefined ? stateWords(node, at) : t('specs.connections.fact.drafts', { count: fact.drafts, number: formatNumber(fact.drafts, { locale }) })
      // that one failed is said, not only how many passed
      return state === 'failed' ? stateWords(node, at) : t('specs.connections.fact.tests', { done: formatNumber(fact.done, { locale }), count: fact.total })
    case 'items':
      return t('specs.connections.fact.items', { done: formatNumber(fact.done, { locale }), count: fact.total })
    case 'people':
      return t('specs.connections.fact.people', { count: fact.count })
    case 'places':
      return t('specs.connections.fact.places', { count: fact.count })
    case 'heading':
      return fact.text
    case 'fits':
      return t('specs.connections.fact.fits', { fit: fact.fit })
    case 'minute':
      return t('specs.connections.fact.minute', { time: clockOf(fact.second) })
    case 'lines':
      return fact.to === null || fact.to === fact.from ? t('specs.connections.fact.line', { from: formatNumber(fact.from, { locale }) }) : t('specs.connections.fact.lines', { from: formatNumber(fact.from, { locale }), to: formatNumber(fact.to, { locale }) })
    case 'said':
      return fact.name === null ? dayWords(fact.at, at) : t('specs.connections.fact.said', { name: fact.name, day: dayWords(fact.at, at) })
    case 'status':
      return fact.name
    case 'from_past':
      return t('specs.pastWork.mark')
    default:
      return stateWords(node, at)
  }
}

/** A phase and an open point are no things of the map: a text names one by the address of its page, and the platform says its name. */
const OWN_PAGES: readonly [address: RegExp, kind: string][] = [
  [/\/specs\/[^/]+\/items\/roadmap#phase-[\da-f-]{36}$/, 'specs.connections.kind.phase'],
  [/\/specs\/[^/]+\/open-points\/OP-\d+$/, 'specs.sources.kind.openPoint'],
]
function ownPageKind({ source, title, place }: Pick<OpenConnectionNode, 'source' | 'title' | 'place'>): string | null {
  if (source !== 'web' || !place.url || title === place.url) return null
  return OWN_PAGES.find(([address]) => address.test(place.url!))?.[1] ?? null
}

export const kindWords = (node: Pick<OpenConnectionNode, 'kind' | 'source' | 'title' | 'place'>, t: Translate): string =>
  t(node.kind === 'source' && node.source ? (ownPageKind(node) ?? SOURCE_KIND_KEYS[node.source]) : KIND_KEYS[node.kind])

/** "Test, passed today": the first line of a box. */
export function lineWords(node: OpenConnectionNode, at: WordsAt): string {
  const [kind, fact] = [kindWords(node, at.t), factWords(node, at)]
  return fact === null ? kind : at.t('specs.connections.box', { kind, fact })
}

/** The whole number of a place, as it is written in the text: `1.2`, `AC-SAV-001.3`, and a heading by its words. */
export const wholeKey = (anchor: string): string => anchor.replace(/~\d+$/, '')
/** In few letters, for a box and a button: `001.3` of `AC-SAV-001.3`. What stands before it is the same for the whole page as a rule. */
export function placeKey(anchor: string): string {
  const id = wholeKey(anchor)
  return parseStableCriterionId(id) || parseStableRequirementId(id) ? id.slice(id.lastIndexOf('-') + 1) : id
}

/**
 * The name of a thing in one line: `SHOP-2 Merge baskets`, `Saved basket 1.3`, the spec of its design. The words of a requirement are its
 * `wholeTitle`: beside each other the numbers tell them apart.
 */
export function titleOf(node: OpenConnectionNode): string {
  const { kind, key, title, place } = node
  const told = (name: string) => nameAndTell(name, tellOf(node))
  if ((kind === 'requirement' || kind === 'criterion') && key !== null && place.page) return key.startsWith('#') ? told(title || key) : `${told(place.page)} ${placeKey(key)}`
  if (kind === 'design' && place.spec && place.page) return told(place.page)
  return told(key !== null ? `${key} ${title}`.trim() : title)
}

/** A thing of which another one of its kind has the name too: `tell` is what tells the two apart. */
type ToldNode = OpenConnectionNode & { tell?: string }
export const tellOf = (node: OpenConnectionNode): string | undefined => (node as ToldNode).tell

/** The same answer, where two pages, two specs or two designs of one name, and the places in them, go by the short name: "Basket (basket-2)". */
export function twinsTold(answer: Connections): Connections {
  const pages = answer.nodes.filter((node): node is OpenConnectionNode => isOpenNode(node) && (node.place.name ?? node.place.spec) !== undefined)
  const tells = tellTwins(pages, (node) => `${node.kind} ${titleOf(node)}`, [(node) => node.place.name ?? node.place.spec!], (node) => node.ref)
  return tells.size === 0 ? answer : { ...answer, nodes: answer.nodes.map((node): ConnectionNode => (tells.has(node as OpenConnectionNode) ? ({ ...node, tell: tells.get(node as OpenConnectionNode)! } as ToldNode) : node)) }
}

/** All that is known of its name: for a tooltip, a screen reader, the list and the page of the box. */
export function wholeTitle(node: OpenConnectionNode): string {
  const short = titleOf(node)
  const { kind, key, title, place } = node
  if ((kind === 'requirement' || kind === 'criterion') && key !== null && place.page && !key.startsWith('#')) return `${nameAndTell(place.page, tellOf(node))} ${wholeKey(key)} ${title}`.trim()
  // two files of the same name lie in two folders
  return kind === 'code' && place.path !== undefined && place.path !== short ? `${short} (${place.path})` : short
}

/** The number of a place in few letters, `001.3`; null for everything else. In a narrow box the name of its page is cut, and never the number. */
export const placeNumberOf = ({ kind, key, place }: OpenConnectionNode): string | null =>
  (kind === 'requirement' || kind === 'criterion') && key !== null && place.page && !key.startsWith('#') ? placeKey(key) : null

/** What a screen reader says of a box: the words that it shows, and behind them those of the requirement. */
export const spokenTitle = (node: OpenConnectionNode): string => (placeNumberOf(node) === null ? wholeTitle(node) : `${titleOf(node)} ${node.title}`.trim())

/** What the heading of the sheet names: the page for a place of it. */
export const pageTitle = (node: OpenConnectionNode): string => ((node.kind === 'requirement' || node.kind === 'criterion') && node.place.page ? nameAndTell(node.place.page, tellOf(node)) : titleOf(node))

// ── what is shown ───────────────────────────────────────────────────────────

/** One group of the list, one kind of the map. */
export interface ShownGroup {
  kind: ConnectionKind
  /** All that may be opened, also what the answer has not listed yet. */
  count: number
  /** What the map and the list show of it now. */
  nodes: OpenConnectionNode[]
  /** Null: too few to fold. */
  isOpen: boolean | null
  /** The worst state in it, and how many have it. */
  worst: { state: string; count: number } | null
  isUnproved: boolean
}
export interface ShownConnections {
  start: OpenConnectionNode
  groups: ShownGroup[]
  /** The things the person cannot open. */
  hidden: number
  /** Everything connected, hidden things too. */
  count: number
  /** What is missing in the line of a requirement (LNK-3); not among the things that are counted. */
  gaps: readonly Gap[]
  things: MapThing[]
  ties: (MapTie & { isUnproved: boolean })[]
}

/** What a requirement has not: nobody said where it comes from, nothing was made for it, nothing tests it. */
export const GAPS = ['source', 'work_item', 'test'] as const
export type Gap = (typeof GAPS)[number]
export const gapId = (gap: Gap): string => `gap:${gap}`
export const GAP_KEYS: Readonly<Record<Gap, { missing: string; make: string }>> = {
  source: { missing: 'specs.connections.gap.source', make: 'specs.connections.gap.sourceMake' },
  work_item: { missing: 'specs.connections.gap.workItem', make: 'specs.connections.gap.workItemMake' },
  test: { missing: 'specs.connections.gap.test', make: 'specs.connections.gap.testMake' },
}
/** What fills a gap, and which part of an answer would say so: one that could not be read, or is not for this person, says nothing. */
const FILLED_BY: Readonly<Record<Gap, { meanings: readonly ConnectionMeaning[]; parts: readonly ConnectionPart[] }>> = {
  // a theme that asks for the whole page does not say who decided this line of it
  source: { meanings: ['decided_in'], parts: ['sources'] },
  work_item: { meanings: ['built_by'], parts: ['work', 'code', 'sources'] },
  test: { meanings: ['proved_by'], parts: ['tests'] },
}

/** What is missing around the one requirement that the answer is about; nothing for a page, and for a heading. */
export function gapsOf(answer: Connections): Gap[] {
  const start = answer.nodes.find((n) => n.ref === answer.of)
  if (!start || 'hidden' in start || !PLACES.has(start.kind) || start.place.anchor?.startsWith('#')) return []
  const unread = new Set<ConnectionPart>([...answer.missing, ...answer.closed])
  // work on its design is work on it
  const designs = answer.edges.flatMap((e) => (e.from === start.ref && e.meaning === 'designed_in' ? [e.to] : []))
  return GAPS.filter((gap) => {
    const { meanings, parts } = FILLED_BY[gap]
    const from = new Set([start.ref, ...(gap === 'work_item' ? designs : [])])
    // the work is for the criteria of a spec; a rule of a feature is what is there already
    if (gap === 'work_item' && start.place.spec === undefined) return false
    return !parts.some((part) => unread.has(part)) && !answer.edges.some((e) => from.has(e.from) && meanings.includes(e.meaning))
  })
}

export const groupId = (kind: ConnectionKind): string => `group:${kind}`
const isOpenNode = (node: ConnectionNode): node is OpenConnectionNode => !('hidden' in node)

/** What is worth a word on a folded group, the worst first. */
const WORST = ['failed', 'no_test', 'not_run', 'was_proved', 'gone', 'changed', 'earlier'] as const
const worstOf = (group: ConnectionGroup | undefined): ShownGroup['worst'] => {
  const state = WORST.find((s) => (group?.states[s] ?? 0) > 0)
  return state ? { state, count: group!.states[state]! } : null
}

/** The pages of a kind that were read after the answer, put behind what the answer has of it. */
export function withMore(answer: Connections, pages: readonly Connections[]): Connections {
  if (pages.length === 0) return answer
  const nodes = new Map([...answer.nodes, ...pages.flatMap((p) => p.nodes)].map((n) => [n.ref, n]))
  const edges = new Map([...answer.edges, ...pages.flatMap((p) => p.edges)].map((e) => [`${e.from}\n${e.to}\n${e.meaning}`, e]))
  return { ...answer, nodes: [...nodes.values()], edges: [...edges.values()] }
}

/** What the map and the list show of an answer; `opened` are the kinds that the person unfolded. */
export function shownConnections(answer: Connections, opened: readonly ConnectionKind[]): ShownConnections {
  const start = answer.nodes.find((n): n is OpenConnectionNode => n.ref === answer.of && isOpenNode(n))
  if (!start) throw new Error('connections: an answer without the thing asked about')
  const others = answer.nodes.filter((n) => n !== start)
  const groups = KIND_ORDER.flatMap((kind): ShownGroup[] => {
    const mine = others.filter((n) => n.kind === kind)
    const nodes = mine.filter(isOpenNode)
    const said = answer.groups.find((g) => g.kind === kind)
    const count = Math.max(nodes.length, (said?.count ?? 0) - (mine.length - nodes.length))
    if (count === 0) return []
    const isOpen = count < GROUP_FROM ? null : opened.includes(kind)
    return [{ kind, count, nodes: isOpen === false ? [] : nodes, isOpen, worst: worstOf(said), isUnproved: Object.keys(said?.states ?? {}).some((state) => isDoubt(kind, state)) }]
  })
  const hidden = others.filter((n) => !isOpenNode(n)).length

  const gaps = gapsOf(answer)
  const things: MapThing[] = [{ id: start.ref, kind: start.kind }, ...gaps.map((gap) => ({ id: gapId(gap), kind: gap }))]
  const idOf = new Map<string, string>([[start.ref, start.ref]])
  const unproved = new Set<string>(isUnproved(start) ? [start.ref] : [])
  for (const group of groups) {
    if (group.isOpen !== null) things.push({ id: groupId(group.kind), kind: group.kind })
    for (const node of group.nodes) {
      things.push({ id: node.ref, kind: node.kind })
      idOf.set(node.ref, node.ref)
      if (isUnproved(node)) unproved.add(node.ref)
    }
    if (group.isOpen !== false) continue
    for (const node of others) if (node.kind === group.kind && isOpenNode(node)) idOf.set(node.ref, groupId(group.kind))
    if (group.isUnproved) unproved.add(groupId(group.kind))
  }
  const ties = new Map<string, ShownConnections['ties'][number]>()
  const kindOf = new Map(things.map((thing) => [thing.id, thing.kind]))
  for (const edge of answer.edges) {
    const [from, to] = [idOf.get(edge.from), idOf.get(edge.to)]
    if (from === undefined || to === undefined || from === to) continue
    const key = [from, to].sort().join('\n')
    // what hangs on a test that proves nothing is not proved either
    const dashed = [from, to].some((id) => !PLACES.has(kindOf.get(id)!) && unproved.has(id))
    const known = ties.get(key)
    if (known) known.isUnproved ||= dashed
    else ties.set(key, { from, to, isUnproved: dashed })
  }
  const missing = gaps.map((gap) => ({ from: start.ref, to: gapId(gap), isUnproved: true }))
  return { start, groups, hidden, gaps, count: hidden + groups.reduce((sum, g) => sum + g.count, 0), things, ties: [...withoutShortcuts([...ties.values()], kindOf), ...missing] }
}

/**
 * The lines that are drawn: one that others say already is left out. A requirement, its design and the work on it are a chain, so the
 * requirement has no line to the work of its own. The page of a box still names every one of them.
 */
function withoutShortcuts<T extends MapTie>(ties: readonly T[], kindOf: ReadonlyMap<string, ConnectionKind>): T[] {
  const place = (id: string) => KIND_ORDER.indexOf(kindOf.get(id)!)
  const after = new Map<string, Set<string>>()
  const ends = ties.map((tie) => (place(tie.from) <= place(tie.to) ? [tie.from, tie.to] : [tie.to, tie.from]) as [string, string])
  for (const [a, c] of ends) after.set(a, (after.get(a) ?? new Set()).add(c))
  return ties.filter((_, i) => {
    const [a, c] = ends[i]!
    return ![...after.get(a)!].some((b) => b !== c && place(a) < place(b) && place(b) < place(c) && after.get(b)?.has(c))
  })
}

/** "Tests, 14 (2 failed)". */
export function groupWords({ kind, count, worst }: Pick<ShownGroup, 'kind' | 'count' | 'worst'>, { t, locale }: Pick<WordsAt, 't' | 'locale'>): string {
  const words = t('specs.connections.group', { kind: t(KINDS_KEYS[kind]), number: formatNumber(count, { locale }) })
  return worst ? t('specs.connections.groupWorst', { group: words, number: formatNumber(worst.count, { locale }), state: t(STATE_KEYS[worst.state]!) }) : words
}

/** How a thing hangs together with others, each once, in the order of the answer. */
export interface Relation {
  node: OpenConnectionNode
  words: string
  edge: ConnectionEdge
}
export function relationsOf(answer: Connections, ref: string): Relation[] {
  const byRef = new Map(answer.nodes.filter(isOpenNode).map((n) => [n.ref, n]))
  return answer.edges.flatMap((edge) => {
    const isOut = edge.from === ref
    if (!isOut && edge.to !== ref) return []
    const node = byRef.get(isOut ? edge.to : edge.from)
    return node ? [{ node, edge, words: MEANING_KEYS[edge.meaning][isOut ? 'out' : 'in'] }] : []
  })
}

// ── where a thing opens ─────────────────────────────────────────────────────

export const idOfRef = (ref: string): string => ref.slice(ref.indexOf(':') + 1)

/** Its page in the app (`isOutside`: in another system), or null when it has none. `passage` is the sentence of a knowledge file that is meant. */
export function hrefOfNode(node: OpenConnectionNode, at: { orgSlug: string; projectKey: string }, passage: string | null = null): { href: string; isOutside: boolean } | null {
  const { kind, key, place, ref, state } = node
  const inside = (href: string | null) => (href === null ? null : { href, isOutside: false })
  const page = () => (place.spec ? (specPartPath(at.orgSlug, at.projectKey, place.spec, { kind: place.documentKind ?? '', documentId: place.documentId ?? '' }) ?? specPath(at.orgSlug, at.projectKey, place.spec)) : place.name && place.documentKind ? ownDocPath(at.orgSlug, at.projectKey, { kind: place.documentKind, name: place.name }) : null)
  switch (kind) {
    case 'knowledge':
      // a file that was withdrawn is still there to be read, and says so on its page
      return state === 'here' || state === 'withdrawn' ? inside(knowledgeFilePath(at.orgSlug, at.projectKey, idOfRef(ref), { passage })) : null
    case 'theme':
      return key === null ? null : inside(themePath(at.orgSlug, at.projectKey, key))
    case 'feedback':
      return key === null ? null : inside(feedbackItemPath(at.orgSlug, at.projectKey, key))
    case 'spec':
      return place.spec ? inside(specPath(at.orgSlug, at.projectKey, place.spec)) : null
    case 'feature':
    case 'page':
    case 'design':
      return inside(page())
    case 'requirement':
    case 'criterion': {
      const href = page()
      return inside(href !== null && place.anchor ? placeHref(href, place.anchor) : href)
    }
    case 'work_item':
      return key === null ? null : inside(workItemPath(at.orgSlug, at.projectKey, key))
    case 'test':
      return key === null ? null : inside(testCasePath(at.orgSlug, at.projectKey, Number(key.replace(/^TC-/, ''))))
    case 'pull_request':
    case 'code':
      return place.url ? { href: place.url, isOutside: true } : null
    case 'source': {
      if (node.source === 'open_point' && key !== null) return OPEN_POINT_KEY_PATTERN.test(key) ? inside(openPointPath(at.orgSlug, at.projectKey, Number(key.slice(3)))) : null
      if (!place.url) return null
      const { pathname, hash } = new URL(place.url)
      return ownPageKind(node) !== null && pathname.startsWith(`/o/${at.orgSlug}/specs/${at.projectKey}/`) ? inside(pathname + hash) : { href: place.url, isOutside: true }
    }
  }
}
