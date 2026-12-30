/**
 * The routes of what a program changed without a person's press (#1865, `program-work.ts`): what would go back, and Take back. Both need
 * `specs.workItem.write`: the answer names only what the person may see, and everything goes back as their own change.
 */
import type { SPECS_PROGRAM_WORK_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsActor } from '../authz.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from '../http.ts'
import { readProgramWork, takeProgramWorkBack, type TakesBack } from './program-work.ts'
import { workItemsContext } from './routes.ts'

async function whoTakesBack(tx: OrgTx, actor: SpecsActor, projectId: string): Promise<TakesBack> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed } = await allowedSpecsActions(tx, actor, project)
  return { userId: actor.userId, mayDelete: allowed.includes('workItem.delete') }
}

export function programWorkHandlers(deps: AppDeps): Handlers<typeof SPECS_PROGRAM_WORK_ROUTES> {
  return {
    'specs.programWork.get': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return readProgramWork(tx, params.projectId, params.entryId, await whoTakesBack(tx, actorOf(ctx), params.projectId), deps.now())
      },
    },

    'specs.programWork.takeBack': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        return takeProgramWorkBack(tx, workItemsContext(deps, ctx), actor, params.projectId, params.entryId, await whoTakesBack(tx, actor, params.projectId), new Date(body.until))
      },
    },
  }
}
