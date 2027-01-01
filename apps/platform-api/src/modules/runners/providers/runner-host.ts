/**
 * `RunnerHost` (OPS-11 step 2): what the production adapter (`hosted.ts`) needs from whatever runs the runners, in
 * terms every D2 option offers (ADR 0002): volumes with snapshots, a store of small secret files, and sandboxes (one
 * isolated container or microVM each) that mount one volume and one secret. D2 is open, so the adapter is written and
 * tested against this interface with `mock-host.ts`; OPS-11 M2 adds the binding for the chosen service (for example a
 * Kubernetes API client with a sandboxed RuntimeClass, or a managed microVM service's API).
 *
 * Rules for a binding:
 * - Every call takes an `AbortSignal` (the adapter's deadline) and stops waiting when it fires.
 * - Errors are `RunnerHostError` with one of the codes below; `not_found` and `conflict` must be reported as such,
 *   because the adapter builds idempotency on them.
 * - Names and labels are the adapter's (ids only); a binding never derives them from anything else.
 * - Secret files are stored encrypted by the host, mounted read-only, and never logged by the binding.
 */
import type { GraphicsCardKind } from '@nexgile/platform-client/schemas/own-machines'
import type { RunnerPodSecurity } from './hosted-security.ts'

export type RunnerHostErrorCode = 'not_found' | 'conflict' | 'quota' | 'invalid' | 'unauthorized' | 'unavailable' | 'timeout'

export class RunnerHostError extends Error {
  constructor(
    readonly code: RunnerHostErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RunnerHostError'
  }
}

export interface HostCall {
  signal: AbortSignal
}

export interface HostVolume {
  name: string
  sizeGiB: number
  encryptionKeyId: string
  labels: Record<string, string>
}

export interface HostSecretFiles {
  name: string
  /** File name → content; mounted read-only as files of one folder. */
  files: Record<string, string>
  labels: Record<string, string>
}

export interface HostSandboxRequest {
  name: string
  /** `<repository>@sha256:<digest>` only. */
  image: string
  /** The sandboxed runtime or microVM class (runner-hosts' runtime_class_name). */
  runtimeClass: string
  /** Requests equal limits; pids is a hard limit per sandbox. */
  resources: { cpus: number; memoryMiB: number; pids: number; ephemeralGiB: number }
  env: Record<string, string>
  labels: Record<string, string>
  /** The name the sandbox's RPC port answers to (its TLS certificate's name). */
  dnsName: string
  ports: { rpc: number; health: number }
  volume: { name: string; mountPath: '/data' }
  /**
   * The files of every named secret in one read-only folder (Kubernetes: a projected volume with optional sources).
   * A named secret deleted later leaves the sandbox running; its files go from the folder.
   */
  secrets: { names: string[]; mountPath: string }
  /** CTL-10: one file of one of these secrets stands in place of the image's list of authorities for certificates; only of a host that has `trusts`. */
  trusted?: { secret: string; file: string; mountPath: string }
  security: RunnerPodSecurity
  /** MCH-10: the sandbox gets a graphics card for itself; only of a host that has `card`. */
  hasCard?: true
}

/** PLT-07's runner phases other than `absent` (absent is a `getSandbox` of null). */
export type HostSandboxPhase = 'created' | 'starting' | 'running' | 'stopping' | 'stopped' | 'failed'

export interface HostSandbox {
  name: string
  phase: HostSandboxPhase
  labels: Record<string, string>
  startedAt?: string
  exitCode?: number
  /** A short reason from the host (OOMKilled, Evicted, ImagePullBackOff…); never logs or output of the runner. */
  reason?: string
  /** `host:port` of the health listener as platform-api reaches it, once the sandbox runs. */
  healthAddress?: string
}

export interface HostSnapshot {
  name: string
  volumeName: string
  region: string
  /** ISO 8601. */
  createdAt: string
  tags: Record<string, string>
}

/** A copy of a volume that volumes of threads are made from (MCH-1): a fork on Fly.io, a VolumeSnapshot on Kubernetes. */
export interface HostCopy {
  name: string
  /** ISO 8601. */
  createdAt: string
  /** The moment of the copy is over: what is written to the volume from now on is not in it. */
  isCut: boolean
  /** A volume can be made from it. */
  isReady: boolean
  /** Why the host gave up. */
  failed?: string
}

export interface RunnerHost {
  readonly name: string
  /** The region this host creates volumes and snapshots in. */
  readonly region: string
  /** The graphics card that a sandbox with `hasCard` gets; absent: this host has none. */
  readonly card?: GraphicsCardKind | null
  /** It can mount `HostSandboxRequest.trusted`. */
  readonly trusts?: true

  getVolume(name: string, c: HostCall): Promise<HostVolume | null>
  /** `conflict` when a volume of that name exists. */
  createVolume(volume: HostVolume, c: HostCall): Promise<HostVolume>
  /** `not_found` when there is none; returns once the host accepted the deletion (the adapter waits for it to go). */
  deleteVolume(name: string, c: HostCall): Promise<void>

  /** Creates or replaces. */
  putSecretFiles(secret: HostSecretFiles, c: HostCall): Promise<void>
  /** `not_found` when there is none. */
  deleteSecretFiles(name: string, c: HostCall): Promise<void>

  /** `conflict` when a sandbox of that name exists; `quota` when the host has no room; `invalid` for a refused request. */
  createSandbox(request: HostSandboxRequest, c: HostCall): Promise<HostSandbox>
  getSandbox(name: string, c: HostCall): Promise<HostSandbox | null>
  /** Starting a running sandbox succeeds; `not_found` when there is none. */
  startSandbox(name: string, c: HostCall): Promise<void>
  /**
   * `not_found` when there is none. May wait for the sandbox to stop (up to `graceSeconds` and a margin below the
   * adapter's call timeout, which the adapter adds to the grace for this call).
   */
  stopSandbox(name: string, graceSeconds: number, c: HostCall): Promise<void>
  /** `not_found` when there is none. */
  deleteSandbox(name: string, c: HostCall): Promise<void>
  /** Sandboxes whose labels include every pair of `labels`. */
  listSandboxes(labels: Record<string, string>, c: HostCall): Promise<HostSandbox[]>

  /** `not_found` when the volume does not exist. */
  createSnapshot(snapshot: { name: string; volumeName: string; tags: Record<string, string> }, c: HostCall): Promise<HostSnapshot>
  getSnapshot(name: string, c: HostCall): Promise<HostSnapshot | null>
  /** The snapshots of a volume in every region. */
  listSnapshots(volumeName: string, c: HostCall): Promise<HostSnapshot[]>
  /** `not_found` when there is none. */
  deleteSnapshot(name: string, c: HostCall): Promise<void>
  /** A new volume from a snapshot; `conflict` when the volume exists. */
  restoreSnapshot(restore: { snapshotName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume>
  copySnapshot(copy: { snapshotName: string; region: string; name: string }, c: HostCall): Promise<HostSnapshot>

  /** How long the workspace may have to stand still until a copy is cut. */
  readonly copyHoldMaxMs: number
  /** `not_found` when the volume does not exist, `conflict` when a copy of that name exists. */
  createCopy(copy: { name: string; volumeName: string }, c: HostCall): Promise<HostCopy>
  getCopy(name: string, c: HostCall): Promise<HostCopy | null>
  /** The copies that this platform made, and no other's on the same host. */
  listCopies(c: HostCall): Promise<HostCopy[]>
  /** `not_found` when there is none; `unavailable` while it cannot be deleted yet. */
  deleteCopy(name: string, c: HostCall): Promise<void>
  /** A new volume from a copy, at least as large as asked for and as the copy; `conflict` when the volume exists, `not_found` without the copy. */
  createVolumeFromCopy(from: { copyName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume>
  /** Hosts that make the volume first and enlarge it then: finishes what a crash left between the two. */
  growVolume?(name: string, sizeGiB: number, c: HostCall): Promise<void>
}
