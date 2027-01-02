/** What happened to a finding, the oldest first, as somebody would tell it (EVA-7). */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioFindingEvent, StudioFindingState } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDateTime, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { dayWords, eventWords } from './words'

/** Lines that show at first: the first one, and the last ones. */
const SHOWN = 12

export function History({ events, state }: { events: readonly StudioFindingEvent[]; state: StudioFindingState }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const now = serverNow()
  const lines = [...events].reverse()
  const hidden = lines.length <= SHOWN + 1 ? 0 : lines.length - SHOWN
  const line = (event: StudioFindingEvent) => (
    <li key={event.id} className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 py-2.5" data-finding-event={event.what}>
      <time dateTime={event.at} title={formatDateTime(event.at)} className="w-20 shrink-0 tabular-nums text-secondary">{dayWords(event.at, now)}</time>
      <div className="min-w-0 flex-1 basis-40">
        <p dir="auto" className="wrap-anywhere">{eventWords(t, event)}</p>
        {event.why && <blockquote dir="auto" className="mt-1 border-s-2 border-border ps-3 text-label-sm whitespace-pre-line text-secondary wrap-anywhere">{written(event.why)}</blockquote>}
      </div>
    </li>
  )
  const LIST = 'flex min-w-0 flex-col divide-y divide-border'
  return (
    <section aria-labelledby="finding-history" className={CARD} data-finding-part="history">
      <h2 id="finding-history" className={SECTION_TITLE}>{t('studio.findings.history')}</h2>
      <ol role="list" className={LIST}>
        {hidden === 0 ? lines.map(line) : (
          <>
            {line(lines[0]!)}
            <li className="py-2.5">
              <details className="min-w-0">
                <summary className={SUMMARY} data-more-events={hidden - 1}>{t('studio.findings.moreEvents', { count: hidden - 1, number: formatNumber(hidden - 1) })}</summary>
                <ol role="list" className={LIST}>{lines.slice(1, hidden).map(line)}</ol>
              </details>
            </li>
            {lines.slice(hidden).map(line)}
          </>
        )}
      </ol>
      <p className="text-label-sm text-secondary" data-after-repair={state}>{t(state === 'repaired' ? 'studio.findings.isWatched' : state === 'dismissed' ? 'studio.findings.isLeft' : 'studio.findings.willBeWatched')}</p>
    </section>
  )
}
