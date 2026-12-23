/** Passing on what somebody looks after, before and after they leave (SGN-9): what main.ts starts, and the context of a change. */
import type { OrgTx } from '@nexgile/db'
import { automationsEnvOf } from '../automations/routes.ts'
import type { AppDeps } from '../http/deps.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { registerOnMemberRemoved } from '../modules/orgs/hooks.ts'
import { notifyAccess, setOwner } from '../modules/runners/access.ts'
import type { Logger } from '../observability/logger.ts'
import { approvalsEnv } from '../specs/approvals.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import { HANDOVER_LEFT_JOB, recordDeparture, tellLeft, type HandoverContext } from './service.ts'

type HandoverDeps = Pick<AppDeps, 'auditSink' | 'notifier' | 'now' | 'flags'>

export function handoverContext(deps: AppDeps, log: Logger, meta?: SpecsChangeActor['meta']): HandoverContext {
  const request = { requestId: meta?.requestId ?? null, ip: meta?.ip ?? null, userAgent: meta?.userAgent ?? null }
  return {
    audit: deps.auditSink,
    notifier: deps.notifier,
    log,
    now: deps.now,
    env: {
      now: deps.now,
      specs: { audit: deps.auditSink, limits: deps.config.specs, now: deps.now },
      approvals: approvalsEnv(deps),
      automations: { ...automationsEnvOf(deps, request.requestId === null ? undefined : { ...request, requestId: request.requestId }), log },
      async transferWorkspace(tx: OrgTx, w) {
        await setOwner(tx, w.id, w.to, w.by, new Date(deps.now()))
        await deps.auditSink.record(
          {
            action: 'workspace.transferred',
            orgId: tx.orgId,
            actor: { type: 'user', id: w.by },
            target: { type: 'workspace', id: w.id },
            outcome: 'success',
            details: { from_user_id: w.from, to_user_id: w.to },
            ...request,
          },
          tx,
        )
        await notifyAccess(tx, w.id, w.to, 'owner')
      },
    },
  }
}

/** main.ts: what somebody looked after is written down as they leave. Returns a function that removes the hook (tests). */
export function startHandover(deps: HandoverDeps, logger: Logger): () => void {
  return registerOnMemberRemoved(
    'handover.left',
    async (tx, event) => {
      if (!deps.flags.isEnabled('specs.handover', { orgId: tx.orgId })) return
      const count = await recordDeparture(tx, event)
      if (count > 0) logger.info('Somebody left things nobody looks after', { event: 'handover.left', org_id: tx.orgId, user_id: event.userId, count })
    },
    { first: true },
  )
}

export function registerHandoverJobs(registry: JobRegistry, envOf: () => HandoverDeps): void {
  if (registry.has(HANDOVER_LEFT_JOB)) return
  registry.register(HANDOVER_LEFT_JOB, {
    samplePayload: { at: '2026-12-23T09:00:00.000Z' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { flags, notifier } = envOf()
      const orgId = ctx.orgId
      if (!orgId || !flags.isEnabled('specs.handover', { orgId })) return
      const told = await ctx.db.withOrg(orgId, (tx) => tellLeft(tx, notifier, new Date(String(payload.at))), { name: 'handover.left' })
      ctx.log.info('Owners were told of what somebody left', { event: 'handover.left_told', org_id: orgId, notifications: told })
    },
  })
}
