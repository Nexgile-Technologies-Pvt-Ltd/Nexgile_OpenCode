import { StudioSaveConflict } from '@nexgile/platform-client'
import { codeOf, detailsOf } from '../../shell/errors'

/** The places that two changed at the same time, when that is why nothing was saved. */
export function placesOf(error: unknown): StudioSaveConflict | null {
  if (codeOf(error) !== 'conflict') return null
  const { data } = StudioSaveConflict.safeParse(detailsOf(error))
  return data?.reason === 'same_place_changed' ? data : null
}
