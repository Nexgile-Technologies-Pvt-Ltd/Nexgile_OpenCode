/**
 * A project's knowledge files, `/o/:orgSlug/specs/:projectKey/knowledge` (SAG-02 step 10): the search over the
 * project's and the organisation's files, and the project's own files (`KnowledgePanel`). Everyone with a role on the
 * project reads and searches them; its Editors, Admins and Owners add, retry and delete. Agents read them too: a
 * draft or refine job quotes the best passages, and coding agents read them with the `read_knowledge_file` tool.
 *
 * SRC-5: above them, the sources a connection copies files from (`KnowledgeSources`), when the project has one,
 * and for an organisation's Owners and Admins the way to connect one (SRC-4.2).
 * SRC-8: under them, the organisation's sources that are shared with the project (`SharedSources`), with their files, and
 * for the project's own Owners and Admins the way to ask for one.
 * And the other systems that the project's agent may ask over MCP (`ConnectedSystems`).
 * KNW-6: and which of the reader's own meetings come here by themselves (`ArrivingMeetings`), as one line that opens them.
 * SRC-13: and the project's address for forwarded emails (`MailAddress`), for who may add files.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeSourceList, SpecProjectDetail } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ShellLink } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { WithProject } from '../pages/ProjectHomePage'
import { knowledgeAddressOf, knowledgePath, oldSpecsPath } from '../paths'
import { seesLess } from '../permissions'
import { ArrivingMeetings, ArrivingMeetingsEntry } from './arrivals/ArrivingMeetings'
import { canConnectPlaces } from './choose-model'
import { ConnectedSystems } from './ConnectedSystems'
import { canManageKnowledge } from './model'
import { KnowledgePanel, type KnowledgeClient } from './KnowledgePanel'
import { KnowledgeSources } from './KnowledgeSources'
import { MailAddress } from './MailAddress'
import { canEraseKnowledge } from './removal-model'
import { SharedSources } from './SharedSources'
import { canDecideKnowledge } from './sources-model'
import { useCanAskForSources, useCanConnectPlaces } from './use-can-connect'

export default function KnowledgePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectKnowledge key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

function ProjectKnowledge({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: KnowledgeClient }) {
  const { t } = useTranslation()
  const canConnect = useCanConnectPlaces(org)
  // SRC-16: whoever says what a connection copies says how much it counts
  const canApprove = canConnectPlaces(org.role)
  const canAsk = useCanAskForSources(org, project.myRole)
  const oldSpecsOn = useFlag('specs.old_specs', org.orgId)
  const [reread, setReread] = useState(0)
  const [others, setOthers] = useState<Pick<KnowledgeSourceList, 'shared' | 'ask'> | null>(null)
  // SGN-7: with a role on a part, its files are read; adding and changing them is for people of the whole project
  const part = seesLess(project)
  const canManage = canManageKnowledge({ projectRole: project.myRole }) && !part
  // KNW-6: the reader's own meetings, a page of their own here too
  const arrivals = { client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key }
  const address = knowledgeAddressOf(useShellSearch())
  if (address.is === 'meetings' && !part && project.guest !== true) {
    return (
      <ProjectFrame orgSlug={org.slug} project={project} current="knowledge" title={t('specs.knowledge.arrivals.title')}>
        <div className="flex min-w-0 flex-col gap-4">
          <ShellLink href={knowledgePath(org.slug, project.key)} className="self-start text-label-sm text-accent">{t('specs.knowledge.arrivals.back')}</ShellLink>
          <ArrivingMeetings {...arrivals} />
        </div>
      </ProjectFrame>
    )
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="knowledge">
      <section aria-labelledby="project-knowledge-title" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-project-knowledge="">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h2 id="project-knowledge-title" className="text-lg font-semibold tracking-tight">{t('specs.project.tabs.knowledge')}</h2>
          <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.knowledge.intro')}</p>
          </div>
          {oldSpecsOn && !part && project.guest !== true && <ShellLink href={oldSpecsPath(org.slug, project.key)} className="rounded-lg border border-border px-3 py-2 text-label-sm font-medium text-accent no-underline hover:bg-accent-tint" data-old-specs-page="">{t('specs.oldSpecs.link')}</ShellLink>}
        </div>
        {!part && <KnowledgeSources scope={{ orgId: org.orgId, projectId: project.id }} canManage={canManage} canDecide={canDecideKnowledge({ projectRole: project.myRole })} canConnect={canConnect} canApprove={canApprove} orgSlug={org.slug} client={client} onFilesChanged={() => setReread((n) => n + 1)} onRead={setOthers} />}
        {!part && <SharedSources orgId={org.orgId} projectId={project.id} shared={others?.shared ?? null} ask={others?.ask ?? null} canAsk={canAsk} client={client} onAsk={(ask) => setOthers((now) => (now ? { ...now, ask } : now))} />}
        {!part && project.guest !== true && <ConnectedSystems orgId={org.orgId} orgSlug={org.slug} projectId={project.id} client={client} />}
        {!part && project.guest !== true && <ArrivingMeetingsEntry {...arrivals} />}
        {!part && canManage && project.guest !== true && <MailAddress orgId={org.orgId} projectId={project.id} client={client} />}
        <KnowledgePanel part={part} guest={project.guest === true} scope={{ orgId: org.orgId, projectId: project.id }} canManage={canManage} client={client} orgSlug={org.slug} canErase={canEraseKnowledge(org.role)} canApprove={canApprove} reread={reread} />
      </section>
    </ProjectFrame>
  )
}
