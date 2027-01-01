/**
 * MCH-9 (#2334): the runners of this machine: containers that Docker runs, made by the provider that platform-api uses on a developer's computer
 * (`runners/providers/docker.ts`), with this machine's own network (./egress.ts), confinement (./confinement.ts) and certificates (./tls.ts).
 *
 * The platform is not believed: it names runners and disks, and only those of ours are touched, whatever else Docker holds here; of the variables that it gives a runner
 * those stay out that would open more of the network, or that this machine sets itself.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MACHINE_PLATFORM_URL, type MachineSpec } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import {
  BOOTSTRAP_MOUNT,
  dockerCall,
  DockerRunnerProvider,
  instanceIdOf,
  layerVolumeName,
  VOLUME_LAYERS,
  VOLUME_PREFIX,
  volumeName,
  type DockerEgress,
  type DockerExec,
} from '../../platform-api/src/modules/runners/providers/docker.ts'
import { kvmArgs } from '../../platform-api/src/modules/runners/providers/docker-kvm.ts'
import { DockerVolumeSnapshots, type DockerVolumeSnapshotsOptions } from '../../platform-api/src/modules/runners/providers/docker-snapshots.ts'
import { runnerLabels, volumeSpec, type RunnerProvider, type RunnerSpec, type RunnerStatus } from '../../platform-api/src/modules/runners/provider.ts'
import { SnapshotError, type SnapshotReason, type SnapshotRef, type VolumeSnapshots } from '../../platform-api/src/modules/runners/volume-snapshots.ts'
import type { Confinement } from './confinement.ts'
import type { Doors } from './doors.ts'
import type { Cards } from './graphics.ts'
import { machineEgress, OUTSIDE } from './egress.ts'
import { isLocal, type CompanyProxy, type Settings } from './settings.ts'
import { RunnerCertificates } from './tls.ts'
import { Refusal } from './refusal.ts'
import type { Machine } from './work.ts'

export const MACHINE_LABEL = 'nexgile.machine'
/** As the platform calls the place of a machine's snapshots (`MACHINE_REGION`). */
export const REGION = 'own-machine'

/** What of a runner's variables is the platform's to say. */
const FROM_PLATFORM = /^(?:TZ|GITHUB_(?:API|WEB)_URL|NEXGILE_[A-Z0-9_]+)$/
const OF_MACHINE = /^NEXGILE_(?:RPC_|HEALTH_|EGRESS_|DEV_|RUNNER_(?:CREDENTIAL_FILE|OTLP_|TEST_|DEV_|JWKS_URL))/
/** Of the network it says these, and the gateway holds them against the machine's own. */
const OF_NETWORK = new Set(['NEXGILE_EGRESS_ALLOWED_DOMAINS', 'NEXGILE_EGRESS_ONLY_LISTED', 'NEXGILE_EGRESS_BROWSE_MODE', 'NEXGILE_EGRESS_BROWSE_APPROVED', 'NEXGILE_EGRESS_BROWSE_SECRET', 'NEXGILE_EGRESS_BROWSE_PORT'])

export function variablesFor(env: Readonly<Record<string, string>>, local: boolean): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => FROM_PLATFORM.test(name) && (!OF_MACHINE.test(name) || OF_NETWORK.has(name) || (local && name.startsWith('NEXGILE_DEV_')))))
}

export const TLS = { cert: 'rpc-tls.crt', key: 'rpc-tls.key' } as const
/** Where Debian's programs look for whom they trust. */
const TRUSTED = '/etc/ssl/certs/ca-certificates.crt'

type Owned = (what: 'container' | 'volume', ref: string) => Promise<'ours' | 'other' | 'absent'>

/** Whose a container or a disk is. Its name alone says nothing: whoever tries something out with Nexgile on the same computer has such names, too. */
export function owned(exec: DockerExec, machineId: string): Owned {
  return async (what, ref) => {
    const label = `{{index ${what === 'container' ? '.Config.Labels' : '.Labels'} "${MACHINE_LABEL}"}}`
    const { stdout, kind } = await dockerCall(exec, [what, 'inspect', '--format', label, ref], { ok: ['not_found'] })
    return kind !== null ? 'absent' : stdout.trim() === machineId ? 'ours' : 'other'
  }
}

/** The docker provider, for runners and disks of this machine alone. Everything else on it is absent for the platform. */
class OwnRunners implements RunnerProvider {
  readonly name = 'docker'
  readonly runnerPlatformUrl = MACHINE_PLATFORM_URL
  constructor(
    private readonly docker: DockerRunnerProvider,
    private readonly exec: DockerExec,
    private readonly egress: DockerEgress,
    private readonly owned: Owned,
    private readonly cards: Cards,
  ) {}

  reachableFromRunner = (url: string): string => url

  private async isOurs(ref: string): Promise<boolean> {
    return instanceIdOf(ref) !== null && (await this.owned('container', ref)) === 'ours'
  }

  /** A disk is one volume and the layers it is made of. Whoever was stopped while it was taken away left the layers: they are of this machine as well. */
  private async whoseDisk(workspaceId: string): Promise<'ours' | 'other' | 'absent'> {
    const found = await Promise.all([volumeName(workspaceId), ...VOLUME_LAYERS.map((layer) => layerVolumeName(workspaceId, layer))].map((name) => this.owned('volume', name)))
    return found.includes('other') ? 'other' : found.includes('ours') ? 'ours' : 'absent'
  }

  private async diskIsFree({ workspaceId }: RunnerSpec): Promise<void> {
    if ((await this.whoseDisk(workspaceId)) === 'other') throw new Refusal('refused', 'a disk of that name is here, and it is not of this machine')
  }

  async ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    await this.diskIsFree(spec)
    return this.docker.ensureVolume(spec)
  }

  async create(spec: RunnerSpec): Promise<{ providerRef: string }> {
    await this.diskIsFree(spec)
    return this.cards.withCard(spec, () => this.docker.create(spec))
  }

  async wake(ref: string, spec: RunnerSpec): Promise<{ providerRef: string }> {
    await this.diskIsFree(spec)
    const before = (await this.isOurs(ref)) ? ref : '-'
    return this.cards.withCard(spec, () => this.docker.wake(before, spec))
  }

  async start(ref: string): Promise<void> {
    if (!(await this.isOurs(ref))) throw new Refusal('not_found', 'no such runner')
    await this.cards.startWithCard(ref, () => this.docker.start(ref))
  }

  /** Its network goes, too: Docker has room for some thirty of them, and a machine may have more workspaces that sleep. The next start makes it again. */
  async stop(ref: string, opts: { graceSeconds: number }): Promise<void> {
    if (!(await this.isOurs(ref))) return
    const { stdout, kind } = await dockerCall(this.exec, ['container', 'inspect', '--format', '{{index .Config.Labels "nexgile.workspace"}}', ref], { ok: ['not_found'] })
    await this.docker.stop(ref, opts)
    if (kind === null) await this.egress.stop(stdout.trim())
  }

  async delete(ref: string): Promise<void> {
    if (await this.isOurs(ref)) await this.docker.delete(ref)
  }

  async deleteVolume(ref: string): Promise<void> {
    if (ref.startsWith(VOLUME_PREFIX) && (await this.whoseDisk(ref.slice(VOLUME_PREFIX.length))) === 'ours') await this.docker.deleteVolume(ref)
  }

  status = async (ref: string): Promise<RunnerStatus> => ((await this.isOurs(ref)) ? this.docker.status(ref) : { phase: 'absent' })
  listManaged = () => this.docker.listManaged()
  listWorkspaceResources = () => this.docker.listWorkspaceResources()
  deleteWorkspaceResources = (workspaceId: string) => this.docker.deleteWorkspaceResources(workspaceId)

  async onRunning(ref: string): Promise<void> {
    if (await this.isOurs(ref)) await this.docker.onRunning(ref)
  }
}

/** The snapshots of the disks of this machine. A disk of somebody else is not read. */
class OwnSnapshots extends DockerVolumeSnapshots {
  constructor(
    o: DockerVolumeSnapshotsOptions,
    private readonly owned: Owned,
  ) {
    super(o)
  }

  override async snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef> {
    if (volumeRef.startsWith(VOLUME_PREFIX) && (await this.owned('volume', volumeRef)) === 'other') throw new SnapshotError('not_found', 'no such volume')
    return super.snapshotVolume(volumeRef, reason, tags)
  }
}

export interface MachineOptions {
  machineId: string
  settings: Settings
  proxy: CompanyProxy | null
  /** Whom this program and the workspaces trust besides the well-known ones; null: nobody. */
  certificates: readonly string[] | null
  confinement: Confinement
  cards: Cards
  doors: Doors
  exec: DockerExec
  /** The image that new runners start from, by its id; null: none is ready. */
  image(): string | null
  /** Whether the program knows this image: also the one before, for a start that was asked for a moment ago. */
  knows(image: string): boolean
}

export function machineOf(o: MachineOptions): Machine & { runners: RunnerProvider } {
  const { settings, exec } = o
  const { folder } = settings
  const local = isLocal(settings)
  const labels = { [MACHINE_LABEL]: o.machineId }
  const certificates = RunnerCertificates.in(join(folder, 'tls'))
  const egress = machineEgress({ exec, labels, doors: o.doors, settings, proxy: o.proxy })

  const trusted = join(folder, 'tls', 'trusted.pem')
  if (o.certificates) writeFileSync(trusted, o.certificates.join('\n'), { mode: 0o644 })
  // everything in a container finds them where the system's are; what brings its own list is told of that place
  const trust = o.certificates
    ? { args: ['--mount', `type=bind,source=${trusted},target=${TRUSTED},readonly`], env: Object.fromEntries(['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE', 'PIP_CERT'].map((name) => [name, TRUSTED])) }
    : { args: [], env: {} }

  const docker = new DockerRunnerProvider({
    env: local ? 'development' : 'production',
    network: OUTSIDE,
    platformUrl: MACHINE_PLATFORM_URL,
    bootstrapDir: join(folder, 'runners'),
    devGhCaFile: '/nonexistent',
    exec,
    ...(settings.phones && { kvm: kvmArgs }),
    onMachine: {
      egress,
      labels,
      beside(spec) {
        const { certificate, key } = certificates.issue(spec.runnerInstanceId)
        return {
          files: { [TLS.cert]: certificate, [TLS.key]: key },
          env: { ...trust.env, NEXGILE_RPC_TLS_CERT: `${BOOTSTRAP_MOUNT}/${TLS.cert}`, NEXGILE_RPC_TLS_KEY: `${BOOTSTRAP_MOUNT}/${TLS.key}` },
          args: [...o.confinement.runtime, ...trust.args, ...o.cards.beside(spec.runnerInstanceId)],
        }
      },
    },
  })

  const whose = owned(exec, o.machineId)
  return {
    runners: new OwnRunners(docker, exec, egress, whose, o.cards),
    get snapshots(): VolumeSnapshots {
      const helperImage = o.image()
      if (!helperImage) throw new SnapshotError('failed', 'this machine has no image yet')
      return new OwnSnapshots({ helperImage, root: join(folder, 'snapshots'), region: REGION, labels, exec }, whose)
    },
    specOf(spec: MachineSpec): RunnerSpec {
      const { env, sizeGiB, ...rest } = spec
      // a runner that takes itself for one of a developer's computer lets more through
      if (!local && env.NEXGILE_ENV !== 'production' && env.NEXGILE_ENV !== 'staging') throw new Refusal('refused', 'a runner for development starts only on a developer\'s own computer')
      return { ...rest, env: variablesFor(env, local), volume: { ...volumeSpec(spec.resourceClass), sizeGiB }, security: { profile: 'runner', dockerArgs: o.confinement.dockerArgs }, labels: { ...runnerLabels(spec), ...labels } }
    },
    mayUse: o.knows,
    ca: certificates.trusted,
  }
}
