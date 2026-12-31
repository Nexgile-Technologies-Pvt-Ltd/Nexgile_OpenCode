/**
 * MCH-2, on PLT-15's internal listener under its credential, workspace and rate-limit rules: the line between a workspace and the
 * machines of its threads (packages/platform-client/src/internal/thread-line.ts lists the routes and says what they are for).
 *
 * - **Who speaks** is in the runner's credential: a workspace reaches the machines of its own threads and no other, and a machine its own
 *   workspace and no other. Whatever else is named answers 404.
 * - **For whom** it is done is what the workspace says, and counts only with the role that this person has in the workspace now: it is read
 *   here, with every call, and the machine is told that one. Whoever may only look starts and ends nothing.
 * - **The machines** start and end through `ThreadMachines`, as they do for a person at the API: with its line, its limits, its switch and
 *   its audit rows.
 * - **What is said** is neither read nor kept nor logged here.
 */
import type { OrgTx } from '@nexgile/db'
import { COWORK_RIGHTS, mayThere, plainSizeOf, worksThere, type ROUTES } from '@nexgile/platform-client'
import { THREAD_MACHINES_FLAG, type RunnerThreadLineAnswer, type RunnerThreadMachineAnswer, type RunnerThreadMachines } from '@nexgile/platform-client/internal'
import { RPC_CHANNELS, type MachineHomeCall, type MachineThreadCall } from '@nexgile/shared/protocol'
import { AuthzRefusal } from '../../../authz/authorize.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { RequestContext, RunnerPrincipal } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { placeFor } from '../access.ts'
import { RunnerCallError } from '../call-runner.ts'
import { runnerPrincipal, runnerRoute } from '../control-handlers.ts'
import { ownerLeftConflict, workspaceDeletedConflict, WorkspaceUnavailableError } from '../errors.ts'
import { onOwnMachines } from '../line/store.ts'
import { getWorkspace, type WorkspaceRow } from '../store.ts'
import { mayStartMore } from './handlers.ts'
import { THREADS_ACTOR, type ThreadActor } from './machines.ts'
import { threadMachine } from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the runners module writes its own audit rows (thread_machine.*) in the transaction of the change'
/** Steps go in bundles, several in a second while a thread writes. */
const SAYS = { key: 'runner', limit: 1_500, windowSeconds: 60 } as const

/** What the other side answered, or why it did not (`THREAD_LINE_REFUSALS`): never a 5xx, which a runner would send again by itself. */
async function handedOn(call: Promise<unknown>): Promise<RunnerThreadLineAnswer> {
  try {
    return { answer: (await call) ?? null }
  } catch (error) {
    if (!(error instanceof RunnerCallError)) throw error
    if (error.reason === 'workspace_unavailable') throw new ApiError('conflict', 'It does not run now.', { details: { reason: 'asleep', detail: error.detail } })
    if (error.reason === 'runner_error' || error.reason === 'refused') {
      // The words of the other side, without those that call-runner.ts puts before them
      const said = (error.cause as { message?: unknown } | undefined)?.message
      throw new ApiError('conflict', typeof said === 'string' ? said.slice(0, 1_000) : 'It refused.', { details: { reason: 'refused', code: error.detail } })
    }
    throw new ApiError('conflict', 'It does not answer now.', { details: { reason: 'away', detail: error.detail } })
  }
}

export function threadLineHandlers(deps: AppDeps): {
  'runner.threadMachines': HandlerDef<Routes['runner.threadMachines']>
  'runner.threadMachineStart': HandlerDef<Routes['runner.threadMachineStart']>
  'runner.threadMachineRest': HandlerDef<Routes['runner.threadMachineRest']>
  'runner.threadMachineCall': HandlerDef<Routes['runner.threadMachineCall']>
  'runner.threadHome': HandlerDef<Routes['runner.threadHome']>
} {
  /** The workspace that speaks. The machine of a thread has no threads with machines of their own. */
  const homeOf = (ctx: RequestContext): RunnerPrincipal => {
    const p = runnerPrincipal(ctx)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    if (p.homeWorkspaceId !== p.workspaceId) throw new ApiError('not_found')
    return p
  }
  const workspaceOf = async (tx: OrgTx, p: RunnerPrincipal): Promise<WorkspaceRow> => {
    const ws = await getWorkspace(tx, p.workspaceId)
    if (!ws || ws.kind !== 'interactive') throw new ApiError('not_found')
    return ws
  }
  /**
   * Who changes a machine: the person, when they may; the workspace itself for its owner where nobody is behind it. One that is there is woken
   * and put to sleep by whoever works in the workspace, as the workspace itself is; a new one, and its end, are for who may start threads.
   */
  const changerOf = async (tx: OrgTx, ctx: RequestContext, ws: WorkspaceRow, userId: string | null, isThere: boolean): Promise<ThreadActor> => {
    const from = { requestId: ctx.requestId }
    if (!userId) return { actor: THREADS_ACTOR, userId: ws.ownerUserId, ...from }
    const place = await placeFor(tx, ws.id, userId)
    if (!(isThere ? worksThere(place) : mayThere(place, 'cowork.threads.start'))) {
      throw new AuthzRefusal('workspace.manage', place ? 'workspace_viewer' : 'resource', 'forbidden', { target: { workspace_id: ws.id }, message: 'This person cannot change the machines of threads.' })
    }
    return { actor: { type: 'user', id: userId }, userId, ...from }
  }

  return {
    'runner.threadMachines': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx): Promise<RunnerThreadMachines> {
        const p = homeOf(ctx)
        return deps.db.withOrg(
          p.orgId,
          async (tx) => {
            const ws = await workspaceOf(tx, p)
            const canCopy = !!deps.runners.provider?.copies && (await onOwnMachines(tx, [ws.id])).size === 0
            return {
              isOn: canCopy && deps.flags.isEnabled(THREAD_MACHINES_FLAG, { orgId: p.orgId }),
              max: await deps.runners.quota.runningMax(tx, { lock: false }),
              sizes: (await deps.runners.quota.classes(tx)).filter((size) => size !== 'gpu'),
              ownSize: plainSizeOf(ws.resourceClass),
              items: await deps.threadMachines.read(tx, ws.id, false),
            }
          },
          { name: 'runner.threadMachines' },
        )
      },
    },

    'runner.threadMachineStart': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 60 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }): Promise<RunnerThreadMachineAnswer> {
        const p = homeOf(ctx)
        if (!deps.flags.isEnabled(THREAD_MACHINES_FLAG, { orgId: p.orgId })) throw new ApiError('feature_disabled', undefined, { details: { flag: THREAD_MACHINES_FLAG } })
        const userId = body.userId?.toLowerCase() ?? null
        const machine = await deps.db.withOrg(
          p.orgId,
          async (tx) => {
            const ws = await workspaceOf(tx, p)
            const [there] = await tx.named('runners.thread_has_machine')<{ id: string }>`select workspace_id as id from thread_machines where org_id = ${tx.orgId} and parent_id = ${ws.id} and thread_id = ${body.threadId} and gone_at is null and over_at is null`
            const by = await changerOf(tx, ctx, ws, userId, there !== undefined)
            await mayStartMore(deps, ws.id)
            try {
              return await deps.threadMachines.start(tx, ws, body, by)
            } catch (error) {
              if (error instanceof WorkspaceUnavailableError) throw error.reason === 'owner_left' ? ownerLeftConflict() : workspaceDeletedConflict()
              throw error
            }
          },
          { ...(userId ? { userId } : {}), name: 'runner.threadMachineStart' },
        )
        await deps.runners.kick(p.orgId, machine.id)
        return { machine }
      },
    },

    'runner.threadMachineRest': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 240, windowSeconds: 60 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }): Promise<RunnerThreadMachineAnswer> {
        const p = homeOf(ctx)
        const userId = body.userId?.toLowerCase() ?? null
        const machineId = body.machineId.toLowerCase()
        const machine = await deps.db.withOrg(
          p.orgId,
          async (tx) => {
            const ws = await workspaceOf(tx, p)
            const by = await changerOf(tx, ctx, ws, userId, body.how === 'stop')
            return body.how === 'stop' ? deps.threadMachines.stop(tx, ws.id, machineId, by) : deps.threadMachines.end(tx, ws.id, machineId, body.how === 'now', by)
          },
          { ...(userId ? { userId } : {}), name: 'runner.threadMachineRest' },
        )
        await deps.runners.kick(p.orgId, machine.id)
        return { machine }
      },
    },

    'runner.threadMachineCall': {
      authz: runnerRoute,
      rateLimit: SAYS,
      audit: { none: 'it hands on what a person does in the chat, the files and the terminal of a thread, as the workspace itself does without a row for threads that work in it' },
      async handle(ctx, { body }): Promise<RunnerThreadLineAnswer> {
        const p = homeOf(ctx)
        const userId = body.userId?.toLowerCase() ?? null
        const machineId = body.machineId.toLowerCase()
        const as = await deps.db.withOrg(
          p.orgId,
          async (tx): Promise<MachineThreadCall['as']> => {
            const row = await threadMachine(tx, machineId)
            if (!row || row.parentId !== p.workspaceId || row.goneAt) throw new ApiError('not_found')
            if (!userId) return null
            const place = await placeFor(tx, p.workspaceId, userId)
            if (!place) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target: { workspace_id: p.workspaceId }, message: 'This person cannot open the workspace.' })
            const [person] = await tx.named('runners.thread_line_person')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
            return { userId, name: person?.name ?? null, role: place.role, ...(place.role !== 'viewer' && place.rights.length < COWORK_RIGHTS.length ? { rights: [...place.rights] } : {}) }
          },
          { ...(userId ? { userId } : {}), name: 'runner.threadMachineCall' },
        )
        const call: MachineThreadCall = { as, message: body.message ?? null }
        return handedOn(deps.runnerCalls.callRunner({ orgId: p.orgId, workspaceId: machineId }, RPC_CHANNELS.machine.THREAD, [call], {
          service: 'thread-machines', actingFor: userId ? { userId } : { automation: `thread:${p.workspaceId}` }, wake: false, timeoutMs: body.timeoutMs, isOften: true,
        }))
      },
    },

    'runner.threadHome': {
      authz: runnerRoute,
      rateLimit: SAYS,
      audit: { none: 'a thread tells its workspace what it did; what starts the workspace is audited as workspace.started' },
      async handle(ctx, { body }): Promise<RunnerThreadLineAnswer> {
        const p = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const at = await deps.db.withOrg(
          p.orgId,
          async (tx) => {
            const [row, home] = [await threadMachine(tx, p.workspaceId), await getWorkspace(tx, p.homeWorkspaceId)]
            if (!row || row.parentId !== p.homeWorkspaceId || !home || home.desiredState === 'deleted') throw new ApiError('not_found')
            // Whoever stopped the workspace wants it to rest. It hears everything when somebody starts it again.
            return { threadId: row.threadId, mayWake: home.desiredState === 'running' || home.desiredReason !== 'api_stop' }
          },
          { name: 'runner.threadHome' },
        )
        const call: MachineHomeCall = { machineId: p.workspaceId, threadId: at.threadId, message: body.message ?? null }
        return handedOn(deps.runnerCalls.callRunner({ orgId: p.orgId, workspaceId: p.homeWorkspaceId }, RPC_CHANNELS.machine.HOME, [call], {
          service: 'thread-machines', actingFor: { automation: `thread:${p.workspaceId}` }, wake: body.wake && at.mayWake, timeoutMs: body.timeoutMs, isOften: true,
        }))
      },
    },
  }
}
