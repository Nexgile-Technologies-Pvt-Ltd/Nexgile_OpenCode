/**
 * "My work", `/o/:orgSlug/specs/my-work` (SPC-11 step 8): the items assigned to the person in every project of the
 * organisation they can view (`GET …/work-items?assignee=me`, which keeps to those projects in the same query), in the
 * table with its views and filters, project by project, not Done or Canceled unless the person asks.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { specsHomePath } from '../paths'
import { NO_LOOKUPS, type TableLookups } from './cells'
import { ViewsWorkspace } from './ViewsWorkspace'

export default function MyWorkPage({ client = platform }: { client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const { snapshot } = useSpecsProjects(org.orgId, client)
  const lookups = useMemo<TableLookups>(() => ({ ...NO_LOOKUPS, projects: new Map(snapshot.items.map((p) => [p.id, { key: p.key, name: p.name }])) }), [snapshot.items])
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-8 font-sans text-foreground" data-my-work-page="">
      <header className="flex flex-col gap-2">
        <nav aria-label={t('specs.project.breadcrumb')}>
          <ShellLink href={specsHomePath(org.slug)} className="text-label-sm text-foreground/70 underline-offset-2 hover:underline">{t('specs.project.home.title')}</ShellLink>
        </nav>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.views.myWork.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('specs.views.myWork.description')}</p>
      </header>
      <ViewsWorkspace key={org.orgId} org={org} project={null} client={client} lookups={lookups} />
    </div>
  )
}
