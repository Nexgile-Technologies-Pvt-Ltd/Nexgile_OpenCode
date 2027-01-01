/** NXT-1, one list of what to do in all connected systems: what the agent job, the doing and the routes need, and what the process starts, for main.ts. */
import type { FlagKey } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { ConnectionDeps } from '../../knowledge/connections/service.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { specsCheckOf, type SpecsCheck } from '../authz.ts'
import { registerDoing } from './do.ts'
import { OUTSIDE_ACTIONS_FLAG } from './events.ts'
import { outsideActionsKind } from './kind.ts'

export interface OutsideActionsEnv {
  connections: ConnectionDeps
  auditSink: AuditSink
  logger: Logger
  now: () => number
  events: SpecsEventContext
  notifier: SpecsNotifier
  check: SpecsCheck
  jobs: () => AgentJobsEnv
  switchOn: (key: FlagKey, who: { orgId: string; userId?: string }) => boolean
  isOn: (who: { orgId: string; userId?: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const outsideActionsEnv = (deps: AppDeps): OutsideActionsEnv => ({
  connections: deps.knowledgeConnections,
  auditSink: deps.auditSink,
  logger: deps.logger,
  now: deps.now,
  events: { audit: deps.auditSink, onActivityJob: (subscriber: string) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  notifier: createSpecsNotifier(deps.notifier),
  check: specsCheckOf(deps),
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
  switchOn: (key, who) => deps.flags.isEnabled(key, who),
  isOn: (who) => deps.flags.isEnabled(OUTSIDE_ACTIONS_FLAG, who),
})

/** What a person said yes to is done, and looked for when nobody heard the answer (worker role). */
export const registerOutsideActionsJobs = (registry: JobRegistry, deps: AppDeps): void => registerDoing(registry, () => outsideActionsEnv(deps))

/** The agent that looks what follows (API and worker roles). Returns the function that ends it. */
export const startOutsideActions = (deps: AppDeps): (() => void) => registerAgentJobKind(outsideActionsKind(() => outsideActionsEnv(deps)))
