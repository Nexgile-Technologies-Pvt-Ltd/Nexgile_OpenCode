/** SOU-5: what the reading, the comparison and the routes need, and what the process starts, for main.ts. */
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { registerAgentJobKind } from '../agent-jobs/service.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { pastWorkEnv, type PastWorkEnv } from '../past-work/env.ts'
import type { GitHostClient } from '../repo-sync/git-host.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import { readsFilesOf } from '../repo-sync/store.ts'
import { requirementSourcesEnv, type RequirementSourcesEnv } from '../requirement-sources.ts'
import { registerFollow } from './follow.ts'
import { registerGather } from './gather.ts'
import { matchTicketsKind } from './kind.ts'
import { registerWork, watchRuleReasons } from './work.ts'

export interface RuleReasonsEnv extends Omit<PastWorkEnv, 'host'> {
  /** The Git host with its pull requests read; null for a server whose API is not known. */
  host: (orgId: string, repo: ProjectRepository) => Pick<GitHostClient, 'mergedRequests' | 'pullRequestsOf'> | null
  /** What keeps a reason among the sources of its rule. */
  sources: RequirementSourcesEnv
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
}

export const ruleReasonsEnv = (deps: AppDeps): RuleReasonsEnv => {
  const host = repoSyncHost(deps, 'change_reason')
  return {
    ...pastWorkEnv(deps),
    host: (orgId, repo) => (readsFilesOf(repo.provider) && repo.provider !== 'import' ? host(orgId, repo) : null),
    sources: requirementSourcesEnv(deps),
  }
}

/** The reading of what was asked for, the work on the comparisons, and what makes them follow (worker role). */
export function registerRuleReasonsJobs(registry: JobRegistry, deps: AppDeps): void {
  const envOf = () => ruleReasonsEnv(deps)
  registerGather(registry, envOf)
  registerWork(registry, envOf)
  registerFollow(registry, envOf)
}

/** The agent job's kind, and what follows the end of a job (API and worker roles). Returns the function that removes them. */
export function startRuleReasons(deps: AppDeps): () => void {
  const envOf = () => ruleReasonsEnv(deps)
  const offKind = registerAgentJobKind(matchTicketsKind(envOf))
  const offWork = watchRuleReasons(envOf)
  return () => {
    offKind()
    offWork()
  }
}
