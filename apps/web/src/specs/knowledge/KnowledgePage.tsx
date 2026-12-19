/**
 * A project's knowledge files, `/o/:orgSlug/specs/:projectKey/knowledge` (SAG-02 step 10): the search over the
 * project's and the organisation's files, and the project's own files (`KnowledgePanel`). Everyone with a role on the
 * project reads and searches them; its Editors, Admins and Owners add, retry and delete. Agents read them too: a
 * draft or refine job quotes the best passages, and coding agents read them with the `read_knowledge_file` tool.
 */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { WithProject } from '../pages/ProjectHomePage'
import { canManageKnowledge } from './model'
import { KnowledgePanel, type KnowledgeClient } from './KnowledgePanel'

export default function KnowledgePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectKnowledge key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

function ProjectKnowledge({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: KnowledgeClient }) {
  const { t } = useTranslation()
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="knowledge">
      <section className="flex flex-col gap-4" data-project-knowledge="">
        <p className="text-label-sm text-foreground/70">{t('specs.knowledge.intro')}</p>
        <KnowledgePanel scope={{ orgId: org.orgId, projectId: project.id }} canManage={canManageKnowledge({ projectRole: project.myRole })} client={client} orgSlug={org.slug} />
      </section>
    </ProjectFrame>
  )
}
