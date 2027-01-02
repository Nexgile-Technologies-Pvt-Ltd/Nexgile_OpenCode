/**
 * What stands in place of a page of the project that a member's role does not open: who opens it, and whom to ask. It was the not-found
 * page, so whoever came by a colleague's link read that there is no such page. Whoever is outside the project, or is shown a part of it
 * only, still reads that: they are not told what else there is. While a project can only be read, nobody opens a page to write on, its Owners
 * neither, and nobody is told to ask them.
 */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { formatList } from '../../format'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { readsRecords, seesLess, type OpenedBy } from '../permissions'
import { MANAGERS_NAMED, useManagerNames } from '../project-people'
import { ROLE_KEYS } from './parts'
import { ProjectFrame } from './ProjectFrame'
import type { PlaceId } from './project-places'
import { SPECS_PANEL } from './SpecsScreen'

const ONLY: Record<OpenedBy, string> = { managers: 'specs.project.closedToRole.managers', editors: 'specs.project.closedToRole.editors', nobody: 'specs.project.closedToRole.onlyRead' }

interface OfProject {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

export function ClosedToRole({ org, project, client, opens }: OfProject & { opens: OpenedBy }) {
  const { t } = useTranslation()
  const names = useManagerNames(client, org.orgId, project).slice(0, MANAGERS_NAMED)
  return (
    <p className="max-w-prose text-label wrap-anywhere" data-closed-to-role={opens}>
      {t(ONLY[opens], { role: t(ROLE_KEYS[project.myRole]) })}{' '}
      {opens === 'nobody' ? null : names.length > 0 ? t('specs.project.closedToRole.ask', { names: formatList(names, { type: 'disjunction' }) }) : t('specs.project.closedToRole.askOne')}
    </p>
  )
}

/** The same for a whole page that only those have who write in the project. Who reads such pages also in one that can only be read came to one for writing. */
export function EditorsOnlyPage({ org, project, client, title, current }: OfProject & { title: string; current: PlaceId }) {
  if (seesLess(project)) return <NotFoundPage />
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={current} title={title}>
      <section className={`${SPECS_PANEL} p-4 sm:p-5`}><ClosedToRole org={org} project={project} client={client} opens={project.switchedOff && readsRecords(project) ? 'nobody' : 'editors'} /></section>
    </ProjectFrame>
  )
}
