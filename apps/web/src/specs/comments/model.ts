/**
 * What the Comments panel shows, without React (SPC-05 step 5): the filters (open, resolved, mine, mentions me), the
 * order of threads (where their text is in the document, then when they were started), who wrote a comment (a source
 * badge for programs, "Deleted user" once the account is gone), the `@` the caret is in while typing a mention, the
 * link of a thread, the sentence of a failed call, and drafts kept in `sessionStorage` (a convenience: they survive a
 * reload, and a sign-in that ended by itself (`shell/kept-typing.ts`), nothing more).
 */
import { writtenSince } from '@nexgile/ui/after-sending'
import { isFromPage } from '@nexgile/shared/specs/comment-author'
import { COMMENT_LIMITS, COMMENT_MENTION, commentMention, type SpecComment, type SpecCommentThread } from '@nexgile/platform-client'
import { COMMENT_DRAFT_PREFIX } from '../../security/clear-browser-data'
import { createDraftTabs, DRAFT_TABS_CHANNEL, forgetIn, type DraftTabs, type SentDraft } from './draft-tabs'
import { codeOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { folded } from '../../shell/find-words'
import { steadyStorage } from '../../shell/steady-storage'
import { byName } from '../by-name'
import { limitWords, planWords } from '../refusal-words'
import { documentAddress, threadHref } from '../paths'
import { personalDataErrorKey } from '../personal-data/model'
import type { SpecsProblem } from '../specs-errors'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export type CommentFilter = 'open' | 'resolved' | 'mine' | 'mentions'
export const COMMENT_FILTERS: readonly CommentFilter[] = ['open', 'resolved', 'mine', 'mentions']

export const FILTER_KEYS: Readonly<Record<CommentFilter, string>> = {
  open: 'specs.comments.panel.filterOpen',
  resolved: 'specs.comments.panel.filterResolved',
  mine: 'specs.comments.panel.filterMine',
  mentions: 'specs.comments.panel.filterMentions',
}

/**
 * Whether `thread` is in the list `filter` shows to `userId`. Mine and Mentions me hold open threads only. A change that
 * somebody made on a published page (SRC-18) is not theirs, though they stand behind it in the records.
 */
export function inFilter(thread: SpecCommentThread, filter: CommentFilter, userId: string): boolean {
  switch (filter) {
    case 'open':
      return thread.status === 'open'
    case 'resolved':
      return thread.status === 'resolved'
    case 'mine':
      return thread.status === 'open' && (thread.comments.some((c) => c.authorUserId === userId && !isFromPage(c)) || (thread.createdBy === userId && !thread.comments.some(isFromPage)))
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

/** Up to this many comments a thread is shown whole when it opens; of a longer one, these last ones are. */
const WHOLE_UP_TO = 8
const LAST_ONES = 4

/**
 * A long thread opens with its first comment, a button for what follows, and the last ones: from the one before the first that is new to the
 * person (`newFrom`), or the last few. Answers the comment behind that button; null: all of it is shown.
 */
export function firstAfterGap(comments: ReadonlyArray<Pick<SpecComment, 'id'>>, newFrom: string | null): string | null {
  if (comments.length <= WHOLE_UP_TO) return null
  const fresh = comments.findIndex((c) => c.id === newFrom)
  const at = Math.min(fresh === -1 ? comments.length : fresh - 1, comments.length - LAST_ONES)
  // a button for one or two of them is not worth a press
  return at > 3 ? comments[at]!.id : null
}

/** Who wrote a comment, in words. */
export { commentAuthor } from '@nexgile/shared/specs/comment-author'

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

/** The mention being typed: the `@` before the caret and what follows it, when no space or line ends it yet. An input method writes it wide ("＠"). */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const at = Math.max(before.lastIndexOf('@'), before.lastIndexOf('＠'))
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
  /** Deleted their account: named where they are mentioned already, and offered no more. */
  gone?: true
}

/** RVW-6: `@agent`, which asks the agent about the comment. It is no person: the body has it as it is typed. */
export const AGENT: MentionCandidate = { userId: 'agent', name: 'agent' }

/** Who can be mentioned in a comment on a document, and who from outside reads it (docs/specs/comments.md#only-for-members). */
export interface CommentPeople {
  mention: readonly MentionCandidate[]
  /** A guest may open the document, or somebody was invited to it. Never said to a guest. */
  guestsRead: boolean
  /** Those of `mention` who are guests: none is mentioned in a comment for members only. */
  guests: ReadonlySet<string>
  /** They could not be read: whom one can mention and whether guests read is not known, which is not the same as nobody. */
  unread?: UnreadPeople | undefined
}
export interface UnreadPeople {
  error: unknown
  problem: SpecsProblem
  again(): void
}
export const NOBODY: CommentPeople = { mention: [], guestsRead: false, guests: new Set() }

/** Whom a comment for members only can mention. A guest who wrote on the document is on no list of the project's people (`withAuthors`), so its writers are not added. */
export const membersOf = (people: CommentPeople): readonly MentionCandidate[] => people.mention.filter((p) => !people.guests.has(p.userId))

/**
 * `people` with those who wrote in `threads` beside them: a guest of the document (SGN-2) is on no list of the project's
 * people, but may be mentioned where they read, and everybody who reads the comments sees their name already.
 */
export function withAuthors(people: readonly MentionCandidate[], threads: readonly Pick<SpecCommentThread, 'comments'>[]): readonly MentionCandidate[] {
  const known = new Set(people.map((p) => p.userId))
  const authors: MentionCandidate[] = []
  for (const { comments } of threads)
    for (const { authorUserId, authorName } of comments) {
      if (!authorUserId || !authorName || known.has(authorUserId)) continue
      known.add(authorUserId)
      authors.push({ userId: authorUserId, name: authorName })
    }
  return authors.length === 0 ? people : [...people, ...authors]
}

/** Whether `@` and `query` can become `@agent`. */
export const isAgentTyped = (query: string): boolean => AGENT.name.startsWith(query.toLowerCase())

/** How many people `@` shows: of more, the list says that there are others. */
export const MENTIONS_SHOWN = 8

/** The candidates whose name has a word starting with `query` (letter case, accents and apostrophes aside), at most `max`, by name. */
export function mentionCandidates(people: readonly MentionCandidate[], query: string, max = MENTIONS_SHOWN): MentionCandidate[] {
  const q = folded(query.trim())
  const starts = (name: string) => name.startsWith(q) || name.split(/\s+/).some((word) => word.startsWith(q))
  return byName(people.filter((p) => !p.gone && (q === '' || starts(folded(p.name)))), (p) => p.name).slice(0, max)
}

/**
 * A letter or digit that goes on the name it stands behind: "@Ben" and an "s" would be another name. A letter of a script
 * without spaces does not: in "@张敏请确认" the next word begins right behind the name.
 */
const NAME_GOES_ON = '(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}])[\\p{L}\\p{N}_]'
const goesOn = new RegExp(`^${NAME_GOES_ON}`, 'u')

/** Whom each name written with an `@` in a text box stands for. */
export type NamedPeople = Readonly<Record<string, string>>

/** A comment as its box shows it: a mention is "@Ben Ortiz" there, not the `@[Ben Ortiz](user:<id>)` of the body. */
export interface ShownComment {
  text: string
  named: NamedPeople
}

export const NO_COMMENT: ShownComment = { text: '', named: {} }

/** The mention of `person` as the box shows it. Two people of one name: the second keeps the body's form, which tells them apart. */
function named(person: MentionCandidate, before: NamedPeople): { mention: string; named: NamedPeople } {
  const written = commentMention(person.userId, person.name)
  const name = written.slice(2, written.lastIndexOf(']('))
  if (Object.hasOwn(before, name) && before[name] !== person.userId) return { mention: written, named: before }
  return { mention: `@${name}`, named: { ...before, [name]: person.userId } }
}

/** What stands in the box once `sent` is away: what was written behind it meanwhile, with its mentions. */
export function commentSince(sent: ShownComment, now: ShownComment): ShownComment {
  const text = writtenSince(sent.text, now.text)
  return text === '' ? NO_COMMENT : { ...now, text }
}

/** What the box shows of a body: a kept draft, or the comment that is edited. */
export function shownComment(body: string): ShownComment {
  let people: NamedPeople = {}
  const text = body.replace(COMMENT_MENTION, (written, name: string, userId: string, at: number) => {
    if (goesOn.test(body.slice(at + written.length)) || /[\w.]$/.test(body.slice(0, at))) return written
    const shown = named({ userId, name }, people)
    people = shown.named
    return shown.mention
  })
  return { text, named: people }
}

/** The body of what stands in the box, as the server reads it. */
export function writtenComment({ text, named: people }: ShownComment): string {
  // the longest first: "Ana Silva" is not "Ana" and a word
  const names = Object.keys(people).sort((a, b) => b.length - a.length)
  if (names.length === 0) return text
  const mention = new RegExp(`(?<![\\w.])@(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?!${NAME_GOES_ON})`, 'gu')
  return text.replace(mention, (_, name: string) => commentMention(people[name]!, name))
}

/** The mention being typed in the box; none behind a name that was picked. */
export function mentionTyped({ text, named: people }: ShownComment, caret: number): { start: number; query: string } | null {
  const query = mentionQuery(text, caret)
  if (query && Object.keys(people).some((name) => query.query.startsWith(name) && !goesOn.test(query.query.slice(name.length)))) return null
  return query
}

/** The box with the mention being typed (from `start` to `caret`) replaced by `person`'s (or by `AGENT`); the caret after it. */
export function insertMention(shown: ShownComment, start: number, caret: number, person: MentionCandidate): ShownComment & { caret: number } {
  const added = person === AGENT ? { mention: `@${AGENT.name}`, named: shown.named } : named(person, shown.named)
  const mention = `${added.mention} `
  return { text: shown.text.slice(0, start) + mention + shown.text.slice(caret), named: added.named, caret: start + mention.length }
}

/** The box with a mention of `person` at its end (people picked from a list beside it). */
export function appendMention(shown: ShownComment, person: MentionCandidate): ShownComment {
  const end = shown.text + (shown.text && !/\s$/.test(shown.text) ? ' ' : '')
  const { text, named: people } = insertMention({ ...shown, text: end }, end.length, end.length, person)
  return { text, named: people }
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
  return threadHref(documentAddress(location, kind), threadId)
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

/** RVW-1: the open thread that says the same, when a comment with a kind was refused for it. */
export function existingThreadOf(error: unknown): string | null {
  return codeOf(error) === 'conflict' && reasonOf(error) === 'finding_exists' ? (detailString(error, 'threadId') ?? null) : null
}

/** The sentence of a failed comment call; anything not listed (a 5xx, no answer) is `notSent`, with Retry. `membersOnly`: the comment is for members only, where a guest cannot be mentioned. */
export function commentErrorKey(error: unknown, membersOnly = false): string {
  const code = codeOf(error)
  if (code === 'conflict' && reasonOf(error) === 'guest_in_thread') return 'specs.comments.errors.guestInThread'
  if (existingThreadOf(error)) return 'specs.comments.errors.findingExists'
  if (code === 'mention_not_member' && membersOnly) return 'specs.comments.errors.guestMentioned'
  if (code && Object.hasOwn(COMMENT_ERROR_KEYS, code)) return COMMENT_ERROR_KEYS[code]!
  if (statusOf(error) === 429) return COMMENT_ERROR_KEYS.rate_limited!
  const personalData = personalDataErrorKey(error)
  if (personalData) return personalData
  return 'specs.comments.errors.notSent'
}

/** The same, with how many there can be of what is full. */
export function commentProblem(error: unknown, membersOnly = false): { key: string; values?: Record<string, string | number> } {
  return limitWords(error) ?? planWords(error) ?? { key: commentErrorKey(error, membersOnly) }
}

/** RVW-2: the kind that a new comment is written with, kept beside its words. */
export const kindKey = (documentId: string) => `${COMMENT_DRAFT_PREFIX}${documentId}.new.kind`

/** Where a draft is kept: per document, and per thread (`new` for a new thread). */
export const draftKey = (documentId: string, threadId: string | null) => `${COMMENT_DRAFT_PREFIX}${documentId}.${threadId ?? 'new'}`

/** Where it is kept that the new comment of a document is for members only: its words that come back after a reload are not suddenly for guests. */
export const audienceKey = (documentId: string) => `${draftKey(documentId, null)}.members`

/** PGE-3: where the person's words for the document are not sent: a thread by its id, or `new`; null when there are none. */
export function unsentIn(drafts: Pick<DraftStore, 'get'>, documentId: string, threads: ReadonlyArray<{ id: string }>, isWritingNew: boolean): string | null {
  if (isWritingNew && drafts.get(draftKey(documentId, null)).trim() !== '') return 'new'
  return threads.find(({ id }) => drafts.get(draftKey(documentId, id)).trim() !== '')?.id ?? null
}

export interface DraftStore {
  get(key: string): string
  set(key: string, text: string): void
  /** The draft was sent: a tab that was copied from this one forgets the same words (`draft-tabs.ts`). */
  sent?(key: string, text: string): void
  /** Told of a draft that another tab sent. */
  onSent?(listener: (sent: SentDraft) => void): () => void
}

/** Drafts in `sessionStorage`, or in memory where it cannot be used (a private window that refuses it). */
export function sessionDrafts(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = steadyStorage('session'), tabs: DraftTabs = draftTabs()): DraftStore {
  // only what the storage refused: another part of the page, or another tab's word, may empty it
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
      if (!storage) return
      try {
        if (text === '') storage.removeItem(key)
        else storage.setItem(key, text.slice(0, COMMENT_LIMITS.bodyChars + 1000))
        memory.delete(key)
      } catch {
        // kept in memory only
      }
    },
    sent: (key, text) => tabs.tell({ key, text }),
    onSent: (listener) => tabs.subscribe(listener),
  }
}

let tabsOfBrowser: DraftTabs | null = null
function draftTabs(): DraftTabs {
  tabsOfBrowser ??= createDraftTabs(typeof window === 'undefined' || typeof BroadcastChannel !== 'function' ? null : new BroadcastChannel(DRAFT_TABS_CHANNEL), forgetIn(steadyStorage('session')))
  return tabsOfBrowser
}
