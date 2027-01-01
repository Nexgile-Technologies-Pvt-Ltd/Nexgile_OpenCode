/** The company map as a graph (GRF-1, docs/cloud/company-map-graph.md), at its address. */
import { lazy, Suspense, useCallback, useMemo } from 'react'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { MapWords } from '../../studio/ontology/map-text'
import { FirstSteps } from '../FirstSteps'
import { companyMap } from '../map'
import { mapPath } from '../paths'
import { MapSources } from '../sources'
import { COMPANY_WORDS } from '../words'
import { GraphScreen } from './GraphScreen'
import { platformSource } from './platform-source'

const EntryMore = lazy(() => import('./EntryMore'))

export default function GraphPage() {
  const { orgId, slug, name } = useCurrentOrg()
  const search = useShellSearch()
  const source = useMemo(() => platformSource(platform, orgId), [orgId])
  const calls = useMemo(() => companyMap(platform, orgId), [orgId])
  const hrefOf = useCallback((to: string) => mapPath(slug, 'graph', to), [slug])
  const go = useCallback((to: string, isStep: boolean) => navigateShell(hrefOf(to), { replace: !isStep }), [hrefOf])
  return (
    <GraphScreen
      source={source} name={name} search={search} go={go} hrefOf={hrefOf} empty={<FirstSteps />}
      aboutOf={(entry) => <Suspense fallback={null}><MapWords.Provider value={COMPANY_WORDS}><MapSources client={platform} orgId={orgId}><EntryMore entry={entry} calls={calls} hrefOf={(to) => mapPath(slug, 'entries', to)} /></MapSources></MapWords.Provider></Suspense>}
    />
  )
}
