/**
 * What the Comments panel shows, without React (SPC-05 step 5): the filters (open, resolved, mine, mentions me), the
 * order of threads (where their text is in the document, then when they were started), who wrote a comment (a source
 * badge for programs, "Deleted user" once the account is gone), the `@` the caret is in while typing a mention, the
 * link of a thread, the sentence of a failed call, and drafts kept in `sessionStorage` (a convenience: they survive a
 * reload, nothing more).
 */
import { COMMENT_LIMITS, commentMention, type SpecComment, type SpecCommentThread } from '@nexgile/platform-client'
import { codeOf, statusOf } from '../../shell/errors'
import { personalDataErrorKey } from '../personal-data/model'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export type CommentFilter = 'open' | 'resolved' | 'mine' | 'mentions'
export const COMMENT_FILTERS: readonly CommentFilter[] = ['open', 'resolved', 'mine', 'mentions']

export const FILTER_KEYS: Readonly<Record<CommentFilter, string>> = {
  open: 'specs.comments.panel.filterOpen',
  resolved: 'specs.comments.panel.filterResolved',
  mine: 'specs.comments.panel.filterMine',
  mentions: 'specs.comments.panel.filterMentions',
}

/** Whether `thread` is in the list `filter` shows to `userId`. Mine and Mentions me hold open threads only. */
export function inFilter(thread: SpecCommentThread, filter: CommentFilter, userId: string): boolean {
  switch (filter) {
    case 'open':
      return thread.status === 'open'
    case 'resolved':
      return thread.status === 'resolved'
    case 'mine':
      return thread.status === 'open' && (thread.createdBy === userId || thread.comments.some((c) => c.authorUserId === userId))
    case 'mentions':
      return thread.status === 'open' && thread.comments.some((c) => c.mentions.includes(userId))
  }
}

/**
 * Threads in document order: those placed in the document by where their text starts, then the others (whole-document
 * threads, orphaned ones, ranges not placed yet) by when they were started.
 */
export function inDocumentOrder<T extends Pick<SpecCommentThread, 'id' | 'createdAt'>>(threads: readonly T[], positions: ReadonlyMap<string, number>): T[] {
  return [...threads].sort((a, b) => {
    const pa = positions.get(a.id)
    const pb = positions.get(b.id)
    if (pa !== undefined && pb !== undefined && pa !== pb) return pa - pb
    if (pa !== undefined && pb === undefined) return -1
    if (pa === undefined && pb !== undefined) return 1
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1
  })
}

/** Who wrote a comment, in words: the person, "Deleted user", or the program acting for them (an automation: by name, and the person it runs as). */
export function commentAuthor(comment: Pick<SpecComment, 'source' | 'sourceRef' | 'authorName' | 'authorUserId'>, t: Translate): string {
  const person = comment.authorUserId === null ? t('specs.comments.deletedUser') : (comment.authorName ?? t('specs.comments.someone'))
  switch (comment.source) {
    case 'agent':
      return t('specs.comments.source.agent', { name: person })
    case 'automation':
      // SYNC-1.2: the automation by name and the person it runs as, whose access the comment was written with; AUTO-3:
      // a Test run's comment says so
      if (comment.sourceRef.testRun === true) {
        return comment.sourceRef.automationName
          ? t('specs.comments.source.automationNamedTest', { name: comment.sourceRef.automationName, person })
          : t('specs.comments.source.automationTest', { person })
      }
      return comment.sourceRef.automationName ? t('specs.comments.source.automationNamed', { name: comment.sourceRef.automationName, person }) : t('specs.comments.source.automation', { person })
    case 'mcp':
      return comment.sourceRef.clientName ? t('specs.comments.source.mcpNamed', { name: person, client: comment.sourceRef.clientName }) : t('specs.comments.source.mcp', { name: person })
    case 'api':
      return comment.sourceRef.tokenName ? t('specs.comments.source.apiNamed', { name: person, token: comment.sourceRef.tokenName }) : t('specs.comments.source.api', { name: person })
    default:
      return person
  }
}

/** The badge a program's comment carries (none for a person). */
export function commentBadge(comment: Pick<SpecComment, 'source'>): string | null {
  switch (comment.source) {
    case 'agent':
      return 'specs.comments.badge.agent'
    case 'automation':
      return 'specs.comments.badge.automation'
    case 'mcp':
      return 'specs.comments.badge.mcp'
    case 'api':
      return 'specs.comments.badge.api'
    default:
      return null
  }
}

/** The mention being typed: the `@` before the caret and what follows it, when no space or line ends it yet. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const at = before.lastIndexOf('@')
  if (at === -1) return null
  // an @ inside a word (an email address) is not a mention
  if (at > 0 && /[\w.]/.test(before[at - 1] ?? '')) return null
  const query = before.slice(at + 1)
  if (query.length > 40 || /[\n\r@[\]()]/.test(query) || /\s\s/.test(query)) return null
  return { start: at, query }
}

export interface MentionCandidate {
  userId: string
  name: string
}

/** The candidates whose name has a word starting with `query` (any case), at most `max`, by name. */
export function mentionCandidates(people: readonly MentionCandidate[], query: string, max = 8): MentionCandidate[] {
  const q = query.trim().toLowerCase()
  return people
    .filter((p) => q === '' || p.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)) || p.name.toLowerCase().startsWith(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, max)
}

/** `text` with the mention being typed (from `start` to `caret`) replaced by `person`'s; the caret after it. */
export function insertMention(text: string, start: number, caret: number, person: MentionCandidate): { text: string; caret: number } {
  const token = `${commentMention(person.userId, person.name)} `
  return { text: text.slice(0, start) + token + text.slice(caret), caret: start + token.length }
}

/** How many characters are left of a body (negative past the limit). */
export function charactersLeft(body: string): number {
  return COMMENT_LIMITS.bodyChars - body.trim().length
}

/**
 * The address of a thread: the spec page of its document with `?thread=<id>` (SPC-16's route,
 * `/o/:orgSlug/specs/:projectKey/s/:specSlug/:doc`), from the page the person is on.
 */
export function threadLink(location: Pick<Location, 'origin' | 'pathname'>, kind: string, threadId: string): string {
  const m = /^(\/o\/[^/]+\/specs\/[^/]+\/s\/[^/]+)(?:\/[^/]+)?\/?$/.exec(location.pathname)
  const base = m ? `${m[1]}/${encodeURIComponent(kind)}` : location.pathname
  return `${location.origin}${base}?thread=${encodeURIComponent(threadId)}`
}

/** The `thread` of an address, when it is an id. */
export function threadOfSearch(search: string): string | null {
  const thread = new URLSearchParams(search).get('thread')
  return thread && /^[A-Za-z0-9_-]{1,64}$/.test(thread) ? thread : null
}

export const COMMENT_ERROR_KEYS: Readonly<Record<string, string>> = {
  secret_in_comment: 'specs.comments.errors.secretInComment',
  mention_not_member: 'specs.comments.errors.mentionNotMember',
  too_many_mentions: 'specs.comments.errors.tooManyMentions',
  edit_window_closed: 'specs.comments.errors.editWindowClosed',
  anchor_not_found: 'specs.comments.errors.anchorNotFound',
  anchor_ambiguous: 'specs.comments.errors.anchorNotFound',
  limit_reached: 'specs.comments.errors.limitReached',
  rate_limited: 'specs.comments.errors.rateLimited',
  validation_failed: 'specs.comments.errors.invalid',
  forbidden: 'specs.comments.errors.forbidden',
  not_found: 'specs.comments.errors.gone',
}

/** The sentence of a failed comment call; anything not listed (a 5xx, no answer) is `notSent`, with Retry. */
export function commentErrorKey(error: unknown): string {
  const code = codeOf(error)
  if (code && Object.hasOwn(COMMENT_ERROR_KEYS, code)) return COMMENT_ERROR_KEYS[code]!
  if (statusOf(error) === 429) return COMMENT_ERROR_KEYS.rate_limited!
  const personalData = personalDataErrorKey(error)
  if (personalData) return personalData
  return 'specs.comments.errors.notSent'
}

export const DRAFT_PREFIX = 'nexgile.specs.comment.draft.'

/** Where a draft is kept: per document, and per thread (`new` for a new thread). */
export const draftKey = (documentId: string, threadId: string | null) => `${DRAFT_PREFIX}${documentId}.${threadId ?? 'new'}`

export interface DraftStore {
  get(key: string): string
  set(key: string, text: string): void
}

/** Drafts in `sessionStorage`, or in memory where it cannot be used (a private window that refuses it). */
export function sessionDrafts(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = safeSessionStorage()): DraftStore {
  const memory = new Map<string, string>()
  return {
    get(key) {
      try {
        return storage?.getItem(key) ?? memory.get(key) ?? ''
      } catch {
        return memory.get(key) ?? ''
      }
    },
    set(key, text) {
      memory.set(key, text)
      try {
        if (text === '') storage?.removeItem(key)
        else storage?.setItem(key, text.slice(0, COMMENT_LIMITS.bodyChars + 1000))
      } catch {
        // kept in memory only
      }
    },
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}
