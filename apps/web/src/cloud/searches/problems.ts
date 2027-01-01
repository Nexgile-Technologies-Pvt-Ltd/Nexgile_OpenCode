/** Why something about a search was refused, and why a search waits or stands still, in words. */
import type { CodeSearchReason, RepositoryCodeSearches } from '@nexgile/platform-client'
import { agentsProblem } from '../agents/agents-errors'
import { codeOf, detailString, invalidPaths, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'

export interface SearchRefusal {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** The switch that was turned off meanwhile. */
  off?: 'cloud.weakness_search' | 'cloud.findings'
  /** Somebody else changed it, or it is gone: what stands on the page is old. */
  isOld?: boolean
  /** The amount that somebody typed. */
  isMoney?: boolean
  isBranch?: boolean
}

export const NOT_READY_KEYS: Readonly<Record<NonNullable<RepositoryCodeSearches['notReady']>, string>> = {
  no_ai_connection: 'web.searches.notReady.noAiConnection',
  no_runners: 'web.searches.notReady.noRunners',
  repository_gone: 'web.searches.notReady.repositoryGone',
  no_branch: 'web.searches.notReady.noBranch',
}

/** Why one search cannot begin though others can. */
export const KIND_NOT_READY_KEYS: Readonly<Record<NonNullable<RepositoryCodeSearches['searches'][number]['notReady']>, string>> = { no_code_graph: 'web.searches.notReady.noCodeGraph' }

/** While it waits, and while it stands still: what goes on by itself, and what needs somebody. */
export const REASON_KEYS: Readonly<Record<CodeSearchReason, string>> = {
  turn: 'web.searches.reason.turn',
  runner_busy: 'web.searches.reason.runnerBusy',
  day_cost_limit: 'web.searches.reason.dayCostLimit',
  runner_unavailable: 'web.searches.reason.runnerUnavailable',
  host_unavailable: 'web.searches.reason.hostUnavailable',
  model_unavailable: 'web.searches.reason.modelUnavailable',
  no_ai_connection: 'web.searches.reason.noAiConnection',
  budget_ended: 'web.searches.reason.budgetEnded',
  person_stopped: 'web.searches.reason.personStopped',
  person_left: 'web.searches.reason.personLeft',
  switched_off: 'web.searches.reason.switchedOff',
  runner_too_old: 'web.searches.reason.runnerTooOld',
  plan_limit: 'web.searches.reason.planLimit',
  branch_gone: 'web.searches.reason.branchGone',
  commit_gone: 'web.searches.reason.commitGone',
  too_many_files: 'web.searches.reason.tooManyFiles',
  limit_reached: 'web.searches.reason.limitReached',
  interrupted: 'web.searches.reason.interrupted',
  internal: 'web.searches.reason.internal',
  code_graph_off: 'web.searches.reason.codeGraphOff',
  code_graph_failed: 'web.searches.reason.codeGraphFailed',
  language_unknown: 'web.searches.reason.languageUnknown',
}

const REASONS: Readonly<Record<string, SearchRefusal>> = {
  search_open: { key: 'web.searches.refused.searchOpen', isOld: true },
  search_over: { key: 'web.searches.refused.searchOver', isOld: true },
  changed_meanwhile: { key: 'web.searches.refused.changed', isOld: true },
  no_ai_connection: { key: NOT_READY_KEYS.no_ai_connection, isOld: true },
  no_branch: { key: NOT_READY_KEYS.no_branch, isOld: true },
  no_code_graph: { key: KIND_NOT_READY_KEYS.no_code_graph, isOld: true },
  runner_provider_not_configured: { key: NOT_READY_KEYS.no_runners, isOld: true },
}

export function searchRefusal(error: unknown): SearchRefusal {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', off: detailString(error, 'flag') === 'cloud.findings' ? 'cloud.findings' : 'cloud.weakness_search' }
  if (code === 'quota_exceeded' && !detailString(error, 'limitKey')) return { key: 'web.searches.refused.budget' }
  if (code === 'quota_exceeded' || status === 402 || code === 'capacity_full') {
    const { key, values } = agentsProblem(error)
    return { key, ...(values && { values }) }
  }
  if (code === 'validation_failed') {
    const field = invalidPaths(error).map((path) => path.replace(/^body\./, ''))[0] ?? ''
    if (field === 'branch') return { key: 'web.searches.refused.branch', isBranch: true }
    if (field === 'versionBranches') return { key: 'web.searches.refused.versionBranches' }
    if (field === 'limitUsd' || field === 'nightLimitUsd') return { key: 'web.searches.refused.limit', isMoney: true }
    return { key: field === 'notes' ? 'web.searches.refused.notes' : 'web.searches.refused.invalid' }
  }
  if (code === 'forbidden' || status === 403) return { key: 'web.searches.refused.notAllowed' }
  if (code === 'not_found' || status === 404) return { key: 'web.searches.refused.gone', isOld: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout' || code === 'unavailable') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
