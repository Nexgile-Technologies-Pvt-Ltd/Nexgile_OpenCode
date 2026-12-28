/**
 * The short tours in Studio (LIB-5): what the guide of packages/ui needs from this app. Each tour that can begin on the page that is open stands in the Help menu.
 * What a person has seen is read once for a page load, and kept on the platform with the person.
 */
import { type StudioTourName, memberAllows } from '@nexgile/platform-client'
import { Guide, TourCard, type TourWords, type TourWorld } from '@nexgile/ui/tour'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { useAddHelpEntry } from '../../shell/help-entry'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { asksFirst, navigateShell, onEveryMove, useShellPath, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { type TourNeed, TOURS, type TourText } from './tours'

type StudioGuide = Guide<TourText, TourNeed>

/** The Help menu shows what the page adds, by the key of its words. */
const IN_HELP = { first_project: { take: 'studio.tours.help.first', goOn: 'studio.tours.help.firstGoOn' }, chat: { take: 'studio.tours.help.chat', goOn: 'studio.tours.help.chatGoOn' } } as const satisfies Record<StudioTourName, object>

function InHelp({ tour, at, onTake }: { tour: StudioTourName; at: number | null; onTake(): void }) {
  useAddHelpEntry(`tour-${tour}`, IN_HELP[tour][at === null ? 'take' : 'goOn'], onTake)
  return null
}

export default function StudioTours({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const person = useKnownSession().session?.user.id ?? null
  const mayTalk = useGap('cht', orgId)
  const rights = TOURS.map(({ needs }) => (needs === 'talk' ? mayTalk && memberAllows(org, 'studio.package.edit') : memberAllows(org, needs))).join()
  const [heard, setHeard] = useState('')
  const guide = useMemo<StudioGuide | null>(() => {
    if (person === null) return null
    const has = rights.split(',')
    const world: TourWorld<TourText, TourNeed> = {
      tours: TOURS, person,
      here: () => `${window.location.pathname.slice(1)}${window.location.search}`,
      go: (address) => navigateShell(`/${address}`),
      onMove: onEveryMove,
      parts: { org: slug },
      may: (need) => has[TOURS.findIndex(({ needs }) => needs === need)] === 'true',
      read: () => client.call('studio.tours.list', { params: { orgId } }),
      keep: async (tour, left) => void (await client.call('studio.tours.keep', { params: { orgId, tour: tour as StudioTourName }, body: left })),
      hasUnsaved: asksFirst,
    }
    return new Guide(world)
  }, [client, orgId, slug, person, rights])
  useEffect(() => guide?.start(), [guide])
  const words = useMemo((): TourWords<TourText> => ({
    text: (key) => t(key),
    progress: (number, count) => t('studio.tours.progress', { number: formatNumber(number), of: formatNumber(count) }),
    offer: (count) => t('studio.tours.offer', { count, number: formatNumber(count) }),
    away: (number) => t('studio.tours.away', { number: formatNumber(number) }),
    keys: (key) => t('studio.tours.keys', { key }),
    reading: t('studio.tours.reading'), stuck: t('studio.tours.stuck'), start: t('studio.tours.start'), later: t('studio.tours.later'), back: t('studio.tours.back'), next: t('studio.tours.next'),
    done: t('studio.tours.done'), goOn: t('studio.tours.goOn'), never: t('studio.tours.never'), close: t('studio.tours.close'),
  }), [t])
  return (
    <>
      <p role="status" className="sr-only" data-tour-heard="">{heard}</p>
      {guide && <TheirTours guide={guide} words={words} say={setHeard} />}
    </>
  )
}

function TheirTours({ guide, words, say }: { guide: StudioGuide; words: TourWords<TourText>; say(sentence: string): void }) {
  useSyncExternalStore(guide.subscribe, guide.changed, guide.changed)
  // which ones can begin depends on the page that is open
  useShellPath()
  useShellSearch()
  return (
    <>
      {guide.offers().map(({ tour, at }) => <InHelp key={tour.id} tour={tour.id as StudioTourName} at={at} onTake={() => guide.take(tour.id)} />)}
      <TourCard guide={guide} words={words} say={say} />
    </>
  )
}
