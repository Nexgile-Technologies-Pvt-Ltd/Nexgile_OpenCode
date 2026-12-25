/**
 * The words for a failed call of Studio (STU-1): by the code and the status, never the English `message` (PLT-01), with the
 * request's id for what nobody expected.
 */
import { codeOf, detailNumber, detailString, isHandledBySession, requestIdOf, retryAfterOf, statusOf } from '../shell/errors'

export interface StudioProblem {
  key: string
  values?: Record<string, string | number>
  /** A 401 or a suspension: the session shows what happens next, so the page shows nothing. */
  silent?: boolean
  /** Studio was turned off while the page was open. */
  switchedOff?: boolean
}

/** `LIMIT_NAMES.projects` of the service. */
const PROJECT_LIMIT = 'studio_projects_per_org'
const RUNTIME_LIMIT = 'studio_runtimes_per_org'

export function studioProblem(error: unknown): StudioProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', switchedOff: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'forbidden' || status === 403) return { key: 'studio.errors.notAllowed' }
  if (code === 'not_found' || status === 404) return { key: 'studio.errors.gone' }
  if (code === 'limit_reached' && detailString(error, 'limit') === PROJECT_LIMIT) return { key: 'studio.errors.projectLimit', values: { max: detailNumber(error, 'max') ?? '' } }
  if (code === 'limit_reached' && detailString(error, 'limit') === RUNTIME_LIMIT) return { key: 'studio.errors.runtimeLimit', values: { max: detailNumber(error, 'max') ?? '' } }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'comparison') return { key: 'studio.changes.note.tooLarge' }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
