/**
 * Workspaces and runners (PLT-07): what other modules use, built once per process from the configuration
 * (`deps.runners`). docs/cloud/workspaces-and-runners.md has the states, who may connect, limits and providers.
 *
 * For later issues:
 * - `ensureRunning(orgId, workspaceId, reason)` (PLT-08's gateway, PLT-15): the endpoint of a running runner,
 *   starting a stopped workspace first; rejects with `WorkspaceUnavailableError` (`workspace_unavailable`); `wake`
 *   asks the same without waiting (PLT-15's GitHub wakes) and `runningEndpoint` only looks (`callRunner` without a
 *   wake); a start either asks for is audited `workspace.started` with its reason;
 * - `RunnerProvider`, `RunnerSpec`, `RunnerSecuritySpec` (provider.ts), `provider-contract.ts`, `FakeRunnerProvider`,
 *   `DockerRunnerProvider` and its `registerDockerEgress` seam (RUN-09, providers/docker.ts);
 * - `registerRunnerEgressHosts` and `registerWorkspaceEgressHosts` (env.ts; SAG-09, PLT-06);
 * - `registerRunnerReadinessCheck` (readiness.ts; PLT-15 adds `registered`);
 * - `registerWorkspaceActivitySource` (idle.ts; PLT-08 adds `openConnections`, PLT-15 `runnerBusy`) and
 *   `markWorkspaceActive` (store.ts), the inputs of the idle stop;
 * - the `runner_image` platform setting (image.ts; OPS-03 writes it with `scripts/settings.ts`);
 * - `createAgentWorkspace`, `createStudioWorkspace`, `transferAgentWorkspace` and `setAgentWorkspaceRepositories` (agent-workspace.ts, SAG-01), on
 *   these services;
 * - the `workspace` resource grant resolver, `placeFor` (the claims of the runner's token) and the `workspace_access`
 *   notification (access.ts; PLT-08); `registerRunnerHooks` (hooks.ts: organisation deleted, member removed,
 *   repositories removed);
 * - the tables of migration 0011 (PLT-11 meters `runner_instances`).
 *
 * Without a provider (`RUNNER_PROVIDER` unset in staging or production) the workspace routes that need one answer 503
 * `unavailable` with `details.reason: 'runner_provider_not_configured'`; the rest of the service runs.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { asPlatform, createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import type { GraphicsCardKind, WorkspaceFailureReason } from '@nexgile/platform-client'
import { mustNotBeHalted } from '../../authz/halted.ts'
import type { AuditActorType, AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig, RunnersConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { FlagService } from '../../flags/flags.ts'
import type { KeyServices } from '../keys/index.ts'
import { ownerIsThere } from './access.ts'
import { createAgentWorkspace, createStudioWorkspace, retireAccessWorkspaces, retireWorkspacesOfGoneProjects, setAgentWorkspaceRepositories, transferAgentWorkspace, type AgentWorkspaceDeps, type AgentWorkspaceInput, type AgentWorkspaceRepositoriesChange } from './agent-workspace.ts'
import { createReadingWorkspace, retireReadingWorkspaces, retireUnusedReadingWorkspaces } from './reading-workspace.ts'
import { checkCapacity, holdsRunner } from './capacity.ts'
import type { ChooseDisk } from './disk-start.ts'
import { noCardInCloud, runnerProviderNotConfigured, WorkspaceUnavailableError } from './errors.ts'
import type { MachineRunners } from './machines.ts'
import type { RunnerEndpoint, RunnerProvider } from './provider.ts'
import { DockerRunnerProvider } from './providers/docker.ts'
import { kvmArgs } from './providers/docker-kvm.ts'
import { loadDockerRunnerSecurity } from './providers/docker-security.ts'
import { workspaceGatewayAllowList } from './providers/docker-egress-wiring.ts'
import { FakeRunnerProvider } from './providers/fake.ts'
import { loadRunnerPodSecurity } from './providers/hosted-security.ts'
import { FLY_CALL_TIMEOUT_MS, FLY_RUNTIME_CLASS, FLY_VOLUME_KEY_ID, FlyMachinesRunnerHost, INIT_FILE } from './providers/fly-machines-host.ts'
import { HostedRunnerProvider } from './providers/hosted.ts'
import { KubernetesRunnerHost, loadEgressGatewayModule } from './providers/kubernetes-host.ts'
import { RunnerCaIssuer } from './providers/runner-ca.ts'
import type { WorkspaceActivitySource } from './idle.ts'
import { mayStartAfterFailure } from './lifecycle.ts'
import { busyError, createLine, type Line, type LineRequest } from './line/line.ts'
import { defaultReadinessChecks, readinessChecksThrough, type ReadinessChecks } from './readiness.ts'
import { RECONCILE_JOB, Reconciler, type RunnerMetrics } from './reconciler.ts'
import { askToStop, makingRoom, stopOldNetwork, stopRestingAgent } from './resting-agents.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { getWorkspace, lockOrgLimits, lockWorkspace, markWorkspaceActive, setDesiredState, type WorkspaceRow } from './store.ts'
import { settingsRunnerQuota, type RunnerQuota } from './quota.ts'
import { threadMachine } from './threads/store.ts'

/** MCH-10: the size with a graphics card in our own cloud. The plan of the organisation has to name it, too. */
export const GPU_SIZE_FLAG = 'cloud.gpu_size'

export type StartReason = 'connect' | 'api_start' | 'scheduled' | 'github_event' | 'gitlab_event' | 'azure_devops_event' | 'bitbucket_event' | 'platform_call' | 'own_key'
export type StopReason = 'api_stop' | 'idle' | 'quota' | 'repository_removed' | 'owner_left' | 'owner_changed' | 'suspended' | 'abuse' | 'thread_over' | 'own_key'
/** Who asked a workspace to run, for its `workspace.started` row. */
export type StartActor = { type: AuditActorType; id: string | null }
/** A running runner as `ensureRunning` answers it. */
export interface RunningRunner {
  endpoint: RunnerEndpoint
  runnerInstanceId: string
  /** When the instance passed its readiness checks (`runner_instances.ready_at`). */
  readyAt: Date | null
  /**
   * Whether the instance is still starting: it has sent no heartbeat, or the last one says that it clones repositories.
   * It takes connections once the first clone of each is there, which takes minutes for a very large one. Not set for a
   * provider whose runners do not register.
   */
  starting?: boolean
}
/** The actor of the `workspace.started` rows `ensureRunning` and `wake` write when the caller names none. */
export const ENSURE_RUNNING_ACTOR: StartActor = { type: 'system', id: 'runners.ensure_running' }

export interface RunnerServicesOptions {
  config: PlatformConfig
  db: Db
  logger: Logger
  /** The reconciler's, and the runner CA's expiry (kubernetes). */
  metrics: RunnerMetrics & Pick<HttpMetrics, 'runnerTlsCaExpiry' | 'lineWaiting' | 'lineOldestWait' | 'lineWaited'>
  auditSink: AuditSink
  keys: Pick<KeyServices, 'createWorkspaceKey'>
  now?: () => number
  /** The provider (tests); by default the one RUNNER_PROVIDER names, or none. */
  provider?: RunnerProvider | null
  /** MCH-9: the runners on machines that organisations connected themselves. */
  machines?: MachineRunners
  /** Called in the transaction that makes a workspace `failed` (PLT-12's `workspace.failed` notification). */
  onWorkspaceFailed?: (tx: OrgTx, ws: WorkspaceRow, reason: WorkspaceFailureReason, at: Date) => Promise<void>
  /** MCH-3: the build whose disk a new workspace begins with (disk-start.ts). */
  chooseDisk?: ChooseDisk
  readiness?: ReadinessChecks
  /**
   * Also reconcile in this process when the API asks for it (the worker role runs here, or a test drives the fake
   * provider). The on-demand job is queued either way.
   */
  inProcess?: boolean
  /** Workspaces one reconciler pass handles at once. */
  concurrency?: number
  /** Who is using a workspace (tests); by default what PLT-08 and PLT-15 registered (idle.ts). */
  activity?: WorkspaceActivitySource
  /** How often `ensureRunning` reads the workspace while it waits (default ENSURE_RUNNING_POLL_MS; tests). */
  ensurePollMs?: number
  /** OPS-16's kill switch `cloud.runner.wake`: while off for the organisation, a stopped workspace is not started. */
  flags?: Pick<FlagService, 'isEnabled'>
  /** The limits of create and start (PLT-11's plans); by default the deployment's settings. */
  quota?: RunnerQuota
}

export interface RunnerServices {
  config: RunnersConfig
  /** The limits of create and start (quota.ts). */
  quota: RunnerQuota
  /** What runs workspaces in our cloud. Whoever has a workspace asks `providerOf`. */
  provider: RunnerProvider | null
  /** MCH-9: the runners on machines of organisations. */
  machines: MachineRunners | null
  /** What runs this workspace: the provider of its machine (MCH-9), or the deployment's. Null: nothing does here. */
  providerOf(ws: Pick<WorkspaceRow, 'orgId' | 'ownMachineId'>): RunnerProvider | null
  /** Whether a start of the workspace goes through the line: TIM-4 is on, or it may have to wait for a machine of a pool (MCH-10). */
  asksInLine(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'ownMachineId' | 'ownMachinePoolId'>): Promise<boolean>
  /** Null without anything that runs workspaces. */
  reconciler: Reconciler | null
  readiness: ReadinessChecks
  queue: JobQueue
  /** The provider of our cloud and the reconciler, or 503 `runner_provider_not_configured`. */
  require(): { provider: RunnerProvider; reconciler: Reconciler }
  /** MCH-10: the graphics card of the size `gpu` in our cloud; null: this installation has none, or its switch `cloud.gpu_size` is off for the organisation. */
  cardOfCloud(orgId: string): GraphicsCardKind | null
  /** Whether anything runs workspaces for the organisation that nobody placed: our cloud, or its own machines where the installation has no cloud. */
  runsFor(orgId: string): boolean
  /** Queue the on-demand reconcile of one workspace (and run it here with `inProcess`). Call after the change commits. */
  kick(orgId: string, workspaceId: string): Promise<void>
  /**
   * Ask a workspace to run (`desired_state = running`) in the caller's transaction: checks the concurrent-runner limit
   * under the organisation's lock. A `failed` workspace is woken only by `api_start`, or, for a project agent's
   * workspace, by a `platform_call` a minute after it failed (`mayStartAfterFailure`); both reset its restart count.
   * Returns false when nothing changed (it already should run).
   */
  requestRunning(tx: OrgTx, ws: WorkspaceRow, reason: StartReason): Promise<boolean>
  /** Ask a workspace to stop; false when it already should not run. */
  requestStop(tx: OrgTx, ws: WorkspaceRow, reason: StopReason): Promise<boolean>
  /**
   * TIM-4: the line of the requests that wait for a workspace, behind `specs.full_depth` (line/line.ts). Work that can wait asks it first (`take`), and goes
   * on once it has its place; `ensureRunning`, `wake` and the workspace routes ask it too.
   */
  line: Line
  /**
   * The endpoint of a running runner, starting a stopped workspace first and waiting up to the start timeout. A start
   * it asks for writes `workspace.started` with the reason (actor: `opts.actor`, by default the system). While all workspaces are busy it rejects with
   * `quota` or `capacity` at once. `unlessStopped`: one that a person stopped stays as it is (`not_running`), also when they did so this moment.
   */
  ensureRunning(orgId: string, workspaceId: string, reason: StartReason, opts?: { actor?: StartActor; unlessStopped?: boolean }): Promise<RunningRunner>
  /**
   * Ask a workspace to run without waiting for it (PLT-15's wakes on GitHub events): the same request, limits and
   * `workspace.started` row as `ensureRunning`, then a reconcile. `woken` when it changed, `already` when it already
   * should run; rejects with `WorkspaceUnavailableError` as `ensureRunning` does. TIM-4: `waiting` when all are busy and the workspace stands in line: it
   * starts by itself.
   */
  wake(orgId: string, workspaceId: string, reason: StartReason, opts?: { actor?: StartActor }): Promise<'woken' | 'already' | 'waiting'>
  /** The endpoint of the workspace's runner when it runs now, without starting it (PLT-15's `callRunner` with `wake: false`); else null. */
  runningEndpoint(orgId: string, workspaceId: string): Promise<RunningRunner | null>
  /** The project agent workspace of a spec project (SAG-01; agent-workspace.ts). */
  createAgentWorkspace(input: AgentWorkspaceInput): Promise<WorkspaceRow>
  /** Give a project agent workspace the spec project's new owner, stopping its runner first (SAG-01). */
  transferAgentWorkspace(orgId: string, workspaceId: string, newOwnerUserId: string): Promise<WorkspaceRow>
  /** STU-3: the workspace in which Studio's assistant works for the organisation, made when there is none (agent-workspace.ts). */
  createStudioWorkspace(orgId: string): Promise<WorkspaceRow>
  /** PRQ-1: the workspace in which this repository's pull requests are read, made when there is none (reading-workspace.ts). */
  createReviewWorkspace(orgId: string, repositoryId: string): Promise<WorkspaceRow>
  /** PRQ-1: delete it: the repository's review was switched off, by a person or (null) with the repository. */
  retireReviewWorkspaces(orgId: string, repositoryId: string, by: { userId: string; requestId?: string | null } | null): Promise<number>
  /** PRQ-1: delete those of every organisation that no review used since then. */
  retireUnusedReviewWorkspaces(unusedSince: Date): Promise<number>
  /** SCN-2: the same three for the workspace in which this repository is searched. It reaches the model and the Git host, and nothing else (search-workspace.ts). */
  createSearchWorkspace(orgId: string, repositoryId: string): Promise<WorkspaceRow>
  retireSearchWorkspaces(orgId: string, repositoryId: string, by: { userId: string; requestId?: string | null } | null): Promise<number>
  retireUnusedSearchWorkspaces(unusedSince: Date): Promise<number>
  /** Make a project agent workspace's repositories its spec project's connected ones (SAG-01; agent-workspace.ts). */
  setAgentWorkspaceRepositories(orgId: string, workspaceId: string, repositoryIds: readonly string[], readingIds?: readonly string[]): Promise<AgentWorkspaceRepositoriesChange>
  /**
   * Before an agent opens an address: when its workspace runs with a list of allowed hosts from before the last change,
   * stops it as soon as it rests, so that the caller's next `ensureRunning` starts it with the list of now
   * (resting-agents.ts). Waits up to `waitMs` (default `AGENT_NETWORK_WAIT_MS`); `in_use` when others still work in it.
   */
  renewAgentNetwork(orgId: string, workspaceId: string, waitMs?: number): Promise<'current' | 'in_use'>
  /** BRN-4: delete the organisation's agent workspaces that hold only some people's repositories (agent-workspace.ts). */
  retireAccessWorkspaces(orgId: string, by: { userId: string; requestId?: string | null }): Promise<number>
  /** Delete the agent workspaces, of every organisation, whose spec project is gone for good or was archived before then (`specs.purge`; agent-workspace.ts). */
  retireWorkspacesOfGoneProjects(archivedBefore: Date): Promise<number>
  /** Resolves when the reconciles `kick` started in this process are done (tests). */
  idle(): Promise<void>
  /** Stops listening for `workspace_state` notifications (shutdown). */
  close(): Promise<void>
}

/**
 * What finds, makes, starts or changes a workspace in transactions of its own. That is work of the platform, whoever it is done
 * for: a guest of a project sees no workspace of the organisation (the policy `guest_limit`). Asked as the guest, each of their
 * questions to the project's agent made another workspace with a machine, which nobody found again.
 */
const PLATFORM_WORK = ['kick', 'ensureRunning', 'wake', 'runningEndpoint', 'createAgentWorkspace', 'transferAgentWorkspace', 'createStudioWorkspace', 'createReviewWorkspace', 'retireReviewWorkspaces', 'retireUnusedReviewWorkspaces', 'createSearchWorkspace', 'retireSearchWorkspaces', 'retireUnusedSearchWorkspaces', 'setAgentWorkspaceRepositories', 'renewAgentNetwork', 'retireAccessWorkspaces', 'retireWorkspacesOfGoneProjects'] as const satisfies readonly (keyof RunnerServices)[]

/**
 * How often `ensureRunning` reads the workspace while it waits. It also wakes early on the workspace's
 * `workspace_state` notification (PLT-02's `Db.listen`); the poll is what guarantees an answer.
 */
export const ENSURE_RUNNING_POLL_MS = 500

/** How long `renewAgentNetwork` waits for an agent's workspace to rest: its last use may be a moment ago, and its runner needs time to stop. */
export const AGENT_NETWORK_WAIT_MS = 120_000
const AGENT_NETWORK_POLL_MS = 3_000

export function providerFor(config: PlatformConfig, logger?: Logger, metrics?: Pick<HttpMetrics, 'runnerTlsCaExpiry'>): RunnerProvider | null {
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
      // RUN-09's profile for every runner: without it bubblewrap cannot start, and since RUN-16 the runner never becomes ready.
      const security = loadDockerRunnerSecurity(d.securityDir)
      return new DockerRunnerProvider({ env: config.env, network: d.network, platformUrl: d.platformUrl, bootstrapDir: d.bootstrapDir, devGhCaFile: d.devGhCaFile, devGitLabCaFile: d.devGitLabCaFile, security, copyImage: config.runners.image, ...(d.passesKvm && { kvm: kvmArgs }), ...(logger ? { logger } : {}) })
    }
    case 'kubernetes': {
      // OPS-11 M2: runner pods on the runner hosts' cluster; config.ts checked every setting and the CA files.
      const k = config.runners.kubernetes
      if (!k) throw new Error('RUNNER_PROVIDER=kubernetes without its settings (config.ts refuses this)')
      const host = new KubernetesRunnerHost({
        api: k.apiUrl ? { url: k.apiUrl, tokenFile: k.apiTokenFile as string, caFile: k.apiCaFile as string } : { inCluster: true },
        namespace: k.namespace,
        region: k.region,
        storageClass: k.storageClass,
        snapshotClass: k.snapshotClass,
        service: k.service,
        clusterDomain: k.clusterDomain,
        volumeAccessMode: k.volumeAccessMode,
        userNamespaces: k.userNamespaces,
        nodeProfiles: k.nodeProfiles,
        guestUserNamespaces: k.guestUserNamespaces,
        hostPool: k.hostPool,
        graphics: k.graphics,
        reclaim: k.reclaim,
        // a node drain or an eviction gives the runner the same time to flush as a stop
        terminationGraceSeconds: Math.max(1, config.runners.stopGraceSeconds),
        // RUN-09's gateway pod per sandbox: docker-egress.ts from the folder the runner profile comes from, and the
        // gateway allow-list the Docker provider's gateways get
        egress: { module: loadEgressGatewayModule(config.runners.docker.securityDir), allowList: (list) => workspaceGatewayAllowList(config.env, list) },
        // config.ts refuses the class names runc and crun there; the binding also reads the class's handler
        sandboxedRuntimeOnly: config.env === 'staging' || config.env === 'production',
      })
      const tls = new RunnerCaIssuer({ certFile: k.caCertFile, keyFile: k.caKeyFile })
      // The RunnerCaExpiring alerts read it (tickets 45 and 14 days ahead); 0 while the files do not load, which they also report.
      metrics?.runnerTlsCaExpiry.collect(() => Math.floor((tls.expiresAt?.getTime() ?? 0) / 1000))
      return new HostedRunnerProvider({
        host,
        env: config.env,
        runnerPlatformUrl: k.platformUrl,
        imageRepository: k.imageRepository,
        encryptionKeyId: k.volumeKeyId,
        runtimeClass: config.runners.runtimeClass as string,
        security: loadRunnerPodSecurity(config.runners.docker.securityDir),
        tls,
        runnerDomain: k.runnerDomain,
        ...(config.installation.network.authorities && { authorities: config.installation.network.authorities }),
        ...(logger ? { logger } : {}),
      })
    }
    case 'fly-machines': {
      // ADR 0015: runners as Fly Machines where there is no cluster; config.ts checked every setting and the CA files.
      const f = config.runners.fly
      if (!f) throw new Error('RUNNER_PROVIDER=fly-machines without its settings (config.ts refuses this)')
      const host = new FlyMachinesRunnerHost({
        apiUrl: f.apiUrl,
        runnersApp: f.runnersApp,
        tokenFile: f.tokenFile,
        egressApp: f.egressApp,
        egressTokenFile: f.egressTokenFile,
        egressImageRepository: f.egressImageRepository,
        region: f.region,
        scope: f.scope,
        ...(f.withoutCopies && { withoutCopies: true }),
        ...(f.platformAddresses ? { addresses: { [new URL(f.platformUrl).hostname]: f.platformAddresses } } : {}),
        encryptionKeyId: FLY_VOLUME_KEY_ID,
        // the Machines' root init, from the folder the runner profile and docker-egress.ts come from
        init: readFileSync(join(config.runners.docker.securityDir, INIT_FILE), 'utf8'),
        egress: { module: loadEgressGatewayModule(config.runners.docker.securityDir), allowList: (list) => workspaceGatewayAllowList(config.env, list) },
      })
      const tls = new RunnerCaIssuer({ certFile: f.caCertFile, keyFile: f.caKeyFile })
      metrics?.runnerTlsCaExpiry.collect(() => Math.floor((tls.expiresAt?.getTime() ?? 0) / 1000))
      return new HostedRunnerProvider({
        host,
        env: config.env,
        runnerPlatformUrl: f.platformUrl,
        imageRepository: f.imageRepository,
        encryptionKeyId: FLY_VOLUME_KEY_ID,
        runtimeClass: FLY_RUNTIME_CLASS,
        security: loadRunnerPodSecurity(config.runners.docker.securityDir),
        tls,
        runnerDomain: host.runnerDomain,
        // A Machine is made with its image: Fly.io pulls the runner image (about 1 GB) inside the create call.
        callTimeoutMs: FLY_CALL_TIMEOUT_MS,
        ...(logger ? { logger } : {}),
      })
    }
    case null:
      return null
  }
}

export function createRunnerServices(options: RunnerServicesOptions): RunnerServices {
  const { config, db, logger } = options
  const now = options.now ?? Date.now
  const queue = createJobQueue(db)
  const restingDeps = { now, auditSink: options.auditSink, queue, ...(options.activity ? { activity: options.activity } : {}) }
  const limits = options.quota ?? settingsRunnerQuota(config.runners)
  const quota = makingRoom(limits, (tx) => stopRestingAgent(tx, restingDeps))
  const provider = options.provider !== undefined ? options.provider : providerFor(config, logger, options.metrics)
  const readiness = options.readiness ?? (config.runners.dialProxy ? readinessChecksThrough(config.runners.dialProxy) : defaultReadinessChecks)
  const machines = options.machines ?? null
  const providerOf: RunnerServices['providerOf'] = (ws) => (ws.ownMachineId ? (machines?.providerFor({ orgId: ws.orgId, machineId: ws.ownMachineId }) ?? null) : provider)
  const reconciler = provider || machines
    ? new Reconciler({
        db,
        provider,
        ...(machines ? { machines } : {}),
        config,
        logger,
        metrics: options.metrics,
        auditSink: options.auditSink,
        keys: options.keys,
        readiness,
        queue,
        now,
        requestRunning: (tx, ws, reason) => services.requestRunning(tx, ws, reason),
        line: () => line,
        ...(options.concurrency ? { concurrency: options.concurrency } : {}),
        ...(options.activity ? { activity: options.activity } : {}),
        ...(options.onWorkspaceFailed ? { onFailed: options.onWorkspaceFailed } : {}),
        ...(options.chooseDisk ? { chooseDisk: options.chooseDisk } : {}),
      })
    : null
  const background = new Set<Promise<unknown>>()
  const pollMs = options.ensurePollMs ?? ENSURE_RUNNING_POLL_MS

  // ensureRunning's early wake: one listener per process, started by the first ensureRunning.
  const stateWaiters = new Map<string, Set<() => void>>()
  let listening: Promise<{ unlisten(): Promise<void> } | null> | null = null
  const listenForStates = () => {
    listening ??= db
      .listen('workspace_state', (payload) => {
        let id: unknown
        try {
          id = (JSON.parse(payload) as { workspace_id?: unknown }).workspace_id
        } catch {
          return
        }
        if (typeof id === 'string') for (const wake of [...(stateWaiters.get(id) ?? [])]) wake()
      })
      .catch((err: unknown) => {
        logger.warn('ensureRunning cannot listen for workspace_state; it polls only', { event: 'runner_state_listen_failed', error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
        return null
      })
  }
  /** Resolves after `ms`, or earlier on a `workspace_state` notification of the workspace. */
  const waitForState = (workspaceId: string, ms: number) =>
    new Promise<void>((resolve) => {
      const waiters = stateWaiters.get(workspaceId) ?? new Set<() => void>()
      stateWaiters.set(workspaceId, waiters)
      const done = () => {
        clearTimeout(timer)
        waiters.delete(done)
        if (waiters.size === 0 && stateWaiters.get(workspaceId) === waiters) stateWaiters.delete(workspaceId)
        resolve()
      }
      const timer = setTimeout(done, ms)
      waiters.add(done)
    })

  /** Where nothing runs workspaces of our cloud, those on machines of organisations still do. */
  const isOnMachine = async (orgId: string, workspaceId: string): Promise<boolean> => {
    if (!machines) return false
    if (machines.isOnlyPlace(orgId)) return true
    const rows = await db.withOrg(orgId, (tx) => tx.named('runners.on_machine')`select 1 from workspaces where org_id = ${orgId} and id = ${workspaceId} and (own_machine_id is not null or own_machine_pool_id is not null)`, { name: 'runners.on_machine' })
    return rows.length > 0
  }

  const cardOfCloud = (orgId: string): GraphicsCardKind | null => (options.flags?.isEnabled(GPU_SIZE_FLAG, { orgId }) ? (provider?.card ?? null) : null)

  /** TIM-4: whether a start of the workspace asks in line. MCH-10: one that may have to wait for a machine of a pool always does. */
  const asksInLine = async (tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'ownMachineId' | 'ownMachinePoolId'>): Promise<boolean> => line.isOn(tx.orgId) || (machines ? machines.mayWait(tx, ws) : false)
  const startsInLine = async (orgId: string, workspaceId: string): Promise<boolean> => {
    if (line.isOn(orgId) || !machines) return line.isOn(orgId)
    return db.withOrg(
      orgId,
      async (tx) => {
        const ws = await getWorkspace(tx, workspaceId)
        return ws !== null && asksInLine(tx, ws)
      },
      { name: 'runners.starts_in_line' },
    )
  }

  /** The refusal of a start as `ensureRunning` and `wake` reject with it. */
  const unavailable = (err: unknown): unknown => {
    if (!(err instanceof ApiError)) return err
    if (err.code === 'quota_exceeded') return new WorkspaceUnavailableError('quota', err.message, { cause: err })
    if (err.code === 'capacity_full') return new WorkspaceUnavailableError('capacity', err.message, { cause: err })
    if (err.code === 'feature_disabled') return new WorkspaceUnavailableError('feature_disabled', err.message, { cause: err })
    if (err.code === 'workspace_suspended' || err.code === 'org_suspended' || err.code === 'own_key_refused') return new WorkspaceUnavailableError('suspended', err.message, { cause: err })
    if (err.code === 'conflict') return new WorkspaceUnavailableError((err.details as { reason?: unknown } | undefined)?.reason === 'machine_away' ? 'machine_away' : 'machine', err.message, { cause: err })
    return err
  }

  /** A person stopped it, and it rests until a person starts it again or something begins that they asked for. */
  const leaveStopped = (ws: WorkspaceRow | null): void => {
    if (ws?.desiredState === 'stopped' && ws.desiredReason === 'api_stop') throw new WorkspaceUnavailableError('not_running')
  }

  /** `requestRunning` under the workspace's lock, with its `workspace.started` row: whether it changed, and whether it ran already. */
  const askToRun = (orgId: string, workspaceId: string, reason: StartReason, actor: StartActor, unlessStopped = false): Promise<{ changed: boolean; runs: boolean }> =>
    db.withOrg(
      orgId,
      async (tx) => {
        await lockWorkspace(tx, workspaceId)
        const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
        if (!ws || ws.state === 'deleted') throw new WorkspaceUnavailableError('not_found')
        if (unlessStopped) leaveStopped(ws)
        let changed: boolean
        try {
          changed = await services.requestRunning(tx, ws, reason)
        } catch (err) {
          throw unavailable(err)
        }
        if (changed) {
          await options.auditSink.record(
            { action: 'workspace.started', orgId, actor, target: { type: 'workspace', id: workspaceId }, outcome: 'success', details: { reason, from_state: ws.state } },
            tx,
          )
        } else await markWorkspaceActive(tx, [workspaceId], new Date(now())) // somebody uses it: no other takes its place (resting-agents.ts)
        return { changed, runs: !changed && ws.state === 'running' }
      },
      { name: 'runners.ensure_running' },
    )

  /** The runner of a workspace row that is running with an endpoint and an active instance; else null. */
  const runningRunner = async (orgId: string, ws: WorkspaceRow): Promise<RunningRunner | null> => {
    const runs = providerOf(ws)
    if (!runs || ws.state !== 'running' || !ws.providerRef) return null
    const status = await runs.status(ws.providerRef).catch(() => null)
    if (status?.phase !== 'running' || !status.endpoint) return null
    const instance = await db.withOrg(
      orgId,
      (tx) => tx.named('runners.ensure_running_instance')<{ id: string; ready_at: Date | string | null; starting: boolean }>`
        select i.id, i.ready_at, h.runner_instance_id is null or 'clone' = any (h.busy_reasons) as starting
        from runner_instances i left join runner_heartbeats h on h.runner_instance_id = i.id and h.org_id = i.org_id
        where i.workspace_id = ${ws.id} and i.stopped_at is null`,
      { name: 'runners.ensure_running_instance' },
    )
    const row = instance[0]
    return row ? { endpoint: status.endpoint, runnerInstanceId: row.id, readyAt: row.ready_at === null ? null : new Date(row.ready_at), ...((runs.registers ?? true) ? { starting: row.starting } : {}) } : null
  }

  /**
   * Why a workspace may not start at all, whatever is free (`requestRunning`, and the line). True: it starts on a machine of its organisation, and needs no
   * place in our environment. `canWait`: a pool of machines that is full is no reason, because it asks for its place in line.
   */
  const mayStart = async (tx: OrgTx, ws: WorkspaceRow, reason: StartReason, canWait = false): Promise<boolean> => {
    if (ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted') throw new WorkspaceUnavailableError('deleted')
    // OPS-13: nothing of what an operator suspended starts (403; the gateway closes 4102 `workspace_suspended`).
    if (ws.suspendedAt) throw new ApiError('workspace_suspended')
    if (ws.threadOf) {
      const parent = await getWorkspace(tx, ws.threadOf)
      if (!parent || parent.desiredState === 'deleted' || parent.state === 'deleted') throw new WorkspaceUnavailableError('deleted')
      if (parent.suspendedAt) throw new ApiError('workspace_suspended')
      // Its thread is over: only a person who goes on with the thread starts it again, no event and no page that is still open.
      if (reason !== 'api_start' && (await threadMachine(tx, ws.id))?.overAt) throw new WorkspaceUnavailableError('deleted')
    }
    if (ws.state === 'failed' && !mayStartAfterFailure(ws, reason, now())) throw new WorkspaceUnavailableError('failed')
    if (ws.desiredState === 'running' && ws.state !== 'failed') {
      // MCH-9: it runs on, but nobody reaches it, and whoever waits for it would wait for nothing
      if (ws.ownMachineId) await machines?.mustBeThere(tx, ws.ownMachineId)
      return ws.ownMachineId !== null
    }
    // OPS-16: while `cloud.runner.wake` is off for the organisation nothing is started; running runners continue.
    if (options.flags && !options.flags.isEnabled('cloud.runner.wake', { orgId: tx.orgId })) {
      throw new ApiError('feature_disabled', 'Starting workspaces is turned off for now.', { details: { flag: 'cloud.runner.wake' } })
    }
    // Its runner would use the AI connections of someone who left: an admin transfers it first (access.ts).
    if (!(await ownerIsThere(tx, ws))) throw new WorkspaceUnavailableError('owner_left')
    await lockOrgLimits(tx)
    // Read under the organisation's limit lock, which a suspension takes first (admin/suspension.ts): a wake either
    // sees the suspension, or commits before it and is stopped by it.
    await mustNotBeHalted(tx)
    // MCH-9: its machine is there, and has room for one more. MCH-10: no rule of a pool keeps it out of our cloud.
    if (!machines && (ws.ownMachineId || ws.ownMachinePoolId)) throw runnerProviderNotConfigured()
    const isElsewhere = machines ? await machines.mayRun(tx, ws, { canWait }) : false
    if (!isElsewhere && ws.resourceClass === 'gpu' && !cardOfCloud(tx.orgId)) throw noCardInCloud()
    return isElsewhere
  }

  const setRunning = async (tx: OrgTx, ws: WorkspaceRow, reason: StartReason) => {
    await machines?.place(tx, ws)
    await setDesiredState(tx, ws.id, 'running', reason, {
      resetRestarts: ws.state === 'failed',
      provider: provider?.name ?? (config.runners.sharedFly ? 'hosted:fly-machines' : undefined),
    })
  }

  const line = createLine({
    db,
    queue,
    now,
    quota: limits,
    maxRunningRunners: config.runners.maxRunningRunners,
    auditSink: options.auditSink,
    logger,
    metrics: options.metrics,
    ...(options.activity ? { activity: options.activity } : {}),
    isOn: (orgId) => (options.flags ? fullDepthOn(options.flags, orgId) : false),
    ...(machines ? { machines } : {}),
    async mayStart(tx, ws, reason, canWait) {
      const isElsewhere = await mayStart(tx, ws, reason, canWait)
      if (ws.desiredState !== 'running' || ws.state === 'failed') await limits.beforeLine(tx, ws, isElsewhere)
    },
    setRunning,
    askToStop: (tx, workspaceId) => askToStop(tx, restingDeps, workspaceId, 'room'),
    kick: (orgId, workspaceId) => services.kick(orgId, workspaceId),
  })
  const inLine = async (orgId: string, workspaceId: string, request: LineRequest | { reason: StartReason; actor: StartActor }) => {
    try {
      return await line.take(orgId, workspaceId, request)
    } catch (err) {
      throw unavailable(err)
    }
  }

  const services: RunnerServices = {
    config: config.runners,
    quota,
    asksInLine,
    line: { ...line, take: (orgId, workspaceId, request) => asPlatform(() => inLine(orgId, workspaceId, request)) },
    provider,
    machines,
    providerOf,
    reconciler,
    readiness,
    queue,
    require() {
      if (!provider || !reconciler) throw runnerProviderNotConfigured()
      return { provider, reconciler }
    },
    cardOfCloud,
    runsFor: (orgId) => provider !== null || machines?.isOnlyPlace(orgId) === true,
    async kick(orgId, workspaceId) {
      if (!provider && !config.runners.sharedFly && !(await isOnMachine(orgId, workspaceId))) return
      // Many calls at once make one job. A job that has begun may have read the workspace before this change (started and stopped
      // within a moment): then it is a new one, else the change waits for the pass over every workspace.
      const dedupeKey = `${RECONCILE_JOB}:${workspaceId}:${Math.floor(Date.now() / 100)}`
      await db.withOrg(
        orgId,
        async (tx) => {
          const [same] = await tx.named('runners.kick')<{ status: string }>`select status from jobs where dedupe_key = ${dedupeKey}`
          await queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: workspaceId }, ...(same && same.status !== 'queued' ? {} : { dedupeKey }) }, tx)
        },
        { name: 'runners.kick' },
      )
      if (reconciler && options.inProcess) {
        const run = reconciler
          .reconcileUntilSettled(orgId, workspaceId)
          .catch((err: unknown) => logger.error('Reconciling a workspace failed', { event: 'runner_reconcile_failed', org_id: orgId, workspace_id: workspaceId, error_message: err instanceof Error ? err.message.slice(0, 500) : 'error' }))
          .finally(() => background.delete(run))
        background.add(run)
      }
    },
    async requestRunning(tx, ws, reason) {
      const isElsewhere = await mayStart(tx, ws, reason)
      if (ws.desiredState === 'running' && ws.state !== 'failed') return false
      await quota.beforeRun(tx, ws, isElsewhere)
      // OPS-13: the environment's cap, under its counter row's lock until this transaction commits. A workspace that
      // still holds a runner (stopping) is already counted.
      if (!isElsewhere && !holdsRunner(ws.desiredState, ws.state)) await checkCapacity(tx, config.runners.maxRunningRunners, options.metrics.capacityRejected)
      await setRunning(tx, ws, reason)
      return true
    },
    async requestStop(tx, ws, reason) {
      if (ws.desiredState !== 'running') return false
      await setDesiredState(tx, ws.id, 'stopped', reason)
      return true
    },
    async ensureRunning(orgId, workspaceId, reason, opts = {}) {
      if (!provider && !(await isOnMachine(orgId, workspaceId))) throw new WorkspaceUnavailableError('no_provider')
      listenForStates()
      const deadline = Date.now() + config.runners.startTimeoutSeconds * 1000
      const actor = opts.actor ?? ENSURE_RUNNING_ACTOR
      if (await startsInLine(orgId, workspaceId)) {
        if (opts.unlessStopped) leaveStopped(await db.withOrg(orgId, (tx) => getWorkspace(tx, workspaceId), { name: 'runners.ensure_running_poll' }))
        const answer = await inLine(orgId, workspaceId, { reason, actor })
        // Whoever comes here waits for a runner now. Work that can wait has asked for its place before.
        if (answer.state === 'waiting') throw busyError(answer, config.runners.maxRunningRunners)
      } else await askToRun(orgId, workspaceId, reason, actor, opts.unlessStopped)
      for (let isKicked = false; ;) {
        const ws = await db.withOrg(orgId, (tx) => getWorkspace(tx, workspaceId), { name: 'runners.ensure_running_poll' })
        if (!ws || ws.state === 'deleted' || ws.state === 'deleting') throw new WorkspaceUnavailableError('deleted')
        // One that failed before and was asked to run just now still says `failed` until the reconciler's first step.
        if (ws.state === 'failed' && ws.desiredState !== 'running') throw new WorkspaceUnavailableError('failed')
        const running = await runningRunner(orgId, ws)
        if (running) return running
        // Kicked even when it already should run: a workspace that waits for the next pass gets its step now. One that runs needs none, and
        // is asked for with every message of every thread (LST-4).
        if (!isKicked) {
          isKicked = true
          await services.kick(orgId, workspaceId)
          continue
        }
        if (Date.now() >= deadline) throw new WorkspaceUnavailableError('timeout')
        await waitForState(workspaceId, Math.min(pollMs, Math.max(1, deadline - Date.now())))
      }
    },
    async wake(orgId, workspaceId, reason, opts = {}) {
      if (!provider && !(await isOnMachine(orgId, workspaceId))) throw new WorkspaceUnavailableError('no_provider')
      const actor = opts.actor ?? ENSURE_RUNNING_ACTOR
      if (await startsInLine(orgId, workspaceId)) {
        const answer = await inLine(orgId, workspaceId, { reason, actor })
        return answer.state === 'waiting' ? 'waiting' : answer.isNew ? 'woken' : 'already'
      }
      const { changed, runs } = await askToRun(orgId, workspaceId, reason, actor)
      if (!runs) await services.kick(orgId, workspaceId)
      return changed ? 'woken' : 'already'
    },
    async runningEndpoint(orgId, workspaceId) {
      if (!provider && !machines) return null
      const ws = await db.withOrg(orgId, (tx) => getWorkspace(tx, workspaceId), { name: 'runners.ensure_running_poll' })
      return ws ? runningRunner(orgId, ws) : null
    },
    createAgentWorkspace(input) {
      return createAgentWorkspace(agentDeps, input)
    },
    transferAgentWorkspace(orgId, workspaceId, newOwnerUserId) {
      return transferAgentWorkspace(agentDeps, orgId, workspaceId, newOwnerUserId)
    },
    createStudioWorkspace(orgId) {
      return createStudioWorkspace(agentDeps, orgId)
    },
    createReviewWorkspace: (orgId, repositoryId) => createReadingWorkspace(agentDeps, 'review_agent', orgId, repositoryId),
    retireReviewWorkspaces: (orgId, repositoryId, by) => retireReadingWorkspaces(agentDeps, 'review_agent', orgId, repositoryId, by),
    retireUnusedReviewWorkspaces: (unusedSince) => retireUnusedReadingWorkspaces(agentDeps, 'review_agent', unusedSince),
    createSearchWorkspace: (orgId, repositoryId) => createReadingWorkspace(agentDeps, 'search_agent', orgId, repositoryId),
    retireSearchWorkspaces: (orgId, repositoryId, by) => retireReadingWorkspaces(agentDeps, 'search_agent', orgId, repositoryId, by),
    retireUnusedSearchWorkspaces: (unusedSince) => retireUnusedReadingWorkspaces(agentDeps, 'search_agent', unusedSince),
    setAgentWorkspaceRepositories(orgId, workspaceId, repositoryIds, readingIds) {
      return setAgentWorkspaceRepositories(agentDeps, orgId, workspaceId, repositoryIds, readingIds)
    },
    async renewAgentNetwork(orgId, workspaceId, waitMs = AGENT_NETWORK_WAIT_MS) {
      if (!provider && !(await isOnMachine(orgId, workspaceId))) return 'current'
      listenForStates()
      const deadline = Date.now() + waitMs
      for (;;) {
        const found = await db.withOrg(orgId, (tx) => stopOldNetwork(tx, restingDeps, workspaceId), { name: 'runners.renew_agent_network' })
        if (found === 'current') return found
        if (found === 'stopping') await services.kick(orgId, workspaceId)
        if (Date.now() >= deadline) return 'in_use'
        await waitForState(workspaceId, Math.min(options.ensurePollMs ?? AGENT_NETWORK_POLL_MS, Math.max(1, deadline - Date.now())))
      }
    },
    retireAccessWorkspaces(orgId, by) {
      return retireAccessWorkspaces(agentDeps, orgId, by)
    },
    retireWorkspacesOfGoneProjects(archivedBefore) {
      return retireWorkspacesOfGoneProjects(agentDeps, archivedBefore)
    },
    async idle() {
      while (background.size > 0) await Promise.allSettled([...background])
    },
    async close() {
      const sub = listening ? await listening : null
      listening = null
      await sub?.unlisten().catch(() => undefined)
      for (const waiters of [...stateWaiters.values()]) for (const wake of [...waiters]) wake()
    },
  }
  const agentDeps: AgentWorkspaceDeps = {
    quota,
    db,
    config: config.runners,
    provider,
    auditSink: options.auditSink,
    now,
    requestStop: (tx, ws, reason) => services.requestStop(tx, ws, reason),
    line,
    machines,
    kick: (orgId, workspaceId) => services.kick(orgId, workspaceId),
    capacityRejected: options.metrics.capacityRejected,
  }
  for (const name of PLATFORM_WORK) {
    const run = services[name] as (...args: unknown[]) => unknown
    Object.assign(services, { [name]: (...args: unknown[]) => asPlatform(() => run.apply(services, args)) })
  }
  return services
}

export { WORKSPACE_ACCESS_CHANNEL, placeFor, workspaceGrantResolver } from './access.ts'
export { AGENT_WORKSPACE_ACTOR, type AgentWorkspaceInput } from './agent-workspace.ts'
export { ownerLeftConflict, quotaExceeded, runnerProviderNotConfigured, workspaceDeletedConflict, WorkspaceUnavailableError } from './errors.ts'
export { markWorkspaceActive } from './store.ts'
export { RESOURCE_CLASSES, type RunnerEndpoint, type RunnerProvider, type RunnerSecuritySpec, type RunnerSpec, type RunnerStatus } from './provider.ts'
export { type LineAnswer, type LineRequest } from './line/line.ts'
export { leaveLine } from './line/store.ts'
export { idleVerdict, registerWorkspaceActivitySource, workspaceActivitySource, type WorkspaceActivitySource } from './idle.ts'
export { imageChoice, RUNNER_IMAGE_SETTING, RunnerImageSetting } from './image.ts'
export { FakeRunnerProvider } from './providers/fake.ts'
export { registerRunnerReadinessCheck, type RunnerReadinessCheck } from './readiness.ts'
