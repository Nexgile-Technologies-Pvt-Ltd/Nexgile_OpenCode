/** SOU-3, a changed value is changed everywhere: what the looks, the agent job, the writing and the routes need, and what the process starts, for main.ts. */
import { asPlatform, type OrgTx } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { testsJobEnv } from '../../testing/routes.ts'
import type { TestsEnv } from '../../testing/service.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { specsCheckOf, type SpecsCheck } from '../authz.ts'
import { commentsEnv, type CommentsEnv } from '../comments.ts'
import type { SpecsContext } from '../store.ts'
import { suggestionsEnv, type SuggestionsEnv } from '../suggestions.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { FULL_DEPTH_FLAG } from './events.ts'
import { sameValueKind } from './kind.ts'
import { registerLook, watchPages, type LookEnv } from './look.ts'
import { noticeChanges } from './notice.ts'
import { registerPut } from './put.ts'
import { registerWork, watchJobs } from './work.ts'

export interface ValueChangesEnv extends LookEnv {
  now: () => number
  /** For what is changed outside of a request: a title, a term. */
  specs: SpecsContext
  jobs: () => AgentJobsEnv
  suggestions: SuggestionsEnv
  comments: CommentsEnv
  items: WorkItemsContext
  tests: TestsEnv
  testsOn: (who: { orgId: string; userId: string }) => boolean
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  /** What a person may do in the project, asked like a route asks it. */
  check: SpecsCheck
  hostedModel: HostedModelGate | null
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
  /** A transaction that sees the whole project: what is found is kept for everybody, and each reader gets what they may see (service.ts). */
  whole: <T>(orgId: string, name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const valueChangesEnv = (deps: AppDeps): ValueChangesEnv => {
  const events = { audit: deps.auditSink, onActivityJob: (subscriber: string) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
  const { rateLimits: _, ...comments } = commentsEnv(deps)
  return {
    db: deps.db,
    logger: deps.logger,
    now: deps.now,
    events,
    specs: { ...events, limits: deps.config.specs, now: deps.now, mapIsOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }) },
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    suggestions: suggestionsEnv(deps),
    // one press leaves many flags: nobody typed them in a minute
    comments,
    items: { ...events, now: deps.now, logger: deps.logger, notifier: createSpecsNotifier(deps.notifier) },
    tests: (({ rateLimits: __, ...tests }) => tests)(testsJobEnv(deps)),
    testsOn: (who) => deps.flags.isEnabled('specs.tests', who),
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    check: specsCheckOf(deps),
    hostedModel: hostedModelGate(deps),
    flagEnabled: (who) => deps.flags.isEnabled(FULL_DEPTH_FLAG, who),
    switchOn: (key, who) => deps.flags.isEnabled(key, who),
    whole: (orgId, name, fn) => asPlatform(() => deps.db.withOrg(orgId, fn, { name })),
  }
}

/** The looks at what changed, the agents' work and the writing into the pages (worker role). */
export function registerValueChangesJobs(registry: JobRegistry, deps: AppDeps): void {
  const envOf = () => valueChangesEnv(deps)
  registerLook(registry, envOf)
  registerWork(registry, envOf)
  registerPut(registry, envOf)
}

/** Has changes noticed, and follows the agent jobs (API and worker roles). Returns the function that ends it. */
export function startValueChanges(deps: AppDeps): () => void {
  const envOf = () => valueChangesEnv(deps)
  const off = [noticeChanges((orgId) => deps.flags.isEnabled(FULL_DEPTH_FLAG, { orgId })), watchPages(envOf), registerAgentJobKind(sameValueKind(envOf)), watchJobs(envOf)]
  return () => off.forEach((end) => end())
}
