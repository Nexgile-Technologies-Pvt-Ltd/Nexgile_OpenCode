/** What the environments work with (MCH-3): from platform-api's dependencies once per process, or made up by a test. */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { createBuildMachine, retireBuildMachine, type BuildMachine } from '../modules/runners/build-machine.ts'
import type { RunnerCallDeps } from '../modules/runners/call-runner.ts'
import type { VolumeCopies } from '../modules/runners/volume-copies.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Logger } from '../observability/logger.ts'
import { createEnvironmentMetrics, type EnvironmentMetrics } from './metrics.ts'

export const ENVIRONMENTS_FLAG = 'cloud.environments'
/** The service of `PLATFORM_SERVICES` whose channels a build uses, and the actor of what the platform does by itself. */
export const ENVIRONMENTS_SERVICE = 'environments'
export const ENVIRONMENTS_ACTOR = { type: 'system' as const, id: 'environments' }

export interface EnvironmentsEnv {
  db: Db
  now: () => number
  logger: Logger
  audit: AuditSink
  metrics: EnvironmentMetrics
  notifier: Notifier
  flagOn(orgId: string): boolean
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  /** Null: this installation runs no machines, or its machines have no copies. */
  machines: {
    copies: VolumeCopies
    create(tx: OrgTx, machine: BuildMachine): Promise<string | null>
    /** False: a rule of the organisation keeps one of these repositories out of our cloud (MCH-10), where every build lies. */
    mayLieInCloud(tx: OrgTx, repositoryIds: readonly string[]): Promise<boolean>
    retire(tx: OrgTx, workspaceId: string, at: Date): Promise<boolean>
    kick(orgId: string, workspaceId: string): Promise<void>
  } | null
}

export function environmentsEnvOf(deps: AppDeps): EnvironmentsEnv {
  const { runners } = deps
  const { provider } = runners
  const copies = provider?.copies
  const machine = { config: runners.config, quota: runners.quota, auditSink: deps.auditSink, now: deps.now, line: runners.line, machines: runners.machines, capacityRejected: deps.metrics.capacityRejected, provider: provider?.name ?? '' }
  return {
    db: deps.db,
    now: deps.now,
    logger: deps.logger,
    audit: deps.auditSink,
    metrics: createEnvironmentMetrics(deps.metrics.registry),
    notifier: deps.notifier,
    flagOn: (orgId) => deps.flags.isEnabled(ENVIRONMENTS_FLAG, { orgId }),
    runnerCalls: deps.runnerCalls,
    machines: copies
      ? {
          copies,
          create: (tx, wanted) => createBuildMachine(machine, tx, wanted),
          mayLieInCloud: async (tx, repositoryIds) => {
            try {
              await runners.machines?.mayRepositoriesLieInCloud(tx, repositoryIds)
              return true
            } catch (error) {
              if (error instanceof ApiError && error.status === 409) return false
              throw error
            }
          },
          retire: (tx, workspaceId, at) => retireBuildMachine(machine, tx, workspaceId, at),
          kick: (orgId, workspaceId) => runners.kick(orgId, workspaceId),
        }
      : null,
  }
}
