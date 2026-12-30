/**
 * The machines of the Runtimes that Nexgile runs, on the interface that the platform has for the runners of workspaces (`RunnerProvider`). Each kind, the trials (HST-1, `steps.ts`) and
 * the Runtimes for real work (RDY-6, `real/steps.ts`), has a place of its own with its own provider: a Runtime takes the place of a workspace, with a volume of its own (its space), and each
 * of its machines that of a runner. So the certificates, the limits, the confinement and the way out to the internet are the ones that hold there, and its fake is the fake of the tests here.
 *
 * What the platform and the machine say to each other to be sure of one another is in the one file that a runner gets at its start, and is deleted from the
 * place's store as soon as the machine answers.
 */
import type { ResourceClass, RunnerProvider } from '../../modules/runners/provider.ts'
import { runnerLabels, volumeSpec } from '../../modules/runners/provider.ts'
import { HostedProviderError, sandboxNameOf } from '../../modules/runners/providers/hosted.ts'
import type { VolumeSnapshots } from '../../modules/runners/volume-snapshots.ts'

export interface HostedMachine {
  orgId: string
  /** The trial or the hosted Runtime: whose volume it is. */
  spaceId: string
  machineId: string
  /** What it reads once at its start. */
  secret: string
  /** What everybody may read. */
  env: Record<string, string>
  /** Without them it is the image of the place, small, with the volume of a small one. */
  image?: string
  size?: 'small' | 'medium'
  volume?: ResourceClass
}

/** `made`: nobody started it yet. */
export type MachinePhase = 'made' | 'starting' | 'running' | 'stopped' | 'gone'

export interface FoundMachine {
  ref: string
  spaceId: string
  machineId: string
}

/** Every call can come again: what is there already, or gone already, counts as done. Those that delete return once the place says that nothing is left. */
export interface HostedMachines {
  makeSpace(machine: HostedMachine): Promise<void>
  /** What the place calls the machine of this id, also one of which only a part was made. */
  refOf(machineId: string): string
  /** Its `refOf`. */
  make(machine: HostedMachine): Promise<string>
  start(ref: string): Promise<void>
  /** `isFull`: the place took it, and has no room for it yet. It starts by itself as soon as there is some. */
  look(ref: string): Promise<{ phase: MachinePhase; url: string | null; isFull?: boolean }>
  /** It answers: what it was told at its start is not needed any more. */
  forget(ref: string): Promise<void>
  stop(ref: string, graceSeconds: number): Promise<void>
  remove(ref: string): Promise<void>
  /** The volume and each copy of it. How many copies there were. */
  removeSpace(spaceId: string): Promise<number>
  list(): Promise<FoundMachine[]>
  /** This program ends. */
  close?(): Promise<void>
}

/** What Kubernetes says of a pod for which no machine of the cluster has room. */
const NO_ROOM = 'Unschedulable'

/** Why the place did not do it, as a person hears it. */
export const problemOfPlace = (err: unknown): 'no_room' | 'away' => (err instanceof HostedProviderError && err.code === 'quota' ? 'no_room' : 'away')

/**
 * `NEXGILE_PLATFORM_URL` is the one address that a place lets a machine reach without its gateway, so it is the platform's internal one, as for every runner. A hosted Runtime uses
 * the public address of Studio, which goes through the gateway like everything else.
 */
export function machinesOf(provider: RunnerProvider & Partial<VolumeSnapshots>, image: string): HostedMachines {
  const specOf = ({ orgId, spaceId, machineId, secret, env, size = 'small', volume = 'small', ...own }: HostedMachine) => ({
    orgId, workspaceId: spaceId, runnerInstanceId: machineId, image: own.image ?? image, resourceClass: size, volume: volumeSpec(volume), env: { ...env, NEXGILE_PLATFORM_URL: provider.runnerPlatformUrl }, bootstrapToken: secret, security: { profile: 'none' as const },
    labels: runnerLabels({ orgId, workspaceId: spaceId, runnerInstanceId: machineId }),
  })
  return {
    refOf: sandboxNameOf,
    makeSpace: async (machine) => void (await provider.ensureVolume(specOf(machine))),
    make: async (machine) => (await provider.create(specOf(machine))).providerRef,
    start: (ref) => provider.start(ref),
    async look(ref) {
      const { phase, endpoint, message } = await provider.status(ref)
      if (phase === 'absent') return { phase: 'gone', url: null }
      if (phase === 'running') return { phase, url: endpoint?.rpcUrl.replace(/^ws/, 'http') ?? null }
      return { phase: phase === 'created' ? 'made' : phase === 'starting' ? 'starting' : 'stopped', url: null, isFull: phase === 'created' && message === NO_ROOM }
    },
    forget: async (ref) => provider.onRunning?.(ref),
    stop: (ref, graceSeconds) => provider.stop(ref, { graceSeconds }),
    remove: (ref) => provider.delete(ref),
    async removeSpace(spaceId) {
      const volume = provider.volumeRefOf!(spaceId)
      const copies = (await provider.listSnapshots?.(volume)) ?? []
      for (const { id } of copies) await provider.deleteSnapshot!(id)
      await provider.deleteVolume(volume)
      return copies.length
    },
    list: async () => (await provider.listManaged()).map(({ providerRef, workspaceId, runnerInstanceId }) => ({ ref: providerRef, spaceId: workspaceId, machineId: runnerInstanceId })),
  }
}
