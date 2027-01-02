/**
 * NXT-2: the agent job `several_answers` (docs/specs/ask-the-agent.md#ask-several). Only start.ts creates it. It is one job that asks its models
 * several times (`converse`, work.ts), each without a tool and without a folder: all that they read stands in the question.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { endAfterJob } from './end.ts'
import type { SeveralEnv } from './env.ts'
import { SEVERAL_END_JOB, SEVERAL_KIND } from './names.ts'
import { isOver, readSeveral } from './store.ts'
import { answerTogether } from './work.ts'

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the end of a question to several models is asked for in the transaction that ends its job only')
    },
  }),
)

export function severalAnswersKind(envOf: () => SeveralEnv): AgentJobKind {
  return {
    kind: SEVERAL_KIND,
    automatable: false,
    writesNothing: true,

    async authorize(_tx, _actor, input) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      // whose chat it is, start.ts has checked in this transaction
      if (!input.several) throw invalid('body.kind', 'is not a kind of agent job')
      const { severalId, models } = input.several
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: SEVERAL_KIND, severalId, counts: { models } } }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      const { orgId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.isOn({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const row = await readSeveral(tx, { jobId: job.id })
      if (!row || isOver(row.state)) throw new AgentJobTargetGone('question_over')
      return { prompt: '', context: null, noFiles: true, converse: (turns) => answerTogether(env, { orgId, jobId: job.id, userId: requestedBy }, turns) }
    },

    async onResult() {
      throw new Error('several_answers has no single answer')
    },

    async onEndedWithout(tx, job) {
      const row = await readSeveral(tx, { jobId: job.id })
      if (row && !isOver(row.state)) await IN_TX.enqueue({ kind: SEVERAL_END_JOB, payload: { jobId: job.id }, dedupeKey: `several-answers-end:${job.id}`, maxAttempts: 10 }, tx)
    },
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function registerSeveralAnswersJobs(registry: JobRegistry, envOf: () => SeveralEnv): void {
  if (registry.has(SEVERAL_END_JOB)) return
  registry.register(SEVERAL_END_JOB, {
    samplePayload: { jobId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 10,
    async handler({ jobId }, { orgId }) {
      if (orgId && typeof jobId === 'string' && UUID.test(jobId)) await endAfterJob(envOf(), orgId, jobId)
    },
  })
}
