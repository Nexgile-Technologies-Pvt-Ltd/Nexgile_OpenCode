/** What the platform asks of a workstream that lives in a channel (AUT-8: `threads:outsideWorkstream`), as the person who wrote or pressed there. */
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import type { OutsideAsk } from '@nexgile/shared/threads/outside-asks'
import type { WorkstreamAnswer, WorkstreamCall, WorkstreamNow } from '@nexgile/shared/threads/outside-workstream'
import { runnerWorkspaceId } from '../../../specs/agent-jobs/runner-workspace.ts'
import type { ChatEnv } from '../env.ts'
import { privateName } from '../threads.ts'
import { type HomeRow, homesWhere, noteHome } from './store.ts'

export const COWORK_WORKSTREAMS_SERVICE = 'cowork-workstreams'
const CALL_MS = 30_000
/** A workspace whose repositories are cloned for the first time answers only when they are there. */
const STARTING_MS = 60_000

type Env = Pick<ChatEnv, 'runnerCalls' | 'db' | 'now' | 'kinds'>
export interface CallHow {
  actingFor: PlatformCallActingFor
  /** The workspace is started for it. */
  wake: boolean
  timeoutMs?: number
}

type Asked = 'list' | 'lives' | 'asks'
/** What each call is answered with, or why it was not taken. */
type AnswerTo<D extends WorkstreamCall['do']> = (D extends Asked ? Extract<WorkstreamAnswer, { do: D }> : Extract<WorkstreamAnswer, { do: 'say' | 'tell' | 'card' | 'pause' }>) | Extract<WorkstreamAnswer, { ok: false }>
export async function callWorkstream<D extends WorkstreamCall['do']>(
  env: Env, orgId: string, workspaceId: string, call: Extract<WorkstreamCall, { do: D }>, { actingFor, wake, timeoutMs = CALL_MS }: CallHow,
): Promise<AnswerTo<D>> {
  const target = { orgId, workspaceId }
  const how = { service: COWORK_WORKSTREAMS_SERVICE, actingFor, wake, timeoutMs, ...(wake ? { startingMs: STARTING_MS } : {}) }
  const { id } = await runnerWorkspaceId(env.runnerCalls, target, how)
  return env.runnerCalls.callRunner<AnswerTo<D>>(target, 'threads:outsideWorkstream', [id, call], how)
}

/** As the app names the channel. The name of a private one is for its members. */
export const roomNameOf = (env: Pick<ChatEnv, 'kinds'>, { kind, room }: Pick<HomeRow, 'kind' | 'room'>): string => {
  const title = env.kinds.get(kind)?.title ?? kind
  return room.isPrivate || !room.name ? privateName(title) : `#${room.name.replace(/^#/, '')} in ${title}`
}

/** Whether its workspace knows that it lives in this channel, and what was reported there last. */
export const isKnownThere = ({ id, now, last }: Pick<HomeRow, 'id' | 'now' | 'last'>): boolean =>
  now?.homes.some((one) => one.id === id && (!last?.report || one.report === last.report.id)) === true

/** Tells a workspace all channels in which a workstream lives now. Null: it does not have the workstream any more. */
export async function pushLives(env: Env, orgId: string, of: { workspaceId: string; projectId: string }, how: Omit<CallHow, 'actingFor'> & { actingFor?: PlatformCallActingFor }): Promise<WorkstreamNow | null> {
  const inOrg = <T>(work: Parameters<typeof env.db.withOrg<T>>[1]): Promise<T> => env.db.withOrg(orgId, work, { name: 'cowork_chat.lives' })
  const homes = await inOrg((tx) => homesWhere(tx, of))
  const owner = homes.find((h) => h.ownerId !== null)?.ownerId
  const actingFor = how.actingFor ?? (owner ? { userId: owner } : { automation: of.workspaceId })
  const answer = await callWorkstream(env, orgId, of.workspaceId, { do: 'lives', projectId: of.projectId, homes: homes.map((h) => ({ id: h.id, room: roomNameOf(env, h), ...(h.last?.report ? { report: h.last.report } : {}) })) }, { ...how, actingFor })
  if (!answer.ok && answer.code !== 'workstream_gone') throw new Error(`the workspace did not take where its workstream lives: ${answer.code}`)
  await inOrg(async (tx) => {
    for (const h of await homesWhere(tx, of, { lock: true })) {
      if (answer.ok) await noteHome(tx, h.id, { now: answer.now, ...(h.last ? {} : { last: baselineAt(answer.now, h.startedAt) }) }, new Date(env.now()))
      else if (h.now) await noteHome(tx, h.id, { now: { ...h.now, isGone: true } }, new Date(env.now()))
    }
  })
  return answer.ok ? answer.now : null
}
/** The first summary is compared with how it stood when it came to its channel. */
export const baselineAt = ({ goal, spentUsd }: Pick<WorkstreamNow, 'goal' | 'spentUsd'>, at: Date): NonNullable<HomeRow['last']> => {
  const value = goal?.values.at(-1)
  return { at: at.toISOString(), spentUsd, ...(goal && value ? { value: { goalId: goal.id, ...value } } : {}) }
}

/** What a thread asks to approve now; null: the workspace did not say it. It is never started for this. */
export async function asksOfThread(env: Env, orgId: string, h: Pick<HomeRow, 'id' | 'workspaceId' | 'projectId' | 'ownerId'>, threadId: string): Promise<OutsideAsk[] | null> {
  try {
    const answer = await callWorkstream(env, orgId, h.workspaceId, { do: 'asks', projectId: h.projectId, threadId }, { actingFor: h.ownerId ? { userId: h.ownerId } : { automation: h.id }, wake: false, timeoutMs: 10_000 })
    return answer.ok ? answer.asks : null
  } catch {
    return null
  }
}
