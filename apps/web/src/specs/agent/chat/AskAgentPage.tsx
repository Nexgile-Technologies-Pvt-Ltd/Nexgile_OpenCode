/**
 * The project's Ask the agent page, `/o/:orgSlug/specs/:projectKey/ask` (SAG-09 step 8): the person's own chats in
 * the project, newest first, and the chat open. Everyone with a role on the project may ask; the chats are theirs
 * alone (nobody else, project admins included, sees them).
 */
import { useEffect, useMemo } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { ProjectFrame } from '../../components/ProjectFrame'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/ProjectHomePage'
import { AskAgent } from './AskAgentPanel'
import { createChatStore, type ChatClient } from './store'

export default function AskAgentPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient & ChatClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectChats key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

function ProjectChats({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: ChatClient }) {
  // the page's own store: its chats are every chat of the person in the project, not one document's
  const store = useMemo(() => createChatStore({ client, orgId: org.orgId, projectId: project.id }), [client, org.orgId, project.id])
  useEffect(() => {
    void store.load()
    return () => store.stop()
  }, [store])
  // ACC-2: the setup card instead of the question box while the agent has no AI connection it can use
  const readiness = useMemo(() => ({ client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id }), [client, org.orgId, org.slug, project.id])
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="ask">
      <div className="max-w-3xl" data-project-ask="">
        <AskAgent store={store} place={{ orgSlug: org.slug, projectKey: project.key }} readiness={readiness} />
      </div>
    </ProjectFrame>
  )
}
