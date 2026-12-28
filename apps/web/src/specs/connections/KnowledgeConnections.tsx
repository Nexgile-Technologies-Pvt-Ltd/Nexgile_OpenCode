/** The button **Connections** on the page of a knowledge file, and its sheet (LNK-2). The page is outside of a project's frame, so the project is read here. */
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useNewScreens } from '../hooks/useNewScreens'
import { useSpecsProject } from '../hooks/useSpecsProject'
import { seesLess } from '../permissions'
import { ConnectionsSheet } from './ConnectionsSheet'
import type { ConnectionsClient } from './EvidenceBar'
import { useConnectionsAction } from './useConnectionsAction'

interface KnowledgeConnectionsProps {
  org: CurrentOrg
  projectKey: string
  fileId: string
  client: ConnectionsClient
}

export function KnowledgeConnections(props: KnowledgeConnectionsProps) {
  return useNewScreens() ? <OfFile {...props} /> : null
}

function OfFile({ org, projectKey, fileId, client }: KnowledgeConnectionsProps) {
  const { state } = useSpecsProject(org.orgId, projectKey, client)
  const connections = useConnectionsAction(state.status === 'ready' && !seesLess(state.project) ? `knowledge:${fileId}` : null)
  if (state.status !== 'ready' || !connections) return null
  return (
    <>
      <SecondaryButton className="w-fit" onClick={() => connections.onSelect?.(null)} aria-expanded={connections.expanded} data-connections-button="" data-print-hide="">
        {connections.icon && <connections.icon aria-hidden="true" className="size-4 shrink-0" />}
        {connections.label}
      </SecondaryButton>
      <ConnectionsSheet org={org} project={state.project} client={client} mayAsk={false} />
    </>
  )
}
