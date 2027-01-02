/**
 * `OwnMachineRunnerProvider` (MCH-9, #2334): the runners on one machine that an organisation connected itself (docs/cloud/own-machines.md). It fulfils the
 * contract of the other providers (`provider-contract.ts`, `volume-snapshots-contract.ts`) and does nothing itself: each method is one piece of work for the
 * program on the machine, which goes through the connection that the program opened (`own-machines/hub.ts`).
 *
 * - A machine without a connection is `RunnersAwayError`, which is no fault of anybody: the reconciler waits.
 * - The program decides how a runner is confined (never less than our profile) and which addresses of the company it reaches. So `security` is not sent.
 * - What the machine answers is read with the shape of the work (`own-machines/calls.ts`): refs are names, never paths or options.
 * - Its runners know one address of ours, `http://platform.machine.internal:4101`, which only their own closed network has. What they ask there comes back
 *   through the same connection (`own-machines/inward.ts`). An address of this service (its tools of Specs, its Git) becomes that one.
 * - Threads get no machine of their own there (`copies`): a copy of the disk would have to be held while the workspace works, and the program cannot yet.
 */
import type { MachineHub } from '../../own-machines/hub.ts'
import { MachineCallError } from '../../own-machines/calls.ts'
import type { LoopbackBridge } from '../../own-machines/loopback.ts'
import { MACHINE_PLATFORM_URL, type CallResult, type MachineCall, type MachineSpec } from '../../own-machines/wire/messages.ts'
import type { MachineOf } from '../machines.ts'
import type { ManagedRunner, RunnerProvider, RunnerSpec, RunnerStatus } from '../provider.ts'
import { checkRegion, checkRestoreSize, checkSnapshotTags, checkWorkspaceId, newestFirst, SnapshotError, type RestoreTarget, type SnapshotReason, type SnapshotRef, type VolumeSnapshots } from '../volume-snapshots.ts'
import { DEV_GH_HOST, dockerReachable, withDevGithubEgress } from './docker.ts'

export const OWN_MACHINES_PROVIDER = 'own-machines'
/** Where the snapshots of a machine lie: on it. */
export const MACHINE_REGION = 'own-machine'

const SECOND = 1_000
/** A container with its network gateway is made and started: longer than most calls, and shorter than three of the reconciler's silence. */
const START_MS = 150 * SECOND
const REMOVE_MS = 90 * SECOND
const ASK_MS = 20 * SECOND
/** A disk is read or written from end to end. */
const DISK_MS = 45 * 60 * SECOND

export interface OwnMachineProviderDeps {
  hub: Pick<MachineHub, 'call'>
  bridge: Pick<LoopbackBridge, 'endpointOf'>
  /** This service where agents reach it (`SPECS_AGENT_MCP_URL`): its tools and its Git addresses. */
  serviceUrl: string
  /** Development and tests: a Git server of this computer is `host.docker.internal` to a container on it. */
  isLocal: boolean
  counted?(work: MachineCall['do'], result: 'ok' | 'failed' | 'away'): void
}

export class OwnMachineRunnerProvider implements RunnerProvider, VolumeSnapshots {
  readonly name = OWN_MACHINES_PROVIDER
  readonly runnerPlatformUrl = MACHINE_PLATFORM_URL
  readonly registers = true
  readonly sendsTelemetry = false
  readonly sharesMachine = true
  private readonly service: string

  constructor(
    private readonly of: MachineOf,
    private readonly o: OwnMachineProviderDeps,
  ) {
    this.service = new URL(o.serviceUrl).origin
  }

  reachableFromRunner(url: string): string {
    if (URL.canParse(url) && new URL(url).origin === this.service) return `${MACHINE_PLATFORM_URL}${url.slice(this.service.length)}`
    return this.o.isLocal ? dockerReachable(url) : url
  }

  private async ask<C extends MachineCall>(call: C, timeoutMs: number): Promise<CallResult<C['do']>> {
    try {
      const result = await this.o.hub.call(this.of.orgId, this.of.machineId, call, timeoutMs)
      this.o.counted?.(call.do, 'ok')
      return result
    } catch (err) {
      this.o.counted?.(call.do, err instanceof MachineCallError ? 'failed' : 'away')
      throw err
    }
  }

  /** On a developer's computer the made-up GitHub is on the lists of a runner, as the docker provider puts it there. */
  private locally(spec: RunnerSpec): RunnerSpec {
    if (!this.o.isLocal || !spec.env.GITHUB_WEB_URL?.startsWith('http://host.docker.internal:')) return spec
    return { ...spec, env: { ...withDevGithubEgress(spec.env), NEXGILE_DEV_GH_HOST: DEV_GH_HOST } }
  }

  async ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    return this.ask({ do: 'ensureVolume', spec: machineSpec(this.locally(spec)) }, START_MS)
  }

  async create(spec: RunnerSpec): Promise<{ providerRef: string }> {
    return { providerRef: (await this.ask({ do: 'create', spec: machineSpec(this.locally(spec)) }, START_MS)).ref }
  }

  async start(providerRef: string): Promise<void> {
    await this.ask({ do: 'start', ref: providerRef }, START_MS)
  }

  async wake(providerRef: string, spec: RunnerSpec): Promise<{ providerRef: string }> {
    return { providerRef: (await this.ask({ do: 'wake', ref: providerRef, spec: machineSpec(this.locally(spec)) }, START_MS)).ref }
  }

  async stop(providerRef: string, opts: { graceSeconds: number }): Promise<void> {
    await this.ask({ do: 'stop', ref: providerRef, graceSeconds: opts.graceSeconds }, REMOVE_MS + opts.graceSeconds * SECOND)
  }

  async delete(providerRef: string): Promise<void> {
    await this.ask({ do: 'delete', ref: providerRef }, REMOVE_MS)
  }

  async deleteVolume(volumeRef: string): Promise<void> {
    await this.ask({ do: 'deleteVolume', ref: volumeRef }, REMOVE_MS)
  }

  async status(providerRef: string): Promise<RunnerStatus> {
    const s = await this.ask({ do: 'status', ref: providerRef }, ASK_MS)
    return {
      phase: s.phase,
      ...(s.startedAt !== null && { startedAt: s.startedAt }),
      ...(s.exitCode !== null && { exitCode: s.exitCode }),
      ...(s.message !== null && { message: s.message }),
      ...(s.phase === 'running' && s.isReachable && { endpoint: this.o.bridge.endpointOf(this.of.orgId, this.of.machineId, providerRef) }),
    }
  }

  async listManaged(): Promise<ManagedRunner[]> {
    return (await this.ask({ do: 'listManaged' }, ASK_MS)).map((r) => ({ providerRef: r.ref, workspaceId: r.workspaceId, runnerInstanceId: r.runnerInstanceId }))
  }

  async listWorkspaceResources(): Promise<string[]> {
    return this.ask({ do: 'listResources' }, ASK_MS)
  }

  async deleteWorkspaceResources(workspaceId: string): Promise<void> {
    await this.ask({ do: 'deleteResources', workspaceId }, REMOVE_MS)
  }

  async onRunning(providerRef: string): Promise<void> {
    await this.ask({ do: 'onRunning', ref: providerRef }, ASK_MS)
  }

  // ---- VolumeSnapshots: on the disk of the machine ----

  async snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef> {
    checkSnapshotTags(tags, reason)
    return this.snapshot({ do: 'snapshot', volumeRef, reason, orgId: tags['nexgile:org-id']!, workspaceId: tags['nexgile:workspace-id']! }, DISK_MS)
  }

  async restoreVolume(snapshot: SnapshotRef, target: RestoreTarget): Promise<{ volumeRef: string }> {
    checkWorkspaceId(target.workspaceId)
    checkRestoreSize(target.sizeGiB)
    return this.snapshot({ do: 'restore', snapshot, workspaceId: target.workspaceId, sizeGiB: target.sizeGiB ?? null }, DISK_MS)
  }

  async listSnapshots(volumeRef: string): Promise<SnapshotRef[]> {
    return (await this.snapshot({ do: 'listSnapshots', volumeRef }, ASK_MS)).sort(newestFirst)
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    await this.snapshot({ do: 'deleteSnapshot', id: snapshotId }, REMOVE_MS)
  }

  async copySnapshotToRegion(_snapshotId: string, region: string): Promise<SnapshotRef> {
    checkRegion(region)
    // its code does not leave the machine: that is why it is there
    throw new SnapshotError('invalid', 'a snapshot on a machine of a customer stays on it')
  }

  private async snapshot<C extends MachineCall>(call: C, timeoutMs: number): Promise<CallResult<C['do']>> {
    try {
      return await this.ask(call, timeoutMs)
    } catch (err) {
      if (!(err instanceof MachineCallError)) throw err
      throw new SnapshotError(err.code === 'not_found' || err.code === 'exists' || err.code === 'invalid' ? err.code : 'failed', err.message)
    }
  }
}

function machineSpec(spec: RunnerSpec): MachineSpec {
  if (spec.volume.from) throw new TypeError('own machines: a disk cannot be made from a copy there')
  const { orgId, workspaceId, runnerInstanceId, image, resourceClass, env, bootstrapToken } = spec
  return { orgId, workspaceId, runnerInstanceId, image, resourceClass, sizeGiB: spec.volume.sizeGiB, env, bootstrapToken }
}
