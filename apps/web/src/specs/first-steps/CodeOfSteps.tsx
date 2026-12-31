/**
 * What the first steps say of the code that is connected: how much of it is read (HLP-4), and the offer to compare it with the requirements
 * (DFT-6). A file of its own that comes only where code is there (WLK-4): the drawer is beside every page, and this needs the rules by which
 * code is read and the model of automations.
 */
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { CodeReadList, CodeReadLoading } from '../code/CodeReadState'
import { useCodeReads } from '../code/use-code-reads'
import { NewChecksOffer } from '../differences/ChecksOffer'
import type { SpecsClient } from '../hooks/useSpecsProject'

export function CodeOfSteps({ client, org, project, hasOffer }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail; hasOffer: boolean }) {
  const { state, reads } = useCodeReads({ client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key })
  return (
    <>
      {reads && (state.code ? <CodeReadList repositories={state.code.repositories} reads={reads} /> : state.status !== 'failed' && <CodeReadLoading />)}
      {hasOffer && <div className="mt-3 text-foreground"><NewChecksOffer client={client} org={org} project={project} at="start" level={3} /></div>}
    </>
  )
}
