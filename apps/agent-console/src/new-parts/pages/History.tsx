/** Who turned parts on and off, when and why: of all of them, or of one. The address has the place in the list. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef } from 'react'
import { timesIn } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { titleOf } from '../title.ts'
import { type PartNow, personOf } from '../words.ts'

const ON_A_PAGE = 25

/** `path`: the page that it stands on. `newest`: the number of the newest change that the page knows, so that a turn is in this list at once, too. */
export function History({ area, part = null, path, timeZone, newest }: { area: string; part?: PartNow['name'] | null; path: readonly string[]; timeZone: string; newest: number }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const before = address.query().get('before') ?? ''
  const known = useAnswer('new_parts.changes', { params: { area }, query: { limit: ON_A_PAGE, ...(part && { part }), ...(/^\d+$/.test(before) && { before: Number(before) }) } })
  const wasNewest = useRef(newest)
  useEffect(() => {
    if (wasNewest.current === newest) return
    wasNewest.current = newest
    void known.refresh()
  }, [newest])
  const changes = known.data?.changes ?? []
  const now = new Date(serverNow()).toISOString()
  const times = timesIn(language, timeZone, changes.at(-1)?.at ?? now, now)
  const go = (from: string): void => {
    const query = address.query()
    if (from === '') query.delete('before')
    else query.set('before', from)
    address.go(areaPath(area, ...path) + (query.size > 0 ? `?${query.toString()}` : ''))
  }
  return (
    <section aria-labelledby="parts-history" className="min-w-0">
      <h2 id="parts-history" className="mb-2 text-title">
        {t(part ? 'newParts.history.one' : 'newParts.history')}
      </h2>
      <KnownPart known={known} isSecond>
        {changes.length === 0 ? (
          <Notice>{nothingOn(t, before, t('newParts.history.empty'))}</Notice>
        ) : (
          <ol className="divide-y divide-subtle rounded-lg border bg-paper text-label">
            {changes.map((change) => {
              const words = t(change.on === null ? 'newParts.history.file' : change.on ? 'newParts.history.on' : 'newParts.history.off', { part: titleOf(texts, change.part) })
              return (
                <li key={change.number} className="min-w-0 px-4 py-3">
                  <p className="font-medium wrap-anywhere">
                    {part ? (
                      words
                    ) : (
                      <Link to={areaPath(area, 'new-parts', change.part)} className="underline-offset-2 hover:underline">
                        {words}
                      </Link>
                    )}
                  </p>
                  <p className="wrap-anywhere text-secondary">
                    {t('newParts.history.by', { who: personOf(texts, change.by), at: times.moment(change.at) })}
                    {change.approvedBy && ` ${t('newParts.history.agreed', { who: personOf(texts, change.approvedBy) })}`}
                  </p>
                  <p className="wrap-anywhere">{t('newParts.history.why', { reason: visible(change.reason) })}</p>
                </li>
              )
            })}
          </ol>
        )}
        {known.data && (
          <ListPages
            label={t('newParts.history.pages')}
            back={before ? { text: t('newParts.history.newest'), go: () => go('') } : null}
            on={known.data.next === null ? null : { text: t('newParts.history.older'), go: () => go(String(known.data!.next)) }}
          />
        )}
      </KnownPart>
      <p className="mt-4 text-label text-secondary">{t('runs.head.zone', { zone: timeZone })}</p>
    </section>
  )
}
