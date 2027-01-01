/**
 * The short tours of a part of this app (LIB-5, PRV-5, docs/agents/tours.md): what the guide of packages/ui needs from the shell. Each tour that can begin on the page that is open stands in the
 * Help menu. What a person has seen is read once for a page load, and kept on the platform with the person. Studio and the company map each bring their tours, rights and routes.
 */
import type { StudioTourLeft, StudioToursSeen } from '@nexgile/platform-client'
import { Guide, TourCard, type Tour, type TourWords, type TourWorld } from '@nexgile/ui/tour'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { useAddHelpEntry } from '../../shell/help-entry'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { asksFirst, navigateShell, onEveryMove, useShellPath, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'

/** The Help menu shows what the page adds, by the key of its words. */
export type InHelp<Name extends string> = Readonly<Record<Name, { take: string; goOn: string }>>

/** What a person has seen. Another object for another organisation. */
export interface ToursKept<Name extends string> {
  read(): Promise<StudioToursSeen>
  keep(tour: Name, left: StudioTourLeft): Promise<unknown>
}

export interface ShellToursProps<Name extends string, Words extends string, Need extends string> {
  tours: ReadonlyArray<Tour<Words, Need> & { id: Name }>
  inHelp: InHelp<Name>
  kept: ToursKept<Name>
  /** The needs that this person has, with a comma between them: a text, so that the same rights are the same guide. */
  has: string
  /** Another part of the page asks for a tour: it is given what begins one, as long as the tours are there. */
  onAsked?: (take: (tour: Name) => void) => () => void
}

export function ShellTours<Name extends string, Words extends string, Need extends string>({ tours, inHelp, kept, has, onAsked }: ShellToursProps<Name, Words, Need>) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const person = useKnownSession().session?.user.id ?? null
  const [heard, setHeard] = useState('')
  const guide = useMemo<Guide<Words, Need> | null>(() => {
    if (person === null) return null
    const rights = new Set(has.split(','))
    const world: TourWorld<Words, Need> = {
      tours, person,
      here: () => `${window.location.pathname.slice(1)}${window.location.search}`,
      go: (address) => navigateShell(`/${address}`),
      onMove: onEveryMove,
      parts: { org: slug },
      may: (need) => rights.has(need),
      read: () => kept.read(),
      keep: async (tour, left) => void (await kept.keep(tour as Name, left)),
      hasUnsaved: asksFirst,
    }
    return new Guide(world)
  }, [tours, kept, slug, person, has])
  useEffect(() => guide?.start(), [guide])
  const words = useMemo((): TourWords<Words> => ({
    text: (key) => t(key as never) as string,
    say: (name, { count, number = count, of, key } = {}) => t(`studio.tours.said.${name}`, { count, key, ...(number !== undefined && { number: formatNumber(number) }), ...(of !== undefined && { of: formatNumber(of) }) }),
  }), [t])
  return (
    <>
      <p role="status" className="sr-only" data-tour-heard="">{heard}</p>
      {guide && <TheirTours guide={guide} words={words} inHelp={inHelp} say={setHeard} onAsked={onAsked} />}
    </>
  )
}

function InHelpMenu({ name, words, onTake }: { name: string; words: string; onTake(): void }) {
  useAddHelpEntry(`tour-${name}`, words, onTake)
  return null
}

function TheirTours<Name extends string, Words extends string, Need extends string>({ guide, words, inHelp, say, onAsked }: { guide: Guide<Words, Need>; words: TourWords<Words>; inHelp: InHelp<Name>; say(sentence: string): void; onAsked?: ShellToursProps<Name, Words, Need>['onAsked'] }) {
  useSyncExternalStore(guide.subscribe, guide.changed, guide.changed)
  // which ones can begin depends on the page that is open
  useShellPath()
  useShellSearch()
  useEffect(() => onAsked?.((tour) => guide.take(tour)), [guide, onAsked])
  return (
    <>
      {guide.offers().map(({ tour, at }) => <InHelpMenu key={tour.id} name={tour.id} words={inHelp[tour.id as Name][at === null ? 'take' : 'goOn']} onTake={() => guide.take(tour.id)} />)}
      <TourCard guide={guide} words={words} say={say} />
    </>
  )
}
