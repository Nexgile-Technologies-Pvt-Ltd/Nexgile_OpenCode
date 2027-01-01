/**
 * What is read inside a thread for a caller outside (DOR-2): its messages, and the files that it changed. Both lie in the workspace, so its
 * runner is asked (`threads:readOutsideThread`), with the caller's rights looked at first. A workspace that sleeps is not woken by that: the
 * answer is the thread as it is known last, and a sentence that says why there is no more.
 */
import type { CoworkThread, CoworkThreadChanges, CoworkThreadMessage, CoworkThreadMessages, CoworkThreadReadState } from '@nexgile/platform-client'
import type { OutsideThreadMessage, ReadOutsideThreadRequest, ReadOutsideThreadResult } from '@nexgile/shared/threads/outside-read'
import { ApiError } from '../../../http/errors.ts'
import { RunnerCallError, type RunnerCallTarget } from '../../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../../modules/runners/errors.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../../../specs/agent-jobs/runner-workspace.ts'
import { COWORK_DOORS_SERVICE, readThreadWithRow, threadsEnv, type CoworkThreadsEnv, type DoorCaller } from '../service.ts'

/** The caller waits for it. */
const ANSWER_MS = 20_000

const NOTICES: Readonly<Record<Exclude<CoworkThreadReadState, 'read'>, string>> = {
  not_started: 'This thread has not begun yet.',
  asleep: 'The workspace of this thread sleeps, and reading does not wake it. This is the last that is known of the thread. A message to the thread wakes it.',
  unreachable: 'The workspace of this thread does not answer now. This is the last that is known of the thread. Try again in a moment.',
  gone: 'This thread is no longer in its workspace. This is the last that is known of it.',
  too_old: 'The workspace of this thread runs an earlier version that cannot tell this. Stop the workspace and start it again.',
}

type Inside = { state: 'read'; result: Extract<ReadOutsideThreadResult, { ok: true }> } | { state: Exclude<CoworkThreadReadState, 'read'>; notice: string }
const nothing = (state: Exclude<CoworkThreadReadState, 'read'>): Inside => ({ state, notice: NOTICES[state] })

const badPlace = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.after', message: 'is not the id of a message of this thread' }] })

/** What a call that brought nothing means to the caller. */
function stateOf(err: unknown): Exclude<CoworkThreadReadState, 'read'> | null {
  if (err instanceof WorkspaceUnavailableError) return 'unreachable'
  if (!(err instanceof RunnerCallError)) return null
  if (err.reason === 'workspace_unavailable') return err.detail === 'not_running' ? 'asleep' : 'unreachable'
  if (err.reason === 'refused' || /unknown channel|no handler/i.test(err.message)) return 'too_old'
  return 'unreachable'
}

async function ask(env: CoworkThreadsEnv, target: RunnerCallTarget, userId: string, request: ReadOutsideThreadRequest): Promise<Inside> {
  const opts = { service: COWORK_DOORS_SERVICE, actingFor: { userId }, wake: false, timeoutMs: ANSWER_MS } as const
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
    const result = await env.runnerCalls.callRunner<ReadOutsideThreadResult>(target, 'threads:readOutsideThread', [ws.id, request], opts)
    if (result.ok) return { state: 'read', result }
    if (result.code === 'unknown_message') throw badPlace()
    return nothing(result.code === 'thread_gone' ? 'gone' : 'unreachable')
  } catch (err) {
    const state = stateOf(err)
    if (state === null) throw err
    forgetRunnerWorkspace(target.workspaceId)
    env.logger.info('A thread was not read in its workspace', { event: 'cowork_threads.not_read', org_id: target.orgId, workspace_id: target.workspaceId, thread_id: request.id, reason: state })
    return nothing(state)
  }
}

async function readInside(caller: DoorCaller, threadId: string, request: { what: 'messages'; after?: string; limit: number } | { what: 'changes' }): Promise<{ thread: CoworkThread; inside: Inside }> {
  const env = threadsEnv()
  const { thread, row } = await readThreadWithRow(caller, threadId)
  if (!row.runnerThreadId) return { thread, inside: nothing('not_started') }
  return { thread, inside: await ask(env, { orgId: row.orgId, workspaceId: row.workspaceId }, caller.userId, { id: row.id, ...request }) }
}

const messageJson = (m: OutsideThreadMessage): CoworkThreadMessage => ({
  // steps come only to whoever asks for them (`steps`), and nobody does here
  id: m.id, from: m.from === 'step' ? 'agent' : m.from, name: m.name?.slice(0, 300) ?? null, door: m.door?.slice(0, 30) ?? null, text: m.text, cut: m.cut === true, interim: m.interim === true, at: m.at,
})

export async function readMessages(caller: DoorCaller, threadId: string, { after, limit }: { after?: string; limit: number }): Promise<CoworkThreadMessages> {
  const { thread, inside } = await readInside(caller, threadId, { what: 'messages', limit, ...(after === undefined ? {} : { after }) })
  if (inside.state !== 'read' || inside.result.what !== 'messages') return { state: inside.state, notice: 'notice' in inside ? inside.notice : null, thread, items: [], nextCursor: null }
  const { messages, more } = inside.result
  return { state: 'read', notice: null, thread, items: messages.map(messageJson), nextCursor: more ? (messages.at(-1)?.id ?? null) : null }
}

export async function readChanges(caller: DoorCaller, threadId: string): Promise<CoworkThreadChanges> {
  const { thread, inside } = await readInside(caller, threadId, { what: 'changes' })
  if (inside.state !== 'read' || inside.result.what !== 'changes') return { state: inside.state, notice: 'notice' in inside ? inside.notice : null, thread, base: null, items: [], more: false }
  const { files, more, base, gone } = inside.result
  return {
    state: 'read',
    notice: gone ? 'The branch of this thread is no longer in its workspace. When it opened a pull request, the changes are there.' : null,
    thread,
    base: base ?? null,
    items: files.map(({ path, status, added, removed, binary }) => ({ path, status, added, removed, binary: binary === true })),
    more,
  }
}
