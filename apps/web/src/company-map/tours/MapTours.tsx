/** The short tours of the company map (PRV-5, docs/agents/tours.md): one for the graph and one for Ask. Each comes once by itself, can be closed, and stays under Help. There is the guide of the tab that is open too. */
import { type COMPANY_MAP_TOUR_ROUTES, type CompanyMapTourName, memberAllows, type PlatformClient } from '@nexgile/platform-client'
import { useMemo } from 'react'
import { type GuideId, guidePath } from '../../guides/guides'
import { useAddHelpEntry } from '../../shell/help-entry'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { type InHelp, ShellTours, type ToursKept } from '../../studio/tours/ShellTours'
import { MAP_TOURS, type MapTourNeed, type MapTourText } from './tours'

const IN_HELP = {
  map_graph: { take: 'companyMap.tours.help.graph', goOn: 'companyMap.tours.help.graphGoOn' }, map_ask: { take: 'companyMap.tours.help.ask', goOn: 'companyMap.tours.help.askGoOn' },
} as const satisfies InHelp<CompanyMapTourName>

export default function MapTours({ guide, client = platform }: { guide: GuideId; client?: Pick<PlatformClient<typeof COMPANY_MAP_TOUR_ROUTES>, 'call'> }) {
  // in a tab of its own: what stands on the page stays as it is
  useAddHelpEntry('map-guide', 'companyMap.help.guide', () => void window.open(guidePath(guide), '_blank', 'noopener,noreferrer'), 'guide')
  const org = useCurrentOrg()
  const { orgId } = org
  const has = (Object.entries({
    read: memberAllows(org, 'company_map.read'), ask: memberAllows(org, 'data.ask'), decide: memberAllows(org, 'company_map.write') || memberAllows(org, 'company_map.approve'),
  } satisfies Record<MapTourNeed, boolean>)).flatMap(([need, isTheirs]) => (isTheirs ? [need] : [])).join()
  const kept = useMemo((): ToursKept<CompanyMapTourName> => ({
    read: () => client.call('companyMapTours.list', { params: { orgId } }),
    keep: (tour, body) => client.call('companyMapTours.keep', { params: { orgId, tour }, body }),
  }), [client, orgId])
  return <ShellTours<CompanyMapTourName, MapTourText, MapTourNeed> tours={MAP_TOURS} inHelp={IN_HELP} kept={kept} has={has} />
}
