/** Who decided about how many entries, and when somebody was very fast (ONT-6). And how many people an action needs that cannot be taken back. */
import { LoadingRows } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { StudioMapList, StudioMapReviewers } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useNameInTitle } from '../project/title'
import { isNewer } from '../seen'
import { mapProblem } from './map-words'
import { FIELD, Problem } from './parts'

export function PeoplePage({ client, params, settings, mayDecide, onSettings }: { client: StudioClient; params: { orgId: string; projectId: string }; settings: StudioMapList['settings'] | undefined; mayDecide: boolean; onSettings(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId, projectId } = params
  const [known, setKnown] = useState<StudioMapReviewers | null>(null)
  const people = known?.people
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  useNameInTitle(t('studio.map.people.title'))
  const read = useCallback(async () => {
    setError(null)
    try {
      setKnown(await client.call('studio.map.reviewers', { params: { orgId, projectId } }))
    } catch (caught) {
      setError(caught)
    }
  }, [client, orgId, projectId])
  useEffect(() => void read(), [read])
  const press = usePress(mapProblem)
  const change = async (peopleForFinal: number, was: number) => {
    const now = press()
    setBusy(true)
    setError(null)
    try {
      await client.call('studio.map.settings', { params, body: { peopleForFinal, was: { peopleForFinal: was } } })
      onSettings()
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      if (isNewer(caught)) onSettings()
    }
    setBusy(false)
  }
  const decisions = ({ approved, rejected, changed }: Pick<StudioMapReviewers['all'], 'approved' | 'rejected' | 'changed'>) =>
    [t('studio.map.people.approved', { count: approved }), t('studio.map.people.rejected', { count: rejected }), t('studio.map.people.changed', { count: changed })].join(', ')
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 max-w-2xl flex-col gap-4 p-4 text-label" data-map-people={people?.length ?? ''}>
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.map.people.title')}</h2>
      {error !== null && <Problem error={error} onRetry={people ? undefined : () => void read()} />}
      {!people && error === null && <LoadingRows label={t('studio.map.loading')} />}
      {known?.all.people === 0 && <p>{t('studio.map.people.none')}</p>}
      {known && !known.shown && known.all.people > 0 && (
        <div className="min-w-0" data-map-all={known.all.people}>
          <p>{t('studio.map.people.off')}</p>
          <p className="mt-2 font-semibold">{t('studio.map.people.all', { count: known.all.people })}</p>
          <p>{decisions(known.all)}</p>
          {known.all.fast > 0 && <p className="mt-1 flex min-w-0 items-start gap-1.5"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" /><span className="min-w-0 wrap-anywhere">{t('studio.map.people.allFast', { count: known.all.fast })}</span></p>}
        </div>
      )}
      {people && people.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3">
          {people.map(({ person, approved, rejected, changed, first, last, fast }, index) => (
            <li key={person?.id ?? index} className="min-w-0 rounded-lg border border-border p-3" data-map-person={person?.id}>
              <p dir="auto" className="font-semibold wrap-anywhere">{person?.name ?? t('studio.map.somebody')}</p>
              <p>{decisions({ approved, rejected, changed })}</p>
              <p className="text-label-sm text-secondary">{formatDateTime(first) === formatDateTime(last) ? t('studio.map.people.once', { time: formatDateTime(first) }) : t('studio.map.people.between', { first: formatDateTime(first), last: formatDateTime(last) })}</p>
              {fast.map(({ from, count }) => (
                <p key={from} className="mt-1 flex min-w-0 items-start gap-1.5" data-map-fast={count}><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" /><span className="min-w-0 wrap-anywhere">{t('studio.map.people.fast', { count, time: formatDateTime(from) })}</span></p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {settings && (
        <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-4">
          <label htmlFor={`${id}-final`} className="font-medium">{t('studio.map.people.final')}</label>
          <p id={`${id}-final-hint`} className="text-label-sm text-secondary">{t('studio.map.people.finalHint')}</p>
          <select id={`${id}-final`} value={settings.peopleForFinal} disabled={!mayDecide || busy} aria-describedby={`${id}-final-hint`} onChange={(event) => void change(Number(event.target.value), settings.peopleForFinal)} className={`${FIELD} h-9 w-24`}>
            {[1, 2, 3].map((count) => <option key={count} value={count}>{count}</option>)}
          </select>
          {settings.approvers < settings.peopleForFinal && <p className="text-label-sm text-destructive" data-too-few="">{t('studio.map.people.tooFew', { count: settings.approvers })}</p>}
        </div>
      )}
    </section>
  )
}
