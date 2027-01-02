/**
 * DSI-5 (#1099): the routes of frames in Figma (`SPECS_FIGMA_ROUTES`). Who sees a project sees its files, and the stored
 * pictures of their frames: Figma is not asked whether the person may open the file there, and nobody without a role on the
 * project gets a picture, whatever they may do in Figma. Choosing files needs `knowledge.connect` (Owners and Admins of the
 * organisation), the project's setting and **Ask now** need `specs.project.manage`.
 */
import { FIGMA_LIMITS, type SPECS_FIGMA_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { storageOrigins } from '../attachments.ts'
import { mayChooseFromConnections, refuseReadOnly, SpecsForbidden, specsCheckOf } from '../authz.ts'
import { actorOf, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { FIGMA_FRAMES_FLAG } from './read.ts'
import { addFile, askNow, figmaOfProject, frameDeps, removeFile, setReadyOnly } from './service.ts'
import { pictureOf } from './store.ts'
import { FIGMA_WEBHOOKS_PER_SECOND, receiveFigmaMessage } from './webhook.ts'

/** Each asks Figma. */
const CHOICES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const ASKS: RateLimitRule = { key: 'user', limit: FIGMA_LIMITS.asksPerHour, windowSeconds: 3600 }
/** A page of sources shows two pictures of each. */
const PICTURES: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const OWN_ROWS = 'specs/frames/service.ts writes its own audit rows (specs.figma.*) in the transaction of each change'

export function figmaHandlers(deps: AppDeps): Handlers<typeof SPECS_FIGMA_ROUTES> {
  const frames = frameDeps(deps)
  const check = specsCheckOf(deps)
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  const isOn = (orgId: string) => deps.flags.isEnabled(FIGMA_FRAMES_FLAG, { orgId })
  const requireOn = (orgId: string) => {
    if (!isOn(orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: FIGMA_FRAMES_FLAG } })
  }
  /** 404 for a project that is archived, or that the person does not see. */
  const sees = (ctx: RequestContext, projectId: string) => (tx: OrgTx) => check(tx, actorOf(ctx), 'project.view', { projectId })
  /** And 403 for one that can only be read (RPL-9). */
  const mayAdd = (ctx: RequestContext, projectId: string) => async (tx: OrgTx) => {
    await sees(ctx, projectId)(tx)
    await refuseReadOnly(tx, projectId)
  }
  const view = async (ctx: RequestContext, orgId: string, projectId: string) => {
    const { tx, standing } = orgScope(ctx)
    const manage = await check(tx, actorOf(ctx), 'project.manage', { projectId }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof SpecsForbidden) return false
        throw err
      },
    )
    return figmaOfProject(tx, projectId, { choose: mayChooseFromConnections(standing), manage }, isOn(orgId), new Date(deps.now()))
  }
  const connect = { action: 'knowledge.connect', orgFrom: 'params.orgId', transaction: 'authz-only' } as const

  return {
    'specs.figma.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return view(ctx, params.orgId, params.projectId)
      },
    },

    'specs.figma.update': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        await setReadyOnly(orgScope(ctx).tx, deps, callerOf(ctx, params.orgId), params.projectId, body.readyOnly)
        return view(ctx, params.orgId, params.projectId)
      },
    },

    'specs.figma.addFile': {
      authz: connect,
      rateLimit: CHOICES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        requireOn(params.orgId)
        const onLimit = (limit: string) => {
          deps.metrics.specsLimitReached.inc({ limit })
          ctx.log.info('Limit of files in Figma reached', { event: 'specs.limit_reached', limit })
        }
        return { file: await addFile(frames, callerOf(ctx, params.orgId), params.projectId, body, { sees: mayAdd(ctx, params.projectId), onLimit }) }
      },
    },

    'specs.figma.askFile': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: ASKS,
      audit: { none: 'it only has a file read earlier than it would be: nothing is chosen or changed by the person' },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        requireOn(params.orgId)
        return { file: await askNow(orgScope(ctx).tx, params.projectId, params.fileId, new Date(deps.now())) }
      },
    },

    'specs.figma.removeFile': {
      authz: connect,
      rateLimit: CHOICES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await removeFile(frames, callerOf(ctx, params.orgId), params.projectId, params.fileId, sees(ctx, params.projectId))
        return undefined
      },
    },

    'specs.figma.picture': {
      // a redirect decides in the binder's transaction and reads in its own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: PICTURES,
      audit: null,
      redirectOrigins: storageOrigins,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const id = await pictureOf(tx, params.projectId, params.frameId, params.version)
            return id && deps.objects.find(tx, id)
          },
          { name: 'specs.figma.picture' },
        )
        if (!object || object.state !== 'ready') throw new ApiError('not_found')
        return { location: (await deps.objects.signDownload(object)).url }
      },
    },

    'webhooks.figma': {
      // anyone may call it: webhook.ts compares the passcode that only Figma was given
      authz: async () => 'allow',
      rateLimit: { key: 'global', limit: 100, windowSeconds: 1, eachAddress: 10 },
      audit: { none: 'a message only says that a file changed, which is then read from Figma; what changed is written by specs/frames/read.ts' },
      async handle(ctx, { params, bodyStream }) {
        const result = await receiveFigmaMessage(
          { db: deps.db, decryptForOrg: deps.knowledgeConnections.decryptForOrg, now: deps.now, enabled: isOn, webhooks: deps.metrics.figmaWebhooks },
          {
            hookId: params.hookId,
            body: new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()),
            log: ctx.log,
            overLimit: async (id) => !(await deps.rateLimitStore.hit(`webhooks.figma:${id}`, FIGMA_WEBHOOKS_PER_SECOND, 1)).allowed,
          },
        )
        if (result === 'refused') throw new ApiError('unauthenticated', 'The passcode is missing or wrong.')
        if (result === 'not_json') throw new ApiError('bad_request', 'The body is not JSON.')
        return {}
      },
    },
  }
}
