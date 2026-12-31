/**
 * BIG-2: what **Take over** says and does with the pages that the agent wrote, without React: the address, the groups of the list, the words
 * of a flag, the page without what a person left out of it, and the request that takes it over.
 */
import {
  AGENT_CHAT_LIMITS,
  createIdempotencyKey,
  type AgentChatDocumentType,
  type PageFlag,
  type PageFlagReason,
  type PageToTake,
} from '@nexgile/platform-client'
import { specHeadings, specLines } from '@nexgile/spec-model/grammar/spec/lines'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { featurePath, designDocPath, isDocumentId, projectDocPath, specPath } from '../paths'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeOf, reasonOf } from '../../shell/errors'
import { createProblem } from '../recovery/model'
import type { SpecsProblem } from '../specs-errors'

type T = (key: string, values?: Record<string, unknown>) => string

// ── the address ─────────────────────────────────────────────────────────────

export type PagesOf = { chat: string; answer: string | null } | { run: string }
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

/** What the address asks for; null when it names no chat and no run. */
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
  return chat ? { of: { chat, answer: id('answer') }, page } : null
}

export const pageKey = ({ messageId, proposalId }: PageRef): string => `${messageId}.${proposalId}`
export const isSamePage = (a: PageRef, b: PageRef): boolean => a.messageId === b.messageId && a.proposalId === b.proposalId

// ── the list ────────────────────────────────────────────────────────────────

/** Whether somebody can take it over now. */
export const waits = (page: Pick<PageToTake, 'state'>): boolean => page.state === 'waits' || page.state === 'text_waits'

/** Whether what it says can be read before it is a page of the project: of an own chat, or (WHL-3) of a run with a tree, which everybody reads. */
export const mayReadPage = (page: Pick<PageToTake, 'of' | 'chatId' | 'mayRead'>): boolean => page.mayRead === true || (page.of === null && page.chatId !== null)

export interface PageGroups {
  /** They wait, and somebody should look at them first. */
  flagged: PageToTake[]
  /** They wait, and nothing speaks against them. */
  clean: PageToTake[]
  /** Still being written, or in an answer to somebody else. */
  others: PageToTake[]
  taken: PageToTake[]
  gone: PageToTake[]
}

/** The pages in the order in which the server lists them. */
export function groupsOf(items: readonly PageToTake[]): PageGroups {
  const of = (is: (page: PageToTake) => boolean) => items.filter(is)
  return {
    flagged: of((p) => waits(p) && p.flags > 0),
    clean: of((p) => waits(p) && p.flags === 0),
    others: of((p) => p.state === 'writing' || p.state === 'not_yours'),
    taken: of((p) => p.state === 'taken'),
    gone: of((p) => p.state === 'gone'),
  }
}

/** The page that comes next for somebody who reads one after the other: the next one that waits, from this one on and then from the top. */
export function nextWaiting(items: readonly PageToTake[], after: PageRef): PageToTake | null {
  const at = items.findIndex((p) => isSamePage(p, after))
  return [...items.slice(at + 1), ...items.slice(0, Math.max(at, 0))].find(waits) ?? null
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
}

export function flagWords(flag: PageFlag, t: T): string {
  if (flag.reason === 'said') return flag.text
  if (flag.reason === 'sources' && flag.text === '') return t('specs.takeOver.flag.sourceGone')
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
  const reason = reasonOf(error)
  if (reason === 'text_empty') return { key: 'specs.takeOver.empty' }
  if (reason === 'text_misfit') return { key: 'specs.takeOver.misfit' }
  return createProblem(error)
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

/**
 * Takes a page over: the agent's text, or the person's own words for it. A page that was made before with its text as suggestions gets
 * them accepted. A second press, here or in another tab, makes no second page.
 */
export async function takeOver(client: SpecsClient, orgId: string, page: PageToTake, own: OwnWords | null): Promise<Took> {
  if (page.state === 'text_waits') {
    // deciding twice changes nothing, so this route takes no key
    const { decided, skipped } = await client.call('specs.suggestions.decide', { params: { orgId, documentId: page.created!.id }, body: { decision: 'accept', ids: page.suggestionIds } })
    if (decided.length === 0 && skipped.every((s) => s.reason === 'already_decided')) return { is: 'there', ownWordsLeft: false }
    return { is: 'taken', short: skipped.filter((s) => s.reason !== 'already_decided').length, sourcesLeft: 0 }
  }
  const text = textToSend(own)
  try {
    const { proposal } = await client.call(
      'specs.agentChats.apply',
      { params: { orgId, chatId: page.chatId!, messageId: page.messageId }, body: { proposalId: page.proposalId, ...(text === undefined ? {} : { text }) } },
      { idempotencyKey: keyFor(page, text) },
    )
    return { is: 'taken', short: proposal.applied?.skipped ?? 0, sourcesLeft: proposal.applied?.sourcesLeft ?? 0 }
  } catch (error) {
    if (codeOf(error) === 'proposal_applied') return { is: 'there', ownWordsLeft: text !== undefined }
    throw error
  }
}
