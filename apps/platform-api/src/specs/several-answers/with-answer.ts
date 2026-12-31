/** NXT-2: a question that several models were asked ends with its answer in the chat, whoever ends that (agent-chat/service.ts `finishTurnIn`). */
import type { OrgTx } from '@nexgile/db'
import { cancelAgentJobWith, configuredAgentJobsEnv } from '../agent-jobs/service.ts'
import { changeSeveral, costOfJob, isOver, readSeveral } from './store.ts'

const STATE = { done: 'done', failed: 'failed', canceled: 'stopped' } as const

/** The caller holds the chat and the answer. Nothing when the question was over, as after its own last step. */
export async function endWithAnswer(tx: OrgTx, messageId: string, status: keyof typeof STATE, at: Date): Promise<void> {
  const row = await readSeveral(tx, { messageId }, { lock: true })
  if (!row || isOver(row.state)) return
  await changeSeveral(tx, row, { state: STATE[status], reason: status === 'failed' ? 'error' : null, costUsd: await costOfJob(tx, row), endedAt: at })
  // whoever waits for its models sees that the job is over, and stops them; what they cost until then comes later (end.ts `settleCost`)
  const jobs = configuredAgentJobsEnv()
  if (jobs && row.agentJobId !== null && row.requestedBy !== null) await cancelAgentJobWith(jobs, tx, row.agentJobId, { userId: row.requestedBy })
}
