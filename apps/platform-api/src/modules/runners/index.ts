/**
 * Workspaces and runners (PLT-07): what other modules use, built once per process from the configuration
 * (`deps.runners`). docs/cloud/workspaces-and-runners.md has the states, who may connect, limits and providers.
 *
 * For later issues:
 * - `ensureRunning(orgId, workspaceId, reason)` (PLT-08's gateway, PLT-15): the endpoint of a running runner,
 *   starting a stopped workspace first; rejects with `WorkspaceUnavailableError` (`workspace_unavailable`);
 * - `RunnerProvider`, `RunnerSpec`, `RunnerSecuritySpec` (provider.ts), `provider-contract.ts`, `FakeRunnerProvider`,
 *   `DockerRunnerProvider` and its `registerDockerEgress` seam (RUN-09, providers/docker.ts);
 * - `registerRunnerEgressHosts` and `registerWorkspaceEgressHosts` (env.ts; SAG-09, PLT-06);
 * - `registerRunnerReadinessCheck` (readiness.ts; PLT-15 adds `registered`);
 * - `createAgentWorkspace` and `transferAgentWorkspace` (agent-workspace.ts, SAG-01), on these services;
 * - the `workspace` resource grant resolver, `workspaceRoleFor` (the `role` claim) and the `workspace_access`
 *   notification (access.ts; PLT-08); `registerRunnerHooks` (hooks.ts: organisation deleted, member removed,
 *   repositories removed);
 * - the tables of migration 0011 (PLT-11 meters `runner_instances`).
 *
 * Without a provider (`RUNNER_PROVIDER` unset in staging or production) the workspace routes that need one answer 503
 * `unavailable` with `details.reason: 'runner_provider_not_configured'`; the rest of the service runs.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig, RunnersConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { KeyServices } from '../keys/index.ts'
import { ownerIsMember } from './access.ts'
import { createAgentWorkspace, transferAgentWorkspace, type AgentWorkspaceDeps, type AgentWorkspaceInput } from './agent-workspace.ts'
import { quotaExceeded, runnerProviderNotConfigured, WorkspaceUnavailableError } from './errors.ts'
import type { RunnerEndpoint, RunnerProvider } from './provider.ts'
import { DockerRunnerProvider } from './providers/docker.ts'
import { FakeRunnerProvider } from './providers/fake.ts'
import { defaultReadinessChecks, type ReadinessChecks } from './readiness.ts'
import { RECONCILE_JOB, Reconciler, type RunnerMetrics } from './reconciler.ts'
import { countRunning, getWorkspace, lockOrgLimits, lockWorkspace, setDesiredState, type WorkspaceRow } from './store.ts'

export type StartReason = 'connect' | 'api_start' | 'scheduled' | 'github_event' | 'platform_call'
export type StopReason = 'api_stop' | 'idle' | 'quota' | 'repository_removed' | 'owner_left' | 'owner_changed'

export interface RunnerServicesOptions {
  config: PlatformConfig
  db: Db
  logger: Logger
  metrics: RunnerMetrics
  auditSink: AuditSink
  keys: Pick<KeyServices, 'createWorkspaceKey'>
  now?: () => number
  /** The provider (tests); by default the one RUNNER_PROVIDER names, or none. */
  provider?: RunnerProvider | null
  readiness?: ReadinessChecks
  /**
   * Also reconcile in this process when the API asks for it (the worker role runs here, or a test drives the fake
   * provider). The on-demand job is queued either way.
   */
  inProcess?: boolean
  /** Workspaces one reconciler pass handles at once. */
  concurrency?: number
}

export interface RunnerServices {
  config: RunnersConfig
  provider: RunnerProvider | null
  reconciler: Reconciler | null
  readiness: ReadinessChecks
  queue: JobQueue
  /** The provider and reconciler, or 503 `runner_provider_not_configured`. */
  require(): { provider: RunnerProvider; reconciler: Reconciler }
  /** Queue the on-demand reconcile of one workspace (and run it here with `inProcess`). Call after the change commits. */
  kick(orgId: string, workspaceId: string): Promise<void>
  /**
   * Ask a workspace to run (`desired_state = running`) in the caller's transaction: checks the concurrent-runner limit
   * under the organisation's lock. A `failed` workspace is woken only by `api_start`, which resets its restart count.
   * Returns false when nothing changed (it already should run).
   */
  requestRunning(tx: OrgTx, ws: WorkspaceRow, reason: StartReason): Promise<boolean>
  /** Ask a workspace to stop; false when it already should not run. */
  requestStop(tx: OrgTx, ws: WorkspaceRow, reason: StopReason): Promise<boolean>
  ensureRunning(orgId: string, workspaceId: string, reason: StartReason): Promise<{ endpoint: RunnerEndpoint; runnerInstanceId: string }>
  /** The project agent workspace of a spec project (SAG-01; agent-workspace.ts). */
  createAgentWorkspace(input: AgentWorkspaceInput): Promise<WorkspaceRow>
  /** Give a project agent workspace the spec project's new owner, stopping its runner first (SAG-01). */
  transferAgentWorkspace(orgId: string, workspaceId: string, newOwnerUserId: string): Promise<WorkspaceRow>
  /** Resolves when the reconciles `kick` started in this process are done (tests). */
  idle(): Promise<void>
}

/** How often `ensureRunning` reads the workspace while it waits. */
export const ENSURE_RUNNING_POLL_MS = 500

export function providerFor(config: PlatformConfig, logger?: Logger): RunnerProvider | null {
  switch (config.runners.provider) {
    case 'fake':
      return new FakeRunnerProvider({ runnerPlatformUrl: `http://${config.internalHost}:${config.internalPort}` })
    case 'docker': {
      const d = config.runners.docker
      // On Docker Engine for Linux, host.docker.internal is the bridge gateway, not 127.0.0.1 (PLT-07 step 4).
      if (process.platform === 'linux' && /^(127\.|localhost$|::1$)/.test(config.internalHost) && /\/\/host\.docker\.internal[:/]/.test(`${d.platformUrl}/`)) {
        logger?.warn('Runner containers cannot reach the internal listener on 127.0.0.1 on Linux: set PLATFORM_INTERNAL_HOST to the bridge gateway (RUNNER_DOCKER_PLATFORM_URL in docs/cloud/platform-api.md)', {
          event: 'runner_docker_internal_host_loopback',
          internal_host: config.internalHost,
          runner_platform_url: d.platformUrl,
        })
      }
      return new DockerRunnerProvider({ env: config.env, network: d.network, platformUrl: d.platformUrl, bootstrapDir: d.bootstrapDir, devGhCaFile: d.devGhCaFile, ...(logger ? { logger } : {}) })
    }
    case null:
      return null
  }
}

export function createRunnerServices(options: RunnerServicesOptions): RunnerServices {
  const { config, db, logger } = options
  const now = options.now ?? Date.now
  const provider = options.provider !== undefined ? options.provider : providerFor(config, logger)
  const readiness = options.readiness ?? defaultReadinessChecks
  const queue = createJobQueue(db)
  const reconciler = provider
    ? new Reconciler({ db, provider, config, logger, metrics: options.metrics, auditSink: options.auditSink, keys: options.keys, readiness, queue, now, ...(options.concurrency ? { concurrency: options.concurrency } : {}) })
    : null
  const background = new Set<Promise<unknown>>()

  const services: RunnerServices = {
    config: config.runners,
    provider,
    reconciler,
    readiness,
    queue,
    require() {
      if (!provider || !reconciler) throw runnerProviderNotConfigured()
      return { provider, reconciler }
    },
    async kick(orgId, workspaceId) {
      if (!reconciler) return
      await queue.enqueue({ kind: RECONCILE_JOB, orgId, payload: { workspace_id: workspaceId }, dedupeKey: `${RECONCILE_JOB}:${workspaceId}:${Math.floor(Date.now() / 100)}` })
      if (options.inProcess) {
        const run = reconciler
          .reconcileUntilSettled(orgId, workspaceId)
          .catch((err: unknown) => logger.error('Reconciling a workspace failed', { event: 'runner_reconcile_failed', org_id: orgId, workspace_id: workspaceId, error_message: err instanceof Error ? err.message.slice(0, 500) : 'error' }))
          .finally(() => background.delete(run))
        background.add(run)
      }
    },
    async requestRunning(tx, ws, reason) {
      if (ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted') throw new WorkspaceUnavailableError('deleted')
      if (ws.state === 'failed' && reason !== 'api_start') throw new WorkspaceUnavailableError('failed')
      if (ws.desiredState === 'running' && ws.state !== 'failed') return false
      // Its runner would use the AI connections of someone who left: an admin transfers it first (access.ts).
      if (!(await ownerIsMember(tx, ws))) throw new WorkspaceUnavailableError('owner_left')
      await lockOrgLimits(tx)
      if ((await countRunning(tx, ws.id)) >= config.runners.maxRunning) throw quotaExceeded('running', config.runners.maxRunning)
      await setDesiredState(tx, ws.id, 'running', reason, { resetRestarts: ws.state === 'failed' })
      return true
    },
    async requestStop(tx, ws, reason) {
      if (ws.desiredState !== 'running') return false
      await setDesiredState(tx, ws.id, 'stopped', reason)
      return true
    },
    async ensureRunning(orgId, workspaceId, reason) {
      if (!provider || !reconciler) throw new WorkspaceUnavailableError('no_provider')
      const deadline = Date.now() + config.runners.startTimeoutSeconds * 1000
      await db.withOrg(
        orgId,
        async (tx) => {
          await lockWorkspace(tx, workspaceId)
          const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
          if (!ws || ws.state === 'deleted') throw new WorkspaceUnavailableError('not_found')
          try {
            return await services.requestRunning(tx, ws, reason)
          } catch (err) {
            if (err instanceof ApiError && err.code === 'quota_exceeded') throw new WorkspaceUnavailableError('quota', err.message)
            throw err
          }
        },
        { name: 'runners.ensure_running' },
      )
      // Kicked even when it already should run: a workspace that waits for the next pass gets its step now.
      await services.kick(orgId, workspaceId)
      for (;;) {
        const ws = await db.withOrg(orgId, (tx) => getWorkspace(tx, workspaceId), { name: 'runners.ensure_running_poll' })
        if (!ws || ws.state === 'deleted' || ws.state === 'deleting') throw new WorkspaceUnavailableError('deleted')
        if (ws.state === 'failed') throw new WorkspaceUnavailableError('failed')
        if (ws.state === 'running' && ws.providerRef) {
          const status = await provider.status(ws.providerRef).catch(() => null)
          const instance = await db.withOrg(orgId, (tx) => tx.named('runners.ensure_running_instance')<{ id: string }>`select id from runner_instances where workspace_id = ${workspaceId} and stopped_at is null`, {
            name: 'runners.ensure_running_instance',
          })
          if (status?.phase === 'running' && status.endpoint && instance[0]) return { endpoint: status.endpoint, runnerInstanceId: instance[0].id }
        }
        if (Date.now() >= deadline) throw new WorkspaceUnavailableError('timeout')
        await Bun.sleep(Math.min(ENSURE_RUNNING_POLL_MS, Math.max(1, deadline - Date.now())))
      }
    },
    createAgentWorkspace(input) {
      return createAgentWorkspace(agentDeps, input)
    },
    transferAgentWorkspace(orgId, workspaceId, newOwnerUserId) {
      return transferAgentWorkspace(agentDeps, orgId, workspaceId, newOwnerUserId)
    },
    async idle() {
      while (background.size > 0) await Promise.allSettled([...background])
    },
  }
  const agentDeps: AgentWorkspaceDeps = {
    db,
    config: config.runners,
    provider,
    auditSink: options.auditSink,
    now,
    requestStop: (tx, ws, reason) => services.requestStop(tx, ws, reason),
    kick: (orgId, workspaceId) => services.kick(orgId, workspaceId),
  }
  return services
}

export { WORKSPACE_ACCESS_CHANNEL, workspaceGrantResolver, workspaceRoleFor } from './access.ts'
export { AGENT_WORKSPACE_ACTOR, type AgentWorkspaceInput } from './agent-workspace.ts'
export { ownerLeftConflict, quotaExceeded, runnerProviderNotConfigured, workspaceDeletedConflict, WorkspaceUnavailableError } from './errors.ts'
export { RESOURCE_CLASSES, type RunnerEndpoint, type RunnerProvider, type RunnerSecuritySpec, type RunnerSpec, type RunnerStatus } from './provider.ts'
export { FakeRunnerProvider } from './providers/fake.ts'
export { registerRunnerReadinessCheck, type RunnerReadinessCheck } from './readiness.ts'
