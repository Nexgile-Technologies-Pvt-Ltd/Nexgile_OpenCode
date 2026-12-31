/** The routes of the check of a task (AUT-4; their rights stand in `packages/platform-client/src/schemas/task-checks.ts`). */
import type { TASK_CHECK_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { taskStartsEnvOf } from '../task-starts/env.ts'
import { TASK_CHECK_TRIES, TASK_READS, TASK_WRITES } from '../task-starts/limits.ts'
import { actorOf, keyOf, onWorkspace, taskOr404 } from '../task-starts/routes.ts'
import { checkSettings, removeCheck, saveCheck } from './change.ts'
import { checkJson, readCheck } from './store.ts'
import { tryCheck, whatToTry } from './try.ts'

const OWN_AUDIT = 'written in the transaction of the change: workspace.task_check_added, .task_check_changed, .task_check_removed'

export function taskCheckHandlers(deps: AppDeps): Handlers<typeof TASK_CHECK_ROUTES> {
  const env = taskStartsEnvOf(deps)
  return {
    'tasks.check.read': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const key = keyOf(params)
        await taskOr404(tx, key)
        const check = await readCheck(tx, key, new Date(env.now()))
        return { check: check && (await checkJson(tx, key, check)), models: (await env.checkers.names(tx, actorOf(ctx, { changes: false }).userId)).slice(0, 100) }
      },
    },
    'tasks.check.save': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return { check: await saveCheck(orgScope(ctx).tx, env, actorOf(ctx), keyOf(params), body) }
      },
    },
    'tasks.check.remove': {
      authz: onWorkspace('workspace.tasks.manage'),
      rateLimit: TASK_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeCheck(orgScope(ctx).tx, env, actorOf(ctx), keyOf(params))
        return { deleted: true }
      },
    },
    'tasks.check.try': {
      // a model or the workspace is asked with no transaction open
      authz: { ...onWorkspace('workspace.tasks.manage'), transaction: 'authz-only' },
      rateLimit: TASK_CHECK_TRIES,
      audit: { none: 'it asks about messages that came in, starts nothing and changes nothing; what a model costs is in the usage' },
      async handle(ctx, { params, body: { check } }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { userId } = actorOf(ctx)
        const key = keyOf(params)
        const found = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await taskOr404(tx, key)
            await checkSettings(tx, env, check, userId)
            return whatToTry(tx, key, userId)
          },
          { name: 'cowork.task_check_try', userId },
        )
        return tryCheck(env, params.orgId, key, userId, check, found, ctx.signal)
      },
    },
  }
}
