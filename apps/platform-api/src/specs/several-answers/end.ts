/**
 * NXT-2: how a question ends that several models were asked.
 *
 * It ends with its answer in the chat, whoever ends that (`endWithAnswer` of with-answer.ts, called by `finishTurnIn` in the same transaction): the last step of the
 * work, a person who presses Stop, a chat that is deleted. The agent job ends with it, and its models are stopped. When the job ends first
 * (a limit, a runner that is gone, the program killed too often), a job of the platform ends the answer (`endAfterJob`): whoever ends a job
 * holds the job, and whoever ends an answer holds the chat first, so the one cannot wait for the other in one transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatErrorCode, SeveralAnswersReason } from '@nexgile/platform-client'
import { finishTurnIn, startNext, type AgentChatEnv, type FinishedTurn } from '../agent-chat/service.ts'
import type { AgentChatMessageRow } from '../agent-chat/store.ts'
import { readJob, type AgentJobRow } from '../agent-jobs/store.ts'
import type { SeveralEnv } from './env.ts'
import { changeSeveral, costOfJob, heldRow, isOver, type SeveralRow } from './store.ts'

/** Why a job ended, as the page says it. */
const OF_JOB: Readonly<Record<string, SeveralAnswersReason>> = {
  feature_disabled: 'turned_off', no_ai_connection: 'no_ai_connection', cost_limit: 'cost_limit', timeout: 'timeout', turn_failed: 'not_answered', runner_unavailable: 'runner_unavailable', lost: 'runner_unavailable',
  running_limit: 'daily_limit', runner_time_limit: 'daily_limit', plan_limit: 'daily_limit', budget_ended: 'daily_limit',
}
/** The same as an answer of a chat says it. */
const OF_ANSWER: Readonly<Record<SeveralAnswersReason, AgentChatErrorCode>> = {
  cost_limit: 'cost_limit', daily_limit: 'limit_reached', no_ai_connection: 'turn_failed', runner_unavailable: 'runner_unavailable', timeout: 'timeout', not_answered: 'turn_failed', refused: 'turn_failed', turned_off: 'feature_disabled', error: 'turn_failed',
}

/** `reason` of one that is done: why a step is missing. */
export type SeveralEnd = { state: 'done'; text: string; reason?: SeveralAnswersReason | null } | { state: 'failed'; reason: SeveralAnswersReason } | { state: 'stopped' }

/** Ends the question and its answer in the caller's transaction, which holds both. Null when it was over. */
export async function endIn(env: SeveralEnv, tx: OrgTx, { row, message }: { row: SeveralRow; message: AgentChatMessageRow }, end: SeveralEnd): Promise<FinishedTurn | null> {
  if (isOver(row.state)) return null
  await changeSeveral(tx, row, { state: end.state, reason: end.state === 'stopped' ? null : (end.reason ?? null), costUsd: await costOfJob(tx, row), endedAt: new Date(env.now()) })
  if (end.state === 'done') return finishTurnIn(env.chats(), tx, message, { status: 'done', text: end.text })
  return finishTurnIn(env.chats(), tx, message, end.state === 'stopped' ? { status: 'canceled' } : { status: 'failed', errorCode: OF_ANSWER[end.reason] })
}

/** What has to wait until the transaction of `endIn` is through: the numbers, and the message that waited for this answer. */
export function afterEnd(chats: AgentChatEnv, ended: FinishedTurn | null): void {
  if (!ended) return
  ended.observe()
  startNext(chats, ended.next)
}

const endOfJob = (job: Pick<AgentJobRow, 'errorCode'>): SeveralEnd => (job.errorCode === 'canceled' ? { state: 'stopped' } : { state: 'failed', reason: OF_JOB[job.errorCode ?? ''] ?? 'error' })

/** The job ended, and its question did not. */
export async function endAfterJob(env: SeveralEnv, orgId: string, jobId: string): Promise<void> {
  const ended = await env.db.withOrg(
    orgId,
    async (tx) => {
      const job = await readJob(tx, jobId)
      if (!job?.finishedAt) return null
      const held = await heldRow(tx, { jobId })
      return held ? endIn(env, tx, held, endOfJob(job)) : null
    },
    { name: 'specs.several_answers.end' },
  )
  afterEnd(env.chats(), ended)
}

/** What a stopped model cost is known only after the question ended: the page says it then. */
export async function settleCost(env: SeveralEnv, orgId: string, jobId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const held = await heldRow(tx, { jobId })
      if (!held || !isOver(held.row.state)) return
      const costUsd = await costOfJob(tx, held.row)
      if (costUsd > held.row.costUsd) await changeSeveral(tx, held.row, { costUsd })
    },
    { name: 'specs.several_answers.settle' },
  )
}
