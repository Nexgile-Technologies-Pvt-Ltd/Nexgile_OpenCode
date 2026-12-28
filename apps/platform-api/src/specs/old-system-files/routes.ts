/**
 * OLD-7: the `specs.oldSystemFiles.*` routes (`packages/platform-client/src/schemas/specs-old-system-files.ts`). Everyone who reads the
 * project's documents sees what was published and publishes what they may read; whether files name people is said by who manages the project.
 * While `specs.old_system_files` is off nothing new is made; what is made can still be downloaded.
 */
import { OLD_SYSTEM_FILE_LIMITS, type SPECS_OLD_SYSTEM_FILE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { storageOrigins } from '../attachments.ts'
import { findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'
import { oldSystemFilesEnv } from './env.ts'
import { OLD_SYSTEM_FILES_FLAG } from './events.ts'
import { changedRules, filesView, holdsOfChoice, mayManage, nameInFiles, objectToDownload, onePublication, publish, type OldSystemFilesViewer } from './service.ts'

type R = typeof SPECS_OLD_SYSTEM_FILE_ROUTES
/** Each reads all rules of the project. */
const LOOKS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const FILES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: OLD_SYSTEM_FILE_LIMITS.perHour, windowSeconds: 3600 }]

export function oldSystemFileHandlers(deps: AppDeps): Handlers<R> {
  const at = () => new Date(deps.now())
  const authz = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const read = { authz, rateLimit: READS, audit: null } as const

  async function viewer(ctx: RequestContext, projectId: string): Promise<OldSystemFilesViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const who = { orgId: tx.orgId, userId }
    return { userId, enabled: deps.flags.isEnabled(OLD_SYSTEM_FILES_FLAG, who), mayName: await mayManage(tx, project, userId), parts: oldSystemFilesEnv(deps).parts(who) }
  }

  return {
    'specs.oldSystemFiles.list': { ...read, handle: async (ctx, { params }) => filesView(orgScope(ctx).tx, await viewer(ctx, params.projectId), params.projectId, params.systemId, at()) },
    'specs.oldSystemFiles.now': {
      authz,
      rateLimit: LOOKS,
      audit: { none: 'counts what a publishing would hold, and writes nothing' },
      handle: async (ctx, { params, body }) => holdsOfChoice(orgScope(ctx).tx, await viewer(ctx, params.projectId), params.projectId, params.systemId, body, at()),
    },
    'specs.oldSystemFiles.publish': {
      authz,
      rateLimit: FILES,
      audit: { none: 'the job writes specs.old_system.published once the files exist' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const ask = (leaving: { documentIds: string[]; fileIds: string[] }) => askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', params.projectId, leaving, body.acceptRestricted)
        return publish(tx, await viewer(ctx, params.projectId), params.projectId, params.systemId, body, ask, at())
      },
    },
    'specs.oldSystemFiles.names': {
      authz: { ...authz, action: 'specs.project.manage' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await nameInFiles(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.systemId, body.names, at())
        return body
      },
    },
    'specs.oldSystemFiles.get': { ...read, handle: async (ctx, { params }) => onePublication(orgScope(ctx).tx, await viewer(ctx, params.projectId), params.projectId, params.systemId, params.publicationId, at()) },
    'specs.oldSystemFiles.changes': { ...read, handle: async (ctx, { params }) => changedRules(orgScope(ctx).tx, params.projectId, params.systemId, params.publicationId) },
    'specs.oldSystemFiles.download': {
      ...read,
      authz: { ...authz, transaction: 'authz-only' },
      redirectOrigins: storageOrigins,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => deps.objects.find(tx, await objectToDownload(tx, params.projectId, params.systemId, params.publicationId, params.form, at())),
          { userId: actorOf(ctx).userId, name: 'specs.old_system_files.download' },
        )
        if (object?.state !== 'ready') throw new ApiError('gone', 'This file is no longer available. Publish again.')
        return { location: (await deps.objects.signDownload(object)).url }
      },
    },
  }
}
