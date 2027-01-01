/** From which project of Studio somebody gave an entry, or a proposal beside it (CMP-5). */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { useCurrentOrg } from '../shell/OrgRoute'
import { ShellLink } from '../shell/ShellLink'
import { LINK_ALONE } from '../studio/ontology/parts'
import { studioProjectPath } from '../studio/paths'

/** The name of a project is for whoever may open it: everybody else reads that there is one. */
export function GivenFrom({ project }: NonNullable<CompanyMapEntry['from']>) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  return project === null
    ? <span data-given-from="">{t('companyMap.card.givenFromClosed')}</span>
    : <ShellLink href={studioProjectPath(slug, project.id, 'map')} dir="auto" className={`${LINK_ALONE} min-w-0 wrap-anywhere`} data-given-from={project.id}>{t('companyMap.card.givenFrom', { project: written(project.title) })}</ShellLink>
}
