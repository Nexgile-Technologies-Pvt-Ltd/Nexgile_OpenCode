/**
 * TRC-9: `/o/:orgSlug/specs/:projectKey/waiting-texts`: the person's texts from restricted sources that wait for their answer, from
 * their chats, their jobs, their automations and the programs they connected. A program is given this address when it is told to wait.
 */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { HeldTexts } from './HeldTexts'

export default function WaitingTextsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <WaitingTexts key={project.id} org={org} project={project} client={client} />} />
}

function WaitingTexts({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="ask" title={t('specs.restricted.waiting.title')}>
      <div className="flex min-w-0 max-w-3xl flex-col gap-3" data-waiting-texts="">
        <p className="text-label-sm text-foreground/70">{t('specs.restricted.waiting.intro')}</p>
        <HeldTexts client={client} orgId={org.orgId} projectId={project.id} isPage />
      </div>
    </ProjectFrame>
  )
}
