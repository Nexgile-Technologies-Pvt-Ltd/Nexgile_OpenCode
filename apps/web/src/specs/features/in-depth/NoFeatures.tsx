/**
 * The page **Features** of a project that has none yet: a new one by hand, or the run over the whole product (WHL-6). While such a run is
 * under way the page says so first: whoever comes here to read what the agents write would otherwise be told that there is nothing.
 */
import { Layers3, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useSetFlag } from '../../../shell/flags'
import { ProjectEmpty } from '../../components/ProjectEmpty'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { seesLess } from '../../permissions'
import { useWholeWay, WholeProductLink } from '../../recovery/WholeProductLink'

/** `onNew`: null for whoever may not make a feature. */
export function NoFeatures({ org, project, client, onNew }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNew: (() => void) | null }) {
  const { t } = useTranslation()
  // a guest, and who has a part of the project, starts no run over all of it, and is answered 404
  const way = useWholeWay(client, { orgId: org.orgId, projectId: project.id }, useSetFlag('specs.full_depth', org.orgId) && !seesLess(project))?.way
  const isUnderWay = way === 'see'
  const New = isUnderWay ? SecondaryButton : PrimaryButton
  const byHand = onNew && <New className="gap-2" onClick={onNew} data-new-feature=""><Plus aria-hidden="true" className="size-4" />{t('specs.features.page.newFeature')}</New>
  const whole = way && <WholeProductLink org={org} project={project} way={way} {...(isUnderWay ? { className: PRIMARY_BUTTON_CLASS } : {})} />
  return (
    <ProjectEmpty icon={Layers3} data-features-empty={isUnderWay ? 'under-way' : ''}>
      <h2 className="text-label-lg font-semibold">{t(isUnderWay ? 'specs.wholeProduct.underWayTitle' : 'specs.features.page.emptyTitle')}</h2>
      <p className="text-label-sm text-foreground/70">{t(isUnderWay ? 'specs.wholeProduct.underWaySays' : onNew ? 'specs.onePage.noFeatures' : 'specs.features.page.emptyReadOnly')}</p>
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2 empty:hidden">
        {isUnderWay ? <>{whole}{byHand}</> : <>{byHand}{whole}</>}
      </div>
    </ProjectEmpty>
  )
}
