/**
 * The routes of KNW-3 (schemas/knowledge-private.ts). Whose area it is comes from who asks: no route takes a person, so nobody can ask
 * about another one's area, and its id answers 404 to everybody else (`specs/authz.ts` `privateAccess`, the policy `private_area`).
 *
 * Publishing, keeping and copying are a person's own decisions, so they take a session. A person's own token may ask for the area and
 * open it, and then write to it with the knowledge routes.
 */
import type { KNOWLEDGE_PRIVATE_ROUTES, SpecsAction } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { findLiveProject, privateAreaIn, specsCheckOf } from '../../specs/authz.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { actorOf, specsContext, traceProject } from '../../specs/http.ts'
import { ensurePrivateArea, findPrivateArea } from '../../specs/private-areas/store.ts'
import { KNOWLEDGE_FILE_RESOURCE, KNOWLEDGE_PROJECT_RESOURCE, knowledgeActionsAt, knowledgeCallerOf, mayOnKnowledgeFile } from '../authz.ts'
import type { KnowledgeActor, KnowledgeContext } from '../files.ts'
import { filesInProject } from '../shared/rule.ts'
import { keepPrivate, privateCopy, publish, type PrivateEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

type InProject = { params: { orgId: string; projectId: string } }
type OfFile = { params: { orgId: string; fileId: string } }
const inProject = (i: InProject) => ({ type: KNOWLEDGE_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
const ofFile = (i: OfFile) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })

const OWN_ROWS = 'writes specs.knowledge.file_published, file_kept_private or private_copy_made in the transaction of the change (never a name)'

export function privateHandlers(deps: AppDeps, { context }: { context(ctx: RequestContext): KnowledgeContext }): Handlers<typeof KNOWLEDGE_PRIVATE_ROUTES> {
  const checkSpecs = specsCheckOf(deps)

  /** Who asks, by their own name: a service token is nobody here. */
  const personOf = (ctx: RequestContext): string => {
    const caller = knowledgeCallerOf(ctx.principal)
    if (!caller) throw new ApiError('not_found')
    if (caller.serviceRole) throw new ApiError('forbidden', 'A private area belongs to a person.')
    return caller.userId
  }

  const mayHere = async (tx: OrgTx, userId: string, projectId: string): Promise<'write' | 'read' | null> => {
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    return privateAreaIn(tx, userId, project)
  }

  const envOf = (ctx: RequestContext, orgId: string): PrivateEnv => {
    const person = actorOf(ctx)
    return {
      db: deps.db,
      objects: deps.objects,
      knowledge: context(ctx),
      specs: specsContext(deps, ctx),
      now: () => new Date(deps.now()),
      documents: deps.flags.isEnabled('specs.knowledge_documents', { orgId, userId: person.userId }),
      fullDepth: fullDepthOn(deps.flags, orgId, person.userId),
      async mayManage(tx, projectId) {
        const actions = await knowledgeActionsAt(tx, person.userId, projectId)
        if (!actions) throw new ApiError('not_found')
        if (!actions.has('knowledge.manage')) throw new ApiError('forbidden')
      },
      checkSpecs: (tx, action: SpecsAction, projectId) => checkSpecs(tx, person, action, { projectId }),
    }
  }
  const actor = (ctx: RequestContext): KnowledgeActor => {
    const { userId, meta } = actorOf(ctx)
    return { userId, ...(meta ? { meta } : {}) }
  }

  return {
    'specs.knowledge.private.get': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: inProject },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const caller = knowledgeCallerOf(ctx.principal)
        if (!caller || caller.serviceRole) return { area: null, mayHave: false }
        const may = await mayHere(tx, caller.userId, params.projectId)
        const area = may ? await findPrivateArea(tx, params.projectId, caller.userId) : null
        return { area: area && { id: area.id }, mayHave: may === 'write' || (may === 'read' && area !== null) }
      },
    },

    'specs.knowledge.private.open': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: inProject },
      rateLimit: CHANGES,
      audit: { none: "makes an empty place for the caller, of which nobody else is told; what goes in writes the knowledge routes' own rows" },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        const userId = personOf(ctx)
        const may = await mayHere(tx, userId, params.projectId)
        const found = may ? await findPrivateArea(tx, params.projectId, userId) : null
        if (found) return { area: { id: found.id } }
        if (may !== 'write') throw new ApiError('forbidden')
        const { id } = await ensurePrivateArea(tx, { projectId: params.projectId, userId, now: new Date(deps.now()) })
        return { area: { id } }
      },
    },

    'specs.knowledge.private.publish': {
      // Its own transactions: the text of a page is stored between two looks at it.
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ofFile, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const out = await publish(envOf(ctx, params.orgId), actor(ctx), params.orgId, params.fileId, body)
        ctx.log.info('Private knowledge file published', { event: 'knowledge.private_published', file_id: params.fileId, as: body.to.kind })
        return out
      },
    },

    'specs.knowledge.private.keep': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ofFile, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        const env = envOf(ctx, params.orgId)
        const who = actor(ctx)
        const file = await keepPrivate(env, who, params.orgId, params.fileId, async (tx, projectId) => {
          if ((await mayHere(tx, who.userId, projectId)) !== 'write') throw new ApiError('forbidden')
        })
        ctx.log.info('Knowledge file kept private', { event: 'knowledge.private_kept', file_id: params.fileId })
        return { file }
      },
    },

    'specs.knowledge.private.copy': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: inProject, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const who = actor(ctx)
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            if (!(await filesInProject(tx, params.projectId, [body.fileId])).has(body.fileId) || !(await mayOnKnowledgeFile(tx, who.userId, body.fileId, 'knowledge.read'))) throw new ApiError('not_found')
            if ((await mayHere(tx, who.userId, params.projectId)) !== 'write') throw new ApiError('forbidden')
          },
          { name: 'knowledge.private.copy_check', userId: who.userId, files: { userId: who.userId } },
        )
        const file = await privateCopy(envOf(ctx, params.orgId), who, params.orgId, params.projectId, body.fileId)
        ctx.log.info('Private copy made', { event: 'knowledge.private_copied', file_id: file.id, from_file_id: body.fileId })
        return { file }
      },
    },
  }
}
