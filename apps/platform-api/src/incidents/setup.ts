/** The incidents' environment from platform-api's dependencies (AUT-6). */
import { handoffConfigOf } from '../agent-limits/limits.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { chatProgramsOn } from '../cowork/chat/env.ts'
import { budgetBounds } from '../handoff/service.ts'
import { createWorkspace } from '../modules/runners/create.ts'
import { openOf } from '../security/findings/access.ts'
import { incidentsOn, INCIDENT_TIMES } from './env.ts'
import type { SetUpEnv } from './service.ts'

export function incidentsEnvOf(deps: AppDeps): SetUpEnv {
  return {
    db: deps.db, audit: deps.auditSink, now: deps.now, logger: deps.logger, publicUrl: deps.config.publicUrl, times: INCIDENT_TIMES,
    enabled: (orgId) => incidentsOn(deps, orgId),
    chatOn: (orgId) => chatProgramsOn(deps, orgId),
    encrypt: (tx, context, value) => deps.keys.encryptForOrg(tx, context, value),
    decrypt: (tx, context, value) => deps.keys.decryptForOrg(tx, context, value),
    mostUsd: async (tx) => budgetBounds(await handoffConfigOf(tx, deps.config.handoff)).maxBudgetUsd,
    fetch: deps.incidentWebhooks,
    openFor: (orgId, userId, ids) => openOf(deps, { orgId, userId }, ids),
    async createWorkspace(tx, { actor }, name, repositoryIds, timeZone) {
      if (!deps.flags.isEnabled('cloud.workspace.create', { orgId: tx.orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'cloud.workspace.create' } })
      const { id } = await createWorkspace(
        deps, tx, { userId: actor.userId, audit: { type: 'user', id: actor.userId }, isServiceToken: false, requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null },
        { personal: false, name, repositoryIds, resourceClass: 'small', idleStopMinutes: 30, timeZone },
      )
      return id
    },
    kick: (orgId, workspaceId) => deps.runners.kick(orgId, workspaceId),
  }
}
