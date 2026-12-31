/** The agent jobs' environment from platform-api's dependencies (main.ts, and an app built without main.ts). */
import { codeIndexEnvOf } from '../../code-index/env.ts'
import { projectPassages } from '../../code-index/hosted/search/for-projects.ts'
import { searchCodeAcross } from '../../code-index/search.ts'
import type { AppDeps } from '../../http/deps.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { createAgentKnowledgeSearch } from '../../knowledge/agent-context.ts'
import { knowledgeRetrieverOf } from '../../knowledge/retrieve.ts'
import { specsCheckOf } from '../authz.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { commentsEnv } from '../comments.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import { dailyCostRefusedOrgs } from './limits.ts'
import { personScopeCheck } from './person-scope.ts'
import type { AgentJobsEnv } from './service.ts'

export function agentJobsEnvOf(deps: AppDeps): AgentJobsEnv {
  const m = deps.metrics
  m.specsAgentDailyCostOrgs.collect(() => dailyCostRefusedOrgs(deps.now()))
  return {
    db: deps.db,
    config: deps.config.specsAgent,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    logger: deps.logger,
    metrics: { jobs: m.specsAgentJobs, duration: m.specsAgentJobDuration, cost: m.specsAgentJobCost, limitRefusals: m.specsAgentLimitRefusals, failures: m.specsAgentJobFailures, proposals: m.specsStatusProposals },
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    quotas: deps.usage.quotas,
    // ACC-5: Nexgile's own model, for organisations the platform offers it to
    hostedModel: hostedModelGate(deps),
    usage: deps.usage.recorder,
    runnerCalls: deps.runnerCalls,
    // SAG-07: design drafts carry code snippets from the agent workspace's index, or from the platform's own (WIS-1)
    searchCode: (input) => searchCodeAcross(codeIndexEnvOf(deps), input, (names) => projectPassages(deps, { ...input, userId: input.actingFor && 'userId' in input.actingFor ? input.actingFor.userId : null, names })),
    // SAG-02: draft and refine jobs carry knowledge snippets, as the person who asked
    searchKnowledge: createAgentKnowledgeSearch({
      retriever: knowledgeRetrieverOf(deps, 'agent'),
      enabled: (orgId) => deps.flags.isEnabled('specs.knowledge', { orgId }),
    }),
    runners: deps.runners,
    // BRN-4: an organisation may limit the agent to the repositories the person who asked can open on GitHub
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    // DBR-3.2: "Why?" beside a rule reads the pull requests and issues of a change
    changeHost: repoSyncHost(deps, 'change_reason'),
    suggestions: suggestionsEnv(deps),
    // GRN-6.2: a draft's guesses become comment threads
    comments: commentsEnv(deps),
    // REG-1: where a draft's sources contradict each other
    openPoints: openPointsEnv(deps),
    checkSpecs: specsCheckOf(deps),
    // KB-1.2: drafts read the project through the Specs tools, at the chat's address
    mcpUrl: deps.config.specsAgent.mcpUrl,
  }
}
