/**
 * BIG-2: what **Take over** says and does with the pages that the agent wrote, without React: the address, the groups of the list, the words
 * of a flag, the page without what a person left out of it, and the request that takes it over.
 */
import {
  AGENT_CHAT_LIMITS,
  createIdempotencyKey,
  type AgentChatApplied,
  type AgentChatDocumentType,
  type PageFlag,
  type PageFlagReason,
  type PageStaysReason,
  type PageTake,
  type PageTakePage,
  type PageToTake,
} from '@nexgile/platform-client'
import { specHeadings, specLines } from '@nexgile/spec-model/grammar/spec/lines'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { featurePath, designDocPath, isDocumentId, projectDocPath, specPath } from '../paths'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { formatNumber } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import { createProblem } from '../recovery/model'
import type { SpecsProblem } from '../specs-errors'

type T = (key: string, values?: Record<string, unknown>) => string

// ── the address ─────────────────────────────────────────────────────────────

/** Of a chat, or one answer of it; of a long run; or (BIG-3) what others sent to the reader. */
export type PagesOf = { chat: string; answer: string | null } | { run: string } | { sent: true }
export interface PageRef {
  messageId: string
  proposalId: string
}
export interface TakeOverAddress {
  of: PagesOf
  /** The page that is open; null: the list. */
  page: PageRef | null
}

const PAGE = /^([0-9a-f-]{36})\.(p[0-9]{1,2})$/i

/** What the address asks for; null when it names no chat, no run and nothing that was sent. */
export function takeOverOf(search: string): TakeOverAddress | null {
  const query = new URLSearchParams(search)
  const id = (name: string) => {
    const value = query.get(name)
    return value !== null && isDocumentId(value) ? value.toLowerCase() : null
  }
  const [run, chat] = [id('run'), id('chat')]
  const at = PAGE.exec(query.get('page') ?? '')
  const page = at && isDocumentId(at[1]!) ? { messageId: at[1]!.toLowerCase(), proposalId: at[2]!.toLowerCase() } : null
  if (run) return { of: { run }, page }
  if (chat) return { of: { chat, answer: id('answer') }, page }
  return query.get('sent') === '1' ? { of: { sent: true }, page } : null
}

export const pageKey = ({ messageId, proposalId }: PageRef): string => `${messageId}.${proposalId}`
export const isSamePage = (a: PageRef, b: PageRef): boolean => a.messageId === b.messageId && a.proposalId === b.proposalId

// ── the list ────────────────────────────────────────────────────────────────

/** Whether somebody can take it over now. */
export const waits = (page: Pick<PageToTake, 'state'>): boolean => page.state === 'waits' || page.state === 'text_waits'

/** BIG-3: it stands in an answer to somebody else, and was sent to the reader, who may read it and take it over. */
export const isSentHere = (page: Pick<PageToTake, 'of' | 'sent'>): boolean => page.sent?.isToMe === true && page.of !== null
/** BIG-3: the reader sent it to another person, who is to look at it. The reader still may take it over. */
export const isWithAnother = (page: Pick<PageToTake, 'sent'>): boolean => page.sent !== null && !page.sent.isToMe

/** Whether what it says can be read before it is a page of the project: of an own chat, sent to the reader, or (WHL-3) of a run with a tree, which everybody reads. */
export const mayReadPage = (page: Pick<PageToTake, 'of' | 'sent' | 'chatId' | 'mayRead'>): boolean => page.mayRead === true || ((page.of === null || isSentHere(page)) && page.chatId !== null)

/** Whether the reader may send it to somebody, pass it on, or take it back: it waits, in an own chat or sent to them. */
export const maySend = (page: Pick<PageToTake, 'of' | 'sent' | 'chatId' | 'state'>): boolean => waits(page) && page.chatId !== null && (page.of === null || isSentHere(page))

/** It waits, and for the reader. */
const waitsHere = (page: Pick<PageToTake, 'state' | 'sent'>): boolean => waits(page) && !isWithAnother(page)

export interface PageGroups {
  /** They wait, and somebody should look at them first. */
  flagged: PageToTake[]
  /** They wait, and nothing speaks against them. */
  clean: PageToTake[]
  /** With another person, still being written, or in an answer to somebody else. */
  others: PageToTake[]
  taken: PageToTake[]
  gone: PageToTake[]
}

/** The pages in the order in which the server lists them. */
export function groupsOf(items: readonly PageToTake[]): PageGroups {
  const of = (is: (page: PageToTake) => boolean) => items.filter(is)
  return {
    flagged: of((p) => waitsHere(p) && p.flags > 0),
    clean: of((p) => waitsHere(p) && p.flags === 0),
    others: of((p) => p.state === 'writing' || p.state === 'not_yours' || (waits(p) && isWithAnother(p))),
    taken: of((p) => p.state === 'taken'),
    gone: of((p) => p.state === 'gone'),
  }
}

/**
 * BIG-3: what **Accept all without a flag** takes: nothing speaks against the page, nobody still looks at it, and this person did not change its
 * words, for then those are to be read once more. A change of a page that exists goes with the others; what the reader sent to somebody else stays,
 * and where the organisation wants the pages of a spec accepted one by one, they stay too. `withFlags`: what **Accept 14 with their flags** takes. As
 * with **Accept with the flag** on one page, the flags come along, and an agent that still looks goes on in the page.
 */
export const isForOnePress = (page: PageToTake, isChanged: boolean, { withFlags = false }: { withFlags?: boolean } = {}): boolean =>
  (page.change ? waits(page) : page.state === 'waits') && (page.sent ? page.sent.isToMe : page.of === null) && (withFlags || (page.flags === 0 && page.checking === 0 && !page.isLookedAt)) && !page.oneByOne && !isChanged

/**
 * Of two answers about presses the one that says how it stands: the newer press, and of one press the one with the later change. The list may
 * have been read just before Undo and arrive after its answer: it is the older one then, although it was finished later.
 */
export function laterTake(a: PageTake | null, b: PageTake | null): PageTake | null {
  if (a === null || b === null) return a ?? b
  if (a.id !== b.id) return a.startedAt > b.startedAt ? a : b
  if (a.changedAt !== undefined && b.changedAt !== undefined && a.changedAt !== b.changedAt) return a.changedAt > b.changedAt ? a : b
  return a.readAt >= b.readAt ? a : b
}

/** The page that comes next for somebody who reads one after the other: the next one that waits, from this one on and then from the top. */
export function nextWaiting(items: readonly PageToTake[], after: PageRef): PageToTake | null {
  const at = items.findIndex((p) => isSamePage(p, after))
  return [...items.slice(at + 1), ...items.slice(0, Math.max(at, 0))].find(waitsHere) ?? null
}

// ── words ───────────────────────────────────────────────────────────────────

/** The words of each reason (literal keys, so the i18n checks find them); `said` is the agent's own sentence. */
const REASON_KEYS: Record<Exclude<PageFlagReason, 'said'>, string> = {
  point: 'specs.takeOver.flag.point',
  rule: 'specs.takeOver.flag.rule',
  sections: 'specs.takeOver.flag.sections',
  sources: 'specs.takeOver.flag.sources',
  twice: 'specs.takeOver.flag.twice',
  asked: 'specs.takeOver.flag.asked',
  told: 'specs.takeOver.flag.told',
  cases: 'specs.takeOver.flag.cases',
  unlooked: 'specs.takeOver.flag.unlooked',
  edited: 'specs.takeOver.flag.edited',
}

export function flagWords(flag: PageFlag, t: T): string {
  if (flag.reason === 'said') return flag.text
  if (flag.reason === 'sources' && flag.text === '') return t('specs.takeOver.flag.sourceGone')
  if (flag.reason === 'rule' && flag.kind === 'unclear') return t('specs.takeOver.flag.ruleUnclear', { text: flag.text })
  if (flag.reason === 'edited' && flag.text === '') return t('specs.takeOver.flag.editedBySomebody')
  return t(REASON_KEYS[flag.reason], { text: flag.text })
}

const TYPE_KEYS: Record<AgentChatDocumentType, string> = {
  spec: 'specs.takeOver.type.spec',
  product: 'specs.takeOver.type.product',
  steering: 'specs.takeOver.type.steering',
  system_design: 'specs.takeOver.type.design',
  feature: 'specs.takeOver.type.feature',
  note: 'specs.takeOver.type.note',
}
export const typeWords = (page: Pick<PageToTake, 'documentType'>, t: T): string => t(TYPE_KEYS[page.documentType])

const n = (count: number) => ({ count, n: formatNumber(count) })
/** "Change of a page that exists, 3 places", or null for a new page. */
export const changeWords = (page: Pick<PageToTake, 'change'>, t: T): string | null => (page.change ? t('specs.takeOver.change.of', n(page.change.places)) : null)

/** "40 pages are written, and 2 are changed." */
export function writtenWords(items: readonly Pick<PageToTake, 'change'>[], more: number, t: T): string {
  const changed = items.filter((p) => p.change).length
  const written = items.length - changed + more
  if (changed === 0) return t('specs.takeOver.written', n(written))
  if (written === 0) return t('specs.takeOver.change.only', n(changed))
  return `${t('specs.takeOver.written', n(written))}${t('specs.takeOver.change.and', n(changed))}`
}

/** Where the page is, once it was made. */
export function madePath(orgSlug: string, projectKey: string, page: Pick<PageToTake, 'created'>): string | null {
  const c = page.created
  if (!c) return null
  switch (c.type) {
    case 'spec':
      return c.specSlug ? specPath(orgSlug, projectKey, c.specSlug) : null
    case 'feature':
      return c.name ? featurePath(orgSlug, projectKey, c.name) : null
    case 'system_design':
      return c.name ? designDocPath(orgSlug, projectKey, c.name) : null
    case 'product':
    case 'steering':
      return c.name ? projectDocPath(orgSlug, projectKey, c.name) : null
    default:
      return null
  }
}

// ── the page as a person changes it ─────────────────────────────────────────

/** A requirement with a heading of its own, and the lines that go with it when it is left out (1-based). */
export interface Leavable {
  anchor: SourceAnchor
  from: number
  to: number
}

/** The requirements of a page that can be left out. A rule of one line is taken out by deleting the line. */
export function leavable(markdown: string, kind: string): Leavable[] {
  const sections = new Map(specHeadings(specLines(markdown)).map((h) => [h.line, h]))
  return sourceAnchorsOf(markdown, kind).flatMap((anchor) => {
    const section = anchor.kind === 'requirement' && !anchor.isLine ? sections.get(anchor.line) : undefined
    return section ? [{ anchor, from: section.line, to: section.endLine }] : []
  })
}

/** What the places of a page are called on a button: a part by the words of its heading, the rest by its ID. */
export function placeWords(markdown: string, kind: string, places: readonly string[]): ReadonlyMap<string, string> {
  const parts = places.some((id) => id.startsWith('#')) ? new Map(sourceAnchorsOf(markdown, kind).map((a) => [a.id, a.text])) : null
  return new Map(places.map((id) => [id, (id.startsWith('#') && parts?.get(id)) || id.replace(/^#/, '')]))
}

/** The page without these requirements. */
export function withoutRequirements(markdown: string, kind: string, left: readonly string[]): string {
  if (left.length === 0) return markdown
  const ids = new Set(left)
  const gone = leavable(markdown, kind).filter((r) => ids.has(r.anchor.id))
  if (gone.length === 0) return markdown
  const lines = markdown.split('\n')
  return `${lines.filter((_, i) => !gone.some((r) => i + 1 >= r.from && i + 1 <= r.to)).join('\n').trimEnd()}\n`
}

/** What somebody changed on a page before they took it over. */
export interface OwnWords {
  /** The whole page as they wrote it, with the requirements that they left out. */
  text: string
  left: string[]
  kind: string
  /** The agent's text that it was made from (`textMark`). */
  from: string
}

/** Enough to see whether the agent's text is another one since. */
export function textMark(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return `${text.length}.${hash.toString(36)}`
}

/** The text to send for a page, or undefined to take the agent's as it is. */
export const textToSend = (own: OwnWords | null): string | undefined => (own ? withoutRequirements(own.text, own.kind, own.left) : undefined)
export const isTooLong = (text: string | undefined): boolean => text !== undefined && text.length > AGENT_CHAT_LIMITS.pageTextChars

// ── taking it over ──────────────────────────────────────────────────────────

/** Why a page was not taken over. What a person made of its text is said here, everything else as for any proposal. */
export function takeOverProblem(error: unknown): SpecsProblem {
  if (error instanceof NothingChanged) return { key: 'specs.takeOver.change.none' }
  if (error instanceof NotHereAnyMore) return { key: 'specs.takeOver.send.notHere' }
  const reason = reasonOf(error)
  if (reason === 'text_empty') return { key: 'specs.takeOver.empty' }
  if (reason === 'text_misfit') return { key: 'specs.takeOver.misfit' }
  return createProblem(error)
}

/** Why pages were not sent. */
export function sendProblem(error: unknown): SpecsProblem {
  const [code, reason] = [codeOf(error), reasonOf(error)]
  if (reason === 'closed_file') return { key: 'specs.takeOver.send.closedFile' }
  if (reason === 'may_not_take') return { key: 'specs.takeOver.send.mayNot' }
  if (reason === 'taken') return { key: 'specs.takeOver.send.taken' }
  if (code === 'not_found') return { key: 'specs.takeOver.send.gone' }
  return createProblem(error)
}

/** The same for many pages at once, and for taking them back. */
export function takeProblem(error: unknown, isChange = false): SpecsProblem {
  const [code, reason] = [codeOf(error), reasonOf(error)]
  if (isChange && code === 'conflict') return { key: 'specs.takeOver.change.none' }
  if (isChange && code === 'not_found') return { key: 'specs.takeOver.change.isGone' }
  if (isChange && code === 'proposal_applied') return { key: 'specs.takeOver.change.isThere' }
  if (reason === 'not_kept') return { key: 'specs.takeOver.all.notKept' }
  if (reason === 'looked_at') return { key: 'specs.takeOver.all.lookedAt' }
  if (reason === 'one_by_one') return { key: 'specs.takeOver.all.oneByOne' }
  if (code === 'proposal_applied' || reason === 'taken') return { key: 'specs.takeOver.all.wasThere' }
  if (code === 'forbidden') return { key: 'specs.takeOver.all.mayNot' }
  if (code === 'not_found') return { key: 'specs.takeOver.all.pageGone' }
  return takeOverProblem(error)
}

/** "40 pages are in the project now, with their text, and 2 pages are changed." */
export function takenWords(pages: readonly Pick<PageTakePage, 'isChange' | 'state'>[], t: T): string {
  const there = pages.filter((p) => p.state === 'taken' || p.state === 'stays')
  const changed = there.filter((p) => p.isChange).length
  const made = there.length - changed
  return [...(made > 0 ? [t('specs.takeOver.all.done', n(made))] : []), ...(changed > 0 ? [t('specs.takeOver.all.changed', n(changed))] : [])].join(' ')
}

/** Why a page was not taken back. */
export const STAYS_KEYS: Record<PageStaysReason, string> = {
  text: 'specs.takeOver.stays.text',
  comment: 'specs.takeOver.stays.comment',
  work: 'specs.takeOver.stays.work',
  under: 'specs.takeOver.stays.under',
  deleted: 'specs.takeOver.stays.deleted',
  used: 'specs.takeOver.stays.used',
}

export type Took =
  /** It is in the project. `short`: parts of the agent's text that such a page cannot hold; `sourcesLeft`: sources that found no place. */
  | { is: 'taken'; short: number; sourcesLeft: number }
  /** Somebody else, or this person in another tab, was faster. `ownWordsLeft`: what was changed here is not in it. */
  | { is: 'there'; ownWordsLeft: boolean }

/** One key for one page with the same words: the answer to a press that was lost on its way comes back with the next press. */
const keys = new Map<string, string>()
function keyFor(page: PageRef, text: string | undefined): string {
  const of = `${pageKey(page)} ${text === undefined ? '' : textMark(text)}`
  const key = keys.get(of) ?? createIdempotencyKey()
  keys.set(of, key)
  return key
}

export interface ProjectAt {
  orgId: string
  projectId: string
}

/** Out of an own chat, or (BIG-3) as a page that was sent to the reader, whose chat stays shut. */
async function apply(client: SpecsClient, { orgId, projectId }: ProjectAt, page: PageToTake, text: string | undefined): Promise<AgentChatApplied | null> {
  const { messageId, proposalId } = page
  const options = { idempotencyKey: keyFor(page, text) }
  const words = text === undefined ? {} : { text }
  if (isSentHere(page)) {
    try {
      return (await client.call('specs.sentPages.take', { params: { orgId, projectId, messageId, proposalId }, body: words }, options)).applied
    } catch (error) {
      throw codeOf(error) === 'not_found' ? new NotHereAnyMore() : error
    }
  }
  return (await client.call('specs.agentChats.apply', { params: { orgId, chatId: page.chatId!, messageId }, body: { proposalId, ...words } }, options)).proposal.applied
}

/**
 * Takes a page over: the agent's text, or the person's own words for it. A page that was made before with its text as suggestions gets
 * them accepted. A second press, here or in another tab, makes no second page.
 */
export async function takeOver(client: SpecsClient, at: ProjectAt, page: PageToTake, own: OwnWords | null): Promise<Took> {
  const { orgId } = at
  if (page.change) return takeChange(client, at, page)
  if (page.state === 'text_waits') {
    // deciding twice changes nothing, so this route takes no key
    const { decided, skipped } = await client.call('specs.suggestions.decide', { params: { orgId, documentId: page.created!.id }, body: { decision: 'accept', ids: page.suggestionIds } })
    if (decided.length === 0 && skipped.every((s) => s.reason === 'already_decided')) return { is: 'there', ownWordsLeft: false }
    return { is: 'taken', short: skipped.filter((s) => s.reason !== 'already_decided').length, sourcesLeft: 0 }
  }
  const text = textToSend(own)
  try {
    const applied = await apply(client, at, page, text)
    return { is: 'taken', short: applied?.skipped ?? 0, sourcesLeft: applied?.sourcesLeft ?? 0 }
  } catch (error) {
    if (codeOf(error) === 'proposal_applied') return { is: 'there', ownWordsLeft: text !== undefined }
    throw error
  }
}

/** No place of a change could be changed: its words are others by now. */
class NothingChanged extends Error {}
/** Whoever sent it took it back, or sent it to somebody else, or their chat was deleted. */
class NotHereAnyMore extends Error {}

/**
 * A change of a page that exists: its places become suggestions, and are accepted at once. When the second request does not arrive, the
 * suggestions wait on the page, and the row says so.
 */
async function takeChange(client: SpecsClient, at: ProjectAt, page: PageToTake): Promise<Took> {
  const { orgId } = at
  const accept = (ids: readonly string[]) => client.call('specs.suggestions.decide', { params: { orgId, documentId: page.change!.documentId }, body: { decision: 'accept', ids: [...ids] } })
  let applied: AgentChatApplied | null = null
  try {
    if (page.state === 'waits') applied = await apply(client, at, page, undefined)
  } catch (error) {
    if (codeOf(error) === 'proposal_applied') return { is: 'there', ownWordsLeft: false }
    throw error
  }
  const ids = applied?.suggestionIds ?? page.suggestionIds
  const { decided, skipped } = ids.length === 0 ? { decided: [], skipped: [] } : await accept(ids)
  const left = skipped.filter((s) => s.reason !== 'already_decided').length
  const short = (applied?.skipped ?? 0) + left
  if (decided.length === 0 && short > 0) throw new NothingChanged()
  if (decided.length === 0) return { is: 'there', ownWordsLeft: false }
  return { is: 'taken', short, sourcesLeft: applied?.sourcesLeft ?? 0 }
}
