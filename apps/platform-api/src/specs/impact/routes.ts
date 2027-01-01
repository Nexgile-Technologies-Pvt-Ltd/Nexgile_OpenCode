/**
 * The routes of a spec's impact report (IMP-1, `SPECS_IMPACT_ROUTES`): the spec's readers read it, those who edit its
 * documents have it looked at and mark its entries, and those who write its work items hold how its rules behave today
 * (IMP-2, `../holds/`).
 */
import { createJobQueue } from '@nexgile/db'
import { IMPACT_LIMITS, type SPECS_IMPACT_ROUTES, type SpecImpact } from '@nexgile/platform-client'
import { scopesOf } from '../../authz/authorize.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { TEST_CASE_RULES_FLAG } from '../../testing/rule-tests.ts'
import { lockNewCases } from '../../testing/service.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { apiCallersEnv } from '../api-callers/routes.ts'
import { impactApis } from '../api-callers/spec.ts'
import { onDemandFor, startAgent } from '../code-uses/machine.ts'
import { COMPARE_RATE } from '../contracts/routes.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { actorOf, OWN_AUDIT, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import { HOLD_FLAG, holdBehavior } from '../holds/service.ts'
import { ODDITIES_FLAG } from '../open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { getProject, getSpecRow } from '../store.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { askForReport } from './ask.ts'
import { IMPACT_FLAG, WAIT_MS, type ImpactEnv } from './job.ts'
import { marksJson, marksOf, setMarks } from './marks.ts'
import { holdJson, holdsOfEntries, impactJson, openEntries, readImpact, ruleKeyOf, shownEntries, unreadRepositories, type ImpactRead, type Reader } from './read.ts'
import { repositoryHasNoTest } from './no-tests.ts'
import { reportsOf } from './store.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: IMPACT_LIMITS.requestsPerMinute, windowSeconds: 60 }
/** A report whose job was lost no longer stands in the way of the next one. */
const LOST_MS = WAIT_MS + 5 * 60_000

export const impactEnv = (deps: AppDeps): ImpactEnv => ({
  db: deps.db,
  runnerCalls: deps.runnerCalls,
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  logger: deps.logger,
  now: deps.now,
  enabled: (orgId) => deps.flags.isEnabled(IMPACT_FLAG, { orgId }),
  odditiesEnabled: (orgId) => deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId }),
  onDemand: (orgId) => onDemandFor(deps, orgId),
  hasNoTest: (at) => repositoryHasNoTest(coverageEnv(deps), at),
})

export function impactHandlers(deps: AppDeps): Handlers<typeof SPECS_IMPACT_ROUTES> {
  const queue = createJobQueue(deps.db)
  const readerOf = (ctx: RequestContext, orgId: string): Reader => {
    const { userId } = actorOf(ctx)
    const scopes = scopesOf(ctx.principal)
    const odd = deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId, userId }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId, userId })
    return { userId, readsOddities: odd, readsTests: deps.flags.isEnabled('specs.tests', { orgId, userId }) && (!scopes || scopesCover(scopes, 'tests.read')) }
  }
  /** The report, and the repositories of it whose code the person cannot open. */
  const readFor = async (ctx: RequestContext, orgId: string, specId: string, approvalId?: string): Promise<{ read: ImpactRead; unread: Set<string>; reader: Reader }> => {
    const reader = readerOf(ctx, orgId)
    const { userId } = reader
    const read = await deps.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await getSpecRow(tx, specId)
        const found = spec && (await readImpact(tx, spec, reader, approvalId))
        if (!found) throw new ApiError('not_found')
        return found
      },
      { userId, name: 'specs.impact.get' },
    )
    traceProject(ctx, read.spec.projectId)
    return { read, unread: await unreadRepositories(deps, { orgId, userId }, read.done?.report), reader }
  }
  const answer = async (ctx: RequestContext, orgId: string, specId: string, approvalId?: string): Promise<SpecImpact> => {
    const { read, unread, reader } = await readFor(ctx, orgId, specId, approvalId)
    return impactJson(read, unread, reader.userId)
  }
  const newer = () => new ApiError('conflict', 'Somebody had this spec looked at again: read the new report first.', { details: { reason: 'newer_report' } })
  return {
    'specs.impact.get': {
      // for the person's own access to the code GitHub may be asked: the decision has its own transaction
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => answer(ctx, params.orgId, params.specId, query.approval),
    },
    'specs.impact.apis': {
      // as for reading a report; the comparisons run on their thread meanwhile
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: COMPARE_RATE,
      audit: null,
      async handle(ctx, { params }) {
        const { orgId, specId } = params
        const { userId } = actorOf(ctx)
        const spec = await deps.db.withOrg(orgId, (tx) => getSpecRow(tx, specId), { userId, name: 'specs.impact.spec' })
        if (!spec) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        return { items: await impactApis(apiCallersEnv(deps, ctx), orgId, userId, specId) }
      },
    },
    'specs.impact.look': {
      // the machine may be started, which has its own transactions
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { orgId, specId } = params
        const actor = actorOf(ctx)
        const wake = body.wake ?? false
        if (wake) {
          const spec = await deps.db.withOrg(orgId, (tx) => getSpecRow(tx, specId), { userId: actor.userId, name: 'specs.impact.spec' })
          if (!spec) throw new ApiError('not_found')
          await startAgent(deps, { orgId, projectId: spec.projectId, userId: actor.userId, name: 'specs.impact' })
        }
        await deps.db.withOrg(
          orgId,
          async (tx) => {
            // one after the other for a spec: two people who ask at once wait for one report
            const spec = await getSpecRow(tx, specId, { forUpdate: true })
            if (!spec) throw new ApiError('not_found')
            const at = new Date(deps.now())
            const { open, done } = await reportsOf(tx, specId)
            const isLost = open !== null && at.getTime() - open.askedAt.getTime() > LOST_MS
            const names = body.names ?? open?.names ?? done?.names ?? []
            if (open && !isLost && (open.wake || !wake) && JSON.stringify(open.names) === JSON.stringify(names)) return
            await askForReport(tx, queue, specsContext(deps, ctx), actor, spec, { wake, names, at })
          },
          { userId: actor.userId, name: 'specs.impact.look' },
        )
        return answer(ctx, orgId, specId)
      },
    },
    'specs.impact.mark': {
      // as for reading: what the person may open of the code is asked before the spec's row is held
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { orgId, specId } = params
        const actor = actorOf(ctx)
        const { read, unread } = await readFor(ctx, orgId, specId)
        const shown = shownEntries(read, unread)
        const report = read.done?.report
        if (report?.id !== body.reportId) throw newer()
        const entries = [...new Set(body.keys)].map((key) => {
          const entry = shown.get(key)
          if (!entry) throw new ApiError('not_found')
          return entry
        })
        const marks = await deps.db.withOrg(
          orgId,
          async (tx) => {
            // one after the other for a spec, and never between an approval's look at the marks and its time
            const spec = await getSpecRow(tx, specId, { forUpdate: true })
            if (!spec) throw new ApiError('not_found')
            if ((await reportsOf(tx, specId)).done?.id !== report.id) throw newer()
            const count = await setMarks(tx, spec, actor.userId, entries, body, new Date(deps.now()))
            if (count > 0) {
              await recordSpecsEvent(tx, specsContext(deps, ctx), {
                projectId: spec.projectId,
                verb: 'specs.impact.marked',
                objectType: 'spec_impact_report',
                objectId: report.id,
                specId,
                ...eventActor(actor),
                data: { project_id: spec.projectId, spec_id: specId, mark: body.mark ?? 'none', entries: count },
                meta: actor.meta,
              })
            }
            return marksOf(tx, specId)
          },
          { userId: actor.userId, name: 'specs.impact.mark' },
        )
        const open = openEntries({ ...read, done: { ...read.done!, marks } }, unread)
        return { reportId: report.id, entries: entries.map((e) => ({ key: e.key, marks: marksJson(marks, e, actor.userId) })), open }
      },
    },
    'specs.impact.hold': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { orgId, specId } = params
        const actor = actorOf(ctx)
        if (!deps.flags.isEnabled(HOLD_FLAG, { orgId, userId: actor.userId })) throw new ApiError('feature_disabled')
        const { read, unread, reader } = await readFor(ctx, orgId, specId)
        const report = read.done?.report
        if (report?.id !== body.reportId) throw newer()
        const shown = shownEntries(read, unread)
        const rules = new Set(report.groups.rules.entries.map((e) => e.key))
        const entries = body.rules.map(({ key }, i) => {
          const entry = rules.has(key) ? shown.get(key) : undefined
          if (!entry) throw new ApiError('not_found')
          if (entry.projectId !== null) throw new ApiError('validation_failed', undefined, { details: { issues: [{ path: `body.rules.${i}.key`, message: 'must be a rule of the project of the spec' }] } })
          return entry
        })
        return deps.db.withOrg(
          orgId,
          async (tx) => {
            // one after the other for a spec: a rule is held once, also when two people press at the same time. The project before
            // it, as whoever makes a spec takes them: the items made here have their numbers from the project. New test cases before both
            if (body.rules.some((r) => r.byHand)) await lockNewCases(tx, read.spec.projectId)
            await getProject(tx, read.spec.projectId, { forUpdate: true })
            const spec = await getSpecRow(tx, specId, { forUpdate: true })
            if (!spec) throw new ApiError('not_found')
            if ((await reportsOf(tx, specId)).done?.id !== report.id) throw newer()
            const idOf = new Map((await tx.named('specs.impact.rule_ids')<{ id: string }>`
              select id from feature_rules where org_id = ${orgId} and gone_at is null and document_id in (select jsonb_array_elements_text((${{ ids: [...new Set(entries.map((e) => e.target!.id))] }}::jsonb) -> 'ids')::uuid)`).map((r) => [ruleKeyOf(r.id), r.id]))
            const wanted = body.rules.map(({ key, byHand = false }) => {
              const ruleId = idOf.get(key)
              if (!ruleId) throw new ApiError('conflict', 'A rule is not in its document any more: have the spec looked at again.', { details: { reason: 'rule_gone' } })
              return { ruleId, byHand }
            })
            const env = { work: workItemsContext(deps, ctx), testsOn: reader.readsTests, linksCases: deps.flags.isEnabled(TEST_CASE_RULES_FLAG, { orgId, userId: actor.userId }) }
            const { items, made, byHand } = await holdBehavior(tx, env, actor, spec, wanted)
            if (made > 0) {
              await recordSpecsEvent(tx, specsContext(deps, ctx), {
                projectId: spec.projectId,
                verb: 'specs.impact.held',
                objectType: 'spec_impact_report',
                objectId: report.id,
                specId,
                ...eventActor(actor),
                data: { project_id: spec.projectId, spec_id: specId, rules: made, by_hand: byHand, items: items.filter((i) => i.isNew).length },
                meta: actor.meta,
              })
            }
            const holds = await holdsOfEntries(tx, entries)
            return { reportId: report.id, items, entries: entries.map((e) => ({ key: e.key, hold: holdJson(holds.get(e.key)) })) }
          },
          { userId: actor.userId, name: 'specs.impact.hold' },
        )
      },
    },
  }
}
