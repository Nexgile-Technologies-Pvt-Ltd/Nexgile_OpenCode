/** Why something about a pull request could not be read or done, in words. */
import type { PullRequestExplanationProblem, PullRequestProblem } from '@nexgile/platform-client'
import { codeOf, detailString, invalidPaths, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'

export interface PullRequestRefusal {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** The switch was turned off meanwhile. */
  isOff?: boolean
  /** It is not there, or this person may not see it: the same to whoever asks. */
  isGone?: boolean
  /** The pull request has this commit by now. */
  newHead?: string
}

/** What a Git host said, as one sentence with its name in it. */
export const HOST_PROBLEM_KEYS: Readonly<Record<PullRequestProblem, string>> = {
  away: 'web.pullRequests.host.away', limited: 'web.pullRequests.host.limited', refused: 'web.pullRequests.host.refused', scope: 'web.pullRequests.host.scope', gone: 'web.pullRequests.host.gone',
}
/** Why there is no explanation, or why the one of before stays. */
export const EXPLANATION_PROBLEM_KEYS: Readonly<Record<PullRequestExplanationProblem, string>> = {
  no_model: 'web.pullRequests.explain.problem.noModel', budget: 'web.pullRequests.explain.problem.budget', credentials: 'web.pullRequests.explain.problem.credentials', balance: 'web.pullRequests.explain.problem.balance',
  model: 'web.pullRequests.explain.problem.model', busy: 'web.pullRequests.explain.problem.busy', answer: 'web.pullRequests.explain.problem.answer', host: 'web.pullRequests.explain.problem.host', nothing: 'web.pullRequests.explain.problem.nothing',
}
/** What asking once more cannot change. */
export const FOR_GOOD: ReadonlySet<PullRequestExplanationProblem> = new Set(['no_model', 'nothing'])
/** What an owner or admin repairs in the settings of the AI connection. */
export const OF_THE_MODEL: ReadonlySet<PullRequestExplanationProblem> = new Set(['no_model', 'credentials', 'balance', 'model'])

export function pullRequestRefusal(error: unknown): PullRequestRefusal {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason === 'head_moved') return { key: 'web.pullRequests.refused.moved', newHead: detailString(error, 'head') ?? '' }
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', isOff: (detailString(error, 'flag') ?? 'cloud.pull_request_page') === 'cloud.pull_request_page' }
  if (code === 'validation_failed' && invalidPaths(error).includes('query.url')) return { key: 'web.pullRequests.refused.address' }
  if (code === 'not_found' || status === 404) return { key: 'web.pullRequests.refused.gone', isGone: true }
  if (code === 'forbidden' || status === 403) return { key: 'web.pullRequests.refused.notAllowed' }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  // what an owner or admin of the organisation repairs at the connection
  if (reason && (reason === 'missing_scope' || reason.startsWith('installation_') || reason.endsWith('_access_unavailable'))) return { key: 'web.pullRequests.refused.access' }
  if (code === 'unavailable' && status === 503) return { key: 'web.pullRequests.refused.host' }
  if (code === 'network' || code === 'timeout' || code === 'unavailable') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
