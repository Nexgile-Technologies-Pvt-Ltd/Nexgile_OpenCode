/**
 * The routes of urgent fixes (IMP-5, `SPECS_URGENT_FIX_ROUTES`). Everyone with a role on the project reads them and takes
 * the export of a quarter; those who edit its work items record, change, draft, close and reopen (`specs.workItem.write`);
 * another due date and the settings need `specs.project.manage`. A fix of another organisation, or of a project the
 * person has no role on, answers 404. Each change writes its own activity and audit rows (`service.ts`).
 */
import type { SPECS_URGENT_FIX_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { registerSpecsResolver } from '../authz.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { EXPORTS } from '../work-items/view-routes.ts'
import { projectActionsOf } from './access.ts'
import { queueDraft } from './draft.ts'
import { exportFileName, exportQuarter } from './export.ts'
import { enqueueRead } from './queue.ts'
import { closeUrgentFix, recordUrgentFix, reopenUrgentFix, updateSettings, updateUrgentFix, urgentFixWrites, type UrgentFixWrites } from './service.ts'
import { countFixes, dayOf, fixesOf, fixJson, isBlocked, lockFix, mayDraft, neverRead, projectOfFix, readFix, readSettings, summaryJson, type UrgentFixRow } from './store.ts'

const fixResource = (i: { params: { orgId: string; fixId: string } }) => ({ type: 'spec_urgent_fix', id: i.params.fixId, orgId: i.params.orgId })

/** main.ts: a fix resolves to its project (idempotent). */
export function registerUrgentFixResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (!registry.get('spec_urgent_fix')) registerSpecsResolver('spec_urgent_fix', projectOfFix, registry)
}

/** Reads the pull request at its host after the change; an open one's drift check then says what holds now. */
async function readAgain(tx: OrgTx, row: Pick<UrgentFixRow, 'id' | 'repositoryId' | 'prNumber' | 'version'>, once = String(row.version)): Promise<void> {
  if (row.repositoryId && row.prNumber !== null) await enqueueRead(tx, { repositoryId: row.repositoryId, prNumber: row.prNumber, recheck: true }, `${row.id}:${once}`)
}

export function urgentFixHandlers(deps: AppDeps): Handlers<typeof SPECS_URGENT_FIX_ROUTES> {
  const writes = (ctx: RequestContext): UrgentFixWrites => {
    const w = urgentFixWrites(deps)
    return {
      ...w,
      items: {
        ...w.items,
        onLimit: (limit) => {
          deps.metrics.specsLimitReached.inc({ limit })
          ctx.log.info('Specs limit reached', { event: 'specs.limit_reached', limit })
        },
      },
    }
  }
  const today = () => dayOf(deps.now())

  const answer = async (ctx: RequestContext, fixId: string) => {
    const { tx } = orgScope(ctx)
    const row = await readFix(tx, fixId)
    if (!row) throw new ApiError('not_found')
    traceProject(ctx, row.projectId)
    const { userId } = actorOf(ctx)
    return fixJson(tx, row, userId, today(), deps.flags.isEnabled('specs.agent_drafting', { orgId: tx.orgId, userId }))
  }

  return {
    'specs.urgentFixes.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const settings = await readSettings(tx, params.projectId)
        if (!settings) throw new ApiError('not_found')
        const after = decodeCursor(query.cursor)
        const day = today()
        const shown =
          query.show === 'overdue' ? tx.fragment`and f.state = 'open' and f.due_on < ${day}::date` : query.show ? tx.fragment`and f.state = ${query.show}` : tx.fragment``
        const from = after ? tx.fragment`and (f.recorded_at, f.id) < ('epoch'::timestamptz + ${after.us}::bigint * interval '1 microsecond', ${after.id}::uuid)` : tx.fragment``
        const rows = await fixesOf(tx, tx.fragment`f.project_id = ${params.projectId} ${shown} ${from}`, { tail: tx.fragment`order by f.recorded_at desc, f.id desc limit ${query.limit + 1}`, reports: false })
        const items = rows.slice(0, query.limit)
        const last = items.at(-1)
        const counts = await countFixes(tx, params.projectId, day)
        const actions = await projectActionsOf(tx, params.projectId, actorOf(ctx).userId)
        return {
          items: items.map((r) => summaryJson(r, day)),
          nextCursor: rows.length > query.limit && last ? encodeCursor(last.recordedUs, last.id) : null,
          counts,
          settings,
          mayRecord: actions.has('workItem.write'),
          blocked: isBlocked(settings, counts.open),
          mayChangeSettings: actions.has('project.manage'),
        }
      },
    },

    'specs.urgentFixes.create': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const id = await recordUrgentFix(tx, writes(ctx), actorOf(ctx), params.projectId, body)
        await readAgain(tx, await lockFix(tx, id))
        return answer(ctx, id)
      },
    },

    'specs.urgentFixes.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const [project] = await tx.named('specs.urgent_fixes.export_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${params.projectId} and archived_at is null`
            if (!project) throw new ApiError('not_found')
            const made = await exportQuarter(tx, params.projectId, query.quarter, today(), query)
            await recordSpecsEvent(tx, writes(ctx).events, {
              projectId: params.projectId,
              verb: 'specs.urgent_fix.exported',
              objectType: 'spec_project',
              objectId: params.projectId,
              ...eventActor(actor),
              data: { quarter: query.quarter, rows: made.rows },
              meta: actor.meta,
            })
            return { ...made, key: project.key }
          },
          { userId: actor.userId, name: 'specs.urgentFixes.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: exportFileName(out.key, query.quarter) }
      },
    },

    'specs.urgentFixes.settings': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return updateSettings(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, body)
      },
    },

    'specs.urgentFixes.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: fixResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(ctx, params.fixId),
    },

    'specs.urgentFixes.update': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: fixResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const { fields, row } = await updateUrgentFix(tx, writes(ctx), actorOf(ctx), params.fixId, body)
        if (fields.includes('pull_request') || fields.includes('due_on')) await readAgain(tx, row)
        return answer(ctx, params.fixId)
      },
    },

    'specs.urgentFixes.draft': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: fixResource },
      rateLimit: WRITES,
      audit: { none: 'specs.urgent_fix.draft_started is recorded when its agent job starts (draft.ts)' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await lockFix(tx, params.fixId)
        if (row.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: row.version } })
        if (row.state !== 'open') throw new ApiError('conflict', 'This urgent fix is closed: open it again first.', { details: { reason: 'closed' } })
        if (neverRead(row)) {
          await tx.named('specs.urgent_fixes.read_again')`update urgent_fixes set draft_state = null, draft_reason = null, draft_at = null where org_id = ${tx.orgId} and id = ${params.fixId}`
          await readAgain(tx, row, String(deps.now()))
          return answer(ctx, params.fixId)
        }
        if (row.prState !== 'merged') throw new ApiError('conflict', 'The agent writes the draft once the pull request is merged.', { details: { reason: 'not_merged' } })
        if (!mayDraft(row)) {
          const pending = row.suggestionsPending > 0
          throw new ApiError('conflict', pending ? 'Accept or reject the suggestions of the last draft first.' : 'The agent already writes the draft of this urgent fix.', { details: { reason: pending ? 'suggestions_open' : 'draft_running' } })
        }
        await queueDraft(tx, params.fixId, new Date(deps.now()))
        return answer(ctx, params.fixId)
      },
    },

    'specs.urgentFixes.close': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: fixResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await closeUrgentFix(tx, writes(ctx), actorOf(ctx), params.fixId, body)
        const row = await lockFix(tx, params.fixId)
        if (row.prState === 'open') await readAgain(tx, row)
        return answer(ctx, params.fixId)
      },
    },

    'specs.urgentFixes.reopen': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: fixResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await reopenUrgentFix(tx, writes(ctx), actorOf(ctx), params.fixId, body.version)
        await readAgain(tx, row)
        return answer(ctx, params.fixId)
      },
    },
  }
}
