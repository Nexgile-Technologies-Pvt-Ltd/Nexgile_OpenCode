/** What was decided about an entry, the last decision first (ONT-6): the newest ones come with the entry, older ones after a press (#1663). */
import { useCallback, useMemo } from 'react'
import { formatDateTime } from '../../format'
import { MoreButton } from '../changes/parts'
import { useOlder } from '../changes/use-pages'
import type { MapCalls } from './map-calls'
import type { MapEntry } from './map-entry'
import { useMapText } from './map-text'
import { Problem, Section } from './parts'
import { keyText } from './place'
import { isOfProgram, usePointWords } from './point-code'

export interface EntryHistoryProps {
  calls: Pick<MapCalls, 'history'>
  /** Give the component the entry's `key`: what was read of one entry is not shown with the next. */
  entry: Pick<MapEntry, 'kind' | 'id' | 'history' | 'olderHistory'>
}

export function EntryHistory({ calls, entry }: EntryHistoryProps) {
  const t = useMapText()
  const inWords = usePointWords()
  const { kind, id, history, olderHistory } = entry
  const first = useMemo(() => ({ items: history, more: olderHistory }), [history, olderHistory])
  const read = useCallback(async (before: string, signal: AbortSignal) => {
    const { decisions, more } = await calls.history({ kind, id }, before, signal)
    return { items: decisions, more }
  }, [calls, kind, id])
  const { items, more, reading, readMore, error, again } = useOlder(`map.history.${keyText(entry)}`, first, read)
  if (!items || items.length === 0) return null
  return (
    <Section title={t('studio.map.part.history')} name="history">
      <ul role="list" className="flex min-w-0 flex-col gap-1">
        {items.map(({ id: decided, decision, person, at, note }) => (
          <li key={decided} className="min-w-0 rounded-sm outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-decision={decision}>{t(`studio.map.history.${decision}`, { name: person?.name ?? t('studio.map.somebody'), time: formatDateTime(at) })} {note && <span dir="auto">“{isOfProgram({ decision, note }) ? inWords(note) : note}”</span>}</li>
        ))}
      </ul>
      {more && error === null && <MoreButton onMore={readMore} reading={reading} className="self-start" data-more-history="">{t('studio.map.olderHistory')}</MoreButton>}
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
    </Section>
  )
}
