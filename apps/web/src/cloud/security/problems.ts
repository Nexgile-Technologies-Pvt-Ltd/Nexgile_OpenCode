/** Why something about findings was refused, in words. */
import { agentsProblem } from '../agents/agents-errors'
import type { FindingSourceKind } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, invalidPaths, invalidReasons, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'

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
  different_areas: { key: 'web.security.problem.differentAreas' },
  // of the packages (SCN-4)
  not_read: { key: 'web.security.problem.notRead' },
  accept_needs_admin: { key: 'web.security.problem.acceptNeedsAdmin', isOld: true },
  // of the groups and the scanners (SCN-3)
  nothing_left: { key: 'web.security.problem.nothingLeft', isOld: true },
  is_there: { key: 'web.security.problem.scannerIsThere', isOld: true },
  no_right: { key: 'web.security.problem.noGithubRight' },
  no_repository: { key: 'web.security.problem.noRepository' },
  paused: { key: 'web.security.problem.scannerPaused', isOld: true },
  wait: { key: 'web.security.problem.scannerWait' },
  away: { key: 'web.security.problem.scannerAway' },
}
/** Limits with words of their own. */
const LIMITS: Readonly<Record<string, string>> = { finding_sources: 'web.security.problem.tooManyScanners', repair_batches: 'web.security.problem.tooManyGroups', marked_versions: 'web.security.problem.tooManyVersions' }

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
  if (code === 'limit_reached') return { key: LIMITS[detailString(error, 'limit') ?? ''] ?? 'web.security.problem.tooMany', values: { max: detailNumber(error, 'max') ?? 0 } }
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

export type ScannerField = 'address' | 'account' | 'key' | 'result'
const SCANNER_FIELDS: readonly ScannerField[] = ['address', 'account', 'key', 'result']
/** What is wrong with a scanner that somebody connects: at the field that it is about, else for the whole form. */
export function scannerProblem(error: unknown, kind: FindingSourceKind): SecurityProblem & { field: ScannerField | null } {
  if (codeOf(error) !== 'validation_failed') return { ...securityProblem(error), field: null }
  const [field, reason] = [SCANNER_FIELDS.find((one) => invalidPaths(error).includes(one)) ?? null, invalidReasons(error)[0]]
  if (field === 'key') return { field, key: reason === 'no_right' ? 'web.security.scanners.refused.keyNoRight' : reason === 'key_refused' ? 'web.security.scanners.refused.key' : reason ? 'web.security.scanners.refused.odd' : 'web.security.scanners.add.keyMissing' }
  if (field === 'account') return { field, key: kind === 'snyk' ? (reason ? 'web.security.scanners.refused.snyk' : 'web.security.scanners.add.snykWrong') : 'web.security.scanners.add.organisationMissing' }
  if (field === 'address') return { field, key: reason === 'address_refused' ? 'web.security.scanners.refused.address' : reason === 'not_there' ? 'web.security.scanners.refused.notThere' : reason ? 'web.security.scanners.refused.odd' : 'web.security.scanners.add.addressWrong' }
  return { field, key: field === 'result' ? 'web.security.scanners.add.resultMissing' : 'web.security.problem.invalid' }
}
