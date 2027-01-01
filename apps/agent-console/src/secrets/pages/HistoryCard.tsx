/** What was done with a secret: who, when and what, the newest first. No value stands in it. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useRef, useState } from 'react'
import type { Texts } from '../../i18n/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { sinceIn } from '../../ui/time.ts'
import { fromWords, type HistoryEvent, keepWords, whoWords } from '../words.ts'

const LINES = 6

function whatWords(t: Texts['t'], { what, from, keepHours, works, refused, days, key }: HistoryEvent): string {
  switch (what) {
    case 'moved': return from === null ? t('secrets.did.made') : t('secrets.did.moved', { from: fromWords(t, from) })
    case 'new_put': return keepHours === null || keepHours === 0 ? t('secrets.did.newPut') : t('secrets.did.newPut.keep', { time: keepWords(t, keepHours) })
    case 'new_tested': return refused ? t('secrets.did.tested.not', { count: refused }) : t('secrets.did.tested', { count: works ?? 0 })
    case 'renew_soon': return days === null || days <= 0 ? t('secrets.did.dayOver') : t('secrets.did.renewSoon', { count: days })
    case 'old_key_given':
    case 'old_key_deleted': return t(`secrets.did.${what}`, { number: key ?? '' })
    default: return t(`secrets.did.${what}`)
  }
}

/** `newest`: changes with whatever is done here, so that it stands in the list at once. */
export function HistoryCard({ area, name, title, newest }: { area: string; name: string; title: string; newest: string }) {
  const { t, language } = useTexts()
  const id = useId()
  const [before, setBefore] = useState<number | null>(null)
  const known = useAnswer('secrets.history', { params: { area, secret: name }, query: { limit: LINES, ...(before !== null && { before }) } })
  const was = useRef(newest)
  useEffect(() => {
    if (was.current === newest) return
    was.current = newest
    void known.refresh()
  }, [newest])
  const { data } = known
  const now = serverNow()
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper py-4">
      <h2 id={id} className="mb-1 px-4 text-title wrap-anywhere">
        {t('secrets.history.title', { name: title })}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {data.events.length === 0 ? (
              <p className="px-4 text-label text-secondary">{t('secrets.history.none')}</p>
            ) : (
              <Table
                label={t('secrets.history.title', { name: title })}
                look="short"
                isInCard
                columns={[{ id: 'at', name: t('secrets.history.at'), className: 'w-[24%]' }, { id: 'who', name: t('secrets.history.who'), className: 'w-[30%]' }, { id: 'what', name: t('secrets.history.what') }]}
              >
                {data.events.map((event) => (
                  <Row key={event.number}>
                    <RowName>{sinceIn(language, Date.parse(event.at), now, data.timeZone)}</RowName>
                    <Cell>{event.what === 'renew_soon' ? t('secrets.who.alert') : whoWords(t, event.by)}</Cell>
                    <Cell>
                      {whatWords(t, event)}
                      {event.without && event.without.length > 0 && <span className="block text-secondary">{t('secrets.did.without', { places: event.without.map((place) => fromWords(t, place)).join(', ') })}</span>}
                      {event.reason && <span className="block text-secondary">{t('secrets.did.reason', { reason: visible(event.reason) })}</span>}
                    </Cell>
                  </Row>
                ))}
              </Table>
            )}
            <div className="px-4">
              <ListPages
                label={t('secrets.history.pages')}
                back={before === null ? null : { text: t('secrets.history.newest'), go: () => setBefore(null) }}
                on={data.next === null ? null : { text: t('secrets.history.older'), go: () => setBefore(data.next) }}
              />
            </div>
          </>
        )}
      </KnownPart>
      <p className="mt-3 px-4 text-label text-secondary">
        {t('secrets.history.noValues')}
        {/* a run tells its times in the zone of the person, and this page in the one of the area */}
        {data && data.events.length > 0 && ` ${t('secrets.history.zone', { zone: data.timeZone })}`}
      </p>
    </section>
  )
}
