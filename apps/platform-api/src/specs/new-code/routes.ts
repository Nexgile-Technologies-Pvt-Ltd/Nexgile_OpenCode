/**
 * RPO-8: the routes of new code without a document (`SPECS_NEW_CODE_ROUTES`). Everyone with a role on the project reads
 * the list; whoever may edit documents leaves folders out and puts them back; whoever may suggest links one to a design
 * document; the notices are the project's settings (`specs.project.manage`).
 *
 * Each change writes its activity and audit rows (`specs.new_code.*`) with ids and counts: never a folder, a path or a
 * reason. While `specs.new_code` is off the list answers the state `off` and the binder refuses the others.
 */
import type { SPECS_NEW_CODE_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import type { RequestContext } from '../../http/context.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { suggestionsEnv, SUGGESTION_CREATES } from '../suggestions.ts'
import { touchProject } from '../store.ts'
import { linkFolder } from './link.ts'
import { leaveOut, lockFolder, NEW_CODE_FLAG, noticesOf, putBack, saveNotices, type StoredFolder } from './store.ts'
import { newCodeView } from './view.ts'

const GONE = 'This folder is no longer on the list.'

export function newCodeHandlers(deps: AppDeps): Handlers<typeof SPECS_NEW_CODE_ROUTES> {
  const enabled = (orgId: string) => deps.flags.isEnabled(NEW_CODE_FLAG, { orgId })

  const record = (tx: OrgTx, ctx: RequestContext, projectId: string, verb: 'specs.new_code.left_out' | 'specs.new_code.put_back', row: StoredFolder) => {
    const actor = actorOf(ctx)
    return recordSpecsEvent(tx, specsContext(deps, ctx), {
      projectId,
      verb,
      objectType: 'spec_project_repository',
      objectId: row.repositoryId,
      ...eventActor(actor),
      data: { project_id: projectId, folder_id: row.id, files: row.files.length + row.more },
      meta: actor.meta,
    })
  }

  return {
    'specs.newCode.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return newCodeView(orgScope(ctx).tx, params.projectId, enabled(params.orgId))
      },
    },

    'specs.newCode.leaveOut': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await lockFolder(tx, params.projectId, params.folderId)
        if (!row) throw new ApiError('not_found', GONE)
        // two people at once: the first reason stays
        if (!row.leftOut) {
          await leaveOut(tx, row.id, { userId: actorOf(ctx).userId, reason: body.reason, at: new Date(deps.now()) })
          await record(tx, ctx, params.projectId, 'specs.new_code.left_out', row)
        }
        return newCodeView(tx, params.projectId, true)
      },
    },

    'specs.newCode.putBack': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await lockFolder(tx, params.projectId, params.folderId)
        if (!row) throw new ApiError('not_found', GONE)
        if (row.leftOut) {
          await putBack(tx, row.id)
          await record(tx, ctx, params.projectId, 'specs.new_code.put_back', row)
        }
        return newCodeView(tx, params.projectId, true)
      },
    },

    'specs.newCode.link': {
      // the text goes through the co-editing service, in changes of its own
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: [SUGGESTION_CREATES],
      audit: { none: 'the suggestion and its acceptance write their own audit rows (specs.suggestion.*)' },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const linked = await linkFolder(suggestionsEnv(deps), actor, params.orgId, { projectId: params.projectId, folderId: params.folderId, documentId: body.documentId })
        ctx.log.info('New code was linked to a document', { event: 'specs.new_code.linked', project_id: params.projectId, document_id: body.documentId, repository_id: linked.repositoryId, result: linked.result })
        const newCode = await deps.db.withOrg(params.orgId, (tx) => newCodeView(tx, params.projectId, true, linked.links), { userId: actor.userId, name: 'specs.new_code.after_link' })
        return { result: linked.result, documentId: body.documentId, suggestionId: linked.suggestionId, newCode }
      },
    },

    'specs.newCode.settings': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body: { expected, ...body } }) {
        const { tx } = orgScope(ctx)
        const current = await noticesOf(tx, params.projectId, true)
        if (!current) throw new ApiError('not_found')
        requireUnchanged(expected, current)
        const alertChanged = current.alert?.files !== body.alert?.files || current.alert?.days !== body.alert?.days
        const fields = (['weekly', 'alert'] as const).filter((f) => (f === 'weekly' ? current.weekly !== body.weekly : alertChanged))
        if (fields.length === 0) return current
        const actor = actorOf(ctx)
        const at = new Date(deps.now())
        await saveNotices(tx, params.projectId, body, at)
        await recordSpecsEvent(tx, specsContext(deps, ctx), {
          projectId: params.projectId,
          verb: 'specs.new_code.settings_changed',
          objectType: 'spec_project',
          objectId: params.projectId,
          ...eventActor(actor),
          data: { project_id: params.projectId, fields, weekly: body.weekly, alert_files: body.alert?.files ?? null, alert_days: body.alert?.days ?? null },
          meta: actor.meta,
        })
        await touchProject(tx, params.projectId, at)
        return body
      },
    },
  }
}
