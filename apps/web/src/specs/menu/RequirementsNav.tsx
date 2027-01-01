/**
 * Specs, Features and Product: the three pages of Requirements (SHL-1), which were three tabs. PGE-4 makes one tree of them. Beside them
 * Code and documents, with how many differences wait (DFT-6), and the report of the newest long run (WHL-5) once there is one.
 */
import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardCheck } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { SpecsPageContext } from '../areas/places'
import { REQUIREMENT_PLACES, type Place, type PlaceId } from '../components/project-places'
import { SpecsSubNav } from '../components/SpecsSubNav'
import { useWaitingDifferences, WaitingChip } from '../differences/WaitingLinks'
import { useFlagOffByDefault, useSetFlag } from '../../shell/flags'
import { WaitsBeside } from '../../shell/LoadingState'
import { platform } from '../../shell/platform'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { runReportPath, type SpecsRoute } from '../paths'

/** The pages that the three links lead to. The pages under them, a spec for one, have a way back of their own. */
const PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>(['requirements', 'features', 'product', 'runReport'])

/** The newest long run of the project that left a report; null without one, and undefined while nobody knows. */
function useNewestReport(orgId: string, projectId: string | null): string | null | undefined {
  const isOn = useSetFlag('specs.full_depth', orgId)
  const [read, setRead] = useState<{ of: string; runId: string | null } | null>(null)
  const of = isOn ? projectId : null
  useEffect(() => {
    if (!of) return
    let isHere = true
    platform.call('specs.recovery.report.runs', { params: { orgId, projectId: of } }).then(
      (list) => isHere && setRead({ of, runId: list.items[0]?.runId ?? null }),
      // the other links stand without it
      () => isHere && setRead({ of, runId: null }),
    )
    return () => {
      isHere = false
    }
  }, [orgId, of])
  return of === null ? null : read?.of === of ? read.runId : undefined
}

export function RequirementsNav({ orgSlug, project, places, current }: { orgSlug: string; project: SpecProjectDetail; places: readonly Place[]; current: PlaceId | null }) {
  const { t } = useTranslation()
  const page = useContext(SpecsPageContext)
  const isHere = page !== null && PAGES.has(page)
  const orgId = useOptionalCurrentOrg()?.orgId ?? ''
  const waiting = useWaitingDifferences(platform, orgId, isHere ? project : null)
  const inDepth = useFlagOffByDefault('specs.full_depth', orgId)
  const reportOf = useNewestReport(orgId, isHere && !project.guest ? project.id : null)
  if (!isHere) return null
  const links = REQUIREMENT_PLACES.flatMap((id) => {
    const place = places.find(p => p.id === id)
    return place?.tab ? [{ id, label: t(place.tab.words), href: place.path(orgSlug, project), icon: place.tab.icon }] : []
  })
  const differences = places.find(p => p.id === 'differences')
  const beside = differences ? [{ id: 'differences', label: t('specs.differences.title'), href: differences.path(orgSlug, project), icon: differences.icon, count: <WaitingChip waiting={waiting} /> }] : []
  const report = reportOf ? [{ id: 'runReport', label: t('specs.recovery.report.pageTitle'), href: runReportPath(orgSlug, project.key, reportOf), icon: ClipboardCheck }] : []
  const isGrowing = inDepth === 'wait' || reportOf === undefined || (differences !== undefined && waiting === null)
  return (
    <>
      <SpecsSubNav name="requirements" label={t('specs.menu.place.requirements')} current={page === 'runReport' ? page : current} links={[...links, ...beside, ...report]} />
      {isGrowing && <WaitsBeside />}
    </>
  )
}
