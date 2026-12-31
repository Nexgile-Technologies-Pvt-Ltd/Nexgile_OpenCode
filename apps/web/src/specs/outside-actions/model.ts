/**
 * NXT-1: the words of the list of what to do in other systems, and what is ticked in it (docs/specs/outside-actions.md). No React.
 *
 * - `nameOf` is written from what the entry does, never from the agent's own words: whoever put an order into a meeting or a ticket cannot
 *   have a line say something else than what is written there. The agent's few words stand behind it (`detailOf`), quiet.
 * - `firstTicks`: what is ticked before anybody pressed: what waits and can be done, as many as one press approves. One whose words are another system's, that is old, or
 *   that is another one there meanwhile is ticked by a person only.
 * - `sentOf`: what a yes sends: for each entry the version and the digest of exactly what was shown.
 */
import type { TFunction } from 'i18next'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import {
  OUTSIDE_ACTION_LIMITS, type OutsideAction, type OutsideActionHindrance, type OutsideActionKind, type OutsideActionReason, type OutsideList, type OutsideListSummary, type OutsideSource,
} from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatList, formatNumber } from '../../format'
import { cloudRunPath, feedbackItemPath, knowledgeFilePath, meetingPath, openPointPath } from '../paths'

export type Tone = 'neutral' | 'good' | 'wait' | 'bad'
export interface Said {
  words: string
  tone: Tone
}

/** The entry that is open beside the list, in the address: a link to it can be sent, and Back closes it. */
export const ENTRY_PARAM = 'entry'
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const entryOf = (search: string): string | null => {
  const id = new URLSearchParams(search).get(ENTRY_PARAM)
  return id !== null && ID.test(id) ? id.toLowerCase() : null
}
export function withEntry(entryId: string | null, search: string): string {
  const query = new URLSearchParams(search)
  if (entryId) query.set(ENTRY_PARAM, entryId)
  else query.delete(ENTRY_PARAM)
  const text = query.toString()
  return text === '' ? '' : `?${text}`
}

// ── what an entry is called ─────────────────────────────────────────────────

type Named = Pick<OutsideAction, 'kind' | 'target' | 'content' | 'short'>
const NAME_KEYS: Readonly<Record<OutsideActionKind, string>> = {
  ticket_create: 'specs.outsideActions.name.create',
  ticket_change: 'specs.outsideActions.name.change',
  ticket_comment: 'specs.outsideActions.name.comment',
  page_change: 'specs.outsideActions.name.page',
  feedback_answer: 'specs.outsideActions.name.answer',
}
/** "Make a ticket: Report of all refunds", "Change SHOP-12", "Comment on SHOP-12", "Change the page Refunds", "Answer Gus Globex on FB-7". */
export function nameOf(e: Named, t: TFunction): string {
  const { target, content } = e
  const values = { key: target.key ?? target.name, name: target.name, person: target.place ?? '', title: content.title ?? '' }
  return t(e.kind === 'feedback_answer' && !target.place ? 'specs.outsideActions.name.answerNobody' : NAME_KEYS[e.kind], values)
}

/** What a change of a ticket changes, in words. */
export function changedParts(content: OutsideAction['content'], t: TFunction): string[] {
  return [
    content.title !== null && t('specs.outsideActions.part.title'),
    content.text !== null && t('specs.outsideActions.part.text'),
    content.status !== null && t('specs.outsideActions.part.status', { status: content.status.name }),
  ].filter((part): part is string => part !== false)
}

/** The quiet words behind the name. */
export function detailOf(e: Named, t: TFunction, locale?: string): string {
  switch (e.kind) {
    case 'ticket_create':
      return [e.target.name, e.target.type].filter(Boolean).join(', ')
    case 'ticket_change':
      return [e.short, formatList(changedParts(e.content, t), { locale })].filter(Boolean).join(', ')
    case 'page_change':
      return [e.short, e.target.place].filter(Boolean).join(', ')
    default:
      return e.short
  }
}

const KIND_CHIPS: Readonly<Record<OutsideActionKind, { key: string; tone: Tone }>> = {
  ticket_create: { key: 'specs.outsideActions.chip.new', tone: 'neutral' },
  ticket_change: { key: 'specs.outsideActions.chip.changes', tone: 'wait' },
  ticket_comment: { key: 'specs.outsideActions.chip.final', tone: 'bad' },
  page_change: { key: 'specs.outsideActions.chip.changes', tone: 'wait' },
  feedback_answer: { key: 'specs.outsideActions.chip.final', tone: 'bad' },
}
/** The chip at the end of the line: what the entry does there while it waits, and what became of it afterwards. */
export function chipOf(e: Pick<OutsideAction, 'kind' | 'state' | 'reason'>, t: TFunction): Said {
  switch (e.state) {
    case 'waiting': {
      const { key, tone } = KIND_CHIPS[e.kind]
      return { words: t(key), tone }
    }
    case 'left_out':
      return { words: t('specs.outsideActions.chip.leftOut'), tone: 'neutral' }
    case 'approved':
    case 'doing':
      return { words: t('specs.outsideActions.chip.doing'), tone: 'wait' }
    case 'going_back':
      return { words: t('specs.outsideActions.chip.goingBack'), tone: 'wait' }
    case 'done':
      return { words: t('specs.outsideActions.chip.done'), tone: 'good' }
    case 'back':
      return { words: t('specs.outsideActions.chip.back'), tone: 'neutral' }
    case 'failed':
      return { words: t('specs.outsideActions.chip.failed'), tone: 'bad' }
    case 'unsure':
      return { words: t(e.reason === 'looking_there' ? 'specs.outsideActions.chip.looking' : 'specs.outsideActions.chip.unsure'), tone: 'wait' }
  }
}

// ── the list ────────────────────────────────────────────────────────────────

export interface SystemGroup {
  /** `Jira`; null: here, in Nexgile. */
  system: string | null
  /** Two connections to the same system are two groups. */
  connectionId: string | null
  entries: OutsideAction[]
}
/** By system, in the order in which they first come; what is done here comes last. */
export function bySystem(entries: readonly OutsideAction[]): SystemGroup[] {
  const groups = new Map<string, SystemGroup>()
  for (const e of entries) {
    const id = e.connectionId ?? ''
    const group = groups.get(id) ?? { system: e.connectionId === null ? null : e.system, connectionId: e.connectionId, entries: [] }
    groups.set(id, group)
    group.entries.push(e)
  }
  return [...groups.values()].sort((a, b) => Number(a.system === null) - Number(b.system === null))
}

export const canApprove = (e: Pick<OutsideAction, 'allowed'>): boolean => e.allowed.includes('approve')
/** It moves by itself: the list is read again soon. */
export const isMoving = (e: Pick<OutsideAction, 'state' | 'reason'>): boolean => e.state === 'approved' || e.state === 'doing' || e.state === 'going_back' || (e.state === 'unsure' && e.reason === 'looking_there')
/** What became of the ones that somebody just said yes to: it changes while they are done. */
export function saidOf(entries: readonly OutsideAction[], ids: readonly string[], t: TFunction): string {
  const n = { count: ids.length, number: formatNumber(ids.length) }
  const them = entries.filter((e) => ids.includes(e.id))
  // the list that was read before the press does not know the yes yet
  if (them.some((e) => (isMoving(e) && e.state !== 'going_back') || (e.state === 'waiting' && e.reason === null))) return t('specs.outsideActions.said.approved', n)
  const done = them.filter((e) => ['done', 'going_back', 'back'].includes(e.state)).length
  if (done === ids.length) return t('specs.outsideActions.said.done', n)
  return done === 0 ? t('specs.outsideActions.said.notDone', n) : t('specs.outsideActions.said.notAllDone', { all: n.number, number: formatNumber(done) })
}
export const isComing = (list: Pick<OutsideList, 'state' | 'entries'>): boolean => list.state === 'looking' || list.entries.some(isMoving)

/** A person ticks it, never the page. */
export const isDoubtful = (e: Pick<OutsideAction, 'askedThere' | 'isOld' | 'reason'>): boolean => e.askedThere || e.isOld || e.reason !== null

export function firstTicks(entries: readonly OutsideAction[]): string[] {
  return entries.filter((e) => canApprove(e) && !isDoubtful(e)).slice(0, OUTSIDE_ACTION_LIMITS.together).map((e) => e.id)
}
/** What the person ticked or cleared stays so; of the others those that the page ticks by itself. `touched` and `ticked` know an entry in its version. */
export interface OwnTicks {
  ticked: ReadonlySet<string>
  touched: ReadonlySet<string>
}
export const NO_TICKS: OwnTicks = { ticked: new Set(), touched: new Set() }
const versionOf = (e: Pick<OutsideAction, 'id' | 'version'>) => `${e.id}:${e.version}`
export function ticksOf(entries: readonly OutsideAction[], own: OwnTicks): ReadonlySet<string> {
  const first = new Set(firstTicks(entries))
  return new Set(entries.filter((e) => canApprove(e) && (own.touched.has(versionOf(e)) ? own.ticked.has(versionOf(e)) : first.has(e.id))).map((e) => e.id))
}
export function withTick(own: OwnTicks, entries: ReadonlyArray<Pick<OutsideAction, 'id' | 'version'>>, isOn: boolean): OwnTicks {
  const names = entries.map(versionOf)
  const ticked = new Set(own.ticked)
  for (const name of names) {
    if (isOn) ticked.add(name)
    else ticked.delete(name)
  }
  return { ticked, touched: new Set([...own.touched, ...names]) }
}

export const sentOf = (entries: ReadonlyArray<Pick<OutsideAction, 'id' | 'version' | 'digest'>>) => entries.map(({ id, version, digest }) => ({ id, version, digest }))

const n = (count: number) => ({ count, number: formatNumber(count) })
/** "9 actions in 5 systems". */
export function factOf(list: Pick<OutsideList, 'entries' | 'state'>, t: TFunction): string | null {
  if (list.entries.length === 0) return null
  const systems = bySystem(list.entries).length
  return t('specs.outsideActions.fact', { actions: t('specs.outsideActions.count.actions', n(list.entries.length)), systems: t('specs.outsideActions.count.systems', n(systems)) })
}
/** "8 wait for a yes, 1 was not done". */
export function countWords(counts: OutsideListSummary['counts'], t: TFunction, locale?: string): string {
  const parts = [
    counts.waiting > 0 && t('specs.outsideActions.count.waiting', n(counts.waiting)),
    counts.working > 0 && t('specs.outsideActions.count.working', n(counts.working)),
    counts.done > 0 && t('specs.outsideActions.count.done', n(counts.done)),
    counts.notDone > 0 && t('specs.outsideActions.count.notDone', n(counts.notDone)),
    counts.leftOut > 0 && t('specs.outsideActions.count.leftOut', n(counts.leftOut)),
  ].filter((part): part is string => part !== false)
  return parts.length === 0 ? t('specs.outsideActions.count.nothing') : formatList(parts, { locale })
}

const TITLE_KEYS: Readonly<Record<OutsideListSummary['from'], string>> = {
  meeting: 'specs.outsideActions.title.meeting',
  run: 'specs.outsideActions.title.run',
  decision: 'specs.outsideActions.title.decision',
  question: 'specs.outsideActions.title.question',
}
export const titleOf = (list: Pick<OutsideListSummary, 'from'>, t: TFunction): string => t(TITLE_KEYS[list.from])

// ── what stands beside an entry ─────────────────────────────────────────────

const REASON_KEYS: Readonly<Record<OutsideActionReason, string>> = {
  changed_there: 'specs.outsideActions.reason.changedThere',
  gone_there: 'specs.outsideActions.reason.goneThere',
  passage_gone: 'specs.outsideActions.reason.passageGone',
  passage_formatted: 'specs.outsideActions.reason.passageFormatted',
  title_taken: 'specs.outsideActions.reason.titleTaken',
  refused_there: 'specs.outsideActions.reason.refusedThere',
  no_right_there: 'specs.outsideActions.reason.noRightThere',
  account_ended: 'specs.outsideActions.reason.accountEnded',
  no_account: 'specs.outsideActions.reason.noAccount',
  connection_gone: 'specs.outsideActions.reason.connectionGone',
  connection_paused: 'specs.outsideActions.reason.connectionPaused',
  not_reached: 'specs.outsideActions.reason.notReached',
  not_allowed: 'specs.outsideActions.reason.notAllowed',
  turned_off: 'specs.outsideActions.reason.turnedOff',
  no_right_here: 'specs.outsideActions.reason.noRightHere',
  too_late: 'specs.outsideActions.reason.tooLate',
  person_gone: 'specs.outsideActions.reason.personGone',
  not_found_there: 'specs.outsideActions.reason.notFoundThere',
  looking_there: 'specs.outsideActions.reason.lookingThere',
  changed_since: 'specs.outsideActions.reason.changedSince',
}
/** The same reason of one that was begun: whether it is there nobody knows. */
const UNSURE_KEYS: Partial<Record<OutsideActionReason, string>> = {
  not_reached: 'specs.outsideActions.reason.unsureNotReached',
  no_account: 'specs.outsideActions.reason.unsureNotReached',
  account_ended: 'specs.outsideActions.reason.unsureNotReached',
  connection_gone: 'specs.outsideActions.reason.unsureNotReached',
  no_right_there: 'specs.outsideActions.reason.unsureNotReached',
}
/** What became of the entry, in a sentence or two; null while it only waits. */
export function outcomeOf(e: OutsideAction, t: TFunction): Said | null {
  const values = { system: e.system }
  const why = e.reason === null ? null : t((e.state === 'unsure' && UNSURE_KEYS[e.reason]) || REASON_KEYS[e.reason], values)
  switch (e.state) {
    case 'approved':
    case 'doing':
      return { words: t('specs.outsideActions.outcome.doing'), tone: 'wait' }
    case 'going_back':
      return { words: t('specs.outsideActions.outcome.goingBack'), tone: 'wait' }
    case 'done': {
      const done = e.approvedBy ? t('specs.outsideActions.outcome.done', { name: e.approvedBy.name || t('specs.outsideActions.somebody'), when: formatDateTime(e.doneAt ?? e.createdAt) }) : t('specs.outsideActions.outcome.doneOnly')
      // it was done; putting it back was not
      if (why) return { words: `${t('specs.outsideActions.outcome.notBack')} ${why}`, tone: 'bad' }
      return e.result?.isAsSeen === false ? { words: `${done} ${t('specs.outsideActions.outcome.notAsSeen', values)}`, tone: 'wait' } : { words: done, tone: 'good' }
    }
    case 'back':
      return { words: t('specs.outsideActions.outcome.back', { name: e.backBy?.name || t('specs.outsideActions.somebody'), when: formatDateTime(e.backAt ?? e.createdAt) }), tone: 'good' }
    case 'failed':
      return { words: `${t('specs.outsideActions.outcome.failed')} ${why ?? ''}`.trim(), tone: 'bad' }
    case 'unsure':
      return { words: why ?? t('specs.outsideActions.reason.unsureNotReached', values), tone: 'wait' }
    case 'left_out':
      return { words: t('specs.outsideActions.outcome.leftOut'), tone: 'neutral' }
    case 'waiting':
      return why ? { words: why, tone: 'wait' } : null
  }
}

const HINDRANCE_KEYS: Readonly<Record<OutsideActionHindrance, string>> = {
  kind_not_allowed: 'specs.outsideActions.hindrance.kind',
  no_account: 'specs.outsideActions.hindrance.noAccount',
  account_ended: 'specs.outsideActions.hindrance.accountEnded',
  connection_gone: 'specs.outsideActions.hindrance.connectionGone',
  connection_paused: 'specs.outsideActions.hindrance.connectionPaused',
  no_right_here: 'specs.outsideActions.hindrance.noRight',
}
/** What a person should know before they say yes to it. */
export function warningsOf(e: OutsideAction, t: TFunction, locale?: string): string[] {
  if (e.state !== 'waiting') return []
  return [
    e.hindrance !== null && t(HINDRANCE_KEYS[e.hindrance], { system: e.system }),
    e.askedThere && t('specs.outsideActions.warn.askedThere', { system: e.source.from === 'feedback' ? t('specs.outsideActions.source.feedbackPlace') : e.system }),
    e.isOld && t('specs.outsideActions.warn.old', { day: formatDate(e.createdAt, { locale }) }),
    e.tells.length > 0 && t('specs.outsideActions.warn.tells', { count: e.tells.length, names: formatList(e.tells, { locale }), system: e.system }),
  ].filter((words): words is string => words !== false)
}

/** What one kind of hindrance keeps from being done, for one notice above the list instead of one at each line. */
export interface Hindered {
  why: OutsideActionHindrance
  connectionId: string | null
  system: string
  count: number
  kinds: OutsideActionKind[]
}
export function hinderedOf(entries: readonly OutsideAction[]): Hindered[] {
  const found = new Map<string, Hindered>()
  for (const e of entries) {
    if (e.state !== 'waiting' || e.hindrance === null) continue
    const isOfOrg = e.hindrance === 'kind_not_allowed'
    const id = isOfOrg ? e.hindrance : `${e.hindrance}:${e.connectionId ?? ''}`
    const one = found.get(id) ?? { why: e.hindrance, connectionId: isOfOrg ? null : e.connectionId, system: e.system, count: 0, kinds: [] }
    one.count++
    if (!one.kinds.includes(e.kind)) one.kinds.push(e.kind)
    found.set(id, one)
  }
  return [...found.values()]
}

export const KIND_KEYS: Readonly<Record<OutsideActionKind, string>> = {
  ticket_create: 'specs.outsideActions.kind.create',
  ticket_change: 'specs.outsideActions.kind.change',
  ticket_comment: 'specs.outsideActions.kind.comment',
  page_change: 'specs.outsideActions.kind.page',
  feedback_answer: 'specs.outsideActions.kind.answer',
}

const SOURCE_KEYS: Readonly<Record<OutsideSource, string>> = {
  meeting: 'specs.outsideActions.source.meeting',
  run: 'specs.outsideActions.source.run',
  decision: 'specs.outsideActions.source.decision',
  question: 'specs.outsideActions.source.question',
  ticket: 'specs.outsideActions.source.ticket',
  page: 'specs.outsideActions.source.page',
  feedback: 'specs.outsideActions.source.feedback',
}
/** "Meeting of 10 December, 14:01", "Ticket SHOP-12". */
export function sourceWords(source: OutsideAction['source'], t: TFunction): string {
  const place = source.second !== null ? clockOf(source.second) : source.heading
  const name = t(SOURCE_KEYS[source.from], { name: source.name })
  return source.from === 'question' ? name : [name, place].filter(Boolean).join(', ')
}

export interface ProjectPlace {
  orgSlug: string
  projectKey: string
}
type ListAt = Pick<OutsideListSummary, 'from' | 'fileId' | 'run' | 'point'>
/** The page of the meeting, the run or the decision that the list was made from. */
export function listSourceHref(list: ListAt, { orgSlug, projectKey }: ProjectPlace): string | null {
  if (list.fileId) return meetingPath(orgSlug, projectKey, list.fileId)
  if (list.run) return cloudRunPath(orgSlug, projectKey, list.run.itemKey, list.run.id)
  return list.point ? openPointPath(orgSlug, projectKey, list.point.number) : null
}
/** Where the words stand that an entry rests on; `isOutside` leaves Nexgile. */
export function sourceHref(e: Pick<OutsideAction, 'source' | 'target'>, list: ListAt, at: ProjectPlace): { href: string; isOutside: boolean } | null {
  const { source } = e
  if (source.from === 'feedback') return e.target.key ? { href: feedbackItemPath(at.orgSlug, at.projectKey, e.target.key), isOutside: false } : null
  if (source.url) return { href: source.url, isOutside: true }
  if (source.from === 'question') return null
  if (source.fileId) return { href: source.from === 'meeting' ? meetingPath(at.orgSlug, at.projectKey, source.fileId) : knowledgeFilePath(at.orgSlug, at.projectKey, source.fileId), isOutside: false }
  const href = listSourceHref(list, at)
  return href ? { href, isOutside: false } : null
}

/** Where the entry writes: the page of the other system, or the message of Feedback here. */
export function targetHref(e: Pick<OutsideAction, 'target' | 'result'>, at: ProjectPlace): { href: string; isOutside: boolean } | null {
  if (e.target.what === 'feedback') return e.target.key ? { href: feedbackItemPath(at.orgSlug, at.projectKey, e.target.key), isOutside: false } : null
  const url = e.result?.url ?? e.target.url
  return url ? { href: url, isOutside: true } : null
}
/** "SHOP-12 Refunds, Shop"; of one that was made its own key. */
export function whereWords(e: Pick<OutsideAction, 'target' | 'result' | 'kind'>, t: TFunction): string {
  const { target, result } = e
  if (e.kind === 'ticket_create') return [result?.key, target.name, target.type].filter(Boolean).join(', ')
  if (e.kind === 'feedback_answer') return target.place ? t('specs.outsideActions.card.toPerson', { person: target.place }) : target.name
  return [[target.key, target.name].filter(Boolean).join(' '), target.place].filter(Boolean).join(', ')
}

/** Whether it can be taken back, and until when. */
const WAY_BACK_KEYS: Readonly<Record<OutsideActionKind, string>> = {
  ticket_create: 'specs.outsideActions.back.create',
  ticket_change: 'specs.outsideActions.back.change',
  ticket_comment: 'specs.outsideActions.back.comment',
  page_change: 'specs.outsideActions.back.change',
  feedback_answer: 'specs.outsideActions.back.answer',
}
export const wayBackWords = (e: Pick<OutsideAction, 'kind'>, t: TFunction): string => t(WAY_BACK_KEYS[e.kind])

const LIST_PROBLEMS: Readonly<Record<string, string>> = {
  agent_not_ready: 'specs.outsideActions.problem.agentNotReady',
  cost_limit: 'specs.outsideActions.problem.costLimit',
  no_verdict: 'specs.outsideActions.problem.noVerdict',
}
export const listProblemKey = (problem: string | null): string => LIST_PROBLEMS[problem ?? ''] ?? 'specs.outsideActions.problem.stopped'

/** What a person typed into an entry, kept while they look at others. */
export interface Draft {
  title: string
  text: string
  trackerId: string | null
  typeId: string | null
}
export const draftOf = (e: Pick<OutsideAction, 'content' | 'choice'>): Draft => ({ title: e.content.title ?? '', text: e.content.text ?? '', trackerId: e.choice?.trackerId ?? null, typeId: e.choice?.typeId ?? null })
const L = OUTSIDE_ACTION_LIMITS
export type DraftFault = 'title' | 'text' | null
export function draftFaults(e: Pick<OutsideAction, 'content'>, d: Draft): { title: string | null; text: string | null } {
  const fault = (has: boolean, words: string, max: number) => (!has ? null : words.trim() === '' ? 'specs.outsideActions.edit.empty' : words.length > max ? 'specs.outsideActions.edit.tooLong' : null)
  return { title: fault(e.content.title !== null, d.title, L.titleChars), text: fault(e.content.text !== null, d.text, L.textChars) }
}
/** What differs from the entry, as the server takes it; null when nothing does. */
export function changeOf(e: Pick<OutsideAction, 'content' | 'choice'>, d: Draft): { title?: string; text?: string; trackerId?: string; typeId?: string } | null {
  const was = draftOf(e)
  const change = {
    ...(e.content.title !== null && d.title !== was.title ? { title: d.title } : {}),
    ...(e.content.text !== null && d.text !== was.text ? { text: d.text } : {}),
    ...(e.choice && d.trackerId && d.typeId && (d.trackerId !== was.trackerId || d.typeId !== was.typeId) ? { trackerId: d.trackerId, typeId: d.typeId } : {}),
  }
  return Object.keys(change).length > 0 ? change : null
}
