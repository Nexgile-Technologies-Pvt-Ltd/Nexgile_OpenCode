/**
 * Specs, Features and Product: the three pages of Requirements (SHL-1), which were three tabs. PGE-4 makes one tree of them. Beside them
 * Code and documents, with how many differences wait (DFT-6).
 */
import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { SpecsPageContext } from '../areas/places'
import { REQUIREMENT_PLACES, type Place, type PlaceId } from '../components/project-places'
import { SpecsSubNav } from '../components/SpecsSubNav'
import { useWaitingDifferences, WaitingChip } from '../differences/WaitingLinks'
import { platform } from '../../shell/platform'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import type { SpecsRoute } from '../paths'

/** The pages that the three links lead to. The pages under them, a spec for one, have a way back of their own. */
const PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>(['requirements', 'features', 'product'])

export function RequirementsNav({ orgSlug, project, places, current }: { orgSlug: string; project: SpecProjectDetail; places: readonly Place[]; current: PlaceId | null }) {
  const { t } = useTranslation()
  const page = useContext(SpecsPageContext)
  const isHere = page !== null && PAGES.has(page)
  const waiting = useWaitingDifferences(platform, useOptionalCurrentOrg()?.orgId ?? '', isHere ? project : null)
  if (!isHere) return null
  const links = REQUIREMENT_PLACES.flatMap((id) => {
    const place = places.find(p => p.id === id)
    return place?.tab ? [{ id, label: t(place.tab.words), href: place.path(orgSlug, project), icon: place.tab.icon }] : []
  })
  const differences = places.find(p => p.id === 'differences')
  const beside = differences ? [{ id: 'differences', label: t('specs.differences.title'), href: differences.path(orgSlug, project), icon: differences.icon, count: <WaitingChip waiting={waiting} /> }] : []
  return <SpecsSubNav name="requirements" label={t('specs.menu.place.requirements')} current={current} links={[...links, ...beside]} />
}
