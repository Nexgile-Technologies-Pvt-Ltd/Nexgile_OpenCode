/** What a refused change of the catalogue's entries says (SCP-5). */
import { SPEC_QUALITY_LIMITS } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type EntriesProblem = SpecsProblem & {
  /** Somebody else changed the entry: the list is read again. */
  stale?: boolean
}

export function entriesProblem(error: unknown): EntriesProblem {
  const code = codeOf(error)
  if (code === 'stale_revision') return { key: 'specs.quality.entries.errors.stale', stale: true }
  if (code === 'not_found') return { key: 'specs.quality.entries.errors.gone', stale: true }
  if (code === 'limit_reached') return { key: 'specs.quality.entries.errors.full', values: { max: SPEC_QUALITY_LIMITS.ownPerOrg } }
  return specsProblem(error)
}
