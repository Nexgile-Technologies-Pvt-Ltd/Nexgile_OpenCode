/** The short tours in Studio (LIB-5, docs/agents/tours.md): who may see which, and where it is kept. What walks them is `ShellTours`. */
import { type StudioTourName, memberAllows } from '@nexgile/platform-client'
import { useMemo } from 'react'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { type InHelp, ShellTours, type ToursKept } from './ShellTours'
import { type TourNeed, TOURS, type TourText } from './tours'

const IN_HELP = { first_project: { take: 'studio.tours.help.first', goOn: 'studio.tours.help.firstGoOn' }, chat: { take: 'studio.tours.help.chat', goOn: 'studio.tours.help.chatGoOn' } } as const satisfies InHelp<StudioTourName>

export default function StudioTours({ client = platform }: { client?: StudioClient }) {
  const org = useCurrentOrg()
  const { orgId } = org
  const mayTalk = useGap('cht', orgId)
  const has = TOURS.flatMap(({ needs }) => ((needs === 'talk' ? mayTalk && memberAllows(org, 'studio.package.edit') : memberAllows(org, needs)) ? [needs] : [])).join()
  const kept = useMemo((): ToursKept<StudioTourName> => ({
    read: () => client.call('studio.tours.list', { params: { orgId } }),
    keep: (tour, body) => client.call('studio.tours.keep', { params: { orgId, tour }, body }),
  }), [client, orgId])
  return <ShellTours<StudioTourName, TourText, TourNeed> tours={TOURS} inHelp={IN_HELP} kept={kept} has={has} />
}
