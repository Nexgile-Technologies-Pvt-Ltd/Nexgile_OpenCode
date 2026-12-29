/**
 * EDT-2: the review bar without React. It steps through the document's pending suggestions one at a time ("2 / 9"),
 * under the Suggestions panel's filters (author and source) and the address's (an agent chat's `?chat=`, EDT-1; a drift
 * check's `?drift=`, SAG-06; one answer for several differences, `?job=`, DFT-6), accepts or rejects the one shown and moves on, and opens the next document with pending
 * suggestions under the same filter (`specs.suggestions.pendingDocuments`), whose address carries the filter
 * (`?author=`, `?source=`, `?chat=`, `?drift=`, `?job=`, `?recovery=`).
 *
 * The bar steps through suggestions whose marks are in the document now (one whose marks have not arrived cannot be
 * shown), in document order, leaving out the ones this page decided and is waiting to see go.
 */
import { SUGGESTION_SOURCES, type PendingDocumentsQuery, type PendingSuggestionsDocument, type Suggestion, type SuggestionSource } from '@nexgile/platform-client'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { shownText } from '../editor/shown-text'
import { documentPath } from '../agent/chat/answer-changes'
import type { ChatPlace } from '../agent/chat/answer'
import { driftFilterOf } from '../drift/model'
import { authorOf, chatFilterOf, driftCheckName, jobFilterOf, recoveryFilterOf, matches, ofAgentChat, ofAgentJob, ofDriftCheck, shortChange, sourceBadge, type FilterOptions, type PanelFilter } from './panel-model'

/** The filters the panel and the bar share, per document: the panel's two and the address's three. */
export interface ReviewFilters extends PanelFilter {
  /** An Ask the agent chat (EDT-1), from `?chat=`. */
  chat: string | null
  /** A drift check (SAG-06), from `?drift=`. */
  drift: string | null
  /** The agent job that wrote them (DFT-6: the changes of one answer for several differences), from `?job=`. */
  job: string | null
  /**
   * OLD-1: a run that wrote documents from the code, from `?recovery=`: the bar goes through its documents and no others. Which of the agent's
   * changes in the open document are its own only the server knows, so here it lets all of them through.
   */
  recovery: string | null
}

export const NO_REVIEW_FILTERS: ReviewFilters = { author: null, source: null, chat: null, drift: null, job: null, recovery: null }

const REVIEW_FILTERS = ['author', 'source', 'chat', 'drift', 'job', 'recovery'] as const

/** The filters as one word, by which an answer is told to be of these and not of others. */
export const filtersKeyOf = (filters: ReviewFilters): string => REVIEW_FILTERS.map((name) => filters[name] ?? '').join('|')
export const isFiltered = (filters: ReviewFilters): boolean => REVIEW_FILTERS.some((name) => filters[name] !== null)

/** Whose changes are counted over all their documents ("196 accepted"): a chat's, those of one answer, or a run's; null: each document for itself. */
export const countedAsOne = (filters: ReviewFilters): string | null => filters.chat ?? filters.job ?? filters.recovery

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The filters an address names (`?author=<user id>&source=agent&chat=<id>&drift=<id>&job=<id>&recovery=<id>`); anything else is no filter. */
export function reviewFiltersOf(search: string): ReviewFilters {
  const params = new URLSearchParams(search)
  const author = params.get('author')
  const source = params.get('source')
  return {
    author: author && ID.test(author) ? author.toLowerCase() : null,
    source: source && (SUGGESTION_SOURCES as readonly string[]).includes(source) ? (source as SuggestionSource) : null,
    chat: chatFilterOf(search),
    drift: driftFilterOf(search),
    job: jobFilterOf(search),
    recovery: recoveryFilterOf(search),
  }
}

/** `search` with the filters' parameters set (or removed when a filter is off); the other parameters stay. */
export function withReviewFilters(search: string, filters: ReviewFilters): string {
  const params = new URLSearchParams(search)
  for (const name of REVIEW_FILTERS) {
    const value = filters[name]
    if (value === null) params.delete(name)
    else params.set(name, value)
  }
  const out = params.toString()
  return out ? `?${out}` : ''
}

/** Whether a suggestion is one the filters let through. */
export function passes(record: Suggestion, filters: ReviewFilters): boolean {
  return matches(record, filters) && ofAgentChat(record, filters.chat) && ofDriftCheck(record, filters.drift) && ofAgentJob(record, filters.job)
}

/**
 * What the bar steps through: the pending suggestions (in document order) the filters let through whose marks are in
 * the document now, without the ones this page decided.
 */
export function reviewList(pending: readonly Suggestion[], filters: ReviewFilters, inDocument: ReadonlySet<string>, decided: ReadonlySet<string> = new Set()): Suggestion[] {
  return pending.filter((r) => inDocument.has(r.id) && !decided.has(r.id) && passes(r, filters))
}

/** The suggestion the bar shows: its id, and where it was (to find the next one when it goes). */
export interface ReviewCurrent {
  id: string
  from: number
}

/**
 * The index of the suggestion shown: the current one while it is listed; when it went (decided, outdated, filtered
 * out), the first listed one after where it was, else the last; without one, the first. -1 for an empty list.
 */
export function currentIndex(list: readonly Suggestion[], current: ReviewCurrent | null, positions: ReadonlyMap<string, number>): number {
  if (list.length === 0) return -1
  if (current === null) return 0
  const at = list.findIndex((r) => r.id === current.id)
  if (at >= 0) return at
  const after = list.findIndex((r) => (positions.get(r.id) ?? Infinity) >= current.from)
  return after >= 0 ? after : list.length - 1
}

/** The index one step on (`+1`) or back (`-1`), or null at either end (the bar does not wrap: Next document follows). */
export function stepIndex(length: number, index: number, delta: 1 | -1): number | null {
  const next = index + delta
  return index < 0 || next < 0 || next >= length ? null : next
}

/** After deciding the suggestion at `index`: the one that follows it, else the one before, else none. */
export function afterDecision(list: readonly Suggestion[], index: number): Suggestion | null {
  return list[index + 1] ?? list[index - 1] ?? null
}

/** Who a suggestion is from, for the bar: the person's name, or its source ("Spec agent", "MCP Test client", "Drift check on #12"). */
export function reviewAuthor(record: Pick<Suggestion, 'source' | 'sourceRef' | 'authorName'>, t: Translate): string {
  if (record.source === 'person') return authorOf(record, t)
  const drift = driftCheckName(record, t)
  if (drift !== null) return drift
  const badge = sourceBadge(record, t)
  return record.source === 'agent' || badge.name === null ? badge.label : t('specs.suggestions.review.sourceNamed', { source: badge.label, name: badge.name })
}

/** Texts longer than this are cut when said aloud. */
export const SPOKEN_CHARS = 120

const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** "Suggestion 2 of 9, by Spec agent, replaces “15 minutes” with “30 minutes”." (or inserts, or deletes) */
export function describeForReview(record: Pick<Suggestion, 'kind' | 'beforeText' | 'afterText' | 'source' | 'sourceRef' | 'authorName'>, index: number, total: number, t: Translate): string {
  const values = { index: index + 1, total, name: reviewAuthor(record, t), ...shortChange(shownText(onOneLine(record.beforeText), t), shownText(onOneLine(record.afterText), t), SPOKEN_CHARS) }
  if (record.kind === 'insert' || (record.beforeText === '' && record.afterText !== '')) return t('specs.suggestions.review.describeInsert', values)
  if (record.kind === 'delete' || record.afterText === '') return t('specs.suggestions.review.describeDelete', values)
  return t('specs.suggestions.review.describeReplace', values)
}

/** The query of Next document: the filters, after the document open now, the next one only. */
export function pendingDocumentsQuery(filters: ReviewFilters, documentId: string): PendingDocumentsQuery {
  return {
    ...(filters.source !== null ? { source: filters.source } : {}),
    ...(filters.author !== null ? { author: filters.author } : {}),
    ...(filters.chat !== null ? { chat: filters.chat } : {}),
    ...(filters.drift !== null ? { drift: filters.drift } : {}),
    ...(filters.job !== null ? { job: filters.job } : {}),
    ...(filters.recovery !== null ? { recovery: filters.recovery } : {}),
    after: documentId,
    limit: 1,
  }
}

/** Where Next document leads: the document's page with the filters in its address, and `keep` of the address before; null when it cannot be told. */
export function nextDocumentHref(doc: Pick<PendingSuggestionsDocument, 'documentId' | 'specSlug' | 'kind' | 'name'>, place: ChatPlace | null, filters: ReviewFilters, keep = ''): string | null {
  if (!place) return null
  const path = documentPath(doc, place)
  return path === null ? null : `${path}${withReviewFilters(keep, filters)}`
}

/** "Sign-in › Design", or a project document's title. */
export function documentName(doc: Pick<PendingSuggestionsDocument, 'specName' | 'title'>): string {
  return doc.specName ? `${doc.specName} › ${doc.title}` : doc.title
}

/**
 * The options of the filters: the authors and sources of the pending suggestions, and the one chosen when none of
 * those is pending here any more (it stays chosen, so Next document keeps it).
 */
export function optionsWithChosen(options: FilterOptions, filters: PanelFilter, chosenName: string | null, t: Translate): FilterOptions {
  const authors = filters.author !== null && !options.authors.some((a) => a.id === filters.author) ? [...options.authors, { id: filters.author, name: chosenName ?? t('specs.suggestions.review.otherAuthor') }] : options.authors
  const sources = filters.source !== null && !options.sources.includes(filters.source) ? [...options.sources, filters.source] : options.sources
  return authors === options.authors && sources === options.sources ? options : { authors, sources }
}

export type ReviewKey = 'next' | 'previous' | 'accept' | 'reject'

/**
 * The bar's keys: Alt+] and Alt+[ move, Alt+Enter accepts, Alt+Backspace rejects (⌥ on a Mac: by the key's code, since
 * ⌥] types a character there); no other modifier (AltGr is Ctrl+Alt), and not while an input method is composing.
 */
export function reviewKeyOf(event: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>): ReviewKey | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return null
  // by the key's place only: on some layouts ⌥ and another key types a bracket, which must stay typing
  if (event.code === 'BracketRight') return 'next'
  if (event.code === 'BracketLeft') return 'previous'
  if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.key === 'Enter') return 'accept'
  if (event.code === 'Backspace' || event.key === 'Backspace') return 'reject'
  return null
}

/** The shortcut as the buttons' hints show it. */
export function reviewKeyLabel(key: ReviewKey, mac: boolean): string {
  const alt = mac ? '⌥' : 'Alt+'
  switch (key) {
    case 'next':
      return `${alt}]`
    case 'previous':
      return `${alt}[`
    case 'accept':
      return mac ? '⌥↩' : 'Alt+Enter'
    case 'reject':
      return mac ? '⌥⌫' : 'Alt+Backspace'
  }
}

/** The value of `aria-keyshortcuts`. */
export const REVIEW_ARIA_KEYS: Readonly<Record<ReviewKey, string>> = {
  next: 'Alt+]',
  previous: 'Alt+[',
  accept: 'Alt+Enter',
  reject: 'Alt+Backspace',
}
