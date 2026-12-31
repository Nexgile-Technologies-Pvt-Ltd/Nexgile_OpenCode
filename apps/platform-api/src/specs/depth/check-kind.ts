/**
 * DPH-5: the agent job `check_depth` (docs/specs/checks.md#is-it-complete). Only check-start.ts creates it. It is one job that asks its agents
 * several times (`converse`, check-work.ts), on the project's quick model (in a long run that of its word) and without a tool: what it reads stands in its questions.
 *
 * However the job ends, its check ends with it, in the same transaction (`onEndedWithout`): a Stop, a limit, a runner that is gone.
 */
import type { OrgTx } from '@nexgile/db'
import type { DepthCheckReason, DepthCheckState } from '@nexgile/platform-client'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { quickModelOf } from '../agent-chat/models.ts'
import { authorizeSpecs } from '../authz.ts'
import type { DepthCheckEnv } from './check-env.ts'
import { DEPTH_KIND } from './check-start.ts'
import { isOver, readCheck } from './check-store.ts'
import { givenModel } from '../recovery/step-models.ts'
import { endCheck, workOn } from './check-work.ts'

const REASONS: Readonly<Record<string, DepthCheckReason>> = {
  feature_disabled: 'turned_off', no_ai_connection: 'no_ai_connection', cost_limit: 'cost_limit', timeout: 'timeout', turn_failed: 'not_answered', runner_unavailable: 'runner_unavailable', lost: 'runner_unavailable',
  running_limit: 'daily_limit', runner_time_limit: 'daily_limit', plan_limit: 'daily_limit', budget_ended: 'daily_limit', target_gone: 'gone',
}

/** How a check ends whose job did. */
function endOf(job: Pick<AgentJobRow, 'status' | 'errorCode'>): { state: DepthCheckState; reason: DepthCheckReason | null } {
  if (job.errorCode === 'canceled') return { state: 'stopped', reason: null }
  return { state: 'failed', reason: REASONS[job.errorCode ?? ''] ?? 'error' }
}

export function depthCheckKind(envOf: () => DepthCheckEnv): AgentJobKind {
  return {
    kind: DEPTH_KIND,
    automatable: false,
    // TIM-3: in a long run the word of the run says which model looks
    modelOf: async (tx, job) => givenModel(tx, job.projectId, (await readCheck(tx, { jobId: job.id }))?.model),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.depthCheck) throw invalid('body.kind', 'is not a kind of agent job')
      const { checkId, documentId, requirements } = input.depthCheck
      // on the cards of an answer it writes what that person's own agent wrote; in a document it suggests
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, documentId === null ? 'document.read' : 'document.suggest', { projectId: input.projectId, ...(documentId === null ? {} : { documentId }) })
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: DEPTH_KIND, checkId, ...(documentId === null ? {} : { documentId }), counts: { requirements } } }
    },

    async buildRequest(tx, job, { modelWords }) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.isOn({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const check = await readCheck(tx, { jobId: job.id })
      if (!check || isOver(check.state)) throw new AgentJobTargetGone('check_over')
      const model = check.model && modelWords ? null : await quickModelOf(tx, projectId, modelWords)
      return { prompt: '', context: null, noFiles: true, thinking: 'off', ...(model ? { model } : {}), converse: (turns) => workOn(env, { orgId, jobId: job.id, userId: requestedBy }, turns) }
    },

    async onResult() {
      throw new Error('check_depth has no single answer')
    },

    onEndedWithout: (tx: OrgTx, job) => endCheck(envOf(), tx, { jobId: job.id }, endOf(job)),
  }
}
