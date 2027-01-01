/**
 * What the runner has of MCH-5: Docker in the workspace (`containers.ts`) and its system packages (`../system/packages.ts`), as
 * `index.ts` puts them together, and the host of the channels `containers` (`@nexgile/server-core/handlers/rpc/containers`).
 */
import { join } from 'node:path'
import type { RunnerContainers } from '@nexgile/platform-client/internal'
import type { InboundSocket } from '@nexgile/server-core/dev-servers/port-router'
import type { IContainersHost } from '@nexgile/server-core/handlers'
import { CONTAINERS_LIMITS, type WorkspaceMachineState } from '@nexgile/shared/protocol'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import type { OwnSystem } from '@nexgile/shared/sandbox/own-system'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { CONTAINERS_MESSAGES, WorkspaceContainers, type WorkspaceContainersOptions } from './containers.ts'
import { SystemPackages, systemFolder, type SystemPackagesOptions } from '../system/packages.ts'
import { dockerDiskFolder, engineInstalled, RUNNER_DOCKER_FOLDER } from './folder.ts'
import { ContainersUse } from './use.ts'

export interface WorkspaceMachineOptions {
  launch: CommandLauncher
  dataDir: string
  configDir: string
  homeDir: string
  workspaceRoot: string
  memoryMb: number | null
  commandNproc: number | null
  extraCertificates: readonly string[]
  /** What the platform said when the runner registered: the first command has it already. Undefined: the organisation has no Docker in workspaces. */
  offer: RunnerContainers | undefined
  /** To the platform; null without one. */
  tell: ((event: RunnerEventEntry) => void) | null
  timeScale: number
  /** MCH-11: a company's Windows or Mac, which has neither Docker nor packages of Linux for a workspace. */
  system?: OwnSystem | null
  /** For the tests. */
  containers?: Partial<WorkspaceContainersOptions>
  packages?: Partial<SystemPackagesOptions>
}

/** Without a platform (a development runner) nobody says what is on: it is. */
export const WITHOUT_PLATFORM: RunnerContainers = { isOn: true, memoryMb: CONTAINERS_LIMITS.memoryMb.usual, diskGb: CONTAINERS_LIMITS.diskGb.usual }

/** Why this machine cannot have Docker; null: it can. */
export function whyNoContainers(arch: string = process.arch, isInstalled: () => boolean = engineInstalled): string | null {
  if (arch !== 'x64') return CONTAINERS_MESSAGES.processor
  return isInstalled() ? null : CONTAINERS_MESSAGES.image
}

const noneOn = (system: OwnSystem, what: string) => `${what} is not available in this workspace: it runs on a ${system === 'windows' ? 'Windows computer' : 'Mac'} of your organisation, without a container of its own.`

export class WorkspaceMachine implements IContainersHost {
  readonly containers: WorkspaceContainers
  readonly packages: SystemPackages
  private readonly use: ContainersUse | null
  private readonly listeners = new Set<(state: WorkspaceMachineState) => void>()

  constructor(private readonly options: WorkspaceMachineOptions) {
    this.containers = new WorkspaceContainers({
      launch: options.launch,
      unsupported: options.system ? noneOn(options.system, 'Docker') : whyNoContainers(),
      // what a container has below /run
      ...(options.system ? { folder: join(options.dataDir, 'docker-commands') } : {}),
      memoryMb: options.memoryMb,
      commandNproc: options.commandNproc,
      diskFolder: dockerDiskFolder(options.dataDir),
      settingsFile: join(options.configDir, 'containers.json'),
      workspaceRoot: options.workspaceRoot,
      // The worktrees of the threads: they are checkouts too
      writable: [join(options.configDir, 'worktrees')],
      extraCertificates: options.extraCertificates,
      timeScale: options.timeScale,
      ...options.containers,
    })
    this.packages = new SystemPackages({ launch: options.launch, folder: systemFolder(options.dataDir), homeDir: options.homeDir, timeScale: options.timeScale, ...(options.system ? { unsupported: noneOn(options.system, 'A system package of Linux') } : {}), ...options.packages })
    this.containers.onState(() => this.tell())
    this.packages.onState(() => this.tell())
    this.use = options.tell && new ContainersUse({ file: join(options.configDir, 'containers-use.json'), state: () => this.state(), whyNot: () => this.containers.whyNot(), tell: options.tell, timeScale: options.timeScale })
  }

  /** Resolves when the first command can start. */
  async prepare(): Promise<void> {
    await this.take(this.options.offer)
  }

  /** What each heartbeat's answer says; undefined while the organisation has no Docker in workspaces. */
  onHeartbeat(offer: RunnerContainers | undefined): void {
    void this.take(offer)
  }

  private take(offer: RunnerContainers | undefined): Promise<void> {
    this.containers.setOffer(offer ?? null)
    // Packages need nothing that an organisation or a workspace could turn off: they are files of the workspace
    return this.packages.setOn(offer !== undefined)
  }

  /** For the port router: the open ports of containers are reached through one socket, whichever command asks. */
  inboundSockets(): InboundSocket[] {
    const ports = this.containers.portsSocket()
    return ports ? [{ owner: 'docker', terminalId: 'docker', socket: ports.socket, startedAt: ports.startedAt, isPlain: true }] : []
  }

  state(): WorkspaceMachineState {
    return { docker: this.containers.state(), packages: this.packages.state() }
  }

  async setOn(isOn: boolean, by?: string): Promise<WorkspaceMachineState> {
    if (this.containers.setTurnedOn(isOn)) this.use?.changed(isOn ? 'docker_on' : 'docker_off', by)
    if (!isOn) await this.containers.stop()
    return this.state()
  }

  async reset(by?: string): Promise<WorkspaceMachineState> {
    await this.containers.reset()
    this.use?.changed('docker_reset', by)
    return this.state()
  }

  async addPackages(names: readonly string[], by?: string): Promise<WorkspaceMachineState> {
    this.packages.add(names)
    this.use?.changed('packages_added', by, names)
    return this.state()
  }

  async removePackages(names: readonly string[], by?: string): Promise<WorkspaceMachineState> {
    this.packages.remove(names)
    this.use?.changed('packages_removed', by, names)
    return this.state()
  }

  async resetPackages(by?: string): Promise<WorkspaceMachineState> {
    await this.packages.reset()
    this.use?.changed('packages_reset', by)
    return this.state()
  }

  /** For the build of an environment (MCH-3): null once its steps can install packages, else why they cannot. */
  whyNoPackages(): Promise<string | null> {
    return this.packages.whyNot()
  }

  /** The same for Docker: null when the steps have it. */
  whyNoDocker(): string | null {
    const { status, reason } = this.containers.state()
    return status === 'off' ? CONTAINERS_MESSAGES.notAllowed : ['not-allowed', 'turned-off', 'unsupported', 'too-small'].includes(status) ? reason ?? CONTAINERS_MESSAGES.notAllowed : null
  }

  /** The Debian packages that the build installed. */
  debianPackages(): Promise<Array<{ name: string; version: string; isAsked: boolean }>> {
    return this.packages.installed()
  }

  /** Ends Docker, so that its disk holds everything. Answers with the file of that disk, or null when Docker never started. */
  async endDocker(): Promise<string | null> {
    await this.containers.stop()
    return this.containers.diskFile()
  }

  onState(listener: (state: WorkspaceMachineState) => void): void {
    this.listeners.add(listener)
  }

  private tell(): void {
    this.use?.look()
    const state = this.state()
    for (const listener of this.listeners) listener(state)
  }

  /** Once the runner serves. */
  async goOn(): Promise<void> {
    await this.containers.goOn()
  }

  async shutdown(): Promise<void> {
    await Promise.all([this.containers.shutdown(), this.packages.shutdown()])
    this.use?.shutdown()
  }
}
