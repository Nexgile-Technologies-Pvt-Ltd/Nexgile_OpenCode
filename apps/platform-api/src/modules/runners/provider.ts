/**
 * The `RunnerProvider` interface (PLT-07 step 3): everything the control plane asks of whatever runs runners. Hosting
 * is not decided (D2), so the reconciler only talks to this interface; `providers/fake.ts` keeps runners in memory
 * (tests), `providers/docker.ts` runs them on the local Docker daemon (development, M2), and a production provider
 * (Kubernetes, a managed sandbox) implements the same methods and passes `provider-contract.ts`.
 *
 * Every method is idempotent: `stop` on a stopped runner, `delete` on a deleted one and `deleteVolume` on a missing
 * volume succeed. Every start is a new runner instance (a new id, bootstrap token and possibly image), which is why
 * `wake` takes a full spec. A provider never logs the bootstrap token and puts only ids in names and labels: no
 * value a person typed (workspace or repository names) is ever passed to the provider's tooling.
 */
import { RESOURCE_CLASS_SIZES, type GraphicsCardKind, type ResourceClassName } from '@nexgile/platform-client'
import type { VolumeCopies } from './volume-copies.ts'

export type ResourceClass = ResourceClassName

export interface ResourceLimits {
  cpus: number
  memoryMiB: number
  diskGiB: number
  pids: number
}

/** Proposed sizes; OPS-08 measures them. The web app shows them where a person chooses one. */
export const RESOURCE_CLASSES: Readonly<Record<ResourceClass, Readonly<ResourceLimits>>> = Object.freeze({
  small: Object.freeze({ ...RESOURCE_CLASS_SIZES.small, pids: 1024 }),
  medium: Object.freeze({ ...RESOURCE_CLASS_SIZES.medium, pids: 2048 }),
  large: Object.freeze({ ...RESOURCE_CLASS_SIZES.large, pids: 4096 }),
  gpu: Object.freeze({ ...RESOURCE_CLASS_SIZES.gpu, pids: 4096 }),
})
/** The largest disk of a size, with or without those that have a graphics card. */
export const largestDiskGiB = (withCard: boolean): number => Math.max(...Object.entries(RESOURCE_CLASSES).filter(([size]) => withCard || size !== 'gpu').map(([, r]) => r.diskGiB))

/** One volume per workspace, mounted at /data (RUN-04's layout below it: /data/config, /data/home, /data/workspace). */
export interface RunnerVolumeSpec {
  name: 'data'
  sizeGiB: number
  mountPath: '/data'
  /** MCH-1: the volume of a thread's machine is made from this copy (`volume-copies.ts`), never empty. */
  from?: { copyRef: string }
}

/** How a runner is confined, from the provider's `runnerSecurity` (`runnerSpec` in env.ts). */
export type RunnerSecuritySpec =
  /** Only the tmpfs mounts and limits of the provider: providers that start no container (the fake one), and tests. */
  | { profile: 'none' }
  /**
   * RUN-09's `dockerRunArgs()` output; no limits or volume (the provider adds them). The Docker provider's runners get
   * it (providers/docker-security.ts): without it bubblewrap cannot start, and since RUN-16 such a runner never becomes
   * ready.
   */
  | { profile: 'runner'; dockerArgs: readonly string[] }

export interface RunnerSpec {
  orgId: string
  workspaceId: string
  runnerInstanceId: string
  /** RUN-02's image; pinned by digest outside development. */
  image: string
  resourceClass: ResourceClass
  volume: RunnerVolumeSpec
  /** Non-secret settings only (env.ts); secrets come through PLT-15. */
  env: Record<string, string>
  /** PLT-15's single-use bootstrap token (`nrb_…`, credentials.ts); delivered as a file and never logged. */
  bootstrapToken: string
  security: RunnerSecuritySpec
  /** `nexgile.org`, `nexgile.workspace`, `nexgile.instance`, `nexgile.managed=1`: ids only. */
  labels: Record<string, string>
}

export type RunnerPhase = 'absent' | 'created' | 'starting' | 'running' | 'stopping' | 'stopped' | 'failed'

/** Where platform-api reaches a runner (never a person's browser). */
export interface RunnerEndpoint {
  rpcUrl: string
  healthUrl: string
}

/** RUNNER_DIAL_PROXY for the way to `url`. An address of this computer, such as the bridge to a customer's machine, is reached without it. */
export const proxyTo = (url: string, proxy: string | null | undefined): { proxy?: string } => (proxy && new URL(url).hostname !== '127.0.0.1' ? { proxy } : {})

export interface RunnerStatus {
  phase: RunnerPhase
  startedAt?: string
  exitCode?: number
  message?: string
  endpoint?: RunnerEndpoint
}

export interface ManagedRunner {
  providerRef: string
  workspaceId: string
  runnerInstanceId: string
}

export interface RunnerProvider {
  readonly name: string
  /** platform-api's internal listener as a runner reaches it (the runner's NEXGILE_PLATFORM_URL). */
  readonly runnerPlatformUrl: string
  /** A URL of this host as a runner reaches it (the Docker provider rewrites loopback hosts); others return it unchanged. */
  reachableFromRunner(url: string): string
  /**
   * Whether its runners register with the control channel (PLT-15's `register`), so the readiness check
   * `registered` waits for it. True when not set; `FakeRunnerProvider` says false unless a test registers for it.
   */
  readonly registers?: boolean
  /**
   * The security every runner spec of this provider gets (`runnerSpec`); `{ profile: 'none' }` when not set. The
   * Docker provider sets RUN-09's profile; the hosted provider applies its own whatever the spec says.
   */
  readonly runnerSecurity?: RunnerSecuritySpec
  /** False: its runners send no traces and metrics to us, because they stand in a customer's network (MCH-9). */
  readonly sendsTelemetry?: boolean
  /** Its runners stand beside each other on one machine, with one user id: Linux counts the processes of all of them together, so each sandbox gets a limit of its own. */
  readonly sharesMachine?: boolean
  ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }>
  create(spec: RunnerSpec): Promise<{ providerRef: string }>
  start(providerRef: string): Promise<void>
  /** Start a stopped workspace as the new instance of `spec` (new id, token, image) on the same volume. */
  wake(providerRef: string, spec: RunnerSpec): Promise<{ providerRef: string }>
  stop(providerRef: string, opts: { graceSeconds: number }): Promise<void>
  /** The runner only; the volume stays. */
  delete(providerRef: string): Promise<void>
  deleteVolume(volumeRef: string): Promise<void>
  /**
   * Optional: the ref `ensureVolume` gives the workspace's volume, without asking the host (OPS-07's deletion job finds
   * a volume, and its snapshots, after PLT-07 cleared `workspaces.volume_ref`).
   */
  volumeRefOf?(workspaceId: string): string
  status(providerRef: string): Promise<RunnerStatus>
  /** Every runner this provider manages (label `nexgile.managed=1`), with the ids of its labels. */
  listManaged(): Promise<ManagedRunner[]>
  /**
   * Optional: the workspaces that have resources of their own besides their runner (RUN-09's egress gateway and its
   * network on the Docker provider), so the orphan clean-up can remove those of a workspace with no active runner.
   */
  listWorkspaceResources?(): Promise<string[]>
  /** Optional, with `listWorkspaceResources`: remove those resources of one workspace (idempotent; never its volume). */
  deleteWorkspaceResources?(workspaceId: string): Promise<void>
  /** Called once by the reconciler when the instance becomes running (the Docker provider deletes the bootstrap file). */
  onRunning?(providerRef: string): Promise<void>
  /** Optional: copies of a workspace's volume for its threads (MCH-1). Without it no thread gets a machine of its own. */
  readonly copies?: VolumeCopies
  /** MCH-10: the graphics card that a runner of the size `gpu` gets here. Without it there is no such size. */
  readonly card?: GraphicsCardKind | null
}

/**
 * What runs the runners cannot be asked now, and that is no fault of it: a machine of a customer has no connection (MCH-9). Whether the work was done is not
 * known. The reconciler waits, without counting an error.
 */
export class RunnersAwayError extends Error {
  readonly code = 'machine_away'
  constructor(message = 'the machine is away') {
    super(message)
    this.name = 'RunnersAwayError'
  }
}

/** The labels of a runner: ids only. */
export function runnerLabels(spec: Pick<RunnerSpec, 'orgId' | 'workspaceId' | 'runnerInstanceId'>): Record<string, string> {
  return { 'nexgile.org': spec.orgId, 'nexgile.workspace': spec.workspaceId, 'nexgile.instance': spec.runnerInstanceId, 'nexgile.managed': '1' }
}

/** The volume of a resource class. */
export function volumeSpec(resourceClass: ResourceClass): RunnerVolumeSpec {
  return { name: 'data', sizeGiB: RESOURCE_CLASSES[resourceClass].diskGiB, mountPath: '/data' }
}
