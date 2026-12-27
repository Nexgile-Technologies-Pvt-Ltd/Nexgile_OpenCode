/**
 * The routes of the levels (`SPECS_TICKET_LEVELS_ROUTES`): who sees the project sees which tickets its spec has and what would
 * be made; making them needs the right to change work items. That anything is sent to the tracker at all was the decision of
 * an Owner or Admin (send/routes.ts, Start).
 */
import { TICKET_LEVELS, type SPECS_TICKET_LEVELS_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, READS, specResource, traceProject } from '../../specs/http.ts'
import { scopeOn } from '../../specs/scope/flag.ts'
import { rememberValues } from '../new-fields.ts'
import { TRACKER_SENDING_FLAG } from '../send/send.ts'
import { trackersOf } from '../store.ts'
import { sendingEnabled } from '../sync/routes.ts'
import { levelTypesOf, takesTickets } from './make.ts'
import { enqueueLevels } from './queue.ts'
import { wrongChoice } from './rules.ts'
import { askRun, runOf } from './store.ts'
import { planTicketsView } from './view.ts'

/** Each starts a job that asks the tracker for every ticket. */
const MAKES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const OWN_ROWS = 'trackers/levels writes its own audit rows (specs.tracker.spec_tickets_*) in the transaction of each change'

export function trackerLevelsHandlers(deps: AppDeps): Handlers<typeof SPECS_TICKET_LEVELS_ROUTES> {
  const specOf = async (ctx: RequestContext, tx: OrgTx, specId: string) => {
    const [spec] = await tx.named('trackers.levels.spec')<{ id: string; projectId: string }>`select id, project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
    if (!spec) throw new ApiError('not_found')
    traceProject(ctx, spec.projectId)
    return spec
  }
  const view = (ctx: RequestContext, tx: OrgTx, spec: { id: string; projectId: string }) =>
    planTicketsView(tx, spec, { scope: scopeOn(deps.flags, tx.orgId, actorOf(ctx).userId), now: new Date(deps.now()), publicUrl: deps.config.publicUrl, enabled: sendingEnabled(deps, tx.orgId) })

  return {
    'specs.workItems.planTickets': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return view(ctx, tx, await specOf(ctx, tx, params.specId))
      },
    },

    'specs.workItems.makePlanTickets': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: MAKES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        if (!sendingEnabled(deps, params.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: TRACKER_SENDING_FLAG } })
        const spec = await specOf(ctx, tx, params.specId)
        const tracker = (await trackersOf(tx, spec.projectId)).find((t) => t.id === body.trackerId)
        if (!tracker || !(await takesTickets(tx, tracker))) throw new ApiError('conflict', 'No tickets are made in this project of the tracker at the moment.', { details: { reason: 'not_sending' } })
        const wrong = wrongChoice(await levelTypesOf(tx, tracker), body.types)
        if (wrong) throw new ApiError('validation_failed', undefined, { details: [wrong] })
        if ((await runOf(tx, tracker.id, spec.id, { lock: true }))?.state === 'making') throw new ApiError('conflict', 'The tickets of this spec are being made already.', { details: { reason: 'being_made' } })
        await askRun(tx, tracker.id, spec.id, body, actorOf(ctx).userId, new Date(deps.now()))
        await rememberValues(tx, tracker.id, body.fields ?? {})
        await enqueueLevels(tx, tracker.id, spec.id)
        const { userId, meta } = actorOf(ctx)
        await deps.auditSink.record(
          { action: 'specs.tracker.spec_tickets_asked', orgId: params.orgId, actor: { type: 'user', id: userId }, target: { type: 'tracker_project', id: tracker.id }, outcome: 'success', details: { project_id: spec.projectId, spec_id: spec.id, levels: TICKET_LEVELS.filter((level) => body.types[level] !== null) }, requestId: meta?.requestId ?? null, ip: meta?.ip ?? null, userAgent: meta?.userAgent ?? null },
          tx,
        )
        return view(ctx, tx, spec)
      },
    },
  }
}
