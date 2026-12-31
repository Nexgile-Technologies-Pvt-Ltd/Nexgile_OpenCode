/** The routes of the triggers of a task (AUT-2; their rights stand in `packages/platform-client/src/schemas/task-triggers.ts`). */
import type { OrgTx } from '@nexgile/db'
import type { ShownTaskTrigger, TASK_TRIGGER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Actor } from '../task-starts/env.ts'
import { TASK_READS, TASK_WRITES } from '../task-starts/limits.ts'
import { actorOf, keyOf, onWorkspace, taskOr404 } from '../task-starts/routes.ts'
import type { TaskKey } from '../task-starts/store.ts'
import { Access } from './access.ts'
import { addTrigger, checkTaskTrigger, removeTrigger, shownTriggers, updateTrigger } from './change.ts'
import { taskTriggersEnvOf } from './env.ts'
import { choicesFor, offersFor } from './offer.ts'
import { triggersOfTask } from './store.ts'
import { tryTrigger } from './try.ts'

const OWN_AUDIT = 'written in the transaction of the change: workspace.task_trigger_added, .task_trigger_changed, .task_trigger_removed'

export function taskTriggerHandlers(deps: AppDeps): Handlers<typeof TASK_TRIGGER_ROUTES> {
  const env = taskTriggersEnvOf(deps)
  /** Who asks: a person, because a trigger hears with somebody's rights. */
  const asked = async (ctx: RequestContext, params: { workspaceId: string; taskId: string }): Promise<{ tx: OrgTx; actor: Actor; key: TaskKey; access: Access }> => {
    const { tx } = orgScope(ctx)
    const actor = actorOf(ctx)
    const key = keyOf(params)
    await taskOr404(tx, key)
    return { tx, actor, key, access: new Access(tx, env, actor.userId) }
  }
  const shown = async (tx: OrgTx, actor: Actor, key: TaskKey, id: string): Promise<{ trigger: ShownTaskTrigger }> => {
    const rows = (await triggersOfTask(tx, key)).filter((one) => one.id === id)
    const [trigger] = await shownTriggers(tx, env, actor.userId, rows)
    if (!trigger) throw new ApiError('not_found')
    return { trigger }
  }
  return {
    'tasks.triggers.offer': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, access } = await asked(ctx, params)
        return offersFor(tx, access)
      },
    },
    'tasks.triggers.choices': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx, access } = await asked(ctx, params)
        return choicesFor(tx, access, query)
      },
    },
    'tasks.triggers.try': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: 'it reads the last event of that kind, starts nothing and changes nothing' },
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { tx, access } = await asked(ctx, params)
        await checkTaskTrigger(tx, access, body.trigger)
        return tryTrigger(tx, env, access, body.trigger)
      },
    },
    'tasks.triggers.add': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx, actor, key } = await asked(ctx, params)
        return shown(tx, actor, key, await addTrigger(tx, env, actor, key, body.trigger))
      },
    },
    'tasks.triggers.update': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx, actor, key } = await asked(ctx, params)
        const id = params.triggerId.toLowerCase()
        await updateTrigger(tx, env, actor, key, id, body)
        return shown(tx, actor, key, id)
      },
    },
    'tasks.triggers.remove': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx, actor, key } = await asked(ctx, params)
        await removeTrigger(tx, env, actor, key, params.triggerId.toLowerCase())
        return { deleted: true }
      },
    },
  }
}
