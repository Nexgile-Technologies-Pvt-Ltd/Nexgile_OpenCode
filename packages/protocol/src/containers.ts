/**
 * Docker in a cloud workspace (MCH-5). The runner has it (`apps/cloud-runner/src/containers/`), and the card "Docker" of a
 * project's Environment shows it. docs/cloud/docker-in-a-workspace.md describes the whole. Browser-safe.
 */

/** The switch: `docker` for the commands of a workspace, and the settings of the organisation and of the workspace. */
export const CONTAINERS_FEATURE = 'cloud.containers'

export const CONTAINERS_LIMITS = {
  /** What Docker with all containers gets at most of the workspace's memory, in MB: the organisation chooses. */
  memoryMb: { least: 512, usual: 2048, most: 16_384 },
  /** What images, containers and volumes take at most of the workspace's disk, in GB. */
  diskGb: { least: 2, usual: 8, most: 200 },
  /** The part of the workspace's memory that Docker never gets more than, whatever the organisation chose. */
  shareOfMemory: 0.6,
  /** No container ran and no command used it for this long: it ends, and starts again with the next `docker` command. */
  unusedMs: 10 * 60_000,
} as const

/**
 * - `off`: this workspace's organisation has no Docker in workspaces yet.
 * - `not-allowed`: an Owner or Admin has turned it off for the organisation.
 * - `turned-off`: turned off in this workspace.
 * - `unsupported`: the machine cannot have it; `reason` says why.
 * - `too-small`: the workspace has too little memory.
 * - `ready`: nothing runs yet; it starts by itself with the first `docker` command.
 * - `failed`: it did not start, or ended by itself; `reason` says why. The next `docker` command tries again.
 */
export type ContainersStatus = 'off' | 'not-allowed' | 'turned-off' | 'unsupported' | 'too-small' | 'ready' | 'starting' | 'running' | 'failed'

export interface ContainersState {
  status: ContainersStatus
  reason?: string
  /** What it may use at most here. */
  memoryMb: number
  diskGb: number
  /** What images, containers and volumes take of the workspace's disk now, in bytes. */
  diskBytes: number
  /** While it runs: the containers, and the memory that they and Docker use. */
  containers?: number
  memoryBytes?: number
  /** The open ports of containers, reached as `localhost:<port>` in every command and in the Browser panel. */
  ports: number[]
}

/** Whether `docker` can be used, now or with the next command. */
export function hasContainers(status: ContainersStatus): boolean {
  return status === 'ready' || status === 'starting' || status === 'running' || status === 'failed'
}

/**
 * System packages (`apt-get install`) in the workspace: they stay on its disk, and every command sees them.
 * - `off`: this workspace's organisation has none yet; `apt-get` is refused by the read-only system, as before.
 * - `unsupported`: the machine cannot have them; `reason` says why.
 */
export type SystemPackagesStatus = 'off' | 'not-allowed' | 'unsupported' | 'ready' | 'working'

export interface SystemPackagesState {
  status: SystemPackagesStatus
  reason?: string
  /** What was asked for, sorted; not what these packages needed. */
  names: string[]
  /** What works now, such as `apt-get install libvips42`. */
  working?: string
  /** What they take of the workspace's disk, in bytes. */
  bytes: number
}

/** Both, as the card in the Environment of a project's settings shows them. */
export interface WorkspaceMachineState {
  docker: ContainersState
  packages: SystemPackagesState
}

export const SYSTEM_PACKAGES_MAX = 200

/** The name of a Debian package, with a version when it says one: `libvips42`, `g++`, `postgresql-client=17+278`. */
export function isSystemPackageName(name: string): boolean {
  return name.length <= 200 && /^[a-z0-9][a-z0-9+.-]+(:[a-z0-9-]+)?(=[A-Za-z0-9.+~:-]+)?$/.test(name)
}
