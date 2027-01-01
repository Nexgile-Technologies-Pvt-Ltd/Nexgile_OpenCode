/** The company map as a graph (GRF-1, docs/cloud/company-map-graph.md), at its address. */
import { useCallback } from 'react'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { FirstSteps } from '../FirstSteps'
import { mapPath } from '../paths'
import { GraphScreen } from './GraphScreen'
import type { GraphSource } from './source'

/** Until the store of the map is there (#2433), no organisation has an entry. */
const NOTHING_YET: GraphSource = {
  read: () => Promise.resolve({ entries: [], places: { none: new Map(), source: new Map(), area: new Map(), owner: new Map() }, mayWrite: false }),
  keep: () => Promise.resolve(),
}

export default function GraphPage() {
  const { slug, name } = useCurrentOrg()
  const search = useShellSearch()
  const hrefOf = useCallback((to: string) => mapPath(slug, 'graph', to), [slug])
  const go = useCallback((to: string, isStep: boolean) => navigateShell(hrefOf(to), { replace: !isStep }), [hrefOf])
  return <GraphScreen source={NOTHING_YET} name={name} search={search} go={go} hrefOf={hrefOf} empty={<FirstSteps />} />
}
