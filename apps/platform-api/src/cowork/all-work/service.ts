/**
 * One list of all chats and threads of a person (CLI-8, docs/cloud/all-work.md): what the runners tell of theirs, read for a person without
 * waking a workspace, and a person's answer on its way to the one that asks.
 *
 * Who sees a workspace here is who may open it, asked at each reading. An answer is taken from whoever may give it in the workspace
 * itself: `cowork.approve` in the middle of a turn, `cowork.threads.start` where it begins one. No line of a log says what an entry says.
 */
import type { OrgTx } from '@nexgile/db'
import {
  type AllWorkEntry,
  ALL_WORK_LIMITS, ALL_WORK_THREAD_WORDS, mayThere,
  type AllWorkAnswerRequest, AllWorkAnswerResult, type AllWorkKind, type AllWorkList, type AllWorkQuery,
} from '@nexgile/platform-client'
import { type AllWorkRunnerAnswer, type AllWorkRunnerTell, AllWorkTellResult, type RunnerAllWork } from '@nexgile/platform-client/internal'
import { createHash } from 'node:crypto'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { isOutdated, isStillStarting, type Mover } from '../../modules/chat-moves/service.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { BUDGET_ENDED } from '../../modules/usage/runner-spending.ts'
import { askNow, countWaiting, isTooOld, readChanges, readEntries, readEntry, readingFrom, searchable, takeWork, type Teller, workspacesOf } from './store.ts'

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

type At = { orgId: string; workspaceId: string }
/** How somebody agreed who talks with the agent (EVR-4); absent: they pressed it in the app. */
export type SaidYes = 'voice' | 'tap'

/** The name of the person as their colleagues read it beside their words, when they may do `right` there. */
async function nameOfAllowed(tx: OrgTx, { workspaceId }: At, userId: string, right: 'cowork.threads.start' | 'cowork.approve', message: string): Promise<string | null> {
  const target = { workspace_id: workspaceId }
  const place = await placeFor(tx, workspaceId, userId)
  if (place === null) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
  if (!mayThere(place, right)) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message })
  const [person] = await tx.named('all_work.person')<{ name: string | null }>`select nullif(trim(display_name), '') as name from users where id = ${userId}`
  return person?.name?.slice(0, 200) ?? null
}

/** Asks the runner of the workspace, which wakes up for it. `outdated`: what a person reads whose workspace does not know the call yet. */
async function askThere(deps: Deps, at: At, userId: string, channel: 'allWork:answer' | 'allWork:tell', argument: AllWorkRunnerAnswer | AllWorkRunnerTell, outdated: string): Promise<unknown> {
  try {
    return await deps.runnerCalls.callRunner(at, channel, [argument], { service: 'all-work', actingFor: { userId }, wake: true, timeoutMs: ANSWER_MS, startingMs: STARTING_MS })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (isOutdated(err)) throw refused('workspace_outdated', outdated)
    if (err.reason === 'refused' && err.detail === BUDGET_ENDED) throw refused('budget_ended', `${err.message} Nothing goes on until there is more.`)
    if (isStillStarting(err)) throw new ApiError('unavailable', 'The workspace is still starting. Try again in a moment.', { details: { reason: 'workspace_starting' } })
    if (err.reason === 'workspace_unavailable') throw refused('workspace_unavailable', 'This workspace can not be started now.', { why: err.detail })
    // The chat takes no message now, and says why when it is opened: its budget is used up, its project is paused, the switch is off there
    if (channel === 'allWork:tell' && err.reason === 'runner_error') throw refused('not_taken', 'The chat did not take the message. Open it to see why.')
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }
}

const unreadable = () => new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })

/** A person's answer goes to the workspace that asks; the first one counts there. `look` may refuse it for what is asked, once it is sure that the person may answer. */
export async function answerWork(deps: Deps, at: At, by: Mover, request: AllWorkAnswerRequest, yes?: SaidYes, look?: (entry: AllWorkEntry | null) => void): Promise<AllWorkAnswerResult> {
  const right = request.askId.startsWith(ALL_WORK_THREAD_WORDS) ? 'cowork.threads.start' : 'cowork.approve'
  const checked = await deps.db.withOrg(at.orgId, async (tx) => {
    const name = await nameOfAllowed(tx, at, by.userId, right, 'You may not answer the agents of this workspace. Ask its owner.')
    const isAsked = (await askNow(tx, at.workspaceId, request.kind, request.id)) === request.askId
    if (isAsked && look) look(await readEntry(tx, { workspaceId: at.workspaceId, kind: request.kind, id: request.id }))
    return { name, isAsked }
  }, { userId: by.userId, name: 'all_work.answer_check' })

  // What is over already wakes no workspace
  if (!checked.isAsked) return { result: 'over' }

  const said = await askThere(deps, at, by.userId, 'allWork:answer', { ...request, name: checked.name }, 'This workspace runs an older version, in which you answer in the chat only. Open the chat.')
  const result = AllWorkAnswerResult.safeParse(said)
  if (!result.success) throw unreadable()
  if (result.data.result === 'taken') {
    const { kind, id, answer } = request
    await deps.auditSink.record({
      action: 'workspace.work_answered', orgId: at.orgId, actor: by.actor, target: { type: 'workspace', id: at.workspaceId }, outcome: 'success',
      details: { kind, id, answer: 'text' in answer ? 'words' : answer.isAllowed ? 'allowed' : 'refused', ...(yes && { yes }) },
      requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
    })
  }
  return result.data
}

/** A person's message goes to a chat or a thread, with which it goes on. The same `key` again is the same message. */
export async function tellWork(deps: Deps, at: At, by: Mover, request: { kind: AllWorkKind; id: string; key: string; text: string }, yes: SaidYes): Promise<AllWorkTellResult> {
  const checked = await deps.db.withOrg(at.orgId, async (tx) => ({
    name: await nameOfAllowed(tx, at, by.userId, 'cowork.threads.start', 'You may not give the agents of this workspace work. Ask its owner.'),
    isThere: (await readEntry(tx, { workspaceId: at.workspaceId, kind: request.kind, id: request.id })) !== null,
  }), { userId: by.userId, name: 'all_work.tell_check' })
  if (!checked.isThere) return { result: 'gone' }

  const said = await askThere(deps, at, by.userId, 'allWork:tell', { ...request, name: checked.name }, 'This workspace runs an older version, in which you write in the chat only. Open the chat.')
  const result = AllWorkTellResult.safeParse(said)
  if (!result.success) throw unreadable()
  if (result.data.result === 'taken') {
    await deps.auditSink.record({
      action: 'workspace.work_told', orgId: at.orgId, actor: by.actor, target: { type: 'workspace', id: at.workspaceId }, outcome: 'success', details: { kind: request.kind, id: request.id, yes },
      requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
    })
  }
  return result.data
}
