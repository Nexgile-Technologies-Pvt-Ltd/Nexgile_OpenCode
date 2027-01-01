/** The company map as a graph (GRF-1, docs/cloud/company-map-graph.md), at its address. */
import { Suspense, useCallback, useMemo } from 'react'
import { memberAllows } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { MapWords } from '../../studio/ontology/map-text'
import { FirstSteps } from '../FirstSteps'
import { mapPath } from '../paths'
import { COMPANY_WORDS } from '../words'
import { GraphScreen } from './GraphScreen'
import { platformEditing } from './edit/editing'
import { platformSource } from './platform-source'

const EntryMore = lazyPart(() => import('./EntryMore'))

export default function GraphPage() {
  const org = useCurrentOrg()
  const { orgId, slug, name } = org
  const search = useShellSearch()
  const source = useMemo(() => platformSource(platform, orgId), [orgId])
  const edit = useMemo(() => platformEditing(platform, orgId), [orgId])
  const mayAsk = memberAllows(org, 'data.ask')
  const decide = useMemo(() => ({ ...edit, mayAsk, entriesHref: (to: string) => mapPath(slug, 'entries', to) }), [edit, mayAsk, slug])
  const hrefOf = useCallback((to: string) => mapPath(slug, 'graph', to), [slug])
  const go = useCallback((to: string, isStep: boolean) => navigateShell(hrefOf(to), { replace: !isStep }), [hrefOf])
  return (
    <GraphScreen
      source={source} name={name} search={search} go={go} hrefOf={hrefOf} empty={<FirstSteps />} edit={edit} decide={decide} waitingHref={mapPath(slug, 'entries', 'state=open')}
      aboutOf={(entry, mine) => <Suspense fallback={null}><MapWords.Provider value={COMPANY_WORDS}><EntryMore entry={entry} calls={mine?.calls ?? edit.calls} hrefOf={mine?.isNew ? null : (to) => mapPath(slug, 'entries', to)} /></MapWords.Provider></Suspense>}
    />
  )
}
