/**
 * The rules and words of the Feedback screen that begins with the question "What should happen?" (FDB-2), with no React, so the
 * tests read them directly: which themes stand first, which answers a theme offers and which one the agent would take, the words
 * of what covers a theme, of how many people wrote, of where a message came from, and of a decision.
 *
 * Titles, sentences, names, pages and devices are text that people, applications or a model wrote: shown as text, never as markup.
 */
import {
  WORK_ITEM_STATUSES,
  type Automation,
  type AutomationFacts,
  type AutomationsPause,
  type Connections,
  type FeedbackSource,
  type Theme,
  type ThemeAnswerGiven,
  type ThemeCover,
  type ThemeDetail,
  type ThemeOften,
  type ThemeReport,
  type ThemeVerdict,
  type ThemeVerdictAnswerKind,
  type ThemeVerdictProblem,
  type WorkItemStatus,
} from '@nexgile/platform-client'
import { formatDate, formatDay, formatNumber } from '../../../format'
import { codeOf, reasonOf } from '../../../shell/errors'
import { nameAndTell } from '../../by-name'
import { tellOf } from '../../connections/connections-model'
import { partHash } from '../../contents/spec-tree'
import { STATUS_KEYS as ITEM_STATUS_KEYS } from '../../items/model'
import { trackerOfKey } from '../../trackers/words'
import { isDocumentKind, ownDocPath, releasePath, specPath, workItemPath } from '../../paths'
import { detailsOf, feedbackProblem, SOURCE_KEYS, type FeedbackProblem } from '../model'
import { limitWords } from '../../refusal-words'
import { dayOf } from './live-model'

type T = (key: string, values?: Record<string, unknown>) => string
export interface Words {
  key: string
  values?: Record<string, string | number>
}

// ── the list at the left ───────────────────────────────────────────────────

/** Themes of the first look at the list; the rest are one press away. */
export const THEMES_SHOWN = 6
/** Messages that nobody sorted yet, page by page. */
export const NEW_ITEMS_PAGE = 20
/** From this width of the page on, the list and the theme stand beside each other. */
export const BESIDE_FROM = 880

const WEEK_MS = 7 * 86_400_000

/**
 * The themes that may need a decision, those that most people wrote about this week first; an alarm from production that came
 * this week counts like one person here (BTN-4). An archived theme is no question any more, and one that is live only
 * becomes one when somebody writes again; it stays at the end for its first week, because the people who wrote are to be told
 * (FDB-3). "Not now" waits at the end until its day.
 */
export function growingThemes(themes: readonly Theme[], now: number): Theme[] {
  const isNews = (theme: Theme) => theme.liveSince !== null && now - Date.parse(theme.liveSince) < WEEK_MS
  const waits = (theme: Theme) => (theme.liveSince !== null ? 2 : theme.answered?.answer === 'not_now' ? 1 : 0)
  const grows = (theme: Theme) => theme.peopleThisWeek + (theme.alarms && now - Date.parse(theme.alarms.lastAt) < WEEK_MS ? 1 : 0)
  return themes
    .filter((theme) => theme.status !== 'archived' && (theme.status !== 'shipped' || isNews(theme) || grows(theme) > 0))
    .sort((a, b) => waits(a) - waits(b) || grows(b) - grows(a) || b.people - a.people || b.number - a.number)
}

/** "14 people, 6 this week"; without the week when nobody wrote in it, and with the alarms that came from production. */
export function peopleWords(theme: Pick<Theme, 'people' | 'peopleThisWeek' | 'alarms'>, t: T): string {
  const { people, peopleThisWeek, alarms: came } = theme
  const alarms = came && t('specs.feedback.desk.people.alarms', { count: came.times, n: formatNumber(came.times) })
  if (people === 0) return alarms ?? t('specs.feedback.desk.people.none')
  const all = t('specs.feedback.desk.people.all', { count: people, n: formatNumber(people) })
  const wrote = peopleThisWeek > 0 ? t('specs.feedback.desk.people.withWeek', { all, n: formatNumber(peopleThisWeek) }) : all
  return alarms ? t('specs.feedback.desk.people.withAlarms', { people: wrote, alarms }) : wrote
}

export type ChipTone = 'good' | 'wait' | 'neutral' | 'accent'
export interface Chip {
  tone: ChipTone
  words: Words
}

const IN_WORK = new Set(['in_progress', 'in_review'])

/** What asks for a theme already, in a word. */
export function coverChip(cover: ThemeCover | null): Chip {
  if (!cover) return { tone: 'wait', words: { key: 'specs.feedback.desk.cover.none' } }
  if (cover.kind === 'requirement') return { tone: 'accent', words: { key: 'specs.feedback.desk.cover.requirement' } }
  const values = { key: cover.key }
  if (cover.status === 'done') return { tone: 'neutral', words: { key: 'specs.feedback.desk.cover.done', values } }
  if (IN_WORK.has(cover.status)) return { tone: 'good', words: { key: 'specs.feedback.desk.cover.inWork', values } }
  return { tone: 'accent', words: { key: 'specs.feedback.desk.cover.planned', values } }
}

/** The one chip of a theme's line: since when it is live, until when it was put off, that it came back (until something new is planned for it), else what covers it. */
export function themeChip(theme: Pick<Theme, 'answered' | 'cover' | 'liveSince' | 'cameBack'>, now: number): Chip {
  const { answered, liveSince, cameBack, cover } = theme
  if (liveSince) return { tone: 'good', words: { key: 'specs.feedback.desk.live.since', values: { day: dayOf(liveSince, now) } } }
  if (answered?.answer === 'not_now' && answered.lookAgainOn) return { tone: 'neutral', words: { key: 'specs.feedback.desk.cover.notNow', values: { day: formatDay(answered.lookAgainOn) } } }
  if (cameBack && (cover === null || (cover.kind === 'work_item' && cover.status === 'done'))) return { tone: 'wait', words: { key: 'specs.feedback.desk.cover.cameBack' } }
  return coverChip(cover)
}

// ── the question ───────────────────────────────────────────────────────────

/** The answers a theme offers, in their order: raising needs an open work item that covers it. */
export function answersOf(theme: Pick<ThemeDetail, 'next'>): ThemeVerdictAnswerKind[] {
  return theme.next.workItem ? ['raise', 'fix', 'write', 'not_now'] : ['fix', 'write', 'not_now']
}

/** The answer the agent would take. The item it would raise may be finished by now: then it is to be built. */
export function suggestedOf(theme: Pick<ThemeDetail, 'next' | 'look'>): ThemeVerdictAnswerKind | null {
  const answer = theme.look.verdict?.answer ?? null
  return answer === 'raise' && !theme.next.workItem ? 'fix' : answer
}

const VERDICT_KEYS: Readonly<Record<ThemeVerdict['verdict'], string>> = {
  known_gap: 'specs.feedback.desk.verdict.knownGap',
  new_wish: 'specs.feedback.desk.verdict.newWish',
  bug: 'specs.feedback.desk.verdict.bug',
  back_again: 'specs.feedback.desk.verdict.backAgain',
  not_clear: 'specs.feedback.desk.verdict.notClear',
}

/** What the theme is, before the agent's sentence: "This is a known gap, not a bug". */
export const verdictKey = (verdict: Pick<ThemeVerdict, 'verdict' | 'against'>): string => (verdict.against ? 'specs.feedback.desk.verdict.against' : VERDICT_KEYS[verdict.verdict])

/** Why the agent has nothing newer to say. */
export const LOOK_PROBLEM_KEYS: Readonly<Record<ThemeVerdictProblem, string>> = {
  no_ai_connection: 'specs.feedback.desk.look.noConnection',
  cost_limit: 'specs.feedback.desk.look.costLimit',
  no_answer: 'specs.feedback.desk.look.noAnswer',
  failed: 'specs.feedback.desk.look.failed',
}

/** What comes of "Fix it now": Cowork builds it, somebody who may start it is asked, or a person builds it. */
const FIX_KEYS: Readonly<Record<ThemeDetail['next']['fix'], { item: string; new: string }>> = {
  may: { item: 'specs.feedback.desk.answer.fix.item.may', new: 'specs.feedback.desk.answer.fix.new.may' },
  ask: { item: 'specs.feedback.desk.answer.fix.item.ask', new: 'specs.feedback.desk.answer.fix.new.ask' },
  off: { item: 'specs.feedback.desk.answer.fix.item.off', new: 'specs.feedback.desk.answer.fix.new.off' },
}

/** The two lines of an answer's button: what it does, and what comes of it. */
export function answerWords(answer: ThemeVerdictAnswerKind, next: ThemeDetail['next']): { title: Words; more: Words } {
  const item = next.workItem
  switch (answer) {
    case 'raise': {
      const name = item?.assignee?.name
      return {
        title: { key: item?.priority === 'urgent' ? 'specs.feedback.desk.answer.raise.already' : 'specs.feedback.desk.answer.raise.title', values: { key: item?.key ?? '' } },
        more: name ? { key: 'specs.feedback.desk.answer.raise.tells', values: { name } } : { key: item?.assignee ? 'specs.feedback.desk.answer.raise.tellsOwner' : 'specs.feedback.desk.answer.raise.nobody' },
      }
    }
    case 'fix': {
      return { title: { key: 'specs.feedback.desk.answer.fix.title' }, more: item ? { key: FIX_KEYS[next.fix].item, values: { key: item.key } } : { key: FIX_KEYS[next.fix].new } }
    }
    case 'write':
      return { title: { key: 'specs.feedback.desk.answer.write.title' }, more: { key: 'specs.feedback.desk.answer.write.more' } }
    case 'not_now':
      return { title: { key: 'specs.feedback.desk.answer.notNow.title' }, more: { key: 'specs.feedback.desk.answer.notNow.more' } }
  }
}

/** "Fix it now" once somebody began with it: what was asked for then is not what the item needs now. */
const FIX_NOW: Readonly<Record<string, string>> = {
  in_progress: 'specs.feedback.desk.decision.fixBegun',
  in_review: 'specs.feedback.desk.decision.fixBuilt',
  canceled: 'specs.feedback.desk.decision.fixCanceled',
}

/** A decision in one sentence: "SHOP-2 was raised to urgent". */
export function decisionWords(given: Pick<ThemeAnswerGiven, 'answer' | 'workItem' | 'spec' | 'lookAgainOn' | 'asked'>): Words {
  const { workItem, spec, lookAgainOn } = given
  if (workItem?.status === 'done') return { key: 'specs.feedback.desk.decision.done', values: { key: workItem.key } }
  switch (given.answer) {
    case 'raise':
      return workItem ? { key: 'specs.feedback.desk.decision.raise', values: { key: workItem.key } } : { key: 'specs.feedback.desk.decision.raiseGone' }
    case 'fix':
      if (!workItem) return { key: 'specs.feedback.desk.decision.fixGone' }
      return { key: FIX_NOW[workItem.status] ?? (given.asked ? 'specs.feedback.desk.decision.fixAsked' : 'specs.feedback.desk.decision.fix'), values: { key: workItem.key } }
    case 'write':
      return spec ? { key: 'specs.feedback.desk.decision.write', values: { title: spec.title } } : { key: 'specs.feedback.desk.decision.writeGone' }
    case 'not_now':
      return lookAgainOn ? { key: 'specs.feedback.desk.decision.notNow', values: { day: formatDay(lookAgainOn) } } : { key: 'specs.feedback.desk.decision.notNowNoDay' }
  }
}

/** Whether the item that a run was started for here is still being built: once it is not, the decision and the item say how it stands. */
export function isBeingBuilt({ next }: Pick<ThemeDetail, 'next'>, itemKey: string): boolean {
  const item = next.current?.workItem
  return item?.key !== itemKey || !['in_review', 'done', 'canceled'].includes(item.status)
}

/** Why the question was asked again: the day of a "Not now" came, or something that was live came back (FDB-3). */
export const returnedKey = ({ lookAgainOn, endedAt }: Pick<ThemeAnswerGiven, 'lookAgainOn' | 'endedAt'>): string =>
  lookAgainOn !== null && endedAt !== null && endedAt.slice(0, 10) >= lookAgainOn ? 'specs.feedback.desk.history.returned' : 'specs.feedback.desk.history.cameBack'

/** The same day next month, or its last one: what the server takes when nobody names a day. UTC, as the server counts. */
export function monthAhead(now: number): string {
  const d = new Date(now)
  const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate()
  month.setUTCDate(Math.min(d.getUTCDate(), last))
  return month.toISOString().slice(0, 10)
}

/**
 * The sentence of a refused answer. `decided`: somebody decided meanwhile, and `current` is what (null: they took a decision back,
 * or its day came).
 */
export function answerProblem(error: unknown): { problem: FeedbackProblem; decided: { current: ThemeAnswerGiven | null } | null } {
  const problem = feedbackProblem(error)
  if (problem.silent) return { problem, decided: null }
  const code = codeOf(error)
  if (code === 'version_conflict') return { problem, decided: { current: (detailsOf(error)?.current as ThemeAnswerGiven | null | undefined) ?? null } }
  if (reasonOf(error) === 'theme_archived') return { problem: { key: 'specs.feedback.desk.errors.archived', conflict: true }, decided: null }
  if (code === 'item_closed') return { problem: { key: 'specs.feedback.desk.errors.itemClosed', conflict: true }, decided: null }
  if (code === 'limit_reached') return { problem: limitWords(error) ?? { key: 'specs.feedback.desk.errors.tooMany' }, decided: null }
  // the work item has a ticket in another tracker, which says how urgent it is
  const ticket = code === 'set_in_tracker' ? detailsOf(error)?.key : null
  if (typeof ticket === 'string') return { problem: { key: 'specs.feedback.desk.errors.inTracker', values: { tracker: trackerOfKey(ticket, detailsOf(error)?.tracker as string | undefined), key: ticket } }, decided: null }
  return { problem, decided: null }
}

// ── what people said, and how often ────────────────────────────────────────

/** Where a message came from, in a few words: "Shop, iPhone 15, page /basket". */
export function fromWords(report: Pick<ThemeReport, 'source' | 'from'>, t: T): string {
  const { sender, device, page, version } = report.from
  return [
    sender ?? t(SOURCE_KEYS[report.source as FeedbackSource] ?? SOURCE_KEYS.api),
    device,
    page && t('specs.feedback.desk.said.page', { page }),
    version && t('specs.feedback.desk.said.version', { version }),
  ]
    .filter(Boolean)
    .join(', ')
}

/** From this many letters on, or this many lines, a message is folded until somebody asks for all of it. */
export const FOLD_CHARS = 320
const FOLD_LINES = 5
export const isLong = (words: string): boolean => words.length > FOLD_CHARS || words.split('\n').length > FOLD_LINES

/** How high the bar of a week is, in per cent of the highest one; a week with somebody in it never looks like an empty one. */
export function barHeights(often: ThemeOften): number[] {
  const most = Math.max(1, ...often.weeks.map((week) => week.people))
  return often.weeks.map(({ people }) => (people === 0 ? 0 : Math.max(4, Math.round((people / most) * 100))))
}

/** "this week", "1 week ago", "7 weeks ago": the last week of the list is the running one. */
export const weekWords = (index: number, weeks: number): Words => (index === weeks - 1 ? { key: 'specs.feedback.desk.often.thisWeek' } : { key: 'specs.feedback.desk.often.weeksAgo', values: { count: weeks - 1 - index } })

// ── the agent that sorts ───────────────────────────────────────────────────

/** The automations that work on each message as it comes in. */
export const sorters = <T extends Pick<Automation, 'enabled' | 'triggers'>>(automations: readonly T[]): T[] => automations.filter((a) => a.enabled && a.triggers.some((trigger) => trigger.type === 'feedback_created'))

/** Whether an automation works on each message as it comes in; `paused`: there is one, and everything is held for now. */
export function sortsNewItems(automations: readonly Pick<Automation, 'state' | 'enabled' | 'triggers'>[], orgPause: AutomationsPause): 'on' | 'paused' | 'off' {
  const ours = sorters(automations)
  if (ours.length === 0) return 'off'
  return orgPause || ours.every((a) => a.state !== 'active') ? 'paused' : 'on'
}

/** How many of its runs wait for a person's yes: the agent has a proposal, and nothing changes until somebody says so. */
export const sortsWaiting = (facts: readonly Pick<AutomationFacts, 'automationId' | 'waiting'>[], ids: readonly string[]): number =>
  facts.reduce((sum, one) => (ids.includes(one.automationId) ? sum + one.waiting : sum), 0)

/** Something stands in the parts that are folded away, so they are open from the start. */
export function holdsMore(theme: ThemeDetail): boolean {
  return Boolean(theme.description || theme.type || theme.feature || theme.assignee || theme.labels.length > 0 || theme.brief || theme.case || theme.priority !== 'none')
}

// ── what it is connected with ──────────────────────────────────────────────

export type ConnectedKind = 'requirement' | 'page' | 'design' | 'work_item' | 'release'
export interface ConnectedRow {
  id: string
  kind: ConnectedKind
  name: string
  /** More about it than its name: what the requirement says, what the item is called. */
  title: string | null
  href: string | null
  state: Words | { text: string } | null
}

/** Rows of the first look; the rest are one press away. */
export const CONNECTED_SHOWN = 6

const DOCUMENT_STATES: Readonly<Record<string, string>> = {
  approved: 'specs.feedback.desk.connected.agreed',
  open: 'specs.feedback.desk.connected.notAgreed',
  empty: 'specs.feedback.desk.connected.empty',
  retired: 'specs.feedback.desk.connected.retired',
}
const SPEC_STATES: Readonly<Record<string, string>> = { finished: 'specs.feedback.desk.connected.finished', open: 'specs.feedback.desk.connected.open' }
const ORDER: Readonly<Record<ConnectedKind, number>> = { requirement: 0, page: 1, work_item: 2, design: 3, release: 4 }

const itemState = (status: string, name?: string | null): ConnectedRow['state'] => (name ? { text: name } : (WORK_ITEM_STATUSES as readonly string[]).includes(status) ? { key: ITEM_STATUS_KEYS[status as WorkItemStatus] } : null)
const stateOf = (keys: Readonly<Record<string, string>>, state: string | null): ConnectedRow['state'] => (state && keys[state] ? { key: keys[state] } : null)

/**
 * The requirements, work items and designs that belong to a theme, each once, with where they stand: what the agent's answer rests
 * on, what is linked to the theme, and the designs behind those (`specs.connections.get`; null while it is on its way).
 */
export function connectedRows(theme: Pick<ThemeDetail, 'look' | 'links'>, connections: Pick<Connections, 'nodes'> | null, place: { orgSlug: string; projectKey: string }): ConnectedRow[] {
  const { orgSlug, projectKey } = place
  const rows = new Map<string, ConnectedRow & { document?: string; spec?: string | null }>()
  const add = (row: ConnectedRow & { document?: string; spec?: string | null }) => rows.has(row.id) || rows.set(row.id, row)
  const itemHref = (key: string) => workItemPath(orgSlug, key.slice(0, key.lastIndexOf('-')) || projectKey, key)
  const documentHref = (kind: string, spec: string | null | undefined, name: string | null | undefined) =>
    spec ? specPath(orgSlug, projectKey, spec, isDocumentKind(kind) ? kind : null) : name ? ownDocPath(orgSlug, projectKey, { kind, name }) : null

  for (const node of connections?.nodes ?? []) {
    if ('hidden' in node || node.kind !== 'work_item' || !node.key) continue
    add({ id: `item:${node.key}`, kind: 'work_item', name: node.key, title: node.title, href: itemHref(node.key), state: itemState(node.state ?? '', node.fact?.code === 'status' ? node.fact.name : null) })
  }
  for (const ref of theme.look.verdict?.restsOn ?? []) {
    if (ref.kind === 'requirement') {
      const href = documentHref(ref.documentKind, ref.specSlug, ref.name)
      const heading = ref.anchor ? partHash(ref.anchor) : ''
      add({ id: `doc:${ref.documentId}${ref.anchor ? `/${ref.anchor}` : ''}`, kind: ref.documentKind === 'design' || ref.documentKind === 'system_design' ? 'design' : 'requirement', name: ref.label, title: ref.text && ref.text !== ref.label ? ref.text : null, href: href && `${href}${heading}`, state: { key: DOCUMENT_STATES[ref.approved ? 'approved' : 'open']! }, document: ref.documentId, spec: ref.specSlug })
    } else if (ref.kind === 'work_item') add({ id: `item:${ref.label}`, kind: 'work_item', name: ref.label, title: ref.text, href: itemHref(ref.label), state: itemState(ref.status) })
    else add({ id: `release:${ref.id}`, kind: 'release', name: ref.label, title: null, href: releasePath(orgSlug, projectKey, ref.id), state: { text: formatDate(ref.date) } })
  }
  for (const link of theme.links) {
    if (link.toKind === 'work_item' && link.key) add({ id: `item:${link.key}`, kind: 'work_item', name: link.key, title: link.title, href: itemHref(link.key), state: null })
    if (link.toKind === 'spec' && link.key) add({ id: `spec:${link.key}`, kind: 'page', name: link.title ?? link.key, title: null, href: specPath(orgSlug, projectKey, link.key), state: null })
  }
  for (const node of connections?.nodes ?? []) {
    if ('hidden' in node) continue
    if (node.kind === 'spec' && node.place.spec) rows.set(`spec:${node.place.spec}`, { id: `spec:${node.place.spec}`, kind: 'page', name: nameAndTell(node.title, tellOf(node)), title: null, href: specPath(orgSlug, projectKey, node.place.spec), state: stateOf(SPEC_STATES, node.state) })
    if ((node.kind === 'feature' || node.kind === 'page' || node.kind === 'design') && node.place.documentId) {
      const { documentKind = node.kind, spec, name, page } = node.place
      add({ id: `doc:${node.place.documentId}`, kind: node.kind === 'design' ? 'design' : 'page', name: nameAndTell(spec && page ? page : node.title, tellOf(node)), title: null, href: documentHref(documentKind, spec, name), state: stateOf(DOCUMENT_STATES, node.state), document: node.place.documentId, spec })
    }
  }
  // a requirement says more than the document it stands in, and a document more than its spec
  const all = [...rows.values()]
  const required = new Set(all.flatMap((row) => (row.kind === 'requirement' && row.document ? [row.document] : [])))
  const written = new Set(all.flatMap((row) => (row.kind !== 'design' && row.spec ? [row.spec] : [])))
  return all
    .filter((row) => !(row.kind === 'page' && ((row.document && required.has(row.document)) || (row.id.startsWith('spec:') && written.has(row.id.slice(5))))))
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
    .map(({ document: _document, spec: _spec, ...row }) => row)
}
