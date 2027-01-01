/** PAS-1, the work that is already done: what the reading, the agent job and the routes need, and what the process starts, for main.ts. */
import type { Db } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { startAgent } from '../code-uses/machine.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import type { GitHostClient } from '../repo-sync/git-host.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import { readsFilesOf } from '../repo-sync/store.ts'
import { registerCollect } from './collect.ts'
import { FULL_DEPTH_FLAG } from './events.ts'
import { readPastWorkKind } from './kind.ts'
import { watchFeatures } from './link-feature.ts'
import { registerWork, watchPastWork } from './work.ts'

export interface PastWorkEnv {
  db: Db
  logger: Logger
  now: () => number
  events: SpecsEventContext
  jobs: () => AgentJobsEnv
  /** What starts the project's agent workspace, whose clone has the history. */
  machine: Parameters<typeof startAgent>[0]
  /** The Git host with its pull requests read; null for a server whose API is not known. */
  host: (orgId: string, repo: ProjectRepository) => Pick<GitHostClient, 'mergedRequests'> | null
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  hostedModel: HostedModelGate | null
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const pastWorkEnv = (deps: AppDeps): PastWorkEnv => {
  const host = repoSyncHost(deps, 'change_reason')
  return {
    db: deps.db,
    logger: deps.logger,
    now: deps.now,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    machine: deps,
    host: (orgId, repo) => (readsFilesOf(repo.provider) && repo.provider !== 'import' ? host(orgId, repo) : null),
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    hostedModel: hostedModelGate(deps),
    flagEnabled: (who) => deps.flags.isEnabled(FULL_DEPTH_FLAG, who),
    switchOn: (key, who) => deps.flags.isEnabled(key, who),
  }
}

/** The reading of the histories, and the work on them (worker role). */
export function registerPastWorkJobs(registry: JobRegistry, deps: AppDeps): void {
  const envOf = () => pastWorkEnv(deps)
  registerCollect(registry, envOf)
  registerWork(registry, envOf)
}

/** The agent job's kind, and what follows the end of a job (API and worker roles). Returns the function that removes them. */
export function startPastWork(deps: AppDeps): () => void {
  const envOf = () => pastWorkEnv(deps)
  const offKind = registerAgentJobKind(readPastWorkKind(envOf))
  const offWork = watchPastWork(envOf)
  const offFeatures = watchFeatures(envOf)
  return () => {
    offKind()
    offWork()
    offFeatures()
  }
}
