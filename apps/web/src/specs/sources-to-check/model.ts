/**
 * TRC-2, TRC-3: the page "Sources to check" as data: the words of the counts, what a person may do with an entry (the server's
 * `allowed`, less what the organisation's switches take away), and what a finished action says.
 */
import type { RequirementSource, SourceCheckAction, SourcesToCheck, SourceToCheck } from '@nexgile/platform-client'
import type { ChatPlace } from '../agent/chat/answer'
import { documentPath } from '../agent/chat/answer-changes'
import { placeHref } from '../paths'
import { placeName, placeOfSource } from '../sources/model'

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

/** Whether what is asked of it is only that its file was withdrawn: the words are the same. */
export const isWithdrawn = ({ source }: Pick<SourceToCheck, 'source'>): boolean => source.change === null && source.withdrawn !== null

/** The page's actions, in the order of its buttons. Taking a source away is offered where nothing stands in its place. */
export function actionsOf(item: SourceToCheck, agent: boolean): SourceCheckAction[] {
  const { code, frame, configRow, change } = item.source
  const gone = code ? code.now === null : (frame ?? configRow ?? change)?.state === 'gone' || isWithdrawn(item)
  return (['confirm', 'replace', 'suggest', 'reopen', 'remove'] as const).filter((action) => item.allowed.includes(action) && (action !== 'suggest' || agent) && (action !== 'remove' || gone))
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** "Refunds: requirements.md" and "Criterion 1.2", with the page that opens the document's Sources tab at the place. */
export function placeOfItem({ source, document }: SourceToCheck, at: ChatPlace, t: Translate): { document: string; place: string; href: string | null } {
  const href = documentPath({ documentId: document.id, kind: document.kind as never, name: document.name, specSlug: document.specSlug }, at)
  return {
    document: document.specTitle ? `${document.specTitle}: ${document.title}` : document.title,
    place: placeName(placeOfSource(source), t),
    href: href && placeHref(href, source.anchor),
  }
}

/** What "Still right" came to: said by this person, or by somebody who was first (the answer has who). */
export function confirmedWords(answer: Pick<RequirementSource, 'confirmed'>, me: string, place: string, withdrawn = false): Words {
  const first = answer.confirmed
  if (first && first.by !== me) return { key: first.byName ? 'specs.sourcesToCheck.done.confirmedBy' : 'specs.sourcesToCheck.done.confirmedMeanwhile', values: { place, name: first.byName ?? '' } }
  return { key: withdrawn ? 'specs.sourcesToCheck.done.stillHolds' : 'specs.sourcesToCheck.done.confirmed', values: { place } }
}

/** An entry left the list: the counts of the whole list without it. */
export function without(list: SourcesToCheck, sourceId: string): SourcesToCheck {
  const item = list.items.find((i) => i.source.id === sourceId)
  if (!item) return list
  const less = (n: number, counted: boolean) => (counted ? Math.max(0, n - 1) : n)
  return {
    ...list,
    items: list.items.filter((i) => i !== item),
    counts: { all: less(list.counts.all, true), approved: less(list.counts.approved, item.document.approved), hidden: less(list.counts.hidden, !item.source.readable) },
  }
}
