/** Specs, Features and Product: the three pages of Requirements (SHL-1), which were three tabs. PGE-4 makes one tree of them. */
import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { SpecsPageContext } from '../areas/places'
import { REQUIREMENT_PLACES, type Place, type PlaceId } from '../components/project-places'
import { SpecsSubNav } from '../components/SpecsSubNav'
import type { SpecsRoute } from '../paths'

/** The pages that the three links lead to. The pages under them, a spec for one, have a way back of their own. */
const PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>(['requirements', 'features', 'product'])

export function RequirementsNav({ orgSlug, project, places, current }: { orgSlug: string; project: SpecProjectDetail; places: readonly Place[]; current: PlaceId | null }) {
  const { t } = useTranslation()
  const page = useContext(SpecsPageContext)
  if (page === null || !PAGES.has(page)) return null
  const links = REQUIREMENT_PLACES.flatMap((id) => {
    const place = places.find(p => p.id === id)
    return place?.tab ? [{ id, label: t(place.tab.words), href: place.path(orgSlug, project), icon: place.tab.icon }] : []
  })
  return <SpecsSubNav name="requirements" label={t('specs.menu.place.requirements')} current={current} links={links} />
}
