/**
 * The short tours of the Console (LIB-5): the menu "Help" in the frame, with each tour that can begin on the page that is open, and the card. What a person has seen
 * is kept in the Runtime with the person, for every area and every browser.
 */
import { Guide, TourCard, type TourWords, type TourWorld } from '@nexgile/ui/tour'
import '@nexgile/ui/styles/tour.css'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { TextKey } from '../i18n/index.ts'
import { type AreaOfMe, isInNavigation } from '../pages/index.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { Menu } from '../ui/Menu.tsx'
import { NEEDS, type TourName, type TourNeed, TOURS, TOURS_AT_WORK } from './tours.ts'

export interface ToursProps {
  area: AreaOfMe
  /** The person who is signed in. */
  me: string
  /** On the pages for employees. */
  isAtWork: boolean
}

export function Tours({ area, me, isAtWork }: ToursProps) {
  const { address, client, voice } = useConsole()
  const { t } = useTexts()
  const { id, roles, sees, features } = area
  // the area is asked for again from time to time, with the same answer
  const seen = JSON.stringify({ roles, sees, features })
  const guide = useMemo(() => {
    const rights = JSON.parse(seen) as Pick<AreaOfMe, 'roles' | 'sees' | 'features'>
    const world: TourWorld<TextKey, TourNeed> = {
      tours: isAtWork ? TOURS_AT_WORK : TOURS,
      person: me,
      here: () => address.here().slice(1),
      go: (to) => address.go(to),
      onMove: address.subscribe,
      parts: { area: id },
      may: (need) => isInNavigation(NEEDS[need], rights),
      read: () => client('my_tours.list', { params: { area: id } }),
      keep: async (tour, left) => void (await client('my_tours.keep', { params: { area: id, tour: tour as TourName }, body: left })),
      // what somebody writes is found on the page itself
      hasUnsaved: () => false,
    }
    return new Guide(world)
  }, [address, client, id, me, isAtWork, seen])
  useEffect(() => guide.start(), [guide])
  useSyncExternalStore(guide.subscribe, guide.changed, guide.changed)
  // which ones can begin depends on the page that is open
  useSyncExternalStore(address.subscribe, address.get, address.get)

  const words: TourWords<TextKey> = { text: t, say: (name, values) => t(`tour.${name}`, values) }
  const from = useRef({})
  const offers = guide.offers()
  return (
    <>
      {offers.length > 0 && (
        <Menu label={t('tour.help')} className="max-sm:fixed max-sm:inset-x-4 max-sm:w-auto">
          {(close) =>
            offers.map(({ tour, at }) => (
              <Button
                key={tour.id}
                className="justify-start border-transparent text-start"
                onClick={() => {
                  close()
                  guide.take(tour.id)
                }}
              >
                {t(at === null ? 'tour.help.take' : 'tour.help.goOn', { name: t(tour.title) })}
              </Button>
            ))
          }
        </Menu>
      )}
      <TourCard guide={guide} words={words} say={(sentence) => voice.say(sentence, { from: from.current })} />
    </>
  )
}
