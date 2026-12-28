/**
 * Requirements, `/o/:orgSlug/specs/:projectKey/requirements` (SHL-1): the specs of the project on a page of their own on the new screens.
 * The features and the product documents are one press away (`RequirementsNav`), until PGE-4 shows the three as one tree.
 */
import { useState } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { PROJECT_REFRESH_MS, WithProject } from './ProjectHomePage'
import { SpecsSection, type Creating } from './SpecsSection'

function Requirements({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const specs = useProjectSpecs(org.orgId, project.id, client)
  const [creating, setCreating] = useState<Creating>(null)
  const [changes, setChanges] = useState(0)
  const refresh = () => {
    setChanges(n => n + 1)
    void specs.store.refresh()
  }
  useProjectEvents(org.orgId, project.id, refresh)
  usePeriodicRefresh(refresh, PROJECT_REFRESH_MS)
  return (
    <SpecsSection
      org={org}
      project={project}
      client={client}
      specs={specs}
      creating={creating}
      onCreating={setCreating}
      changes={changes}
      onChanged={refresh}
      frame={(own, beside, content) => <ProjectFrame orgSlug={org.slug} project={project} current="specs" word="requirement-page" own={own} besideTabs={beside}>{content}</ProjectFrame>}
    />
  )
}

export default function RequirementsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Requirements key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
