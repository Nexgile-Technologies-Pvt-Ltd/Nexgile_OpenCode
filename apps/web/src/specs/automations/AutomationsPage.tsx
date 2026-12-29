/**
 * A project's automations, `/o/:orgSlug/specs/:projectKey/automations` (SAG-04 step 8), as `AutomationsHome` shows them. Every member of
 * the project reads them; the server decides every change.
 */
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { AutomationsHome } from './AutomationsHome'

export default function AutomationsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <AutomationsHome key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
