/**
 * TRC-2, TRC-3, TRC-4: the page "Sources to check" as data: the words of the counts, what a person may do with an entry (the server's
 * `allowed`, less what the organisation's switches take away), and what a finished action says.
 */
import type { RequirementSource, SourceCheckAction, SourcesToCheck, SourceToCheck, SpecCommentThread, SpecsProjectEvent } from '@nexgile/platform-client'
import type { ChatPlace } from '../agent/chat/answer'
import { documentPath } from '../agent/chat/answer-changes'
import { nameInWhole } from '../by-name'
import { placeHref, suggestionHref, threadHref } from '../paths'
import { askedOf, placeName, placeOfSource, type Asked } from '../sources/model'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** "12 sources changed or were withdrawn. 3 are in approved documents. 2 are in files you cannot open." */
export function countWords(counts: SourcesToCheck['counts']): Words[] {
  return [
    { key: 'specs.sourcesToCheck.counts.all', values: { count: counts.all } },
    ...(counts.approved > 0 ? [{ key: 'specs.sourcesToCheck.counts.approved', values: { count: counts.approved } }] : []),
    ...(counts.hidden > 0 ? [{ key: 'specs.sourcesToCheck.counts.hidden', values: { count: counts.hidden } }] : []),
  ]
}

/** The project events after which the list itself may be another one, whatever document they name; an answer about lines of code takes theirs off it (QAL-2). */
const LIST_EVENTS: ReadonlySet<string> = new Set(['requirement_source.changed', 'approval.changed', 'spec.changed', 'drift_difference.changed'])
/** Those after which an entry reads differently: its place got other words, or an accepted suggestion brought another source. */
const TEXT_EVENTS: ReadonlySet<string> = new Set(['suggestion.changed', 'document.changed', 'document.restored'])

/** Whether the open list is read again after a project event. What people type counts only in a document that is on the list. */
export function changesList(event: Pick<SpecsProjectEvent, 'type' | 'documentId'>, items: readonly Pick<SourceToCheck, 'document'>[]): boolean {
  return LIST_EVENTS.has(event.type) || (TEXT_EVENTS.has(event.type) && items.some(({ document }) => document.id === event.documentId))
}

/** Whether the words are the same, and what is asked is about their file (TRC-3) or their last day (TRC-4). */
const isUnchanged = ({ source }: Pick<SourceToCheck, 'source'>): boolean => ['withdrawn', 'validity'].includes(askedOf(source))

/** What the agent is asked for. */
export const REQUEST_KEYS: Record<Asked, string> = { change: 'specs.sourcesToCheck.request', withdrawn: 'specs.sourcesToCheck.requestWithdrawn', validity: 'specs.sourcesToCheck.requestEnds', measured: 'specs.sourcesToCheck.requestMeasured' }
/** What "Still right" says before it is said. */
export const CONFIRM_KEYS: Record<Asked, string> = { change: 'specs.sourcesToCheck.confirm.text', withdrawn: 'specs.sourcesToCheck.confirm.textWithdrawn', validity: 'specs.sourcesToCheck.confirm.textEnds', measured: 'specs.sourcesToCheck.confirm.textMeasured' }

/** The page's actions, in the order of its buttons. Taking a source away is offered where nothing stands in its place, and **Still right** not of lines that are known to say something else (QAL-2). */
export function actionsOf(item: SourceToCheck, agent: boolean): SourceCheckAction[] {
  const { code, frame, configRow, change } = item.source
  const gone = code ? code.now === null : (frame ?? configRow ?? change)?.state === 'gone' || isUnchanged(item)
  return (['confirm', 'replace', 'suggest', 'reopen', 'remove'] as const).filter((action) => item.allowed.includes(action) && (action !== 'confirm' || !item.source.difference) && (action !== 'suggest' || agent) && (action !== 'remove' || gone))
}

type Translate = (key: string, values?: Record<string, unknown>) => string

const hrefOfItem = ({ document }: Pick<SourceToCheck, 'document'>, at: ChatPlace) => documentPath({ documentId: document.id, kind: document.kind as never, name: document.name, specSlug: document.specSlug }, at)

/** TRC-5: the document's page on a comment thread. */
export function documentThreadHref(item: Pick<SourceToCheck, 'document'>, at: ChatPlace, threadId: string): string | null {
  const href = hrefOfItem(item, at)
  return href && threadHref(href, threadId)
}

/** SGN-6: the document's page with one of its suggestions in view. */
export function documentSuggestionHref(item: Pick<SourceToCheck, 'document'>, at: ChatPlace, suggestionId: string): string | null {
  const href = hrefOfItem(item, at)
  return href && suggestionHref(href, suggestionId)
}

/** TRC-5: what "Ask the owner" came to. */
export function askedOfWords({ question }: Pick<SpecCommentThread, 'question'>, t: Translate): Words {
  return question?.to ? { key: 'specs.sourceQuestions.ask.asked', values: { name: question.to.name ?? t('specs.members.unnamed') } } : { key: 'specs.sourceQuestions.ask.askedNobody' }
}

/** "Refunds: requirements.md" and "Criterion 1.2", with the page that opens the document's Sources tab at the place. */
export function placeOfItem({ source, document }: SourceToCheck, at: ChatPlace, t: Translate): { document: string; place: string; href: string | null } {
  const href = hrefOfItem({ document }, at)
  return {
    document: nameInWhole(document.specTitle, document.title),
    place: placeName(placeOfSource(source), t),
    href: href && placeHref(href, source.anchor),
  }
}

const DONE_KEYS: Record<Asked, string> = { change: 'specs.sourcesToCheck.done.confirmed', withdrawn: 'specs.sourcesToCheck.done.stillHolds', validity: 'specs.sourcesToCheck.done.stillHolds', measured: 'specs.sourcesToCheck.done.confirmedMeasured' }

/** What "Still right" came to: said by this person, or by somebody who was first (the answer has who). */
export function confirmedWords(answer: Pick<RequirementSource, 'confirmed'>, me: string, place: string, asked: Asked = 'change'): Words {
  const first = answer.confirmed
  if (first && first.by !== me) return { key: first.byName ? 'specs.sourcesToCheck.done.confirmedBy' : 'specs.sourcesToCheck.done.confirmedMeanwhile', values: { place, name: first.byName ?? '' } }
  return { key: DONE_KEYS[asked], values: { place } }
}

/** An entry left the list: the counts of the whole list without it. */
export function without(list: SourcesToCheck, sourceId: string): SourcesToCheck {
  const item = list.items.find((i) => i.source.id === sourceId)
  if (!item) return list
  const less = (n: number, counted: boolean) => (counted ? Math.max(0, n - 1) : n)
  return {
    ...list,
    items: list.items.filter((i) => i !== item),
    counts: { ...list.counts, all: less(list.counts.all, true), approved: less(list.counts.approved, item.document.approved), hidden: less(list.counts.hidden, !item.source.readable) },
  }
}
