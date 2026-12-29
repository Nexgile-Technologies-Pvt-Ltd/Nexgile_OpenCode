/**
 * What the Suggestions panel shows (SPC-04 step 7), without React: the source badges, pending suggestions in document
 * order, the author and source filters, a drift check's (SAG-06, `?drift=`) and an agent chat's (EDT-1, `?chat=`), an agent job's (DFT-6, `?job=`)
 * filter from the address, and the bodies and labels of "Accept all from…" and "Reject all from…".
 */
import { SUGGESTION_LIMITS, type DecideSuggestionsBody, type DecideSuggestionsResult, type Suggestion, type SuggestionSource } from '@nexgile/platform-client'
import { fromWord, isFromPage } from '@nexgile/shared/specs/comment-author'
import { isSafeHref } from '@nexgile/spec-editor'
import type { Translate } from '../editor/nodes/SpecTaskItemView'

/** The badge's word for each source: Person, Spec agent, Automation, MCP, API. */
export const SOURCE_BADGE_KEYS: Readonly<Record<SuggestionSource, string>> = {
  person: 'specs.suggestions.badge.person',
  agent: 'specs.suggestions.badge.agent',
  automation: 'specs.suggestions.badge.automation',
  mcp: 'specs.suggestions.badge.mcp',
  api: 'specs.suggestions.badge.api',
}

export const SOURCE_ORDER: readonly SuggestionSource[] = ['person', 'agent', 'automation', 'mcp', 'api']

export interface SourceBadge {
  source: SuggestionSource
  /** The badge's word ("Spec agent"). */
  label: string
  /** The agent run's model (SAG-01), or the automation's, MCP client's or API token's name, when the source has one. */
  name: string | null
}

/**
 * "MCP" with "Test client 1.0", "API" with "CI token", "Automation" with "Nightly", "Spec agent" with the run's model
 * ("deepseek-chat", SAG-01), "Automation" with "Drift check on #12" (SAG-06) or the shared requirement it is about
 * (SGN-6); a person's has no name, nor an agent suggestion whose run reported no model.
 */
export function sourceBadge(record: Pick<Suggestion, 'source' | 'sourceRef'>, t: Translate): SourceBadge {
  const ref = record.sourceRef
  let name: string | null = null
  // the author says it already: "Someone in Confluence"
  if (isFromPage(record)) name = null
  else if (record.source === 'agent') name = ref.model ?? null
  else if (record.source === 'automation') {
    name = driftCheckName(record, t) ?? ref.sharedRequirement ?? ref.automationName ?? null
    // AUTO-3: a Test run's suggestion says so beside the automation's name
    if (ref.testRun === true) name = name ? t('specs.suggestions.source.testRunNamed', { name }) : t('specs.suggestions.source.testRun')
  }
  else if (record.source === 'mcp') name = ref.clientName ? [ref.clientName, ref.clientVersion].filter(Boolean).join(' ') : null
  else if (record.source === 'api') name = ref.tokenName ?? null
  return { source: record.source, label: t(SOURCE_BADGE_KEYS[record.source]), name }
}

/** The person a suggestion is from, or the person its program acts for ("someone" once that account is gone). */
const personOf = (record: Pick<Suggestion, 'authorName'>, t: Translate): string => record.authorName ?? t('specs.suggestions.source.someone')

/** That person, with the author the file names for a tracked change brought back from Word (SGN-3.3), or "Someone in Confluence" (SRC-18). */
export function authorOf(record: Pick<Suggestion, 'source' | 'authorName' | 'sourceRef'>, t: Translate): string {
  if (isFromPage(record)) return t('specs.comments.source.publishedPage')
  return fromWord(personOf(record, t), record.sourceRef, t)
}

/**
 * Pending suggestions in the order their first marks are in the document (`positions`: id to position); those whose
 * marks have not arrived yet (or are gone) come last, oldest first.
 */
export function inDocumentOrder(records: readonly Suggestion[], positions: ReadonlyMap<string, number>): Suggestion[] {
  return [...records].sort((a, b) => {
    const pa = positions.get(a.id)
    const pb = positions.get(b.id)
    if (pa !== undefined && pb !== undefined && pa !== pb) return pa - pb
    if (pa !== undefined && pb === undefined) return -1
    if (pa === undefined && pb !== undefined) return 1
    return a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1
  })
}

export interface PanelFilter {
  /** An author's user id, or null for everyone. */
  author: string | null
  source: SuggestionSource | null
}

export const NO_FILTER: PanelFilter = { author: null, source: null }

export interface FilterOptions {
  authors: Array<{ id: string; name: string }>
  sources: SuggestionSource[]
}

/**
 * The authors and sources of the pending suggestions, for the filters (authors by name). What somebody changed on a
 * published page (SRC-18) is no author's: the person of its record only stands in for whoever it was.
 */
export function filterOptions(records: readonly Suggestion[], t: Translate): FilterOptions {
  const authors = new Map<string, string>()
  const sources = new Set<SuggestionSource>()
  for (const r of records) {
    if (r.authorUserId && !isFromPage(r) && !authors.has(r.authorUserId)) authors.set(r.authorUserId, personOf(r, t))
    sources.add(r.source)
  }
  return {
    authors: [...authors].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
    sources: SOURCE_ORDER.filter((s) => sources.has(s)),
  }
}

export function matches(record: Pick<Suggestion, 'authorUserId' | 'source' | 'sourceRef'>, filter: PanelFilter): boolean {
  return (filter.author === null || (record.authorUserId === filter.author && !isFromPage(record))) && (filter.source === null || record.source === filter.source)
}

/** "Drift check on #12" for a drift check's suggestion (SAG-06's `sourceRef`), else null. */
export function driftCheckName(record: Pick<Suggestion, 'source' | 'sourceRef'>, t: Translate): string | null {
  const ref = record.sourceRef
  return record.source === 'automation' && ref.driftCheckId && ref.prNumber ? t('specs.suggestions.badge.driftCheck', { number: ref.prNumber }) : null
}

/** Whether a suggestion is one of the drift check the spec page's `?drift=<id>` names (every one without a check). */
export function ofDriftCheck(record: Pick<Suggestion, 'source' | 'sourceRef'>, driftCheckId: string | null): boolean {
  return driftCheckId === null || (record.source === 'automation' && record.sourceRef.driftCheckId === driftCheckId)
}

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * EDT-1: the Ask the agent chat whose suggestions the spec page's address asks for (`?chat=<id>`, a document's link in
 * the chat's Agent changes box); null without one or for a value that is not an id.
 */
export function chatFilterOf(search: string): string | null {
  const value = new URLSearchParams(search).get('chat')
  return value && CHAT_ID.test(value) ? value.toLowerCase() : null
}

/** Whether a suggestion is one of the agent chat `?chat=<id>` names (every one without a chat). */
export function ofAgentChat(record: Pick<Suggestion, 'source' | 'sourceRef'>, chatId: string | null): boolean {
  return chatId === null || (record.source === 'agent' && record.sourceRef.agentChatId?.toLowerCase() === chatId)
}

/** DFT-6: the agent job whose suggestions the address asks for (`?job=<id>`, the link of the list of differences); null without one. */
export function jobFilterOf(search: string): string | null {
  const value = new URLSearchParams(search).get('job')
  return value && CHAT_ID.test(value) ? value.toLowerCase() : null
}

/** OLD-1: the run that wrote documents from the code, through whose documents the bar goes (`?recovery=<id>`); null without one. */
export function recoveryFilterOf(search: string): string | null {
  const value = new URLSearchParams(search).get('recovery')
  return value && CHAT_ID.test(value) ? value.toLowerCase() : null
}

/** What a link says that is followed while its document is open: whose suggestions it is about. Null when it names nobody's; the filter stays. */
export function linkedFilterOf(search: string): { chat: string | null; job: string | null } | null {
  const linked = { chat: chatFilterOf(search), job: jobFilterOf(search) }
  return linked.chat === null && linked.job === null ? null : linked
}

/** Whether a suggestion is one that the agent job `?job=<id>` wrote (every one without a job). */
export function ofAgentJob(record: Pick<Suggestion, 'source' | 'sourceRef'>, jobId: string | null): boolean {
  return jobId === null || (record.source === 'agent' && record.sourceRef.agentRunId?.toLowerCase() === jobId)
}

/**
 * AGT-2.4: the Agent page with the chat a suggestion of the person's own agent came from open (`?chat=<id>`), or null:
 * chats are their asker's alone, so only the suggestion's author gets the link, and only on a page of its project.
 */
export function chatLinkOf(record: Pick<Suggestion, 'source' | 'sourceRef' | 'authorUserId'>, me: string | null, askPage: string | null): string | null {
  const chatId = record.source === 'agent' ? record.sourceRef.agentChatId : undefined
  if (!chatId || !CHAT_ID.test(chatId) || !me || record.authorUserId !== me || !askPage) return null
  return `${askPage}?chat=${encodeURIComponent(chatId.toLowerCase())}`
}

/** The body of a bulk decision on one drift check's (or agent chat's) suggestions: their ids (at most the bulk limit). */
export function idsBulkBody(ids: readonly string[], decision: 'accept' | 'reject'): DecideSuggestionsBody {
  return { decision, ids: ids.slice(0, SUGGESTION_LIMITS.bulkMax) }
}

/** A filter that names an author or source no pending suggestion has any more is dropped (that part of it). */
export function keptFilter(filter: PanelFilter, options: FilterOptions): PanelFilter {
  return {
    author: filter.author !== null && options.authors.some((a) => a.id === filter.author) ? filter.author : null,
    source: filter.source !== null && options.sources.includes(filter.source) ? filter.source : null,
  }
}

/** The body of a bulk decision on what the filter shows: every pending suggestion of the document without one. */
export function bulkBody(filter: PanelFilter, decision: 'accept' | 'reject'): DecideSuggestionsBody {
  return { decision, ...(filter.author !== null ? { authorUserId: filter.author } : {}), ...(filter.source !== null ? { source: filter.source } : {}) }
}

/** "Accept all from Ben (3)", "Reject all from Spec agent (2)", "Accept all (12)". */
export function bulkLabel(filter: PanelFilter, decision: 'accept' | 'reject', count: number, options: FilterOptions, t: Translate): string {
  const names: string[] = []
  if (filter.author !== null) names.push(options.authors.find((a) => a.id === filter.author)?.name ?? t('specs.suggestions.source.someone'))
  if (filter.source !== null) names.push(t(SOURCE_BADGE_KEYS[filter.source]))
  if (names.length === 0) return t(decision === 'accept' ? 'specs.suggestions.panel.acceptAll' : 'specs.suggestions.panel.rejectAll', { count })
  return t(decision === 'accept' ? 'specs.suggestions.panel.acceptAllFrom' : 'specs.suggestions.panel.rejectAllFrom', { name: names.join(', '), count })
}

/** What a bulk decision did, as sentences (i18n keys and values) for the panel's status line. */
export function bulkOutcome(result: DecideSuggestionsResult, decision: 'accept' | 'reject'): Array<{ key: string; values: Record<string, unknown> }> {
  const out: Array<{ key: string; values: Record<string, unknown> }> = [{ key: decision === 'accept' ? 'specs.suggestions.panel.acceptedCount' : 'specs.suggestions.panel.rejectedCount', values: { count: result.decided.length } }]
  const changed = result.skipped.filter((s) => s.reason === 'changed_after_proposal').length
  const rivals = result.skipped.filter((s) => s.reason === 'same_text').length
  const other = result.skipped.length - changed - rivals
  if (changed > 0) out.push({ key: 'specs.suggestions.panel.skippedChanged', values: { count: changed } })
  if (rivals > 0) out.push({ key: 'specs.suggestions.panel.skippedSameText', values: { count: rivals } })
  if (other > 0) out.push({ key: 'specs.suggestions.panel.skippedOther', values: { count: other } })
  return out
}

/** The ids a bulk accept left alone because someone typed in them after a program proposed them. */
export function changedIds(result: DecideSuggestionsResult): string[] {
  return result.skipped.filter((s) => s.reason === 'changed_after_proposal').map((s) => s.id)
}

/** The words of a decided or outdated suggestion's status ("Accepted by Ann"). */
export function decidedWords(record: Pick<Suggestion, 'status' | 'decidedByName' | 'acceptedText'>, t: Translate): string {
  const name = record.decidedByName ?? t('specs.suggestions.source.someone')
  switch (record.status) {
    case 'accepted':
      return t(record.acceptedText === undefined ? 'specs.suggestions.panel.acceptedBy' : 'specs.suggestions.panel.acceptedChangedBy', { name })
    case 'rejected':
      return t('specs.suggestions.panel.rejectedBy', { name })
    case 'withdrawn':
      return t('specs.suggestions.panel.withdrawn')
    case 'outdated':
      return t('specs.suggestions.panel.outdated')
    default:
      return t('specs.suggestions.panel.pending')
  }
}

/** The note of a suggestion; the address of the published page that it came from (SRC-18), on a line of its own, is a link. */
export function noteOf(record: Pick<Suggestion, 'source' | 'sourceRef' | 'note'>): { note: string; pageHref: string | null } {
  const note = record.note ?? ''
  const address = isFromPage(record) ? /\n(https?:\/\/\S+)$/.exec(note) : null
  return address && isSafeHref(address[1]!) ? { note: note.slice(0, address.index), pageHref: address[1]! } : { note, pageHref: null }
}

/** Texts longer than this are cut in the list (the document holds them whole). */
export const SHOWN_CHARS = 280

export function shortText(text: string, max = SHOWN_CHARS): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`
}

/** The characters both texts of a change share that stay before its first difference, when their start is left out. */
const CONTEXT_CHARS = 60

/**
 * What a change takes away and puts in, as the list shows them. Two long texts that begin alike (a table whose last row
 * changes) would be cut to the same words: their common start is left out, but for the words before the difference.
 */
export function shortChange(before: string, after: string, max = SHOWN_CHARS): { before: string; after: string } {
  const [a, b] = [Array.from(before), Array.from(after)]
  let start = 0
  if (a.length > max || b.length > max) {
    let same = 0
    while (same < a.length && same < b.length && a[same] === b[same]) same += 1
    start = Math.max(0, same - CONTEXT_CHARS)
    // from the start of a word on, where one begins before the difference
    const word = start === 0 ? -1 : a.slice(start, same).findIndex(char => /\s/u.test(char))
    if (word !== -1) start += word + 1
  }
  const cut = (chars: string[]) => (start === 0 ? '' : '…') + shortText(chars.slice(start).join(''), max)
  return { before: before === '' ? '' : cut(a), after: after === '' ? '' : cut(b) }
}
