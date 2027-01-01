/**
 * What the whole page says of the company map beside its name (CMP-4): how many entries it has, how many of them wait for a decision, and a new entry for
 * whoever may write. Every tab may read it with `useAbout`, and say with `read` that something has changed.
 */
import { Plus } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../format'
import { PRIMARY_BUTTON_CLASS } from '../pages/page-parts'
import { ShellLink } from '../shell/ShellLink'
import { CHIP } from './Chips'
import { useMapEvents, type EventsClient } from './live'
import type { MapClient } from './map'
import { mapPath } from './paths'

export interface MapFacts {
  /** Entries that are not taken out, as this person may see them. */
  entries: number
  waiting: number
  may: { write: boolean; approve: boolean }
}
interface About {
  /** Null while it is read, and when it could not be: the tab says what went wrong. */
  facts: MapFacts | null
  read(): void
}
const AboutMap = createContext<About>({ facts: null, read: () => {} })
export const useAbout = (): About => useContext(AboutMap)

/** Many changes at once are one look. */
const SOON_MS = 400

export function MapAbout({ client, orgId, children }: { client: MapClient & EventsClient; orgId: string; children: ReactNode }) {
  const [facts, setFacts] = useState<MapFacts | null>(null)
  const turn = useRef(0)
  const look = useCallback(async () => {
    const mine = ++turn.current
    try {
      const { states, may } = await client.call('companyMap.list', { params: { orgId }, query: { limit: 1 } })
      const waiting = states.draft + states.tested + states.outdated
      if (mine === turn.current) setFacts({ entries: waiting + states.approved, waiting, may })
    } catch {
      // the numbers of a moment ago are still right enough, and the tab tells the person what is wrong
    }
  }, [client, orgId])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const read = useCallback(() => { timer.current ??= setTimeout(() => { timer.current = null; void look() }, SOON_MS) }, [look])
  useEffect(() => {
    void look()
    return () => { if (timer.current) clearTimeout(timer.current); timer.current = null }
  }, [look])
  useMapEvents(client, orgId, read)
  return <AboutMap.Provider value={useMemo(() => ({ facts, read }), [facts, read])}>{children}</AboutMap.Provider>
}

/** Beside the name of the page. */
export function MapCounts({ orgSlug }: { orgSlug: string }) {
  const { t } = useTranslation()
  const { facts } = useAbout()
  if (!facts) return null
  const { entries, waiting, may } = facts
  return (
    <>
      <span className={`${CHIP} bg-fill-hover`} data-map-entries={entries}>{t('companyMap.about.entries', { count: entries, number: formatNumber(entries) })}</span>
      {waiting > 0 && (may.write || may.approve) && <ShellLink href={mapPath(orgSlug, 'entries', 'state=open')} className={`${CHIP} !rounded-full bg-info-tint text-info hover:underline`} data-map-waiting={waiting}>{t('companyMap.about.waiting', { count: waiting, number: formatNumber(waiting) })}</ShellLink>}
      {may.write && <ShellLink href={mapPath(orgSlug, 'entries', 'page=new')} className={`${PRIMARY_BUTTON_CLASS} ms-auto gap-1.5`} data-map-new=""><Plus aria-hidden="true" className="size-4" />{t('companyMap.about.new')}</ShellLink>}
    </>
  )
}
