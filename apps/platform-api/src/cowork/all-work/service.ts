/**
 * One list of all chats and threads of a person (CLI-8, docs/cloud/all-work.md): what the runners tell of theirs, read for a person without
 * waking a workspace, and a person's answer on its way to the one that asks.
 *
 * Who sees a workspace here is who may open it, asked at each reading. An answer is taken from whoever may give it in the workspace
 * itself: `cowork.approve` in the middle of a turn, `cowork.threads.start` where it begins one. No line of a log says what an entry says.
 */
import type { OrgTx } from '@nexgile/db'
import {
  ALL_WORK_LIMITS, ALL_WORK_THREAD_WORDS, mayThere,
  type AllWorkAnswerRequest, AllWorkAnswerResult, type AllWorkList, type AllWorkQuery,
} from '@nexgile/platform-client'
import type { AllWorkRunnerAnswer, RunnerAllWork } from '@nexgile/platform-client/internal'
import { createHash } from 'node:crypto'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { isOutdated, isStillStarting, type Mover } from '../../modules/chat-moves/service.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { askNow, countWaiting, isTooOld, readChanges, readEntries, readingFrom, searchable, takeWork, type Teller, workspacesOf } from './store.ts'

export const ALL_WORK_FLAG = 'cloud.handoff'
const ANSWER_MS = 20_000
/** A workspace that sleeps starts first. */
const STARTING_MS = 40_000

type Deps = Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'logger' | 'runnerCalls'>

export async function takeFromRunner(deps: Deps, runner: Teller & { orgId: string }, told: RunnerAllWork): Promise<{ again: boolean }> {
  if (!deps.flags.isEnabled(ALL_WORK_FLAG, { orgId: runner.orgId })) throw new ApiError('feature_disabled')
  return deps.db.withOrg(runner.orgId, (tx) => takeWork(tx, runner, told), { name: 'all_work.take' })
}

/** `which`: the workspaces that the reader had. With another one more the changes alone would leave out what is there since long. */
const cursorOf = (at: Date, which: string) => `${at.getTime().toString(36)}.${which}`
const CURSOR = /^([0-9a-z]{1,11})\.([\w-]{16})$/

export async function listWork(tx: OrgTx, userId: string, { after, words }: AllWorkQuery): Promise<AllWorkList> {
  const from = await readingFrom(tx)
  const workspaces = await workspacesOf(tx, userId)
  const ids = workspaces.map(({ id }) => id)
  const cursor = cursorOf(from, createHash('sha256').update([...ids].sort().join()).digest('base64url').slice(0, 16))
  const wanted = words ? [...new Set(searchable(words).split(/\s+/).filter(Boolean))] : []
  const [, since, which] = (!words && after && CURSOR.exec(after)) || []
  const last = since ? new Date(parseInt(since, 36)) : null
  if (last && cursor.endsWith(`.${which}`) && !isTooOld(last, from)) {
    const { entries, gone } = await readChanges(tx, ids, last)
    return { cursor, isWhole: false, hasMore: false, workspaces, entries: entries.map(({ workspaceId, entry }) => ({ ...entry, workspaceId })), gone }
  }
  const limit = words ? ALL_WORK_LIMITS.found : ALL_WORK_LIMITS.listed
  const rows = await readEntries(tx, ids, wanted, limit + 1)
  return { cursor, isWhole: true, hasMore: rows.length > limit, workspaces, entries: rows.slice(0, limit).map(({ workspaceId, entry }) => ({ ...entry, workspaceId })), gone: [] }
}

export const waitingFor = async (tx: OrgTx, userId: string): Promise<{ waiting: number }> => ({ waiting: await countWaiting(tx, await workspacesOf(tx, userId)) })

const refused = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

/** A person's answer goes to the workspace that asks; the first one counts there. */
export async function answerWork(deps: Deps, at: { orgId: string; workspaceId: string }, by: Mover, request: AllWorkAnswerRequest): Promise<AllWorkAnswerResult> {
  const target = { workspace_id: at.workspaceId }
  const checked = await deps.db.withOrg(at.orgId, async (tx) => {
    const place = await placeFor(tx, at.workspaceId, by.userId)
    if (place === null) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
    const right = request.askId.startsWith(ALL_WORK_THREAD_WORDS) ? 'cowork.threads.start' : 'cowork.approve'
    if (!mayThere(place, right)) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'You may not answer the agents of this workspace. Ask its owner.' })
    const [person] = await tx.named('all_work.person')<{ name: string | null }>`select nullif(trim(display_name), '') as name from users where id = ${by.userId}`
    return { name: person?.name?.slice(0, 200) ?? null, isAsked: (await askNow(tx, at.workspaceId, request.kind, request.id)) === request.askId }
  }, { userId: by.userId, name: 'all_work.answer_check' })

  // What is over already wakes no workspace
  if (!checked.isAsked) return { result: 'over' }

  let said: unknown
  try {
    const answer: AllWorkRunnerAnswer = { ...request, name: checked.name }
    said = await deps.runnerCalls.callRunner(at, 'allWork:answer', [answer], { service: 'all-work', actingFor: { userId: by.userId }, wake: true, timeoutMs: ANSWER_MS, startingMs: STARTING_MS })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (isOutdated(err)) throw refused('workspace_outdated', 'This workspace runs an older version, in which you answer in the chat only. Open the chat.')
    if (isStillStarting(err)) throw new ApiError('unavailable', 'The workspace is still starting. Try again in a moment.', { details: { reason: 'workspace_starting' } })
    if (err.reason === 'workspace_unavailable') throw refused('workspace_unavailable', 'This workspace can not be started now.', { why: err.detail })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }
  const result = AllWorkAnswerResult.safeParse(said)
  if (!result.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  if (result.data.result === 'taken') {
    const { kind, id, answer } = request
    await deps.auditSink.record({
      action: 'workspace.work_answered', orgId: at.orgId, actor: by.actor, target: { type: 'workspace', id: at.workspaceId }, outcome: 'success',
      details: { kind, id, answer: 'text' in answer ? 'words' : answer.isAllowed ? 'allowed' : 'refused' },
      requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
    })
  }
  return result.data
}
