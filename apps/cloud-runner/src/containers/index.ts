/**
 * What the runner has of MCH-5: Docker in the workspace (`containers.ts`), as `index.ts` puts it together, and the host of
 * the channels `containers` (`@nexgile/server-core/handlers/rpc/containers`).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RunnerContainers } from '@nexgile/platform-client/internal'
import type { InboundSocket } from '@nexgile/server-core/dev-servers/port-router'
import type { IContainersHost } from '@nexgile/server-core/handlers'
import { CONTAINERS_LIMITS, type WorkspaceMachineState } from '@nexgile/shared/protocol'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { logEvent } from '../log.ts'
import { CONTAINERS_MESSAGES, WorkspaceContainers, type WorkspaceContainersOptions } from './containers.ts'
import { dockerDiskFolder, engineInstalled, RUNNER_DOCKER_FOLDER } from './folder.ts'

export interface WorkspaceMachineOptions {
  launch: CommandLauncher
  dataDir: string
  configDir: string
  workspaceRoot: string
  memoryMb: number | null
  commandNproc: number | null
  extraCertificates: string | undefined
  /** Without a platform (a development runner) nobody says what is on: it is. */
  hasPlatform: boolean
  timeScale: number
  /** For the tests. */
  containers?: Partial<WorkspaceContainersOptions>
}

const WITHOUT_PLATFORM: RunnerContainers = { isOn: true, memoryMb: CONTAINERS_LIMITS.memoryMb.usual, diskGb: CONTAINERS_LIMITS.diskGb.usual }

/** Why this machine cannot have Docker; null: it can. */
export function whyNoContainers(arch: string = process.arch, isInstalled: () => boolean = engineInstalled): string | null {
  if (arch !== 'x64') return CONTAINERS_MESSAGES.processor
  return isInstalled() ? null : CONTAINERS_MESSAGES.image
}

export class WorkspaceMachine implements IContainersHost {
  readonly containers: WorkspaceContainers
  private readonly offerFile: string
  private readonly listeners = new Set<(state: WorkspaceMachineState) => void>()

  constructor(options: WorkspaceMachineOptions) {
    this.offerFile = join(options.configDir, 'containers-offer.json')
    this.containers = new WorkspaceContainers({
      launch: options.launch,
      unsupported: whyNoContainers(),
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
    this.containers.onState(() => this.tell())
    // What the last run of this workspace was told: a terminal that opens before the first heartbeat's answer has `docker`
    this.containers.setOffer(options.hasPlatform ? this.keptOffer() : WITHOUT_PLATFORM)
  }

  /** What each heartbeat's answer says; undefined while the organisation has no Docker in workspaces. */
  onHeartbeat(offer: RunnerContainers | undefined): void {
    const text = JSON.stringify(offer ?? null)
    if (text !== JSON.stringify(this.keptOffer())) {
      try {
        writeFileSync(this.offerFile, `${text}\n`, { mode: 0o600 })
      } catch (error) {
        logEvent('containers.offer', { result: 'not_kept', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
      }
    }
    this.containers.setOffer(offer ?? null)
  }

  private keptOffer(): RunnerContainers | null {
    try {
      return JSON.parse(readFileSync(this.offerFile, 'utf8')) as RunnerContainers | null
    } catch {
      return null
    }
  }

  /** For the port router: the open ports of containers are reached through one socket, whichever command asks. */
  inboundSockets(): InboundSocket[] {
    const ports = this.containers.portsSocket()
    return ports ? [{ owner: 'docker', terminalId: 'docker', socket: ports.socket, startedAt: ports.startedAt }] : []
  }

  state(): WorkspaceMachineState {
    return { docker: this.containers.state(), packages: { status: 'off', names: [], bytes: 0 } }
  }

  async setOn(isOn: boolean): Promise<WorkspaceMachineState> {
    this.containers.setTurnedOn(isOn)
    if (!isOn) await this.containers.stop()
    return this.state()
  }

  async reset(): Promise<WorkspaceMachineState> {
    await this.containers.reset()
    return this.state()
  }

  async addPackages(_names: readonly string[]): Promise<WorkspaceMachineState> {
    throw new Error('not yet')
  }

  async removePackages(_names: readonly string[]): Promise<WorkspaceMachineState> {
    throw new Error('not yet')
  }

  onState(listener: (state: WorkspaceMachineState) => void): void {
    this.listeners.add(listener)
  }

  private tell(): void {
    const state = this.state()
    for (const listener of this.listeners) listener(state)
  }

  /** Once the runner serves. */
  async goOn(): Promise<void> {
    await this.containers.goOn()
  }

  async shutdown(): Promise<void> {
    await this.containers.shutdown()
  }
}
