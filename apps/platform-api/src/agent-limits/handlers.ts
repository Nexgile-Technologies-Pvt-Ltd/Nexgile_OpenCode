/**
 * The routes with which owners and admins see and set what the agents of their organisation may spend and do at once (schemas:
 * `@nexgile/platform-client` schemas/agent-limits.ts; what a number does: limits.ts).
 *
 * GET /api/v1/orgs/:orgId/agent-limits  ai.agentLimits.get  org.update  120 a minute per person
 * PUT /api/v1/orgs/:orgId/agent-limits  ai.agentLimits.put  org.update   30 a minute per person
 *
 * Whoever was handed the step "Limits and policies" of the setup may call both (authz/handover-routes.ts). A change holds for the
 * next piece of work; runs in the cloud that a limit held start at once when there is room now.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_LIMIT_NAMES, isAgentLimitInUsd, type AgentLimitName, type AgentLimits, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import { heldThreadCount } from '../cowork/threads/store.ts'
import { activeRuns, runSpendToday } from '../handoff/limits.ts'
import { roomFreed } from '../handoff/service.ts'
import { heldCount } from '../handoff/store.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { offerOf } from '../modules/ai-settings/model-words.ts'
import { cut } from '../modules/identity/store.ts'
import { activeRunningJobs, agentSpendToday, utcDay } from '../specs/agent-jobs/limits.ts'
import { recoverySpendToday } from '../specs/recovery/work-store.ts'
import { agentLimitBounds, readOwnAgentLimits, standardAgentLimits, type OwnAgentLimits, type StoredAgentLimits } from './limits.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const cents = (usd: number): number => Math.round(usd * 100) / 100
/** What was spent keeps what is below a cent: "$0.0042 of $25 today", as the answer itself says it, and not $0.00. */
const spent = (usd: number): number => Math.round(usd * 10_000) / 10_000

async function answerOf(tx: OrgTx, deps: Pick<AppDeps, 'config' | 'now'>, stored: StoredAgentLimits): Promise<{ agentLimits: AgentLimits }> {
  const now = deps.now()
  const recovery = await recoverySpendToday(tx, now)
  return {
    agentLimits: {
      own: stored.own,
      defaults: standardAgentLimits(deps.config),
      ...agentLimitBounds(deps.config),
      today: {
        specsDayUsd: spent(await agentSpendToday(tx, tx.orgId, now)),
        recoveryDayUsd: spent(recovery.spentUsd + recovery.reservedUsd),
        runsDayUsd: spent(await runSpendToday(tx, now)),
        runsAtOnce: await activeRuns(tx),
        jobsAtOnce: await activeRunningJobs(tx),
        runsHeld: (await heldCount(tx)) + (await heldThreadCount(tx)),
        resetsAt: utcDay(now).end.toISOString(),
      },
      withoutPrice: [...new Set((await offerOf(tx)).models.filter((m) => m.hasNoPrice).map((m) => m.model))].sort().slice(0, 20),
      version: stored.version,
      updatedAt: stored.updatedAt?.toISOString() ?? null,
    },
  }
}

function refuseOutOfBounds(own: { [name in AgentLimitName]?: number | null }, config: AppDeps['config']): void {
  const { min, max } = agentLimitBounds(config)
  const details = AGENT_LIMIT_NAMES.flatMap((name) => {
    const value = own[name]
    if (value == null || (value >= min[name] && value <= max[name])) return []
    return [{ path: `body.own.${name}`, message: value > max[name] ? `must be at most ${max[name]}` : `must be at least ${min[name]}` }]
  })
  if (details.length > 0) throw new ApiError('validation_failed', undefined, { details })
}

/** The row as it is while the transaction goes on: of two people who save at once, the second one is told. */
async function lock(tx: OrgTx): Promise<void> {
  await tx.named('agent_limits.lock')`select pg_advisory_xact_lock(hashtext(${`agent-limits:${tx.orgId}`}))`
}

/** What is stored of one number: whole cents; what the body does not name stays as it is. */
function roundedOf(name: AgentLimitName, asked: number | null | undefined, now: number | null): number | null {
  if (asked === undefined) return now
  return asked !== null && isAgentLimitInUsd(name) ? cents(asked) : asked
}

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export function agentLimitsHandlers(deps: AppDeps): {
  'ai.agentLimits.get': HandlerDef<Routes['ai.agentLimits.get']>
  'ai.agentLimits.put': HandlerDef<Routes['ai.agentLimits.put']>
} {
  return {
    'ai.agentLimits.get': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        return answerOf(tx, deps, await readOwnAgentLimits(tx))
      },
    },
    'ai.agentLimits.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'the handler writes agent_limits.updated with the numbers that changed, in the transaction of the change' },
      async handle(ctx, { body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const { userId } = ctx.principal
        refuseOutOfBounds(body.own, deps.config)
        await lock(tx)
        const current = await readOwnAgentLimits(tx)
        if (current.version !== body.expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: current.version } })
        const own = Object.fromEntries(AGENT_LIMIT_NAMES.map((name) => [name, roundedOf(name, body.own[name], current.own[name])])) as OwnAgentLimits
        const changed = AGENT_LIMIT_NAMES.filter((name) => own[name] !== current.own[name])
        if (changed.length === 0) return answerOf(tx, deps, current)

        const at = new Date(deps.now())
        await tx.named('agent_limits.put')`
          insert into org_agent_limits (org_id, specs_day_usd, recovery_day_usd, request_usd, runs_day_usd, run_usd, runs_at_once, jobs_at_once, answers_per_person, version, updated_by, updated_at)
          values (${tx.orgId}, ${own.specsDayUsd}, ${own.recoveryDayUsd}, ${own.requestUsd}, ${own.runsDayUsd}, ${own.runUsd}, ${own.runsAtOnce}, ${own.jobsAtOnce}, ${own.answersPerPerson}, 1, ${userId}, ${at})
          on conflict (org_id) do update set specs_day_usd = excluded.specs_day_usd, recovery_day_usd = excluded.recovery_day_usd, request_usd = excluded.request_usd, runs_day_usd = excluded.runs_day_usd,
            run_usd = excluded.run_usd, runs_at_once = excluded.runs_at_once, jobs_at_once = excluded.jobs_at_once, answers_per_person = excluded.answers_per_person,
            version = org_agent_limits.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
        const standard = standardAgentLimits(deps.config)
        await deps.auditSink.record(
          {
            action: 'agent_limits.updated',
            orgId: tx.orgId,
            actor: { type: 'user', id: userId },
            target: { type: 'organization', id: tx.orgId },
            outcome: 'success',
            details: { changes: changed.map((name) => ({ limit: name, from: current.own[name] ?? standard[name], to: own[name] ?? standard[name] })) },
            ip: ctx.clientIp,
            userAgent: cut(ctx.headers.get('user-agent'), 512),
            requestId: ctx.requestId,
          },
          tx,
        )
        const stored = await readOwnAgentLimits(tx)
        await roomFreed(tx, `limits:${tx.orgId}:${stored.version}`)
        return answerOf(tx, deps, stored)
      },
    },
  }
}
