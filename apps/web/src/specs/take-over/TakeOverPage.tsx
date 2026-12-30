/**
 * BIG-2, **Take over** (`/o/:orgSlug/specs/:projectKey/take-over`): the pages that the agent wrote in a chat (`?chat=`, one answer of it with
 * `&answer=`) or in a long run (`?run=`), and with `&page=` one of them, to be read whole before it becomes a page of the project
 * (docs/specs/ask-the-agent.md#take-over-pages-that-the-agent-wrote). Behind `specs.full_depth`.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlagOffByDefault } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { askPath } from '../paths'
import { PageReader } from './PageReader'
import { PagesList } from './PagesList'
import { takeOverOf, type TakeOverAddress } from './model'
import { usePages } from './use-pages'

function Shown({ org, project, client, address, userId }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; address: TakeOverAddress; userId: string }) {
  const { t } = useTranslation()
  const { of, page } = address
  const owner = `${userId}.${org.orgId}.${project.id}`
  const pages = usePages(client, org.orgId, project.id, of, owner)
  const place = { orgSlug: org.slug, projectKey: project.key }
  if (pages.state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.takeOver.loading')} />
  if (pages.state.status === 'error') return <SpecsProblemNotice problem={pages.state.problem} onRetry={pages.reload} />
  const list = pages.state.pages
  // an answer of a chat about another project of the person
  if (list.projectId !== project.id) return <Nothing org={org} project={project} />
  return page ? <PageReader {...{ client, orgId: org.orgId, projectId: project.id, list, of, at: page, place, owner, pages }} /> : <PagesList {...{ list, of, place, owner, pages }} />
}

function Nothing({ org, project }: { org: CurrentOrg; project: SpecProjectDetail }) {
  const { t } = useTranslation()
  return (
    <ProjectEmpty icon={FileText} data-take-over-nothing="">
      <p className="text-label-sm text-muted-foreground">{t('specs.takeOver.nothing')}</p>
      <ShellLink href={askPath(org.slug, project.key)} className={`${SPECS_LINK} text-label-sm text-accent`}>{t('specs.takeOver.toAgent')}</ShellLink>
    </ProjectEmpty>
  )
}

function TakeOver({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const search = useShellSearch()
  const address = useMemo(() => takeOverOf(search), [search])
  const isOn = useFlagOffByDefault('specs.full_depth', org.orgId)
  const userId = session?.user.id
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={null} title={t('specs.takeOver.title')} agentWaits>
      {isOn === 'wait' || !userId ? (
        <SkeletonRows rows={6} label={t('specs.takeOver.loading')} />
      ) : isOn === 'off' ? (
        <ProjectEmpty icon={FileText} data-take-over-off=""><p className="text-label-sm text-muted-foreground">{t('specs.takeOver.off')}</p></ProjectEmpty>
      ) : address ? (
        <Shown {...{ org, project, client, address, userId }} />
      ) : (
        <Nothing org={org} project={project} />
      )}
    </ProjectFrame>
  )
}

export default function TakeOverPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <TakeOver key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
