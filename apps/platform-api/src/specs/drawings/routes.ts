/**
 * The routes of clickable designs and slides (KNW-5; paths, bodies and answers in packages/platform-client/src/schemas/specs-drawings.ts).
 *
 * Who sees a drawing is the `spec_drawing` resolver's: whoever reads its document (a share of it and a guest of it count), or sees the
 * project when it is of none. The agent's draft is there for the person who asked for it alone: for everybody else it is 404, or an
 * earlier version. A guest of a document presses through its drawings, and neither reads nor writes comments on them. While the kill switch `specs.drawings` is off, nothing is made or changed; reading and deleting go on.
 */
import type { OrgTx } from '@nexgile/db'
import type { DrawingDetail, SPECS_DRAWING_ROUTES } from '@nexgile/platform-client'
import { callerOf, defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { allowedSpecsActions, documentActionsOf, findLiveProject, specsResolver } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, sharedDocumentResource, specsContext, traceProject, WRITES } from '../http.ts'
import { addComment, addVersion, createDrawing, deleteComment, deleteDrawing, DRAWINGS_FLAG, dropVersion, keepVersion, renameDrawing, setCommentDone } from './service.ts'
import { detailOf, drawingsOf, htmlOf, requireDrawing, type Reader } from './store.ts'
import { sweepDrawings } from './sweep.ts'

/** A drawing, by its document where it has one: a deleted document has none. */
export function registerDrawingResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_drawing')) return
  registry.register(
    specsResolver('spec_drawing', async (tx, id) => {
      const [row] = await tx.named('specs.authz.drawing')<{ projectId: string; documentId: string | null; isGone: boolean }>`
        select w.project_id as "projectId", w.document_id as "documentId", (d.deleted_at is not null or s.deleted_at is not null) as "isGone"
        from spec_drawings w left join spec_documents d on d.org_id = w.org_id and d.id = w.document_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where w.org_id = ${tx.orgId} and w.id = ${id}`
      if (!row || row.isGone) return null
      return row.documentId ? { projectId: row.projectId, sharedDocumentId: row.documentId } : { projectId: row.projectId }
    }),
  )
}

const drawingResource = (i: { params: { orgId: string; drawingId: string } }): ResourceRef => ({ type: 'spec_drawing', id: i.params.drawingId, orgId: i.params.orgId })

export function drawingHandlers(deps: AppDeps): Handlers<typeof SPECS_DRAWING_ROUTES> {
  const isOn = (orgId: string): boolean => deps.flags.isEnabled(DRAWINGS_FLAG, { orgId })
  const userOf = (ctx: RequestContext): string => {
    const caller = callerOf(ctx.principal)
    if (!caller) throw new ApiError('unauthenticated')
    return caller.userId
  }

  /** What the caller may do: on the document, whose lock says nothing about a drawing of it, or on the project. */
  const readerOf = async (ctx: RequestContext, tx: OrgTx, of: { projectId: string; documentId: string | null }): Promise<Reader> => {
    const userId = userOf(ctx)
    if (of.documentId) {
      const access = await documentActionsOf(tx, ctx.principal, of.documentId)
      const allowed = new Set([...(access?.actions ?? [])].map((a) => a.replace(/^specs\./, '')))
      if (access?.locked && allowed.has('suggestion.decide')) allowed.add('document.edit')
      if (tx.guestUserId !== undefined) allowed.delete('document.comment')
      return { userId, allowed }
    }
    const project = await findLiveProject(tx, of.projectId)
    return { userId, allowed: new Set<string>(project ? (await allowedSpecsActions(tx, { userId }, project)).allowed : []) }
  }

  const answer = async (ctx: RequestContext, tx: OrgTx, id: string): Promise<DrawingDetail> => {
    const row = await requireDrawing(tx, userOf(ctx), id)
    traceProject(ctx, row.projectId)
    ctx.responseHeaders.set('Cache-Control', 'private, no-store')
    return detailOf(tx, await readerOf(ctx, tx, row), id, isOn(tx.orgId))
  }

  return {
    'specs.drawings.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const { allowed } = await readerOf(ctx, tx, { projectId: params.projectId, documentId: null })
        return { items: await drawingsOf(tx, userOf(ctx), { projectId: params.projectId }), enabled: isOn(params.orgId), mayEdit: isOn(params.orgId) && allowed.has('document.edit') }
      },
    },

    'specs.drawings.ofDocument': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const items = await drawingsOf(tx, userOf(ctx), { documentId: params.documentId })
        const { allowed } = await readerOf(ctx, tx, { projectId: '', documentId: params.documentId })
        return { items, enabled: isOn(params.orgId), mayEdit: isOn(params.orgId) && allowed.has('document.edit') }
      },
    },

    'specs.drawings.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const of = { projectId: params.projectId, documentId: body.documentId ?? null, requirement: body.requirement ?? null }
        // SGN-7: with a role on a part of the project, only for a document of that part
        if ((await readerOf(ctx, tx, of)).allowed.has('document.edit') === false) throw new ApiError(of.documentId ? 'not_found' : 'forbidden')
        const id = await createDrawing(tx, specsContext(deps, ctx), actorOf(ctx), of, body, { agent: false, note: '' })
        return answer(ctx, tx, id)
      },
    },

    'specs.drawings.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: drawingResource, guests: true },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(ctx, orgScope(ctx).tx, params.drawingId),
    },

    'specs.drawings.html': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: drawingResource, guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const html = await htmlOf(tx, userOf(ctx), params.drawingId, params.number)
        if (html === null) throw new ApiError('not_found')
        return { number: params.number, html }
      },
    },

    'specs.drawings.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await renameDrawing(tx, specsContext(deps, ctx), actorOf(ctx), params.drawingId, body.title, body.was)
        return answer(ctx, tx, params.drawingId)
      },
    },

    'specs.drawings.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteDrawing(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.drawingId)
        return {}
      },
    },

    'specs.drawings.addVersion': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const input = body.html !== undefined ? { after: body.after, html: body.html } : { after: body.after, from: body.from! }
        await addVersion(tx, specsContext(deps, ctx), actorOf(ctx), params.drawingId, input, { agent: false, note: body.note ?? '' })
        return answer(ctx, tx, params.drawingId)
      },
    },

    'specs.drawings.keep': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await keepVersion(tx, specsContext(deps, ctx), actorOf(ctx), params.drawingId, params.number)
        return answer(ctx, tx, params.drawingId)
      },
    },

    'specs.drawings.drop': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: 'a draft of the person themselves that nobody else saw' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return { drawing: (await dropVersion(tx, actorOf(ctx), params.drawingId, params.number)) ? await answer(ctx, tx, params.drawingId) : null }
      },
    },

    'specs.drawings.comment': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await addComment(tx, specsContext(deps, ctx), actorOf(ctx), params.drawingId, { version: body.version, body: body.body, place: body.place ?? null })
        return answer(ctx, tx, params.drawingId)
      },
    },

    'specs.drawings.changeComment': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: 'who said that a comment is done stands beside it' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await setCommentDone(tx, specsContext(deps, ctx), actorOf(ctx), params.drawingId, params.commentId, body.done)
        return answer(ctx, tx, params.drawingId)
      },
    },

    'specs.drawings.deleteComment': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: drawingResource },
      rateLimit: WRITES,
      audit: { none: 'specs.drawing.commented says who wrote it; the words are in no log' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const row = await requireDrawing(tx, actor.userId, params.drawingId)
        await deleteComment(tx, actor, params.drawingId, params.commentId, (await readerOf(ctx, tx, row)).allowed.has('comment.moderate'))
        return answer(ctx, tx, params.drawingId)
      },
    },
  }
}

const SWEEP_JOB = 'specs.drawings.sweep'

/** main.ts: the job of the worker role that deletes the drafts nobody kept. */
export function registerDrawingJobs(registry: JobRegistry, deps: () => AppDeps): void {
  if (registry.has(SWEEP_JOB)) return
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 3600 },
    maxAttempts: 3,
    async handler(_payload, ctx: JobContext) {
      const { db, now } = deps()
      await sweepDrawings(db, now(), ctx.log)
    },
  })
}
