/**
 * The yes or no of a person to what a thread asks to be allowed, from the terminal (CLI-2, docs/cloud/api-threads.md). What is asked is read with
 * `readAsks` (inside.ts).
 *
 * - Only a person answers, who is signed in and may approve in the thread's workspace (`cowork.approve`) at this moment. A token has no scope for it.
 * - The workspace has the last word: it takes an answer once, for what it showed whole, and never a yes to a merge or to anything else that is for
 *   the app (`packages/shared/src/threads/outside-asks.ts`). It is asked by the service that takes answers and nothing else, as from a chat (DOR-4).
 */
import { randomUUID } from 'node:crypto'
import type { AnsweredCoworkThread, CoworkThreadAnswer } from '@nexgile/platform-client'
import type { AnswerOutsideAskResult } from '@nexgile/shared/threads/outside-asks'
import { ApiError } from '../../../http/errors.ts'
import { workspacePeopleWho } from '../../../modules/runners/access.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../../modules/runners/errors.ts'
import { orgSuspended } from '../../../modules/runners/store.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../../../specs/agent-jobs/runner-workspace.ts'
import { COWORK_CHAT_SERVICE } from '../../chat/asks.ts'
import { checkSwitch, orRecorded, readThread, readThreadWithRow, recordCall, threadsEnv, type DoorCaller } from '../service.ts'
import { requireOpenDoor } from '../closed-doors.ts'
import { readThreadRow } from '../store.ts'

/** The caller waits for it, and a workspace that sleeps wakes for it. */
const ANSWER_MS = 25_000

const isPerson = ({ tokenId, isService }: DoorCaller): boolean => tokenId === undefined && isService !== true

/** Whether this caller may answer what threads of the workspace ask. */
export async function mayApprove(caller: DoorCaller, workspaceId: string): Promise<boolean> {
  return isPerson(caller) && threadsEnv().db.withOrg(caller.orgId, async (tx) => (await workspacePeopleWho(tx, workspaceId, 'cowork.approve')).includes(caller.userId), { name: 'cowork.threads.may_approve' })
}

const isOver = () => new ApiError('conflict', 'The thread does not ask this any more: somebody answered it, or it goes on without.', { details: { reason: 'over' } })

/** `key`: that of the call. The same one again hears what became of the first. */
export async function answerAsk(caller: DoorCaller, threadId: string, askId: string, answer: CoworkThreadAnswer, key: string | null): Promise<AnsweredCoworkThread> {
  const env = threadsEnv()
  return orRecorded(env, caller, { asked: 'answer', threadId }, async () => {
    checkSwitch(env, caller)
    const { row } = await readThreadWithRow(caller, threadId)
    if (!(await mayApprove(caller, row.workspaceId))) throw new ApiError('forbidden', 'Only a person who may approve in this workspace answers this.')
    await env.db.withOrg(
      caller.orgId,
      async (tx) => {
        if (await orgSuspended(tx)) throw new ApiError('org_suspended')
        await requireOpenDoor(tx, caller.door)
      },
      { name: 'cowork.threads.answer_suspended' },
    )
    if (!row.runnerThreadId) throw isOver()
    const target = { orgId: row.orgId, workspaceId: row.workspaceId }
    const how = { service: COWORK_CHAT_SERVICE, actingFor: { userId: caller.userId }, wake: true, timeoutMs: ANSWER_MS }
    let result: AnswerOutsideAskResult['result']
    try {
      const { id } = await runnerWorkspaceId(env.runnerCalls, target, how)
      const said = await env.runnerCalls.callRunner<AnswerOutsideAskResult>(target, 'threads:answerOutsideAsk', [id, { id: row.id, askId, answer, key: (key ?? randomUUID()).slice(0, 100), edits: true }], how)
      result = said.result
    } catch (error) {
      if (!(error instanceof RunnerCallError) && !(error instanceof WorkspaceUnavailableError)) throw error
      forgetRunnerWorkspace(row.workspaceId)
      env.logger.warn('An approval did not reach its workspace', { event: 'cowork_threads.approval_failed', org_id: row.orgId, thread_id: row.id, reason: error.reason })
      throw new ApiError('unavailable', 'The workspace of this thread did not hear the answer. Send it again in a moment, or answer in the app.', { details: { reason: 'not_heard' } })
    }
    if (result === 'over') throw isOver()
    if (result === 'in_app') throw new ApiError('conflict', 'This is answered in the app, where it is shown whole.', { details: { reason: 'in_app', link: row.runnerThreadId ? (await readThread(caller, threadId)).link : null } })
    await env.db.withOrg(
      caller.orgId,
      async (tx) => {
        const now = await readThreadRow(tx, row.id)
        if (now) await recordCall(env, tx, caller, 'cowork_thread.approval_answered', now, { answer })
      },
      { name: 'cowork.threads.answered' },
    )
    return { ...(await readThread(caller, threadId)), answered: answer }
  })
}
