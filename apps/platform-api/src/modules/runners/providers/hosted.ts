/**
 * `HostedRunnerProvider` (OPS-11 step 2): PLT-07's `RunnerProvider` and OPS-11's `VolumeSnapshots` for staging and
 * production, on a `RunnerHost` (`runner-host.ts`). OPS-11 M1 tested this adapter with `mock-host.ts`; M2's binding is
 * `kubernetes-host.ts` (D2: Kubernetes with a sandboxed runtime class on EKS, GKE, AKS and OKE), which
 * `RUNNER_PROVIDER=kubernetes` selects (`index.ts` builds this adapter on it, with `runner-ca.ts` as `tls`).
 *
 * What it adds on top of the host:
 * - Names from ids only: sandbox `nexgile-runner-<runnerInstanceId>` (the provider ref), volume
 *   `nexgile-ws-<workspaceId>`, secrets `nexgile-boot-<runnerInstanceId>` (the bootstrap token) and
 *   `nexgile-tls-<runnerInstanceId>` (the RPC certificate), snapshot `nexgile-snap-<uuid>`.
 * - Images by digest only, and only from the configured repository (`<imageRepository>@sha256:<64 hex>`).
 * - Limits from PLT-07's `RESOURCE_CLASSES` (requests equal limits), never from the spec.
 * - RUN-09's security settings on every sandbox (`hosted-security.ts`), whatever `spec.security` says: the
 *   Docker form's `dockerArgs` mean nothing here, and a hosted runner never runs without the profile.
 * - TLS for the RPC port: a certificate per runner instance from `tls` for `<sandbox>.<runnerDomain>`. Both secrets
 *   are mounted read-only together at `/run/nexgile-bootstrap/`. The runner gets
 *   `NEXGILE_RPC_TLS_CERT`, `NEXGILE_RPC_TLS_KEY`, `NEXGILE_RPC_TLS_CA` and `NEXGILE_RUNNER_CREDENTIAL_FILE` (RUN-01),
 *   and `status` reports `rpcUrl` as `wss://<sandbox>.<runnerDomain>:<rpc port>`.
 * - The bootstrap token leaves the host's secret store once the runner is running (`onRunning`) or stopped: its
 *   secret is deleted (no state in memory, so this holds across a platform-api restart). The TLS secret stays until
 *   `delete`.
 * - A deadline on every host call (`callTimeoutMs`); a call that misses it fails with `timeout`. Host errors become
 *   `HostedProviderError` (method and code, no secret), which PLT-07's reconciler counts and backs off on.
 * - Idempotency: `not_found` on stop and delete, and `conflict` on create (when the existing sandbox is this
 *   instance's), count as done. `deleteVolume`, `delete` and `deleteSnapshot` return only once the host no longer
 *   lists the object.
 * - Nothing secret is logged: the token, the private key and env values never reach the logger or an error message.
 */
import type { GraphicsCardKind } from '@nexgile/platform-client/schemas/own-machines'
import type { NexgileEnv } from '../../../config.ts'
import type { Logger } from '../../../observability/logger.ts'
import { withPublicAuthorities } from '../../installation/company-network.ts'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { largestDiskGiB, RESOURCE_CLASSES, type ManagedRunner, type RunnerPhase, type RunnerProvider, type RunnerSpec, type RunnerStatus } from '../provider.ts'
import {
  checkRegion,
  checkRestoreSize,
  checkSnapshotTags,
  checkWorkspaceId,
  newestFirst,
  SnapshotError,
  SNAPSHOT_REASONS,
  type RestoreTarget,
  type SnapshotReason,
  type SnapshotRef,
  type VolumeSnapshots,
} from '../volume-snapshots.ts'
import { checkPodSecurity, type RunnerPodSecurity } from './hosted-security.ts'
import { checkCopyRef } from '../volume-copies.ts'
import { HostedVolumeCopies, toCopyError } from './hosted-copies.ts'
import { RunnerHostError, type HostCall, type HostSandbox, type HostSnapshot, type HostVolume, type RunnerHost, type RunnerHostErrorCode } from './runner-host.ts'

export const SANDBOX_PREFIX = 'nexgile-runner-'
export const VOLUME_PREFIX = 'nexgile-ws-'
export const SECRET_PREFIX = 'nexgile-boot-'
export const TLS_SECRET_PREFIX = 'nexgile-tls-'
export const SNAPSHOT_PREFIX = 'nexgile-snap-'
export const BOOTSTRAP_MOUNT = '/run/nexgile-bootstrap'
export const CREDENTIAL_FILE_NAME = 'runner-credential'
export const TLS_FILES = Object.freeze({ cert: 'rpc-tls.crt', key: 'rpc-tls.key', ca: 'rpc-ca.crt' })
export const RPC_PORT = 9100
export const HEALTH_PORT = 9101
/** The image's list of authorities: what reads it needs no setting, and what brings a list of its own is told of it (as on a machine of a customer, apps/own-machine). */
export const TRUSTED_MOUNT = '/etc/ssl/certs/ca-certificates.crt'
export const TRUSTED_FILE = 'authorities.pem'
const TRUSTING_ENV = Object.freeze({ SSL_CERT_FILE: TRUSTED_MOUNT, REQUESTS_CA_BUNDLE: TRUSTED_MOUNT, PIP_CERT: TRUSTED_MOUNT })
/** The tmpfs scratch space every runner has besides its volume (RUN-09's /tmp). */
export const EPHEMERAL_GIB = 1

/** Variables the adapter sets; a spec may not set them. */
const ADAPTER_ENV = ['NEXGILE_RUNNER_CREDENTIAL_FILE', 'NEXGILE_RPC_TLS_CERT', 'NEXGILE_RPC_TLS_KEY', 'NEXGILE_RPC_TLS_CA', 'NEXGILE_RPC_PORT', 'NEXGILE_HEALTH_PORT']
const ID = /^[0-9a-fA-F][0-9a-fA-F-]{7,63}$/
const ENV_KEY = /^[A-Z_][A-Z0-9_]{0,127}$/
const LABEL_KEY = /^[a-z][a-z0-9.-]{0,127}$/
const LABEL_VALUE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/
// A label may hold `_`: Fly.io's DNS names a Machine under `<key>.kv._metadata.<app>.internal` (fly-machines-host.ts).
const DNS_SUFFIX = /^(?=.{1,200}$)[a-z0-9_]([a-z0-9_-]*[a-z0-9])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9])?)+$/
/** `registry[:port]/path` without a tag or digest. */
const REPOSITORY = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(\/[a-z0-9]+([._-][a-z0-9]+)*)+$/

export interface RunnerTlsMaterial {
  certPem: string
  keyPem: string
  caPem: string
}

/** Issues the RPC certificate of one runner instance (Proposed: a private runner CA kept with the environment's secrets; M2). */
export interface RunnerTlsIssuer {
  issue(request: { runnerInstanceId: string; dnsName: string; validHours: number }, c: HostCall): Promise<RunnerTlsMaterial>
}

export class HostedProviderError extends Error {
  constructor(
    readonly method: string,
    readonly code: RunnerHostErrorCode | 'invalid_spec',
    detail: string,
  ) {
    super(`hosted runner provider: ${method} failed (${code}): ${detail}`)
    this.name = 'HostedProviderError'
  }
}

export interface HostedRunnerProviderOptions {
  host: RunnerHost
  /** staging and production; development on a local cluster (kind) with the `kubernetes` binding; test with the mock host or a fake API server. */
  env: NexgileEnv
  /** platform-api's internal listener as a runner reaches it (https in staging and production). */
  runnerPlatformUrl: string
  /** The repository of RUN-02's image (runner-hosts' image_repository); images are `<it>@sha256:<digest>`. */
  imageRepository: string
  /** The environment's data key (runner-hosts' kms_key_id): every volume is encrypted with it. */
  encryptionKeyId: string
  /** runner-hosts' runtime_class_name. */
  runtimeClass: string
  security: RunnerPodSecurity
  tls: RunnerTlsIssuer
  /** DNS suffix of the runners' names, for example `runners.staging.internal`. */
  runnerDomain: string
  /** runner-hosts' volume_max_gb (default 50). */
  volumeMaxGiB?: number
  /** Deadline of one host call (default 30 s). */
  callTimeoutMs?: number
  /** How long a deletion may take to be confirmed (default 120 s). */
  deleteConfirmMs?: number
  /** Poll interval while waiting for a deletion (default 500 ms). */
  pollMs?: number
  /** CTL-10: the certificates (PEM) of a company's own authorities, which every program in a workspace then trusts beside the public ones. Needs a host that `trusts`. */
  authorities?: string
  /** Hours a runner certificate is valid (default 720, Proposed; a runner instance lives far shorter). */
  certificateHours?: number
  logger?: Logger
}

export class HostedRunnerProvider implements RunnerProvider, VolumeSnapshots {
  readonly name: string
  readonly runnerPlatformUrl: string
  private readonly host: RunnerHost
  private readonly callTimeoutMs: number
  private readonly deleteConfirmMs: number
  private readonly pollMs: number
  private readonly volumeMaxGiB: number
  private readonly largestDiskGiB: number
  readonly copies: HostedVolumeCopies
  constructor(private readonly o: HostedRunnerProviderOptions) {
    if (!['development', 'test', 'staging', 'production'].includes(o.env)) throw new Error(`the hosted runner provider runs in development, test, staging or production, not ${String(o.env)}`)
    let platform: URL
    try {
      platform = new URL(o.runnerPlatformUrl)
    } catch {
      throw new Error('runnerPlatformUrl must be a URL')
    }
    if ((o.env === 'staging' || o.env === 'production') && platform.protocol !== 'https:') throw new Error('runnerPlatformUrl must be https in staging and production')
    if (!REPOSITORY.test(o.imageRepository)) throw new Error('imageRepository must be a repository without a tag or digest')
    if (!o.encryptionKeyId.trim()) throw new Error('encryptionKeyId is required: workspace volumes are always encrypted')
    if (!/^[a-z][a-z0-9-]{1,62}$/.test(o.runtimeClass)) throw new Error('runtimeClass must be a runtime class name')
    if (!DNS_SUFFIX.test(o.runnerDomain)) throw new Error('runnerDomain must be a DNS suffix such as runners.staging.internal')
    if (o.authorities && !o.host.trusts) throw new Error(`${o.host.name} cannot give a workspace authorities of its own`)
    checkRegion(o.host.region)
    checkPodSecurity(o.security)
    this.host = o.host
    this.name = `hosted:${o.host.name}`
    this.runnerPlatformUrl = o.runnerPlatformUrl
    this.callTimeoutMs = o.callTimeoutMs ?? 30_000
    this.deleteConfirmMs = o.deleteConfirmMs ?? 120_000
    this.pollMs = o.pollMs ?? 500
    this.largestDiskGiB = largestDiskGiB(this.card !== null)
    this.volumeMaxGiB = o.volumeMaxGiB ?? Math.max(50, this.largestDiskGiB)
    if (this.volumeMaxGiB < this.largestDiskGiB) throw new Error(`volumeMaxGiB must hold the largest resource class (${this.largestDiskGiB} GiB)`)
    this.copies = new HostedVolumeCopies({ host: o.host, call: (method, fn) => this.call(method, fn), volumeNameOf, codeOf: (err) => (err instanceof HostedProviderError ? err.code : null), pollMs: this.pollMs, deleteConfirmMs: this.deleteConfirmMs })
  }

  get card(): GraphicsCardKind | null {
    return this.o.host.card ?? null
  }

  reachableFromRunner(url: string): string {
    return url
  }

  // ---------------------------------------------------------------------------------------------------------------
  // RunnerProvider

  async ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    this.checkSpec('ensureVolume', spec)
    const name = volumeNameOf(spec.workspaceId)
    const { from } = spec.volume
    const existing = await this.call('ensureVolume', (c) => this.host.getVolume(name, c))
    if (existing) {
      const volumeRef = this.ownedVolume('ensureVolume', existing, spec.workspaceId)
      if (from && existing.sizeGiB < spec.volume.sizeGiB) await this.call('ensureVolume', async (c) => this.host.growVolume?.(name, spec.volume.sizeGiB, c))
      return { volumeRef }
    }
    const volume: HostVolume = { name, sizeGiB: this.volumeSize(spec), encryptionKeyId: this.o.encryptionKeyId, labels: volumeLabels(spec) }
    try {
      // MCH-1: a thread's volume is made from the copy of its workspace's
      await this.call('ensureVolume', (c) => (from ? this.host.createVolumeFromCopy({ copyName: from.copyRef, volume }, c) : this.host.createVolume(volume, c)))
    } catch (err) {
      if (from && err instanceof HostedProviderError && err.code === 'not_found') throw toCopyError(err, err.code)
      if (!(err instanceof HostedProviderError && err.code === 'conflict')) throw err
      const raced = await this.call('ensureVolume', (c) => this.host.getVolume(name, c))
      if (!raced) throw err
      return { volumeRef: this.ownedVolume('ensureVolume', raced, spec.workspaceId) }
    }
    return { volumeRef: name }
  }

  async create(spec: RunnerSpec): Promise<{ providerRef: string }> {
    this.checkSpec('create', spec)
    const name = sandboxNameOf(spec.runnerInstanceId)
    const existing = await this.call('create', (c) => this.host.getSandbox(name, c))
    if (existing) return { providerRef: this.ownedSandbox('create', existing, spec) }

    const dnsName = `${name}.${this.o.runnerDomain}`
    const tls = await this.call('create', (c) => this.o.tls.issue({ runnerInstanceId: spec.runnerInstanceId, dnsName, validHours: this.o.certificateHours ?? 720 }, c))
    const { authorities } = this.o
    const bootName = secretNameOf(spec.runnerInstanceId)
    const tlsName = tlsSecretNameOf(spec.runnerInstanceId)
    await this.call('create', (c) => this.host.putSecretFiles({ name: tlsName, labels: { ...spec.labels }, files: { ...tlsFiles(tls), ...(authorities && { [TRUSTED_FILE]: withPublicAuthorities(tls.caPem, authorities) }) } }, c))
    await this.call('create', (c) => this.host.putSecretFiles({ name: bootName, labels: { ...spec.labels }, files: { [CREDENTIAL_FILE_NAME]: spec.bootstrapToken } }, c))
    const limits = RESOURCE_CLASSES[spec.resourceClass]
    try {
      await this.call('create', (c) =>
        this.host.createSandbox(
          {
            name,
            image: spec.image,
            runtimeClass: this.o.runtimeClass,
            resources: { cpus: limits.cpus, memoryMiB: limits.memoryMiB, pids: limits.pids, ephemeralGiB: EPHEMERAL_GIB },
            env: this.sandboxEnv(spec),
            labels: { ...spec.labels },
            dnsName,
            ports: { rpc: RPC_PORT, health: HEALTH_PORT },
            volume: { name: volumeNameOf(spec.workspaceId), mountPath: '/data' },
            secrets: { names: [bootName, tlsName], mountPath: BOOTSTRAP_MOUNT },
            ...(authorities && { trusted: { secret: tlsName, file: TRUSTED_FILE, mountPath: TRUSTED_MOUNT } }),
            security: this.o.security,
            ...(spec.resourceClass === 'gpu' && { hasCard: true as const }),
          },
          c,
        ),
      )
    } catch (err) {
      if (err instanceof HostedProviderError && err.code === 'conflict') {
        const raced = await this.call('create', (c) => this.host.getSandbox(name, c))
        if (raced) return { providerRef: this.ownedSandbox('create', raced, spec) }
      }
      // Nothing runs with these secrets: take the token and the key out of the host's store again.
      await this.ignoreNotFound('create', (c) => this.host.deleteSecretFiles(bootName, c)).catch(() => {})
      await this.ignoreNotFound('create', (c) => this.host.deleteSecretFiles(tlsName, c)).catch(() => {})
      throw err
    }
    return { providerRef: name }
  }

  async start(providerRef: string): Promise<void> {
    const name = this.checkRef('start', providerRef)
    await this.call('start', (c) => this.host.startSandbox(name, c))
  }

  async wake(providerRef: string, spec: RunnerSpec): Promise<{ providerRef: string }> {
    this.checkSpec('wake', spec)
    // The stopped instance goes (its volume stays); the new instance has a new id, token, certificate and image.
    if (providerRef !== sandboxNameOf(spec.runnerInstanceId)) await this.delete(providerRef)
    await this.ensureVolume(spec)
    const { providerRef: next } = await this.create(spec)
    await this.start(next)
    return { providerRef: next }
  }

  async stop(providerRef: string, opts: { graceSeconds: number }): Promise<void> {
    const name = this.checkRef('stop', providerRef)
    const grace = Math.max(0, Math.min(600, Math.floor(opts.graceSeconds)))
    // The host may wait for the sandbox to stop (the runner's grace) before it stops the sandbox's egress gateway.
    await this.ignoreNotFound('stop', (c) => this.host.stopSandbox(name, grace, c), this.callTimeoutMs + grace * 1000)
    await this.stripCredential(name)
  }

  async delete(providerRef: string): Promise<void> {
    const name = refName(providerRef)
    if (!name) return
    await this.ignoreNotFound('delete', (c) => this.host.deleteSandbox(name, c))
    const instanceId = name.slice(SANDBOX_PREFIX.length)
    await this.ignoreNotFound('delete', (c) => this.host.deleteSecretFiles(secretNameOf(instanceId), c))
    await this.ignoreNotFound('delete', (c) => this.host.deleteSecretFiles(tlsSecretNameOf(instanceId), c))
    await this.until('delete', async (c) => (await this.host.getSandbox(name, c)) === null)
  }

  volumeRefOf(workspaceId: string): string {
    return volumeNameOf(workspaceId)
  }

  async deleteVolume(volumeRef: string): Promise<void> {
    if (!volumeRefName(volumeRef)) return
    await this.ignoreNotFound('deleteVolume', (c) => this.host.deleteVolume(volumeRef, c))
    await this.until('deleteVolume', async (c) => (await this.host.getVolume(volumeRef, c)) === null)
  }

  async status(providerRef: string): Promise<RunnerStatus> {
    const name = refName(providerRef)
    if (!name) return { phase: 'absent' }
    const sandbox = await this.call('status', (c) => this.host.getSandbox(name, c))
    if (!sandbox) return { phase: 'absent' }
    const status: RunnerStatus = { phase: sandbox.phase satisfies RunnerPhase }
    if (sandbox.startedAt) status.startedAt = sandbox.startedAt
    if (sandbox.exitCode !== undefined) status.exitCode = sandbox.exitCode
    if (sandbox.reason) status.message = redactSecretsInText(sandbox.reason).slice(0, 200)
    if (sandbox.phase === 'running' && sandbox.healthAddress) {
      status.endpoint = { rpcUrl: `wss://${name}.${this.o.runnerDomain}:${RPC_PORT}`, healthUrl: `http://${sandbox.healthAddress}/health` }
    }
    return status
  }

  async listManaged(): Promise<ManagedRunner[]> {
    const all = await this.call('listManaged', (c) => this.host.listSandboxes({ 'nexgile.managed': '1' }, c))
    const out: ManagedRunner[] = []
    for (const s of all) {
      const workspaceId = s.labels['nexgile.workspace']
      const runnerInstanceId = s.labels['nexgile.instance']
      if (refName(s.name) && workspaceId && runnerInstanceId && ID.test(workspaceId) && ID.test(runnerInstanceId)) out.push({ providerRef: s.name, workspaceId, runnerInstanceId })
    }
    return out
  }

  async onRunning(providerRef: string): Promise<void> {
    const name = refName(providerRef)
    if (name) await this.stripCredential(name)
  }

  // ---------------------------------------------------------------------------------------------------------------
  // VolumeSnapshots

  async snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef> {
    checkSnapshotTags(tags, reason)
    if (!volumeRefName(volumeRef)) throw new SnapshotError('invalid', `a volume ref is ${VOLUME_PREFIX}<workspace id>`)
    const snapshot = await this.snapshotCall('snapshotVolume', (c) => this.host.createSnapshot({ name: `${SNAPSHOT_PREFIX}${crypto.randomUUID()}`, volumeName: volumeRef, tags: { ...tags } }, c))
    return refOf(snapshot)
  }

  async restoreVolume(snapshot: SnapshotRef, target: RestoreTarget): Promise<{ volumeRef: string }> {
    checkWorkspaceId(target.workspaceId)
    checkRestoreSize(target.sizeGiB)
    if (!snapshot.id.startsWith(SNAPSHOT_PREFIX)) throw new SnapshotError('not_found', 'no such snapshot')
    const found = await this.snapshotCall('restoreVolume', (c) => this.host.getSnapshot(snapshot.id, c))
    if (!found) throw new SnapshotError('not_found', 'no such snapshot')
    const name = volumeNameOf(target.workspaceId)
    if (await this.snapshotCall('restoreVolume', (c) => this.host.getVolume(name, c))) throw new SnapshotError('exists', 'the target workspace already has a volume; a restore never overwrites one')
    const source = await this.snapshotCall('restoreVolume', (c) => this.host.getVolume(found.volumeName, c))
    const orgId = found.tags['nexgile:org-id'] ?? ''
    const volume: HostVolume = {
      name,
      sizeGiB: target.sizeGiB ?? source?.sizeGiB ?? this.largestDiskGiB,
      encryptionKeyId: this.o.encryptionKeyId,
      labels: { 'nexgile.managed': '1', 'nexgile.org': orgId, 'nexgile.workspace': target.workspaceId, 'nexgile.restored-from': found.name },
    }
    await this.snapshotCall('restoreVolume', (c) => this.host.restoreSnapshot({ snapshotName: found.name, volume }, c))
    return { volumeRef: name }
  }

  async listSnapshots(volumeRef: string): Promise<SnapshotRef[]> {
    if (!volumeRefName(volumeRef)) return []
    const all = await this.snapshotCall('listSnapshots', (c) => this.host.listSnapshots(volumeRef, c))
    return all
      .filter((s) => s.volumeName === volumeRef && s.name.startsWith(SNAPSHOT_PREFIX))
      .map(refOf)
      .sort(newestFirst)
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    if (!snapshotId.startsWith(SNAPSHOT_PREFIX)) return
    try {
      await this.call('deleteSnapshot', (c) => this.host.deleteSnapshot(snapshotId, c))
    } catch (err) {
      if (!(err instanceof HostedProviderError && err.code === 'not_found')) throw toSnapshotError(err)
    }
    await this.until('deleteSnapshot', async (c) => (await this.host.getSnapshot(snapshotId, c)) === null)
  }

  async copySnapshotToRegion(snapshotId: string, region: string): Promise<SnapshotRef> {
    checkRegion(region)
    if (!snapshotId.startsWith(SNAPSHOT_PREFIX)) throw new SnapshotError('not_found', 'no such snapshot')
    const found = await this.snapshotCall('copySnapshotToRegion', (c) => this.host.getSnapshot(snapshotId, c))
    if (!found) throw new SnapshotError('not_found', 'no such snapshot')
    if (found.region === region) throw new SnapshotError('invalid', 'the snapshot is already in that region')
    const copy = await this.snapshotCall('copySnapshotToRegion', (c) => this.host.copySnapshot({ snapshotName: found.name, region, name: `${SNAPSHOT_PREFIX}${crypto.randomUUID()}` }, c))
    return refOf(copy)
  }

  // ---------------------------------------------------------------------------------------------------------------

  private sandboxEnv(spec: RunnerSpec): Record<string, string> {
    return {
      ...spec.env,
      NEXGILE_RUNNER_CREDENTIAL_FILE: `${BOOTSTRAP_MOUNT}/${CREDENTIAL_FILE_NAME}`,
      NEXGILE_RPC_TLS_CERT: `${BOOTSTRAP_MOUNT}/${TLS_FILES.cert}`,
      NEXGILE_RPC_TLS_KEY: `${BOOTSTRAP_MOUNT}/${TLS_FILES.key}`,
      NEXGILE_RPC_TLS_CA: `${BOOTSTRAP_MOUNT}/${TLS_FILES.ca}`,
      NEXGILE_RPC_PORT: String(RPC_PORT),
      NEXGILE_HEALTH_PORT: String(HEALTH_PORT),
      ...(this.o.authorities && TRUSTING_ENV),
    }
  }

  /** Deletes the instance's bootstrap secret, so the token is no longer stored anywhere but in the runner's memory. */
  private async stripCredential(sandboxName: string): Promise<void> {
    await this.ignoreNotFound('stripCredential', (c) => this.host.deleteSecretFiles(secretNameOf(sandboxName.slice(SANDBOX_PREFIX.length)), c))
  }

  private volumeSize(spec: RunnerSpec): number {
    const size = spec.volume.sizeGiB
    if (!Number.isInteger(size) || size < 1 || size > this.volumeMaxGiB) throw new HostedProviderError('ensureVolume', 'invalid_spec', `volume size must be a whole number of GiB from 1 to ${this.volumeMaxGiB}`)
    return size
  }

  private ownedVolume(method: string, volume: HostVolume, workspaceId: string): string {
    if (volume.labels['nexgile.workspace'] !== workspaceId) throw new HostedProviderError(method, 'conflict', 'a volume of that name belongs to another workspace')
    return volume.name
  }

  private ownedSandbox(method: string, sandbox: HostSandbox, spec: RunnerSpec): string {
    if (sandbox.labels['nexgile.instance'] !== spec.runnerInstanceId || sandbox.labels['nexgile.workspace'] !== spec.workspaceId) throw new HostedProviderError(method, 'conflict', 'a sandbox of that name belongs to another runner')
    return sandbox.name
  }

  private checkRef(method: string, providerRef: string): string {
    const name = refName(providerRef)
    if (!name) throw new HostedProviderError(method, 'invalid_spec', 'not a runner of this provider')
    return name
  }

  /** Every field the host sees, checked before any call: ids, digest-pinned image, env, labels, class, volume. */
  private checkSpec(method: string, spec: RunnerSpec): void {
    const bad = (detail: string): never => {
      throw new HostedProviderError(method, 'invalid_spec', detail)
    }
    for (const [field, value] of [['orgId', spec.orgId], ['workspaceId', spec.workspaceId], ['runnerInstanceId', spec.runnerInstanceId]] as const) if (!ID.test(value)) bad(`${field} is not an id`)
    if (!(spec.resourceClass in RESOURCE_CLASSES)) bad('unknown resource class')
    if (spec.resourceClass === 'gpu' && !this.card) bad('this host has no graphics cards')
    const digest = spec.image.startsWith(`${this.o.imageRepository}@`) ? spec.image.slice(this.o.imageRepository.length + 1) : null
    if (!digest || !/^sha256:[0-9a-f]{64}$/.test(digest)) bad(`the image must be ${this.o.imageRepository}@sha256:<64 hex>`)
    for (const [key, value] of Object.entries(spec.env)) {
      if (!ENV_KEY.test(key)) bad('an environment variable name is not allowed')
      if (ADAPTER_ENV.includes(key)) bad(`${key} is set by the provider`)
      if (typeof value !== 'string' || value.length > 8192 || value.includes('\0')) bad(`${key} has a value that is not allowed`)
      if (redactSecretsInText(value) !== value || value === spec.bootstrapToken) bad(`${key} looks like a secret; secrets reach the runner through PLT-15, never its environment`)
    }
    for (const [key, value] of Object.entries(spec.labels)) if (!LABEL_KEY.test(key) || !LABEL_VALUE.test(value)) bad('labels hold ids only')
    if (spec.labels['nexgile.workspace'] !== spec.workspaceId || spec.labels['nexgile.instance'] !== spec.runnerInstanceId || spec.labels['nexgile.managed'] !== '1') bad('labels must name the workspace and instance (runnerLabels)')
    if (!spec.bootstrapToken || spec.bootstrapToken.length > 4096) bad('a bootstrap token is required')
    this.volumeSize(spec)
    if (spec.volume.from) checkCopyRef(spec.volume.from.copyRef)
  }

  /** One host call under the deadline; host errors become `HostedProviderError`. */
  private async call<T>(method: string, fn: (c: HostCall) => Promise<T>, timeoutMs = this.callTimeoutMs): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new HostedProviderError(method, 'timeout', `no answer within ${timeoutMs} ms`))
      }, timeoutMs)
    })
    try {
      return await Promise.race([fn({ signal: controller.signal }), deadline])
    } catch (err) {
      if (err instanceof HostedProviderError) throw err
      const code: RunnerHostErrorCode = err instanceof RunnerHostError ? err.code : 'unavailable'
      const detail = redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300)
      this.o.logger?.warn('A runner host call failed', { event: 'runner_host_error', method, code, provider: this.host.name })
      throw new HostedProviderError(method, code, detail)
    } finally {
      clearTimeout(timer)
    }
  }

  private async ignoreNotFound(method: string, fn: (c: HostCall) => Promise<void>, timeoutMs = this.callTimeoutMs): Promise<void> {
    try {
      await this.call(method, fn, timeoutMs)
    } catch (err) {
      if (!(err instanceof HostedProviderError && err.code === 'not_found')) throw err
    }
  }

  /** Waits until `done` (a deletion the host has accepted is confirmed by its absence). */
  private async until(method: string, done: (c: HostCall) => Promise<boolean>): Promise<void> {
    const deadline = Date.now() + this.deleteConfirmMs
    for (;;) {
      if (await this.call(method, done)) return
      if (Date.now() > deadline) throw new HostedProviderError(method, 'timeout', `not confirmed within ${this.deleteConfirmMs} ms`)
      await Bun.sleep(this.pollMs)
    }
  }

  private async snapshotCall<T>(method: string, fn: (c: HostCall) => Promise<T>): Promise<T> {
    try {
      return await this.call(method, fn)
    } catch (err) {
      throw toSnapshotError(err)
    }
  }
}

export function sandboxNameOf(runnerInstanceId: string): string {
  return `${SANDBOX_PREFIX}${runnerInstanceId}`
}

export function volumeNameOf(workspaceId: string): string {
  return `${VOLUME_PREFIX}${workspaceId}`
}

export function secretNameOf(runnerInstanceId: string): string {
  return `${SECRET_PREFIX}${runnerInstanceId}`
}

export function tlsSecretNameOf(runnerInstanceId: string): string {
  return `${TLS_SECRET_PREFIX}${runnerInstanceId}`
}

/** The sandbox name of a provider ref of this provider, or null. */
function refName(providerRef: string): string | null {
  return providerRef.startsWith(SANDBOX_PREFIX) && ID.test(providerRef.slice(SANDBOX_PREFIX.length)) ? providerRef : null
}

function volumeRefName(volumeRef: string): string | null {
  return volumeRef.startsWith(VOLUME_PREFIX) && ID.test(volumeRef.slice(VOLUME_PREFIX.length)) ? volumeRef : null
}

function volumeLabels(spec: RunnerSpec): Record<string, string> {
  return { 'nexgile.managed': '1', 'nexgile.org': spec.orgId, 'nexgile.workspace': spec.workspaceId }
}

function tlsFiles(tls: RunnerTlsMaterial): Record<string, string> {
  return { [TLS_FILES.cert]: tls.certPem, [TLS_FILES.key]: tls.keyPem, [TLS_FILES.ca]: tls.caPem }
}

function refOf(s: HostSnapshot): SnapshotRef {
  const reason = s.tags['nexgile:reason'] as SnapshotReason
  return { id: s.name, volumeRef: s.volumeName, takenAt: s.createdAt, region: s.region, reason: SNAPSHOT_REASONS.includes(reason) ? reason : 'manual' }
}

function toSnapshotError(err: unknown): unknown {
  if (err instanceof SnapshotError || !(err instanceof HostedProviderError)) return err
  const code = err.code === 'not_found' ? 'not_found' : err.code === 'conflict' ? 'exists' : err.code === 'invalid' || err.code === 'invalid_spec' ? 'invalid' : 'failed'
  return new SnapshotError(code, err.message)
}
