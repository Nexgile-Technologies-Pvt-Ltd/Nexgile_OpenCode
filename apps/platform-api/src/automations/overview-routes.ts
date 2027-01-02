/**
 * LRN-1: the routes of the top of a project's Automations page (`packages/platform-client/src/schemas/specs-automation-overview.ts`):
 * the numbers of the month with the runs behind them (overview.ts), and the six lines with their switch (lines.ts). Everybody on the
 * project reads (`automations.read`, 120 a minute); Editors and above switch (`automations.manage`, 60 an hour, as every edit of an
 * automation), **Build it** Owners and Admins alone; without a role on the project, or in another organisation, 404.
 */
import type { SPECS_AUTOMATION_OVERVIEW_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { agentJobsEnvOf } from '../specs/agent-jobs/env.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../specs/agent-jobs/service.ts'
import { traceProject } from '../specs/http.ts'
import { automationActionsOf, automationProjectResource, projectRoleOf, roleMayUseRiskySettings } from './authz.ts'
import { whoMayTurnOn } from './code-drift-offer.ts'
import { automationLines, switchLine, type LinesEnv } from './lines.ts'
import { askedMonth, automationFacts, automationFigures, firstBarDay, listProjectRuns, monthsOf } from './overview.ts'
import { withMonths } from './offers/months.ts'
import { AUTOMATION_EDITS, AUTOMATION_READS, AUTOMATIONS_OWN_AUDIT, envOf, personOf } from './routes.ts'
import { listProjectAutomations, runsJson } from './service.ts'

/** What the lines need of a request. */
export function linesEnvOf(deps: AppDeps): (ctx: RequestContext) => LinesEnv {
  let own: AgentJobsEnv | null = null
  return (ctx) => ({ ...envOf(deps, ctx), hostedModel: (configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))).hostedModel ?? null })
}

export function automationOverviewHandlers(deps: AppDeps): Handlers<typeof SPECS_AUTOMATION_OVERVIEW_ROUTES> {
  const linesEnv = linesEnvOf(deps)

  return {
    'specs.automations.overview': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const env = linesEnv(ctx)
        const nowMs = env.now()
        const m = monthsOf(nowMs)
        const { rows } = await listProjectAutomations(tx, env, params.projectId)
        const role = await projectRoleOf(tx, personOf(ctx), params.projectId)
        const canManage = automationActionsOf(role)?.has('automations.manage') === true
        const canSetRisky = roleMayUseRiskySettings(role)
        return {
          month: m.month,
          before: m.before,
          nextMonthAt: m.next.toISOString(),
          firstDay: firstBarDay(nowMs).toISOString().slice(0, 10),
          figures: await automationFigures(tx, params.projectId, m, rows, { differences: deps.flags.isEnabled('specs.drift_differences', { orgId: params.orgId }) }),
          lines: await withMonths(tx, env, params.projectId, rows, await automationLines(tx, env, deps.recommendedAutomations, personOf(ctx), params.projectId, rows)),
          facts: await automationFacts(tx, rows, m, nowMs),
          canManage,
          canSetRisky,
          ask: {
            manage: canManage ? [] : await whoMayTurnOn(tx, params.projectId),
            admins: canSetRisky ? [] : await whoMayTurnOn(tx, params.projectId, ['owner', 'admin']),
          },
        }
      },
    },

    'specs.automations.projectRuns': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const asked = askedMonth(query.month, deps.now())
        const page = await listProjectRuns(tx, params.projectId, { ...query, start: asked.start, end: asked.end })
        const runs = await runsJson(tx, page.items.map(({ run: { automationName: _name, ...run } }) => run))
        const items = page.items.map(({ run, waits }, i) => ({ run: runs[i]!, waits, automation: { id: run.automationId, name: run.automationName } }))
        return { items, nextCursor: page.nextCursor, month: asked.month, total: page.total, costUsd: page.costUsd, costUnknown: page.costUnknown }
      },
    },

    'specs.automations.switchLine': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const out = await switchLine(orgScope(ctx).tx, linesEnv(ctx), deps.recommendedAutomations, personOf(ctx), params.projectId, params.lineId, body)
        return { on: out.on, changed: out.changed, firstRuns: out.firstRuns.map((r) => ({ runId: r.id, status: r.status, skippedReason: r.skippedReason })) }
      },
    },
  }
}
