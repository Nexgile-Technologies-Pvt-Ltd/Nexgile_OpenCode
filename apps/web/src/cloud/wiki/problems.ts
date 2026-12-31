/** Why something about a wiki was refused, or why a run ended, in words. */
import type { WikiProblem } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailStrings, invalidPaths, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'
import { formatNumber } from '../../format'

export interface WikiRefusal {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** The switch was turned off meanwhile. */
  isOff?: boolean
  /** Somebody else changed it, or it is gone: what stands on the page is old. */
  isOld?: boolean
}

/** One sentence for each: what happened, and what to do. */
export const PROBLEM_KEYS: Readonly<Record<WikiProblem, string>> = {
  no_model: 'web.wiki.problem.noModel',
  credentials: 'web.wiki.problem.credentials',
  balance: 'web.wiki.problem.balance',
  busy: 'web.wiki.problem.busy',
  model: 'web.wiki.problem.model',
  answer: 'web.wiki.problem.answer',
  limit: 'web.wiki.problem.limit',
  org_limit: 'web.wiki.problem.orgLimit',
  budget: 'web.wiki.problem.budget',
  host: 'web.wiki.problem.host',
  host_access: 'web.wiki.problem.hostAccess',
  empty: 'web.wiki.problem.empty',
  no_branch: 'web.wiki.problem.noBranch',
  gone: 'web.wiki.problem.repositoryGone',
  plain_server: 'web.wiki.problem.plainServer',
  stopped: 'web.wiki.problem.stopped',
  failed: 'web.wiki.problem.failed',
}
/** What an owner or admin repairs in the settings of the AI connection. */
export const OF_THE_MODEL: ReadonlySet<WikiProblem> = new Set(['no_model', 'credentials', 'balance', 'model'])
/** Nothing that asking again could change. */
export const FOR_GOOD: ReadonlySet<WikiProblem> = new Set(['no_model', 'empty', 'no_branch', 'gone', 'plain_server'])

const REASONS: Readonly<Record<string, WikiRefusal>> = {
  version_conflict: { key: 'web.wiki.refused.changed', isOld: true },
  nothing_to_decide: { key: 'web.wiki.refused.decided', isOld: true },
  nothing_offered: { key: 'web.wiki.refused.decided', isOld: true },
  host_unavailable: { key: 'web.wiki.problem.host' },
  no_pages: { key: 'web.wiki.refused.noPages', isOld: true },
  being_brought: { key: 'web.wiki.refused.beingBrought' },
  branch_moved: { key: 'web.wiki.refused.branchMoved' },
  branch_taken: { key: 'web.wiki.refused.branchTaken' },
  up_to_date: { key: 'web.wiki.refused.upToDate', isOld: true },
  no_text: { key: 'web.wiki.refused.noText' },
  secret: { key: 'web.wiki.refused.secret' },
}
/** What is too much in a text, with how much of it goes. */
const TOO_MANY: Readonly<Record<string, string>> = { too_many_headings: 'web.wiki.refused.tooManyHeadings', too_many_places: 'web.wiki.refused.tooManyPlaces', too_many_files: 'web.wiki.refused.tooManyFiles' }

export function wikiRefusal(error: unknown): WikiRefusal {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  if (reason && Object.hasOwn(PROBLEM_KEYS, reason)) return { key: PROBLEM_KEYS[reason as WikiProblem], isOld: true }
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', isOff: true }
  if (code === 'payload_too_large' || status === 413) return { key: 'web.wiki.refused.tooLong' }
  if (reason === 'lines_missing') {
    const [lines, more] = [detailStrings(error, 'lines').join(', '), detailNumber(error, 'more') ?? 0]
    return more > 0 ? { key: 'web.wiki.refused.linesMissingMore', values: { lines, count: more, number: formatNumber(more) } } : { key: 'web.wiki.refused.linesMissing', values: { lines } }
  }
  if (reason && Object.hasOwn(TOO_MANY, reason)) return { key: TOO_MANY[reason]!, values: { max: formatNumber(detailNumber(error, 'max') ?? 0) } }
  if (code === 'validation_failed') {
    const [path = ''] = invalidPaths(error)
    return { key: path === 'text' ? 'web.wiki.refused.tooLong' : path.startsWith('leftOut') ? 'web.wiki.refused.leftOut' : path === 'monthlyUsd' ? 'web.wiki.refused.money' : path === 'model' ? 'web.wiki.problem.model' : 'web.wiki.refused.invalid' }
  }
  if (code === 'forbidden' || status === 403) return { key: 'web.wiki.refused.notAllowed' }
  if (code === 'not_found' || status === 404) return { key: 'web.wiki.refused.gone', isOld: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout' || code === 'unavailable') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
