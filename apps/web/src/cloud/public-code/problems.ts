/** Why something about the check of public code was refused, in words. */
import { codeOf, invalidPaths } from '../../shell/errors'
import { searchRefusal } from '../searches/problems'

export interface PublicCodeProblem {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** It was turned off meanwhile. */
  isOff?: boolean
  /** Somebody else changed the settings: what stands on the page is old. */
  isOld?: boolean
  field?: 'allowed' | 'address' | 'key'
}

const FIELD_KEYS = { allowed: 'web.publicCode.refused.allowed', address: 'web.publicCode.refused.address', key: 'web.publicCode.refused.key' } as const

export function publicCodeProblem(error: unknown): PublicCodeProblem {
  if (codeOf(error) === 'feature_disabled') return { key: 'web.flags.disabled', isOff: true }
  if (codeOf(error) === 'validation_failed') {
    const paths = invalidPaths(error).map((path) => path.replace(/^body\./, '').split('.')[0])
    const field = (['allowed', 'address', 'key'] as const).find((one) => paths.includes(one))
    if (field) return { key: FIELD_KEYS[field], field }
  }
  const { key, values, silent, isOld } = searchRefusal(error)
  return { key, ...(values && { values }), ...(silent && { silent }), ...(isOld && { isOld }) }
}
