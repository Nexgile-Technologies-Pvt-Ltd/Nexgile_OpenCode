/** What the code index on the platform works with (WIS-1): from platform-api's dependencies once per process, or made up by a test. */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { KeyServices } from '../../modules/keys/index.ts'
import type { RunnerCallDeps } from '../../modules/runners/call-runner.ts'
import {
  codeIndexMachines, codeIndexPlace, enlargeCodeIndexMachine, hasRoom, leaveCodeIndexMachine, restCodeIndexMachine, retireCodeIndexMachine, CODE_INDEX_MACHINE_ACTOR, type CodeIndexPlace,
} from '../../modules/runners/code-index-machine.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'
import type { Logger } from '../../observability/logger.ts'
import { createHostedCodeMetrics, type HostedCodeMetrics } from './metrics.ts'

export const HOSTED_CODE_FLAG = 'cloud.platform_code_index'
export const HOSTED_CODE_ACTOR = { type: 'system' as const, id: 'code-index' }

/** The machines that read the repositories. */
export interface HostedMachines {
  place(tx: OrgTx, repositoryId: string): Promise<CodeIndexPlace>
  hasRoom(tx: OrgTx, workspaceId: string): Promise<boolean>
  /** Those of them that a rule of the organisation keeps out of our cloud (MCH-10). */
  keptOut(tx: OrgTx, repositoryIds: readonly string[]): Promise<ReadonlySet<string>>
  /** Starts one that sleeps, without waiting for it. */
  wake(orgId: string, workspaceId: string): Promise<void>
  /** A repository is not indexed any more. Answers the machines to kick. */
  leave(tx: OrgTx, repositoryId: string): Promise<string[]>
  rest(tx: OrgTx, workspaceId: string): Promise<boolean>
  /** Gives it more memory; it starts again for that. False: there is no larger one. */
  enlarge(tx: OrgTx, workspaceId: string): Promise<boolean>
  /** Deletes all of the organisation; answers the ones to kick. */
  retireAll(tx: OrgTx): Promise<string[]>
  kick(orgId: string, workspaceId: string): Promise<void>
}

export interface HostedCodeEnv {
  db: Db
  now: () => number
  logger: Logger
  audit: AuditSink
  metrics: HostedCodeMetrics
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload' | 'dropServerUpload' | 'delete' | 'read'>
  keys: Pick<KeyServices, 'encryptForOrg' | 'decryptForOrg'>
  flagOn(orgId: string): boolean
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  /** The most repositories of the organisation's plan; null: no limit. */
  limit(tx: OrgTx): Promise<number | null>
  /** Null: this installation runs no machines. */
  machines: HostedMachines | null
  /** How long a look waits for what it has just asked of a machine, in real time (build.ts). */
  momentMs?: number
}

type EnvDeps = Pick<AppDeps, 'db' | 'now' | 'logger' | 'auditSink' | 'metrics' | 'objects' | 'keys' | 'flags' | 'runnerCalls' | 'runners'> & { quotas: Pick<QuotaService, 'planOf'> }

export function hostedCodeEnvOf(deps: EnvDeps): HostedCodeEnv {
  const { runners } = deps
  const { provider } = runners
  const machine = provider && {
    config: runners.config, quota: runners.quota, auditSink: deps.auditSink, now: deps.now, line: runners.line, machines: runners.machines, capacityRejected: deps.metrics.capacityRejected,
    requestStop: (...args: Parameters<typeof runners.requestStop>) => runners.requestStop(...args), provider: provider.name,
  }
  return {
    db: deps.db,
    now: deps.now,
    logger: deps.logger,
    audit: deps.auditSink,
    metrics: createHostedCodeMetrics(deps.metrics.registry),
    objects: deps.objects,
    keys: deps.keys,
    flagOn: (orgId) => deps.flags.isEnabled(HOSTED_CODE_FLAG, { orgId }),
    runnerCalls: deps.runnerCalls,
    limit: async (tx) => (await deps.quotas.planOf(tx, { lock: false })).limits['code_index.repositories.max'],
    machines: machine
      ? {
          place: (tx, repositoryId) => codeIndexPlace(machine, tx, repositoryId),
          hasRoom: (tx, workspaceId) => hasRoom(machine, tx, workspaceId),
          keptOut: async (tx, repositoryIds) => (await runners.machines?.keptOutOfCloud(tx, repositoryIds)) ?? new Set(),
          wake: async (orgId, workspaceId) => void (await runners.wake(orgId, workspaceId, 'platform_call', { actor: CODE_INDEX_MACHINE_ACTOR })),
          leave: (tx, repositoryId) => leaveCodeIndexMachine(machine, tx, repositoryId),
          rest: (tx, workspaceId) => restCodeIndexMachine(machine, tx, workspaceId),
          enlarge: (tx, workspaceId) => enlargeCodeIndexMachine(machine, tx, workspaceId),
          retireAll: async (tx) => {
            const gone: string[] = []
            for (const { id } of await codeIndexMachines(tx)) if (await retireCodeIndexMachine(machine, tx, id, 'code_index_off')) gone.push(id)
            return gone
          },
          kick: (orgId, workspaceId) => runners.kick(orgId, workspaceId),
        }
      : null,
  }
}
