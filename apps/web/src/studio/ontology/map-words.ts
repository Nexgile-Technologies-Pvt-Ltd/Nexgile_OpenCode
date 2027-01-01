/** Why a decision was refused, in words (ONT-6). */
import type { TFunction } from 'i18next'
import { CompanyMapConflict, StudioMapConflict } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { detailsOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

const MAP_LIMIT = 'studio_map_entries_per_project'
/** The same of the company map, whose page has the words for it. */
const COMPANY_MAP_LIMIT = 'company_map_entries'
const FULL: CompanyMapConflict['reason'] = 'full'

/** `entry`: of the company map, how it is now. */
type Conflict = StudioMapConflict | (CompanyMapConflict & { last?: undefined })

/** The details of a 409 of the map, or null for any other failure. A reason that only a newer version of the app knows is one too. */
export function conflictOf(error: unknown): Conflict | null {
  const details = detailsOf(error)
  const ofProject = StudioMapConflict.safeParse(details)
  if (ofProject.success) return ofProject.data
  const { success, data } = CompanyMapConflict.safeParse(details)
  return success ? data : null
}

export function mapProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const conflict = conflictOf(error)
  if (conflict) {
    const { reason, last } = conflict
    if (reason === 'decided' && last) return { text: t('studio.map.refused.decidedBy', { name: last.person?.name ?? t('studio.map.somebody'), decision: t(`studio.map.did.${last.decision}`), time: formatDateTime(last.at) }) }
    // whose entry it is stands beside the entry; here nobody can be named
    if (reason === 'other_owner' || reason === 'owner_may_not') return { text: t(`studio.map.refused.${reason}_unnamed`) }
    return { text: t(`studio.map.refused.${reason}`) }
  }
  const { limit, max, reason } = detailsOf(error)
  if (reason === 'changed_meanwhile') return { key: 'studio.errors.changedChoice' }
  if (reason === 'variant_only') return { text: t('studio.map.refused.variant_only') }
  if (limit === MAP_LIMIT) return { text: t('studio.map.refused.limit', { max: String(max) }) }
  if (limit === COMPANY_MAP_LIMIT) return { text: t(`studio.map.refused.${FULL}`) }
  return studioProblem(error)
}
