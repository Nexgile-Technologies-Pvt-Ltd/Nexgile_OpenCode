/**
 * "My work", `/o/:orgSlug/specs/my-work` (SPC-11 step 8): the items assigned to the person in every project of the
 * organisation they can view (`GET …/work-items?assignee=me`, which keeps to those projects in the same query), in the
 * table with its views and filters, project by project, not Done or Canceled unless the person asks.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SpecsScreen } from '../components/SpecsScreen'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { SpecsSearchBar } from '../search/SearchBox'
import { NO_LOOKUPS, type TableLookups } from './cells'
import { ViewsWorkspace } from './ViewsWorkspace'

export default function MyWorkPage({ client = platform }: { client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { snapshot } = useSpecsProjects(org.orgId, client)
  const lookups = useMemo<TableLookups>(() => ({ ...NO_LOOKUPS, projects: new Map(snapshot.items.map((p) => [p.id, { key: p.key, name: p.name }])) }), [snapshot.items])
  return (
    <SpecsScreen orgSlug={org.slug} title={t('specs.views.myWork.title')} description={t('specs.views.myWork.description')} search={<SpecsSearchBar embedded />} data-my-work-page="">
      <ViewsWorkspace key={org.orgId} org={org} project={null} client={client} lookups={lookups} />
    </SpecsScreen>
  )
}
