/** MCH-9 (#2334): a machine with Linux, where Docker runs the workspaces (./machine.ts). */
import type { MachineFacts, MachineSelf } from '@nexgile/platform-client/schemas/own-machines'
import { MACHINE_PROTOCOL } from '@nexgile/platform-client/schemas/own-machines'
import { confinementOf, loadAppArmor, tryOut } from './confinement.ts'
import { machineDocker } from './docker.ts'
import { diskOf, dockerInfo, Load, type DockerInfo } from './facts.ts'
import { Cards } from './graphics.ts'
import type { Host, HostOptions } from './host.ts'
import { Images } from './images.ts'
import { MACHINE_LABEL, machineOf } from './machine.ts'
import { Problem, type Settings } from './settings.ts'
import { VERSION } from './version.ts'

/** What this machine has for workspaces. In a container Docker's folder is not to be seen, and ours is. */
export function factsOf(docker: DockerInfo, folder: string, { processors, memoryGiB }: Settings['limits'], graphicsCards: MachineFacts['graphicsCards']): MachineFacts {
  const memoryMiB = Math.min(docker.memoryMiB, memoryGiB ? memoryGiB * 1_024 : Number.POSITIVE_INFINITY)
  return { architecture: docker.architecture, processors: Math.min(docker.processors, processors ?? docker.processors), memoryMiB, diskGiB: diskOf([docker.folder, folder]).totalGiB, graphicsCards }
}

export const selfOf = (settings: Settings, docker: DockerInfo, facts: MachineFacts): MachineSelf => ({ system: 'linux', systemVersion: docker.system, facts, labels: settings.labels, isolation: settings.isolation, version: VERSION, protocol: MACHINE_PROTOCOL })

export async function linuxHost({ settings, proxy, way, identity, doors, log }: HostOptions): Promise<Host> {
  const { folder } = settings
  const exec = machineDocker
  const docker = await dockerInfo(exec)
  if (docker.oddUsers) throw new Problem(`Docker here runs in the mode "${docker.oddUsers}", in which the disks of workspaces cannot be mounted. Use Docker without it.`)
  const confinement = confinementOf(settings)
  await loadAppArmor(settings, docker)
  const images = new Images({ folder, exec, way, architecture: docker.architecture, own: settings.image, tryOut: (image) => tryOut(exec, image, confinement, docker, folder), log }, VERSION)
  const cards = new Cards({ exec, settings, confinement, labels: { [MACHINE_LABEL]: identity.machineId }, image: () => images.current, log })
  const machine = machineOf({ machineId: identity.machineId, settings, proxy, certificates: way.ca, confinement, cards, doors, exec, image: () => images.current, knows: (image) => images.knows(image) })
  const load = new Load([docker.folder, folder])
  return {
    machine,
    images,
    architecture: docker.architecture,
    self: () => selfOf(settings, docker, factsOf(docker, folder, settings.limits, cards.facts)),
    load: () => load.now(),
    get cards() {
      return cards.facts
    },
    look: () => cards.look(),
    get isStale() {
      return cards.isStale
    },
    // a gateway whose runner was not made yet, or is gone, has the folder of its door, too: with that folder away, the next runner behind it would never reach Nexgile
    async living() {
      const [there, gateways] = await Promise.all([machine.runners.listManaged(), machine.runners.listWorkspaceResources!()])
      return [...there.map((r) => r.workspaceId), ...gateways]
    },
  }
}
