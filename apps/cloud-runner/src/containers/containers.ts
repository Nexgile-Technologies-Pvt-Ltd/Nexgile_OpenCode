/**
 * Docker in the workspace (MCH-5): one engine for all commands, terminals and agents. This module says whether there is one
 * and holds the socket: the engine starts with the first `docker` command, and ends 10 minutes after the last one when no
 * container runs. `engine.ts` runs it, `folder.ts` is what the commands see. docs/cloud/docker-in-a-workspace.md describes
 * the whole, docs/adr/0050-docker-in-a-workspace.md why it is built so.
 */
import { existsSync, readFileSync, rmSync, statSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { RunnerContainers } from '@nexgile/platform-client/internal'
import { CONTAINERS_LIMITS, hasContainers, type ContainersState, type ContainersStatus } from '@nexgile/shared/protocol'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { logEvent } from '../log.ts'
import { EngineFailed, EngineProcess, type EngineSettings, type EngineUsage } from './engine.ts'
import { WORKSPACE_OWN_FOLDERS } from '../own-folders.ts'
import { clearPorts, dockerFiles, ENGINE_HOME, offerPrograms, prepareFolder, RUNNER_DOCKER_FOLDER, type DockerFiles } from './folder.ts'

const DISK_FILE = 'docker.img'
const MB = 1024 * 1024
const GB = 1024 * MB
const SWEEP_MS = 5_000
/** What the containers have to end when the runner stops, which has other things to do in its 25 seconds. */
const SHUTDOWN_SECONDS = 6
/** The workspace's commands go on to start programs while containers have taken all that they may. */
const KEPT_FOR_COMMANDS = 400
const LEAST_PROCESSES = 256
const MOST_CPUS = 4
/** The proxy inside the engine's sandbox (`SANDBOX_PROXY_PORT`). */
const PROXY = 'http://127.0.0.1:3128'
/** Any that every client of today speaks: what it asks next is refused. */
const PING_VERSION = '1.44'
const SYSTEM_CERTIFICATES = '/etc/ssl/certs/ca-certificates.crt'

export const CONTAINERS_MESSAGES = {
  notAllowed: 'Docker is turned off for your organisation. An Owner or Admin can turn it on under Settings, Workspaces.',
  turnedOff: 'Docker is turned off in this workspace. You can turn it on under Settings, Environment, Docker.',
  processor: 'Docker is not available in this workspace: its machine has an ARM processor, and Docker needs one of the kind x86-64.',
  image: 'Docker is not available in this workspace: its image was made without Docker. A newer version of the image has it.',
  tooSmall: (needs: number) => `This workspace has too little memory for Docker, which needs ${needs} MB for itself. Choose a larger size for the workspace.`,
} as const

export interface WorkspaceContainersOptions {
  launch: CommandLauncher
  /** Null: this machine can have Docker; else why it cannot, in words. */
  unsupported: string | null
  /** The workspace's memory in MB; null when it has no limit. */
  memoryMb: number | null
  /** The process cap of the workspace's commands. */
  commandNproc: number | null
  /** Where the disk of Docker lies, on the workspace's volume. */
  diskFolder: string
  /** Where the workspace says that it wants no Docker. */
  settingsFile: string
  /** Containers may write all of it but the runner's own folders. */
  workspaceRoot: string
  /** More folders that containers may write: the worktrees of the threads. */
  writable: readonly string[]
  /** Files of certificates beside the system's, looked at when Docker starts. One that is not there counts as none. */
  extraCertificates?: readonly string[]
  folder?: string
  home?: string
  program?: string
  now?: () => number
  timeScale?: number
}

export class WorkspaceContainers {
  readonly files: DockerFiles
  private readonly home: string
  private readonly now: () => number
  private readonly scale: number
  private readonly listeners = new Set<(state: ContainersState) => void>()
  private readonly sweeper: ReturnType<typeof setInterval>
  private offer: RunnerContainers | null = null
  private isTurnedOff: boolean
  private server: Server | null = null
  private engine: EngineProcess | null = null
  private starting: Promise<EngineProcess> | null = null
  private ending: Promise<void> | null = null
  /** With which limits the engine runs. */
  private runsWith = ''
  private failure = ''
  /** It ended by itself, and nobody was told yet. */
  private untold = ''
  private usage: EngineUsage | null = null
  private notedRunning: boolean | null = null
  private ports: number[] = []
  private readonly open = new Set<Socket>()
  private usedAt: number
  private startedAt = 0
  private told = ''

  constructor(private readonly options: WorkspaceContainersOptions) {
    this.files = dockerFiles(options.folder ?? RUNNER_DOCKER_FOLDER)
    this.home = options.home ?? ENGINE_HOME
    this.now = options.now ?? Date.now
    this.scale = options.timeScale ?? 1
    this.usedAt = this.now()
    this.isTurnedOff = readTurnedOff(options.settingsFile)
    prepareFolder(this.files)
    this.sweeper = setInterval(() => this.sweep(), Math.max(200, SWEEP_MS * this.scale))
    this.sweeper.unref()
  }

  // -- Whether there is Docker -------------------------------------------------------

  /** What the platform says at each heartbeat: null while the organisation has no Docker in workspaces. */
  setOffer(offer: RunnerContainers | null): void {
    if (JSON.stringify(offer) === JSON.stringify(this.offer)) return
    this.offer = offer
    this.changed()
  }

  /** The switch of this workspace; whether that changed it. */
  setTurnedOn(isOn: boolean): boolean {
    if (this.isTurnedOff === !isOn) return false
    saveFileSync(this.options.settingsFile, `${JSON.stringify({ isOff: !isOn })}\n`, 0o600)
    this.isTurnedOff = !isOn
    this.changed()
    return true
  }

  /** Why this machine cannot have Docker, whatever anybody chose; null: it can. */
  whyNot(): string | null {
    const { least } = CONTAINERS_LIMITS.memoryMb
    return this.options.unsupported ?? (this.memoryMb < least ? CONTAINERS_MESSAGES.tooSmall(least) : null)
  }

  private get status(): ContainersStatus {
    if (!this.offer) return 'off'
    if (!this.offer.isOn) return 'not-allowed'
    if (this.options.unsupported) return 'unsupported'
    if (this.memoryMb < CONTAINERS_LIMITS.memoryMb.least) return 'too-small'
    if (this.isTurnedOff) return 'turned-off'
    if (this.engine) return 'running'
    if (this.starting) return 'starting'
    return this.failure ? 'failed' : 'ready'
  }

  private get reason(): string {
    switch (this.status) {
      case 'not-allowed': return CONTAINERS_MESSAGES.notAllowed
      case 'turned-off': return CONTAINERS_MESSAGES.turnedOff
      case 'unsupported': return this.options.unsupported!
      case 'too-small': return CONTAINERS_MESSAGES.tooSmall(CONTAINERS_LIMITS.memoryMb.least)
      case 'failed': return this.failure
      default: return ''
    }
  }

  private get memoryMb(): number {
    const { memoryMb } = this.options
    return Math.floor(Math.min(this.offer?.memoryMb ?? CONTAINERS_LIMITS.memoryMb.usual, memoryMb === null ? Infinity : memoryMb * CONTAINERS_LIMITS.shareOfMemory))
  }

  private get disk(): string {
    return join(this.options.diskFolder, DISK_FILE)
  }

  state(): ContainersState {
    const { status, reason } = this
    return {
      status,
      ...(reason ? { reason } : {}),
      memoryMb: this.memoryMb,
      diskGb: this.offer?.diskGb ?? CONTAINERS_LIMITS.diskGb.usual,
      diskBytes: takenBy(this.disk),
      ...(this.engine && this.usage ? { containers: Math.max(0, this.usage.containers), memoryBytes: this.usage.memoryUsed } : {}),
      ports: [...this.ports],
    }
  }

  /** Null before Docker's first start. */
  diskFile(): string | null {
    return existsSync(this.disk) ? this.disk : null
  }

  onState(listener: (state: ContainersState) => void): void {
    this.listeners.add(listener)
  }

  /** For the port router: the socket through which the ports of containers are reached. */
  portsSocket(): { socket: string; startedAt: number } | null {
    return this.engine && this.ports.length > 0 ? { socket: this.files.portsSocket, startedAt: this.startedAt } : null
  }

  private changed(): void {
    const { status, reason } = this
    const isUsable = hasContainers(status)
    offerPrograms(this.files, isUsable ? { from: join(this.home, 'client') } : reason ? { refuse: reason } : null)
    if (isUsable) this.listen()
    else void this.withdraw()
    this.tell()
  }

  private tell(): void {
    const state = this.state()
    // The disk and the memory change all the time: a tenth of a GB is told
    const said = JSON.stringify({ ...state, diskBytes: Math.round(state.diskBytes / GB * 10), memoryBytes: Math.round((state.memoryBytes ?? 0) / GB * 10) })
    if (said === this.told) return
    this.told = said
    for (const listener of this.listeners) listener(state)
  }

  // -- The socket --------------------------------------------------------------------

  private listen(): void {
    if (this.server) return
    rmSync(this.files.socket, { force: true })
    const server = createServer({ allowHalfOpen: true, pauseOnConnect: true }, socket => void this.serve(socket))
    server.on('error', (error) => {
      logEvent('containers.socket', { result: 'failed', reason: error.message.slice(0, 300) }, 'error')
      if (this.server === server) this.server = null
    })
    server.listen(this.files.socket, () => {
      if (this.server === server) chmodSync(this.files.socket, 0o600)
    })
    this.server = server
  }

  private async withdraw(): Promise<void> {
    const server = this.server
    this.server = null
    if (server) {
      server.close()
      rmSync(this.files.socket, { force: true })
    }
    this.untold = ''
    this.failure = ''
    await this.stop()
  }

  private async serve(client: Socket): Promise<void> {
    this.open.add(client)
    this.usedAt = this.now()
    client.on('error', () => client.destroy())
    client.once('close', () => {
      this.open.delete(client)
      this.usedAt = this.now()
    })
    const head = this.untold ? await this.tellOf(client) : Buffer.alloc(0)
    if (!head) return
    try {
      await this.start()
    } catch (error) {
      return refuse(client, `Docker could not start in this workspace: ${messageOf(error)}`)
    }
    const engine = connect({ path: this.files.api, allowHalfOpen: true })
    engine.once('connect', () => {
      if (head.length > 0) engine.write(head)
      client.pipe(engine)
      engine.pipe(client)
      client.resume()
    })
    engine.on('error', () => client.destroy())
    client.on('close', () => { if (!engine.writableEnded) engine.destroy() })
    engine.on('close', () => { if (!client.writableEnded) client.destroy() })
  }

  /**
   * It ended by itself: the next command hears it, once. A client asks first whether anybody is there, and shows nothing of
   * that answer, so its question is only answered and the sentence waits for what it asks then. Null: answered; else what
   * another one has sent already, who asked at the same time.
   */
  private async tellOf(client: Socket): Promise<Buffer | null> {
    void this.start().catch(() => undefined)
    const asked = await firstBytes(client)
    if (/^(?:GET|HEAD) (?:\/v[\d.]+)?\/_ping /.test(asked.toString('latin1'))) {
      client.end(`HTTP/1.1 200 OK\r\nApi-Version: ${PING_VERSION}\r\nOstype: linux\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
      return null
    }
    const why = this.untold
    if (!why) return asked
    this.untold = ''
    refuse(client, `Docker had ended by itself (${why}), and its containers with it. It starts again now: run the command once more.`)
    return null
  }

  // -- The engine --------------------------------------------------------------------

  /** Starts Docker, unless it runs or starts already; resolves once it answers. */
  async start(): Promise<void> {
    while (this.ending) await this.ending
    if (this.engine) return
    if (!hasContainers(this.status)) throw new Error(this.reason || 'There is no Docker in this workspace.')
    this.starting ??= this.launch().finally(() => { this.starting = null })
    const starting = this.starting
    this.tell()
    await starting
  }

  private async launch(): Promise<EngineProcess> {
    const { options, files } = this
    const limits = this.limits()
    this.failure = ''
    this.usage = null
    try {
      const own = WORKSPACE_OWN_FOLDERS.map(folder => join(options.workspaceRoot, folder))
      // What is not there yet could not be kept from a container that makes it
      for (const folder of [options.diskFolder, ...options.writable, ...own]) mkdirSync(folder, { recursive: true, mode: 0o700 })
      clearPorts(files)
      const settings: EngineSettings = {
        kernel: join(this.home, 'bin/linux'),
        disk: this.disk,
        diskMiB: limits.diskGb * 1024,
        memoryMiB: limits.memoryMb,
        cpus: Math.min(MOST_CPUS, availableParallelism()),
        proxy: PROXY,
        sockets: files.engine,
        ports: files.ports,
        ...this.certificates(),
      }
      const engine = await EngineProcess.start({
        launch: options.launch,
        program: options.program ?? join(this.home, 'bin/nexgile-engine'),
        settings,
        writable: [options.workspaceRoot, ...options.writable, options.diskFolder, files.engine, files.ports],
        readable: own,
        nproc: options.commandNproc === null ? null : Math.max(LEAST_PROCESSES, options.commandNproc - KEPT_FOR_COMMANDS),
        events: {
          ports: (ports) => {
            this.ports = ports
            this.tell()
          },
          usage: (usage) => {
            this.usage = usage
            if (usage.containers > 0) this.usedAt = this.now()
            this.noteRunning(usage.containers > 0)
            this.tell()
          },
          refused: host => logEvent('containers.host_refused', { host: host.host, port: host.port, reason: host.reason ?? null }, 'info'),
          ended: (why, lastWords) => this.ended(why, lastWords),
        },
      })
      this.engine = engine
      this.runsWith = JSON.stringify(limits)
      this.startedAt = this.now()
      this.usedAt = this.now()
      logEvent('containers.started', { ms: engine.startedInMs, memoryMb: limits.memoryMb, diskGb: limits.diskGb })
      // Turned off while it started
      if (!hasContainers(this.status)) void this.stop()
      this.tell()
      return engine
    } catch (error) {
      this.failure = messageOf(error)
      logEvent('containers.ended', { result: 'not_started', reason: this.failure, ...saidLast(error instanceof EngineFailed ? error.lastWords : '') }, 'error')
      this.gone()
      throw error
    }
  }

  private limits(): { memoryMb: number; diskGb: number } {
    return { memoryMb: this.memoryMb, diskGb: this.offer?.diskGb ?? CONTAINERS_LIMITS.diskGb.usual }
  }

  /** Docker takes one file with all certificates. */
  private certificates(): { certificates?: string } {
    const extra = (this.options.extraCertificates ?? []).filter(file => existsSync(file))
    if (extra.length === 0) return {}
    try {
      const all = join(this.files.engine, 'certificates.pem')
      writeFileSync(all, [SYSTEM_CERTIFICATES, ...extra].map(file => `${readFileSync(file, 'utf8').trimEnd()}\n`).join(''))
      return { certificates: all }
    } catch (error) {
      logEvent('containers.certificates', { result: 'failed', reason: messageOf(error) }, 'warn')
      return {}
    }
  }

  private ended(why: string, lastWords: string): void {
    logEvent('containers.ended', { result: 'failed', reason: why, ...saidLast(lastWords) }, 'error')
    this.failure = why
    this.untold = why
    this.gone()
  }

  private gone(): void {
    this.engine = null
    this.usage = null
    this.notedRunning = null
    this.ports = []
    clearPorts(this.files)
    this.tell()
  }

  /** Ends Docker and its containers; the socket stays, so the next `docker` command starts it again. */
  stop(how: 'stop' | 'kill' = 'stop', seconds?: number): Promise<void> {
    this.ending ??= (async () => {
      try {
        const engine = this.engine ?? await this.starting?.catch(() => null)
        if (!engine) return
        if (how === 'kill') await engine.kill()
        else await engine.stop(seconds)
        for (const client of this.open) client.destroy()
        logEvent('containers.ended', { result: 'stopped' })
        this.gone()
      } finally {
        this.ending = null
      }
    })()
    return this.ending
  }

  /** Deletes all images, containers and volumes. */
  async reset(): Promise<void> {
    while (this.starting || this.ending) await (this.ending ?? this.starting?.catch(() => null))
    await this.stop('kill')
    for (const file of [this.disk, this.runningFile]) rmSync(file, { force: true })
    this.failure = ''
    this.untold = ''
    logEvent('containers.reset', { result: 'ok' })
    this.tell()
  }

  private sweep(): void {
    if (!this.engine || this.ending) return
    const isUsed = this.open.size > 0 || (this.usage?.containers ?? 1) !== 0
    if (isUsed) return
    // New limits are there with the next start
    if (this.now() - this.usedAt >= CONTAINERS_LIMITS.unusedMs * this.scale || this.runsWith !== JSON.stringify(this.limits())) void this.stop()
  }

  /**
   * After a start of the runner: containers ran when it stopped, so Docker starts, and with it those that a project wants to
   * run always (`restart: always` and `unless-stopped`). The others wait for `docker compose up`, as after every restart of
   * a computer.
   */
  async goOn(): Promise<void> {
    if (!existsSync(this.runningFile) || !hasContainers(this.status)) return
    rmSync(this.runningFile, { force: true })
    await this.start().catch(() => undefined)
  }

  private get runningFile(): string {
    return join(this.options.diskFolder, 'running')
  }

  private noteRunning(isRunning: boolean): void {
    // While Docker ends, so do its containers: they ran until then
    if (this.ending || this.notedRunning === isRunning) return
    this.notedRunning = isRunning
    if (isRunning) writeFileSync(this.runningFile, '')
    else rmSync(this.runningFile, { force: true })
  }

  /** The runner stops: everything is written to the disk. */
  async shutdown(): Promise<void> {
    clearInterval(this.sweeper)
    const server = this.server
    this.server = null
    server?.close()
    rmSync(this.files.socket, { force: true })
    await this.stop('stop', SHUTDOWN_SECONDS)
  }
}

/** What a client sends first; nothing when it goes, or says nothing for a while. */
function firstBytes(client: Socket): Promise<Buffer> {
  return new Promise((resolve) => {
    const done = (bytes = Buffer.alloc(0)) => {
      clearTimeout(timer)
      client.off('data', done)
      client.pause()
      resolve(bytes)
    }
    const timer = setTimeout(done, 5_000)
    client.once('data', done)
    client.once('close', () => done())
    client.resume()
  })
}

/** Docker's client shows the `message` of an answer. */
function refuse(client: Socket, message: string): void {
  const body = JSON.stringify({ message })
  client.resume()
  client.end(`HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
}

/** What a file with holes takes of the disk. */
function takenBy(file: string): number {
  try {
    return statSync(file).blocks * 512
  } catch {
    return 0
  }
}

function readTurnedOff(file: string): boolean {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { isOff?: unknown }).isOff === true
  } catch {
    return false
  }
}

/** What the small machine wrote before it ended is the only trace of why: for whoever reads the runner's log. */
const saidLast = (lastWords: string): { lastWords?: string } => lastWords ? { lastWords } : {}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 500)
