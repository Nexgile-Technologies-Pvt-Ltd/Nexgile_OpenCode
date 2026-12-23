/**
 * **Oddities** (IMP-7, docs/specs/oddities.md), `/o/<org>/specs/<KEY>/oddities`: what the product does that looks wrong
 * and that somebody may rely on, each with who relies on it, where the code does it, and whether it stays or is fixed.
 * It is the list of open points with two of its kinds: the rules of features that look wrong, and the oddities no rule
 * says. An entry opens the page of its point.
 */
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { Points } from './OpenPointsPage'

export default function OdditiesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Points key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} view="oddities" />} />
}
