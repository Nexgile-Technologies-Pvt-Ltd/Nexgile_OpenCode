/**
 * What the open entry says, beside the graph (GRF-1): what it means in plain words, how it is worked out, and the way to all of it, where it is also
 * decided and changed. It is read when somebody opens it, because the graph has none of it. Loaded with the first entry that is opened.
 */
import { useEffect, useState } from 'react'
import type { GraphEntry } from '@nexgile/agent-ontology/graph'
import { graphKey } from '@nexgile/agent-ontology/graph'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { LoadingStatus } from '../../shell/LoadingState'
import { useMapText } from '../../studio/ontology/map-text'
import { PlainWords } from '../EntryCard'
import type { CompanyMapCalls } from '../map'
import { isOnlyMeaning } from '../plain'
import { WholeEntry } from './WholeEntry'

export interface EntryMoreProps {
  entry: GraphEntry
  calls: Pick<CompanyMapCalls, 'get'>
  /** The address of the tab Entries with this query. Null: it is nowhere else, because nobody has saved it. */
  hrefOf: ((search: string) => string) | null
}
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

export default function EntryMore({ entry, calls, hrefOf }: EntryMoreProps) {
  const t = useMapText()
  const key = graphKey(entry)
  const [read, setRead] = useState<{ key: string; entry: CompanyMapEntry | 'failed' } | null>(null)
  const [tries, setTries] = useState(0)
  // the graph brings a new object when anything about the entry changed, and then its words may have changed too
  useEffect(() => {
    const stop = new AbortController()
    calls.get({ kind: entry.kind, id: entry.id }, stop.signal).then(
      (found) => { if (!stop.signal.aborted) setRead({ key, entry: found }) },
      () => { if (!stop.signal.aborted) setRead((before) => (before?.key === key && before.entry !== 'failed' ? before : { key, entry: 'failed' })) },
    )
    return () => stop.abort()
  }, [calls, entry, key, tries])
  const now = read?.key === key ? read.entry : null
  if (now === null) return <LoadingStatus>{t('companyMap.loading')}</LoadingStatus>
  // the page of the entry may still be read, and says what went wrong when it is not
  if (now === 'failed') return <div className="flex flex-col gap-2 text-label-sm" data-entry-more="failed"><p role="status" className="text-secondary">{t('companyMap.graph.beside.notRead')}</p><SecondaryButton className="self-start" onClick={() => setTries((now) => now + 1)}>{t('common.retry')}</SecondaryButton>{hrefOf && <WholeEntry entry={entry} mayDecide={false} hrefOf={hrefOf} />}</div>
  return <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-entry-more={key}><WhatItSays entry={now} calls={calls} />{hrefOf && <WholeEntry entry={entry} mayDecide={now.may.approve} hrefOf={hrefOf} />}</div>
}

/** What it means, in the words of whoever wrote it and in those of its formula. `isShort`: for somebody who decides about many. The sentence says what the formula does, which stands on the page of the entry. */
export function WhatItSays({ entry, calls, isShort = false }: { entry: CompanyMapEntry; calls: Pick<CompanyMapCalls, 'get'>; isShort?: boolean }) {
  const { content, kind } = entry
  const [description, formula] = [textOf(content.description), textOf(content.formula) ?? (kind === 'example' ? textOf(content.query) : null)]
  const asWritten = formula !== null && <pre dir="ltr" className="min-w-0 rounded-md border border-border bg-sunken px-2.5 py-2 font-mono text-caption whitespace-pre-wrap wrap-anywhere" data-entry-formula="">{[written(formula), textOf(content.where) !== null && `where ${written(textOf(content.where)!)}`].filter(Boolean).join('\n')}</pre>
  const isSaid = isShort && kind === 'number'
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm empty:hidden [&_[data-entry-plain]]:text-label-sm">
      {description !== null && <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-entry-description="">{written(description)}</p>}
      {!(description !== null && isOnlyMeaning(kind, content)) && <PlainWords entry={entry} calls={calls} isShort={isShort} otherwise={isSaid && asWritten} />}
      {!isSaid && asWritten}
    </div>
  )
}
