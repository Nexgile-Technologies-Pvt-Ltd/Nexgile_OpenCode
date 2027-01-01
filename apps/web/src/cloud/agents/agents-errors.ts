/**
 * The words for a refused or failed call on the Agents pages (WEB-04). A page branches on `code` and `details`, never
 * on the English `message` (PLT-01), and names the `requestId` for anything unexpected.
 *
 * - 404 on an action: the workspace is gone (deleted from another tab or by an admin): `cloud.workspace.gone`, and the
 *   row is removed.
 * - 403: `feature_disabled` (OPS-16) is `web.flags.disabled`, `workspace_suspended` (OPS-13) is
 *   `cloud.errors.workspaceSuspended`; anything else is `cloud.common.notAllowed`.
 * - 402 `quota_exceeded` (PLT-07, PLT-11): which limit, its number and what is in use (more than the limit after a
 *   change of the plan), and a link to the usage page.
 * - 503 `capacity_full` (OPS-13): the environment runs as many runners as it may; `cloud.capacity.full` says to try
 *   again in a minute (the answer's `Retry-After` is 60 s). `ProblemNotice` is an alert, so it is announced.
 * - 400 `confirm_mismatch` on delete: `cloud.workspace.delete.mismatch`.
 * - 409 `conflict` with `machine_<problem>` or `no_machine` (MCH-9): the machine of the organisation on which the workspace lies, or would, cannot run it now.
 *   With `only_on_machines` and its kind (MCH-10): the rule of a pool says where the workspace may run, and names it.
 * - 403 `repository_rights` (CTL-5): the workspace is closed for this person, because of what they may read at its Git host.
 * - 429: the wait.
 */
import type { PlaceProblem } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { ruleSetWords } from '../../rule-sets/refusal'
import { apart } from '../../shell/display'
import { codeOf, detailNumber, detailsOf, detailString, detailStrings, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'
import { PLACE_PROBLEM_KEYS, POOL_PROBLEM_KEYS } from './state-labels'

export interface AgentsProblem {
  key: string
  values?: Record<string, string | number>
  /** The workspace no longer exists: take it out of the list. */
  gone?: boolean
  /** Show a link to the usage page next to the text. */
  usageLink?: boolean
  /** A 401: the session already shows what happens next, so the page shows nothing. */
  silent?: boolean
}

/** The quota keys PLT-07 and PLT-11 name in `details.limitKey`, with their words. */
export const QUOTA_KEYS = {
  'workspaces.max': 'cloud.agents.quota.workspaces',
  'runners.running.max': 'cloud.agents.quota.running',
} as const
/** The month's runner time is a number of seconds: the usage page shows it. */
export const QUOTA_RUNNER_TIME_KEY = 'cloud.agents.quota.runnerTime'
/** The plan's list of workspace sizes has no number to name. */
export const QUOTA_SIZE_KEY = 'cloud.agents.quota.size'
export const QUOTA_OTHER_KEY = 'cloud.agents.quota.other'

/** The words for a 402 `quota_exceeded`, with the limit when the answer has it. */
export function quotaProblem(error: unknown): AgentsProblem {
  const limitKey = detailString(error, 'limitKey')
  if (limitKey === 'runner.resource_classes') return { key: QUOTA_SIZE_KEY, usageLink: true }
  if (limitKey === 'runner.seconds.monthly') return { key: QUOTA_RUNNER_TIME_KEY, usageLink: true }
  const limit = detailNumber(error, 'limit')
  const key = limitKey && Object.hasOwn(QUOTA_KEYS, limitKey) && limit !== undefined ? QUOTA_KEYS[limitKey as keyof typeof QUOTA_KEYS] : QUOTA_OTHER_KEY
  return { key, values: { limit: limit ?? 0, used: detailNumber(error, 'used') ?? limit ?? 0, limitKey: limitKey ?? '' }, usageLink: true }
}

/** Why a workspace that lies on a machine of the organisation cannot start there now (`RunProblem` in the platform's own-machines module). */
export const MACHINE_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  machine_removed: 'cloud.workspace.error.machine_removed',
  machine_away: 'cloud.workspace.error.machine_away',
  machine_outdated: 'cloud.workspace.machine.refused.outdated',
  machine_clock: 'cloud.workspace.machine.refused.clock',
  machine_not_ready: 'cloud.workspace.machine.refused.notReady',
  machine_not_trusted: 'cloud.workspace.machine.refused.notTrusted',
  machine_no_card: 'cloud.workspace.machine.refused.noCard',
  machine_other_system: 'cloud.workspace.machine.refused.otherSystem',
  machine_full: 'cloud.workspace.machine.refused.full',
  machine_emptied: 'cloud.workspace.machine.refused.emptied',
}

/** What the rules of the pools refuse (MCH-10); `pools` in the details names them. */
export const POOL_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  only_on_machines: 'cloud.workspace.rule.some',
  pools_conflict: 'cloud.workspace.rule.conflict',
  pool_removed: 'cloud.workspace.rule.poolRemoved',
  pool_not_offered: 'cloud.workspace.rule.notOffered',
  waits_for_machine: 'cloud.workspace.rule.waits',
}
/** Whose rule it is, where the answer says so. */
const RULE_KEYS: Readonly<Record<string, string>> = { repository: 'cloud.workspace.rule.repository', person: 'cloud.workspace.rule.person', everyone: 'cloud.workspace.rule.everyone' }

function machineRefusal(error: unknown): AgentsProblem | null {
  const reason = reasonOf(error) ?? ''
  if (Object.hasOwn(MACHINE_REFUSAL_KEYS, reason)) return { key: MACHINE_REFUSAL_KEYS[reason]! }
  if (Object.hasOwn(POOL_REFUSAL_KEYS, reason)) {
    const rule = detailString(error, 'rule') ?? ''
    const key = reason === 'only_on_machines' && Object.hasOwn(RULE_KEYS, rule) ? RULE_KEYS[rule]! : POOL_REFUSAL_KEYS[reason]!
    const pools = detailStrings(error, 'pools')
    return { key, ...(pools.length > 0 ? { values: { pools: formatList(pools.map((name) => apart(name))) } } : {}) }
  }
  if (reason !== 'no_machine') return null
  const keys = detailString(error, 'pool') === undefined ? PLACE_PROBLEM_KEYS : POOL_PROBLEM_KEYS
  const problem = detailString(error, 'problem') ?? ''
  return { key: keys[Object.hasOwn(keys, problem) ? (problem as PlaceProblem) : 'none'] }
}

/** The words for any failed call of these pages. */
export function agentsProblem(error: unknown, opts: { onWorkspace?: boolean } = {}): AgentsProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const code = codeOf(error)
  const status = statusOf(error)
  if (opts.onWorkspace && status === 404) return { key: 'cloud.workspace.gone', gone: true }
  const machine = code === 'conflict' ? machineRefusal(error) : null
  if (machine) return machine
  if (code === 'feature_disabled') return { key: 'web.flags.disabled' }
  if (code === 'workspace_suspended') return { key: 'cloud.errors.workspaceSuspended' }
  if (code === 'quota_exceeded' || status === 402) return quotaProblem(error)
  if (code === 'capacity_full') return { key: 'cloud.capacity.full' }
  if (code === 'confirm_mismatch') return { key: 'cloud.workspace.delete.mismatch' }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  const rules = ruleSetWords(error)
  if (rules) return rules
  if (reasonOf(error) === 'repository_rights') {
    const { host } = (detailsOf(error).closed ?? {}) as { host?: unknown }
    return typeof host === 'string' ? { key: 'cloud.rights.closedHere', values: { host: apart(host) } } : { key: 'cloud.common.notAllowed' }
  }
  if (status === 403 || code === 'forbidden') return { key: 'cloud.common.notAllowed' }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
