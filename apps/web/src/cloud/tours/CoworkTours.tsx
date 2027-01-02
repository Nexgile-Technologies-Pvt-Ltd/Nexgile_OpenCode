/**
 * The short tour of Cowork (LST-6, docs/agents/tours.md) and **What is new in Cowork**, both under Help. The tour does not come by itself: a line in the empty chat says that it is there
 * (`NewInCowork.tsx`), because whoever opens Cowork wants to write something first.
 */
import type { CoworkTourName } from '@nexgile/platform-client'
import { useMemo } from 'react'
import { useAddHelpEntry } from '../../shell/help-entry'
import { type InHelp, ShellTours, type ToursKept } from '../../studio/tours/ShellTours'
import { openNewInCowork, type PlaceOfTours } from './new-in-cowork'
import { toursSeenOf } from './seen'
import { COWORK_TOUR, type CoworkTourText } from './tours'

const TOURS = [COWORK_TOUR]
const IN_HELP = { cowork_places: { take: 'cloud.tour.inHelp', goOn: 'cloud.tour.goOn' } } as const satisfies InHelp<CoworkTourName>

export default function CoworkTours({ orgId, userId }: PlaceOfTours) {
  const seen = toursSeenOf(userId, orgId)
  const kept = useMemo((): ToursKept<CoworkTourName> => ({
    // `quiet`: it stays under Help and comes by itself for nobody
    read: async () => ({ ...await seen.read(), quiet: true }),
    keep: (tour, left) => seen.keep(tour, left),
  }), [seen])
  useAddHelpEntry('new-in-cowork', 'cloud.tour.whatIsNew', openNewInCowork, 'guide')
  return <ShellTours<CoworkTourName, CoworkTourText, never> tours={TOURS} inHelp={IN_HELP} kept={kept} has="" onAsked={seen.onAsked} />
}
