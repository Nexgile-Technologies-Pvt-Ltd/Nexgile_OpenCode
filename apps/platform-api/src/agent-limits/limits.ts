/**
 * What the agents of an organisation may spend and do at once (docs/cloud/organisation-ai.md, "What agents may spend"): the
 * numbers of its owners and admins (`org_agent_limits`, migration 0408), else the service's own from the environment. Whoever
 * holds a limit reads it here, in the transaction that decides: `specsDayUsd` (specs/agent-jobs/limits.ts, studio/assistant),
 * `recoveryDayUsd` (specs/recovery/work.ts), `requestUsd` (specs/agent-chat/work.ts), `runsDayUsd`, `runUsd` and `runsAtOnce` (handoff/limits.ts), `jobsAtOnce`
 * (specs/agent-jobs/dispatcher.ts) and `answersPerPerson` (specs/agent-chat/service.ts, studio/assistant).
 *
 * The bounds (`agentLimitBounds`: at most `AGENT_LIMITS_MAX_*`) hold when a number is set (handlers.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_LIMIT_NAMES, isAgentLimitInUsd, type AgentLimitName } from '@nexgile/platform-client'
import type { HandoffConfig, PlatformConfig } from '../config.ts'

export type AgentLimitNumbers = Record<AgentLimitName, number>
export type OwnAgentLimits = Record<AgentLimitName, number | null>

export interface StoredAgentLimits {
  own: OwnAgentLimits
  version: number
  updatedAt: Date | null
}

const NOTHING_SET: OwnAgentLimits = { specsDayUsd: null, recoveryDayUsd: null, requestUsd: null, runsDayUsd: null, runUsd: null, runsAtOnce: null, jobsAtOnce: null, answersPerPerson: null }

/** What the organisation set. */
export async function readOwnAgentLimits(tx: OrgTx): Promise<StoredAgentLimits> {
  const [row] = await tx.named('agent_limits.read')<OwnAgentLimits & { version: number; updatedAt: Date }>`
    select specs_day_usd::float8 as "specsDayUsd", recovery_day_usd::float8 as "recoveryDayUsd", request_usd::float8 as "requestUsd", runs_day_usd::float8 as "runsDayUsd", run_usd::float8 as "runUsd",
      runs_at_once as "runsAtOnce", jobs_at_once as "jobsAtOnce", answers_per_person as "answersPerPerson", version, updated_at as "updatedAt"
    from org_agent_limits where org_id = ${tx.orgId}`
  if (!row) return { own: NOTHING_SET, version: 0, updatedAt: null }
  const { version, updatedAt, ...own } = row
  return { own, version, updatedAt }
}

/** The number that holds for the organisation: its own, else `standard`, the service's. */
export async function agentLimit(tx: OrgTx, name: AgentLimitName, standard: number): Promise<number> {
  return (await readOwnAgentLimits(tx)).own[name] ?? standard
}

/** The service's numbers. */
export function standardAgentLimits(config: Pick<PlatformConfig, 'specsAgent' | 'specsRecovery' | 'handoff'>): AgentLimitNumbers {
  const { specsAgent, specsRecovery, handoff } = config
  return {
    specsDayUsd: specsAgent.orgDailyCostUsd,
    recoveryDayUsd: specsRecovery.orgDailyCostUsd,
    requestUsd: specsAgent.chatRequestMaxCostUsd,
    runsDayUsd: handoff.orgDailyBudgetUsd,
    runUsd: handoff.maxBudgetUsd,
    runsAtOnce: handoff.activePerOrg,
    jobsAtOnce: specsAgent.orgConcurrentJobs,
    answersPerPerson: specsAgent.chatTurnsPerPersonPerDay,
  }
}

/**
 * What an organisation may set. At least what one piece of work holds for itself, since with less than that none would ever
 * start; at most the service's bounds. The service's own numbers always lie between.
 */
export function agentLimitBounds(config: Pick<PlatformConfig, 'specsAgent' | 'specsTestAgent' | 'specsRecovery' | 'handoff' | 'agentLimitsMax'>): { min: AgentLimitNumbers; max: AgentLimitNumbers } {
  const standard = standardAgentLimits(config)
  const each = (of: (name: AgentLimitName) => number) => Object.fromEntries(AGENT_LIMIT_NAMES.map((name) => [name, of(name)])) as AgentLimitNumbers
  const least = Math.max(config.specsAgent.jobMaxCostUsd, config.specsAgent.chatMaxCostUsd, Math.min(config.specsTestAgent.executionMaxCostUsd, config.specsTestAgent.runMaxCostUsd))
  return {
    min: each((name) => Math.min(name === 'specsDayUsd' ? least : isAgentLimitInUsd(name) ? 0.01 : 1, standard[name])),
    max: each((name) => Math.max(config.agentLimitsMax[name], standard[name])),
  }
}

/** The hand-off's configuration with the organisation's own numbers in it. */
export async function handoffConfigOf(tx: OrgTx, config: HandoffConfig): Promise<HandoffConfig> {
  const { own } = await readOwnAgentLimits(tx)
  return { ...config, orgDailyBudgetUsd: own.runsDayUsd ?? config.orgDailyBudgetUsd, maxBudgetUsd: own.runUsd ?? config.maxBudgetUsd, activePerOrg: own.runsAtOnce ?? config.activePerOrg }
}
