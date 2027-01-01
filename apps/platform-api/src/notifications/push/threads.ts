/**
 * A thread's question on a person's phone (EVR-1): what the thread waits for, asked of its workspace when the message is sent, and
 * the answer that the person pressed in it.
 *
 * The answer has the rights of the person and no more: whoever may answer in the app (the workspace's owner and editors) may here,
 * by their own session. It counts once. platform-api keeps which of the two answers it was, never a word of the question; the
 * thread's workspace has the words. Only a question with two short answers is answered here. A command, a file, a folder, a
 * budget or a secret is allowed in the app, where the person sees all of it.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { PushAnswerResult } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { workspacePeopleWho } from '../../modules/runners/access.ts'
import type { RunnerCalls } from '../../modules/runners/call-runner.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { PUSH_SEND, type ThreadNow } from './sender.ts'

/** A message is to be on the phone within seconds: a workspace that does not answer in this time is not asked again. */
const ASK_MS = 2_000
const ANSWER_MS = 20_000
/** With the backoff of the jobs about ten minutes, in which a stopped workspace has started. */
export const ANSWER_ATTEMPTS = 6

export interface ThreadRef {
  orgId: string
  workspaceId: string
  projectSlug: string
  threadId: string
  userId: string
}

/** Never wakes a workspace: one that was stopped since cannot say it, and the message says less. */
export async function threadNow(calls: Pick<RunnerCalls, 'callRunner'>, t: ThreadRef): Promise<ThreadNow> {
  const target = { orgId: t.orgId, workspaceId: t.workspaceId }
  const how = { service: 'push', actingFor: { userId: t.userId }, wake: false, timeoutMs: ASK_MS }
  const { id } = await runnerWorkspaceId(calls, target, how)
  const wait = await calls.callRunner<unknown>(target, 'threads:getWait', [id, t.projectSlug, t.threadId], how)
  if (wait === null) return { state: 'over' }
  const w = wait as { id?: unknown; question?: { text?: unknown; suggestions?: unknown } | null }
  if (typeof w.id !== 'string' || w.id === '' || w.id.length > 200) return { state: 'unknown' }
  const q = w.question
  const suggestions = Array.isArray(q?.suggestions) ? q.suggestions.filter((s): s is string => typeof s === 'string') : []
  return { state: 'waits', wait: { id: w.id, isQuestion: typeof q?.text === 'string', text: typeof q?.text === 'string' ? q.text : null, suggestions } }
}

/** The answer reaches the thread as the person's own message; wakes the workspace. */
export async function tellThread(calls: Pick<RunnerCalls, 'callRunner'>, t: ThreadRef, a: { waitId: string; answer: number; name: string | null }): Promise<'taken' | 'over'> {
  const target = { orgId: t.orgId, workspaceId: t.workspaceId }
  const how = { service: 'push', actingFor: { userId: t.userId }, wake: true, timeoutMs: ANSWER_MS }
  const { id } = await runnerWorkspaceId(calls, target, how)
  const told = await calls.callRunner<{ result?: unknown }>(target, 'threads:answerWait', [id, t.projectSlug, t.threadId, { waitId: a.waitId, answer: a.answer, name: a.name }], how)
  return told?.result === 'taken' ? 'taken' : 'over'
}

interface AnswerRow {
  id: string
  payload: { workspaceId?: unknown; projectSlug?: unknown; threadId?: unknown } | null
  status: string
  waitId: string | null
  answers: number | null
  answered: number | null
  createdAt: Date
}

export interface Answered {
  state: PushAnswerResult['state']
  /** Set when this press counts. */
  thread: { workspaceId: string; threadId: string } | null
}

/** One press on an answer: checks the person's right, and lets the first press count. In a transaction of the organisation. */
export async function takeAnswer(tx: OrgTx, jobs: Pick<JobQueue, 'enqueue'>, p: { messageId: string; userId: string; answer: number; at: Date }): Promise<Answered> {
  const [m] = await tx.named('push.answer_message')<AnswerRow>`
    select id::text as id, payload, status, wait_id as "waitId", answers, answered, created_at as "createdAt" from push_messages
    where org_id = ${tx.orgId} and id = ${p.messageId} and user_id = ${p.userId}`
  // somebody else's message is the same as none
  if (!m) throw new ApiError('not_found')
  const none = { thread: null }
  const { workspaceId, threadId } = m.payload ?? {}
  if (typeof workspaceId !== 'string' || typeof threadId !== 'string' || !m.waitId || m.answers !== 2) return { state: 'too_late', ...none }
  if (!(await workspacePeopleWho(tx, workspaceId, 'cowork.approve')).includes(p.userId)) throw new ApiError('forbidden')
  // one at a time for the question: each person who may answer has a message of their own
  await tx.named('push.answer_lock')`select pg_advisory_xact_lock(hashtextextended(${`push.answer:${workspaceId}:${m.waitId}`}, 0))`
  const [before] = await tx.named('push.answered_before')`
    select 1 from push_messages a join push_messages m on m.org_id = a.org_id and m.group_key = a.group_key and m.wait_id = a.wait_id
    where m.org_id = ${tx.orgId} and m.id = ${m.id} and a.answered is not null`
  if (before) return { state: 'before', ...none }
  if (m.status !== 'sent' || p.at.getTime() - m.createdAt.getTime() > PUSH_SEND.ttlMs.waits) return { state: 'too_late', ...none }
  await tx.named('push.answer')`update push_messages set answered = ${p.answer}, answered_at = ${p.at}, answer_state = 'sending' where org_id = ${tx.orgId} and id = ${m.id}`
  await jobs.enqueue({ kind: 'push.answer', payload: { org_id: tx.orgId, message_id: m.id }, maxAttempts: ANSWER_ATTEMPTS }, tx)
  return { state: 'sending', thread: { workspaceId, threadId } }
}

