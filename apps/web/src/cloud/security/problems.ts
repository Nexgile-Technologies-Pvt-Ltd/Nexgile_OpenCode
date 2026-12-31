/** Why something about findings was refused, in words. */
import { agentsProblem } from '../agents/agents-errors'
import { codeOf, detailNumber, detailString, invalidPaths, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'

export interface SecurityProblem {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** The switch was turned off meanwhile. */
  isOff?: boolean
  /** Somebody else changed it, or it is gone: what stands on the page is old. */
  isOld?: boolean
}

const REASONS: Readonly<Record<string, SecurityProblem>> = {
  changed: { key: 'web.security.problem.changed', isOld: true },
  in_repair: { key: 'web.security.problem.inRepair', isOld: true },
  not_open: { key: 'web.security.problem.notOpen', isOld: true },
  different_branches: { key: 'web.security.problem.differentBranches' },
  accept_needs_admin: { key: 'web.security.problem.acceptNeedsAdmin', isOld: true },
}

export function securityProblem(error: unknown): SecurityProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  // the switch of the threads is another one: the page stays
  if (code === 'feature_disabled') return (detailString(error, 'flag') ?? 'cloud.findings') === 'cloud.findings' ? { key: 'web.flags.disabled', isOff: true } : { key: 'web.security.problem.noThreads', isOld: true }
  if (code === 'quota_exceeded' || status === 402 || code === 'capacity_full') {
    const { key, values } = agentsProblem(error)
    return { key, ...(values && { values }) }
  }
  if (code === 'limit_reached') return { key: 'web.security.problem.tooMany', values: { max: detailNumber(error, 'max') ?? 0 } }
  if (code === 'payload_too_large' || status === 413) return { key: 'web.security.problem.tooLarge' }
  if (code === 'validation_failed') {
    const paths = invalidPaths(error)
    return { key: paths.includes('body') ? 'web.security.problem.notSarif' : paths.includes('userId') ? 'web.security.problem.cannotOpen' : 'web.security.problem.invalid' }
  }
  if (code === 'forbidden' || status === 403) return { key: 'web.security.problem.notAllowed' }
  if (code === 'not_found' || status === 404) return { key: 'web.security.problem.gone', isOld: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout' || code === 'unavailable') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
