/** "Watch this number" on the page of a number of the company map (USE-6, docs/cloud/company-map-watched-numbers.md): the watches that this person has of it, and the form of a new one. */
import { useId, useRef, useState } from 'react'
import type { NumberWatch } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../studio/layout'
import { useMapText } from '../../studio/ontology/map-text'
import { mapPath } from '../paths'
import { keepWatch, keptWatch } from './kept'
import { WatchForm } from './WatchForm'
import { WatchRow, type WatchPlace } from './WatchRow'
import { watchProblem } from './words'

/** A look is on its way. */
export const MOVING_MS = 2_500
export const QUIET_MS = 60_000

export function WatchCard({ place, id, hasRows, revision }: { place: WatchPlace; id: string; /** It is counted over the rows of one table. */ hasRows: boolean; /** Of the entry: with another meaning its watches stop. */ revision: number }) {
  const t = useMapText()
  const headId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const { orgId, slug, client } = place
  const read = useAnswer(`${orgId} ${id} ${revision}`, async (signal) => {
    const [{ watches, total }, { numbers }] = await Promise.all([
      client.call('companyMapWatched.list', { params: { orgId }, query: { numberId: id } }, { signal }), client.call('companyMapNumbers.list', { params: { orgId }, query: { search: id, limit: 100 } }, { signal }),
    ])
    // it was saved, and only the answer got lost
    if (watches.some((one) => one.id === keptWatch(orgId, id, 0)?.id)) { keepWatch(orgId, id, null); setAdding(false) }
    return { watches, total, offer: numbers.find((one) => one.id === id) ?? null }
  })
  const { value, again, reading, put } = read
  const [isAdding, setAdding] = useState(() => keptWatch(orgId, id, 0) !== null)
  const [isLost, setLost] = useState(false)
  const old = (isGone: boolean) => { setLost(isGone); again() }
  const [fresh, setFresh] = useState<{ id: string; turn: number } | null>(null)
  usePeriodicRefresh(() => { if (!reading) again() }, value?.watches.some(({ last, paused }) => paused === null && last?.state === 'waiting') ? MOVING_MS : QUIET_MS)
  // whoever may not ask for it reads the rest of the page as before
  if (!value) return read.error === null ? null : <section aria-labelledby={headId} className={CARD} data-watch-card="failed"><h2 id={headId} className={SECTION_TITLE}>{t('companyMap.watched.title')}</h2><NotRead error={read.error} reading={reading} onRetry={again} describe={watchProblem} /></section>
  const { watches, offer } = value
  if (offer === null && watches.length === 0) return null
  const change = (next: NumberWatch) => { setLost(false); put({ ...value, watches: watches.some((one) => one.id === next.id) ? watches.map((one) => (one.id === next.id ? next : one)) : [next, ...watches] }); setFresh((last) => ({ id: next.id, turn: (last?.turn ?? 0) + 1 })) }
  const isForm = offer !== null && (watches.length === 0 || isAdding)
  return (
    <section aria-labelledby={headId} className={CARD} data-watch-card={watches.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} id={headId} className={SECTION_TITLE}>{t(watches.length > 0 ? 'companyMap.watched.yours' : 'companyMap.watched.title')}</h2>
        {watches.length > 0 && !isForm && offer !== null && <SecondaryButton className="min-h-8 px-2.5 text-label-sm max-sm:min-h-11" onClick={() => setAdding(true)} data-watch-more="">{t('companyMap.watched.another')}</SecondaryButton>}
      </div>
      <p role="status" className="sr-only">{fresh !== null && watches.some((one) => one.id === fresh.id) ? t('companyMap.watched.saved') : ''}</p>
      {isLost && <Notice tone="info"><p role="status" data-watch-lost="">{t('companyMap.watched.refused.gone')}</p></Notice>}
      {watches.length > 0 && (
        <ul role="list" className="-my-3 flex min-w-0 flex-col divide-y divide-border">
          {watches.map((watch) => (
            <WatchRow
              key={watch.id} place={place} watch={watch} isNamed={false} turn={fresh?.id === watch.id ? fresh.turn : 0} onChanged={change} onOld={old}
              onGone={() => { put({ ...value, watches: watches.filter((one) => one.id !== watch.id) }); requestAnimationFrame(() => heading.current?.focus()) }}
            />
          ))}
        </ul>
      )}
      {isForm && (
        <WatchForm
          key={watches.length} place={place} number={{ id, title: offer.title, unit: offer.unit, noDays: offer.noDays, hasRows }} before={null} onOld={old}
          onSaved={(watch) => { setAdding(false); change(watch) }} onCancel={watches.length > 0 ? () => { setAdding(false); requestAnimationFrame(() => heading.current?.focus()) } : null}
        />
      )}
      <p><ShellLink href={mapPath(slug, 'watched')} className={`${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} data-watch-all="">{t('companyMap.watched.all')}</ShellLink></p>
    </section>
  )
}
