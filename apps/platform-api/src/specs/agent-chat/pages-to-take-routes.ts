/**
 * BIG-2: the `specs.pagesToTake.*` routes (packages/platform-client/src/schemas/specs-pages-to-take.ts): the pages that an agent wrote and
 * that wait for a person. All four only read, behind `specs.full_depth` (the route gates of the registry). A chat that is somebody else's is
 * 404, as for every route of a chat.
 */
import type { SPECS_PAGES_TO_TAKE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf, projectResource, READS, specsContext, traceProject } from '../http.ts'
import { readRun } from '../recovery/store.ts'
import { agentChatResource } from './handlers.ts'
import { pageOfRunToRead, pagesOfChat, pagesOfRun, pageToRead, type PagesEnv } from './pages-to-take.ts'

export function pagesToTakeHandlers(deps: AppDeps): Handlers<typeof SPECS_PAGES_TO_TAKE_ROUTES> {
  const env = (ctx: RequestContext): PagesEnv => ({ flagEnabled: (flag, who) => deps.flags.isEnabled(flag, who), specs: specsContext(deps, ctx) })
  return {
    'specs.pagesToTake.ofChat': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const pages = await pagesOfChat(env(ctx), orgScope(ctx).tx, actorOf(ctx).userId, params.chatId, query.messageId)
        traceProject(ctx, pages.projectId)
        return pages
      },
    },
    'specs.pagesToTake.ofRun': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const run = await readRun(tx, params.runId, { projectId: params.projectId })
        if (!run) throw new ApiError('not_found')
        return pagesOfRun(env(ctx), tx, actorOf(ctx).userId, run)
      },
    },
    'specs.pagesToTake.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => pageToRead(env(ctx), orgScope(ctx).tx, actorOf(ctx).userId, params),
    },
    'specs.pagesToTake.getOfRun': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const run = await readRun(tx, params.runId, { projectId: params.projectId })
        if (!run) throw new ApiError('not_found')
        return pageOfRunToRead(env(ctx), tx, actorOf(ctx).userId, run, params)
      },
    },
  }
}
