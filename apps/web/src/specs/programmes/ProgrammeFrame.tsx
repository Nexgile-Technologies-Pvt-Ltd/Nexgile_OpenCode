/** The frame of a programme's own pages (SGN-4): its projects, its releases and its weekly states, side by side. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, Network, Package } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ProjectFrame } from '../components/ProjectFrame'
import { SpecsSubNav } from '../components/SpecsSubNav'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { programmePath, programmeReleasesPath, programmeWeeksPath } from '../paths'
import { PROGRAMMES_FLAG } from './model'

export type ProgrammeTab = 'projects' | 'releases' | 'weeks'

export interface ProgrammePlace {
  org: CurrentOrg
  /** The programme, a project of its own kind. */
  project: SpecProjectDetail
}

function Framed({ org, project, current, render }: ProgrammePlace & { current: ProgrammeTab; render(place: ProgrammePlace): ReactNode }) {
  const { t } = useTranslation()
  if (!useFlag(PROGRAMMES_FLAG, org.orgId)) return <NotFoundPage />
  const links = [
    { id: 'projects', label: t('specs.programmes.page.projects'), href: programmePath(org.slug, project.key), icon: Network },
    { id: 'releases', label: t('specs.programmes.releases.title'), href: programmeReleasesPath(org.slug, project.key), icon: Package },
    { id: 'weeks', label: t('specs.programmes.weeks.title'), href: programmeWeeksPath(org.slug, project.key), icon: CalendarDays },
  ]
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="programme">
      <SpecsSubNav name="programme" label={t('specs.programmes.nav')} current={current} links={links} />
      {render({ org, project })}
    </ProjectFrame>
  )
}

/** A page of the programme `projectKey`; the not-found page for a project that is none, and while programmes are off. */
export function ProgrammeFrame({ projectKey, client, current, render }: { projectKey: string; client: SpecsClient; current: ProgrammeTab; render(place: ProgrammePlace): ReactNode }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => (project.kind === 'programme' ? <Framed key={`${org.orgId}:${project.id}`} org={org} project={project} current={current} render={render} /> : <NotFoundPage />)}
    />
  )
}
