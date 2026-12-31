/** Why a decision was refused, in words (ONT-6). */
import type { TFunction } from 'i18next'
import { StudioMapConflict } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { detailsOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

const MAP_LIMIT = 'studio_map_entries_per_project'

/** The details of a 409 of the map, or null for any other failure. A reason that only a newer version of the app knows is one too. */
export function conflictOf(error: unknown): StudioMapConflict | null {
  const { success, data } = StudioMapConflict.safeParse(detailsOf(error))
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
  if (reason === 'variant_only') return { text: t('studio.map.refused.variant_only') }
  if (limit === MAP_LIMIT) return { text: t('studio.map.refused.limit', { max: String(max) }) }
  return studioProblem(error)
}
