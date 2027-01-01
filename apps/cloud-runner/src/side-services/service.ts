/**
 * Databases beside the workspace (MCH-6, docs/cloud/databases-in-a-workspace.md): PostgreSQL, MySQL and Redis from the runner's image, one server of each for all commands of
 * this workspace, and in it a database for each thread. Commands find them at `localhost` and in variables such as `DATABASE_URL`; nothing outside the workspace reaches them,
 * because the servers have no network and answer at Unix sockets only.
 *
 * What somebody chose is in `<data>/side-services/settings/services.json`, with the passwords of this workspace. The files of the servers are in `<data>/side-services/data`.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  choiceProblem, SIDE_SERVICE_KINDS, SIDE_SERVICE_LIMITS, SIDE_SERVICE_NAMES, sideDatabaseName, sideServiceVariables, usualChoice,
  type SideServiceChoice, type SideServiceKind, type SideServiceProblem, type SideServicesState,
} from '@nexgile/shared/protocol'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent } from '../log.ts'
import { DATABASES_HOME, offerClients, offerPorts, prepareServicesFolder, RUNNER_SERVICES_FOLDER, servicesDataFolder, servicesFiles, writeVariables, type ServicesFiles } from './folder.ts'
import { Gate } from './gate.ts'
import { OneService, type OneServiceOptions, type Passwords } from './one-service.ts'

const SWEEP_MS = 10 * 60_000
const HEARD_MS = 60_000
const NOT_OFFERED = 'This organisation has no databases beside its workspaces.'

export type SideServiceAction = 'on' | 'off' | 'changed' | 'emptied'

export interface SideServicesOptions {
  launch: CommandLauncher
  dataDir: string
  workspaceId: string
  workspaceRoot: string
  /** The folders of the threads that work in a copy of the code. */
  worktrees: string
  /** The organisation has them. */
  isOffered(): boolean
  /** Why this machine cannot have them; null: it can. */
  unsupported: string | null
  runScript: OneServiceOptions['runScript']
  /** The ports that containers of the workspace have open. */
  containerPorts(): readonly number[]
  /** For the audit log. */
  tell?(event: RunnerEventEntry): void
  root?: string
  home?: string
  timeScale?: number
  now?: () => number
  engine?: OneServiceOptions['engine']
}

interface Settings {
  workspaceId: string
  passwords: Passwords
  services: Partial<Record<SideServiceKind, SideServiceChoice>>
}

/** Who chooses on the page hears it there before it is sent. */
const PROBLEMS: Readonly<Record<SideServiceProblem, string>> = {
  version: 'There is no such version of it here.',
  port: 'A port is a number from 1024 to 65535.',
  portTaken: 'Another database has this port.',
  fill: 'The file that fills it is named from the folder of the workspace, without “..”.',
  variable: 'The name of a variable has letters, digits and underscores, begins with no digit, and is none that decides how programs run.',
  variables: `One has at most ${SIDE_SERVICE_LIMITS.variables} more variables.`,
  variableTwice: 'Two databases cannot put their address into the same variable.',
}

export class ChoiceError extends Error {}

const isSameChoice = (a: SideServiceChoice, b: SideServiceChoice): boolean =>
  a.isOn === b.isOn && a.version === b.version && a.port === b.port && a.fill === b.fill && a.variables.join() === b.variables.join()

/** It stands in addresses, in lines of shells and in statements: nothing in it has a meaning there. */
const password = (): string => randomBytes(24).toString('hex')

export class SideServices {
  readonly files: ServicesFiles
  private readonly gate: Gate
  private readonly settingsFile: string
  private settings: Settings
  private readonly services: Record<SideServiceKind, OneService>
  private readonly listeners = new Set<(state: SideServicesState) => void>()
  private readonly sweeper: ReturnType<typeof setInterval>
  private wasOffered = false
  private printed: ((line: string) => void) | null = null
  private ending: Promise<void> | null = null
  private isTelling = false

  constructor(private readonly o: SideServicesOptions) {
    const folder = servicesDataFolder(o.dataDir)
    this.files = servicesFiles(o.root ?? RUNNER_SERVICES_FOLDER)
    this.settingsFile = join(folder, 'settings', 'services.json')
    this.settings = this.read()
    // Written at once: the servers get these passwords at their next start, and keep them
    if (Object.keys(this.settings.services).length > 0) this.write()
    const one = (kind: SideServiceKind) => new OneService({
      kind, launch: o.launch, home: o.home ?? DATABASES_HOME, files: this.files, data: join(folder, 'data', kind), workspaceId: o.workspaceId, passwords: this.settings.passwords,
      workspaceRoot: o.workspaceRoot, runScript: o.runScript, changed: () => this.changed(), printed: line => this.printed?.(line), now: o.now ?? Date.now, timeScale: o.timeScale ?? 1, ...(o.engine ? { engine: o.engine } : {}),
    }, this.settings.services[kind] ?? usualChoice(kind))
    this.services = { postgres: one('postgres'), mysql: one('mysql'), redis: one('redis') }
    this.gate = new Gate({
      socket: this.files.portsSocket,
      at: (port) => {
        const kind = this.isUsable && SIDE_SERVICE_KINDS.find(k => this.services[k].choice.isOn && this.services[k].choice.port === port)
        return kind ? { kind, socketFor: database => this.services[kind].socketFor(database), lease: database => this.services[kind].lease(database) } : null
      },
      failed: error => logEvent('side_services.failed', { reason: error.message.slice(0, 300) }, 'error'),
    })
    this.sweeper = setInterval(() => void this.sweep(), SWEEP_MS * (o.timeScale ?? 1))
    this.sweeper.unref?.()
  }

  /** Before the first command. */
  async prepare(): Promise<void> {
    prepareServicesFolder(this.files)
    if (this.o.unsupported === null) await this.gate.listen()
    this.look()
  }

  private get isUsable(): boolean {
    return this.o.isOffered() && this.o.unsupported === null
  }

  private mustBeUsable(): void {
    if (!this.isUsable) throw new Error(this.o.unsupported ?? NOT_OFFERED)
  }

  /** The organisation's switch may have changed. */
  look(): void {
    const isOffered = this.isUsable
    this.offer()
    if (isOffered !== this.wasOffered) {
      this.wasOffered = isOffered
      // What was chosen stays, for the day on which the organisation has them again
      for (const kind of SIDE_SERVICE_KINDS) {
        const choice = this.settings.services[kind]
        if (choice?.isOn) void this.services[kind].choose({ ...choice, isOn: isOffered }).catch(() => undefined)
      }
    }
    this.changed()
  }

  private offer(): void {
    const on = this.isUsable ? this.chosen().filter(one => one.isOn) : []
    offerPorts(this.files, on.map(one => one.port))
    offerClients(this.files, this.o.home ?? DATABASES_HOME, Object.fromEntries(on.map(one => [one.kind, one])))
    writeVariables(this.files, sideServiceVariables(on, this.settings.passwords.app))
  }

  private chosen(): Array<SideServiceChoice & { kind: SideServiceKind }> {
    return SIDE_SERVICE_KINDS.map(kind => ({ ...(this.settings.services[kind] ?? usualChoice(kind)), kind }))
  }

  state(): SideServicesState {
    if (!this.o.isOffered()) return { isOffered: false, services: [] }
    const chosen = this.chosen()
    const names = sideServiceVariables(chosen, '')
    const taken = new Set(this.o.containerPorts())
    return {
      isOffered: true,
      services: chosen.map((choice) => {
        const state = { ...this.services[choice.kind].state(), ...choice, names: names.filter(one => one.kind === choice.kind).map(one => one.name) }
        if (this.o.unsupported !== null) return { ...state, status: 'unsupported' as const, reason: this.o.unsupported }
        return { ...state, ...(choice.isOn && taken.has(choice.port) ? { sharesPort: true } : {}) }
      }),
    }
  }

  log(kind: SideServiceKind): string[] {
    return this.services[kind].log()
  }

  /** What somebody chose for one. Answers at once; what follows from it is in the state. */
  set(kind: SideServiceKind, choice: SideServiceChoice, by?: string, seen?: SideServiceChoice): SideServicesState {
    this.mustBeUsable()
    const before = this.settings.services[kind] ?? usualChoice(kind)
    if (seen && !isSameChoice(seen, before)) throw new ChoiceError(`Somebody else changed ${SIDE_SERVICE_NAMES[kind]} meanwhile. Look at what stands there now, and choose again.`)
    const problem = choiceProblem(kind, choice, this.settings.services)
    if (problem) throw new ChoiceError(PROBLEMS[problem])
    this.settings.services[kind] = choice
    this.write()
    this.offer()
    void this.services[kind].choose(choice, true).then(() => undefined, () => {
      // A version that the data could not go to is not chosen any more
      const { version } = this.services[kind].choice
      if (version === this.settings.services[kind]!.version) return
      this.settings.services[kind] = { ...this.settings.services[kind]!, version }
      this.write()
      this.changed()
    })
    if (!isSameChoice(before, choice)) this.tell(kind, before.isOn === choice.isOn ? 'changed' : choice.isOn ? 'on' : 'off', choice.version, by)
    return this.state()
  }

  private tell(service: SideServiceKind, change: SideServiceAction, version: string, by: string | undefined): void {
    this.o.tell?.({ id: randomUUID(), type: 'side_service.changed', at: new Date().toISOString(), ...(by ? { userId: by } : {}), data: { service, change, version } })
  }

  /** Everything in it goes, of all threads; it is filled again as at the beginning. */
  empty(kind: SideServiceKind, by?: string): SideServicesState {
    this.mustBeUsable()
    void this.services[kind].empty().catch(() => undefined)
    this.tell(kind, 'emptied', this.services[kind].choice.version, by)
    return this.state()
  }

  /** For the build of an environment: null once they can be had. The first answer of the platform says whether the organisation has them. */
  async whyNot(waitMs = HEARD_MS): Promise<string | null> {
    if (this.o.unsupported !== null) return this.o.unsupported
    for (const until = Date.now() + waitMs * (this.o.timeScale ?? 1); !this.o.isOffered(); await new Promise(resolve => setTimeout(resolve, 100))) {
      if (Date.now() > until) return NOT_OFFERED
    }
    return null
  }

  /** For an environment that is built ahead: those that its description names are there before its steps, filled. Throws with the reason. */
  async have(wanted: Partial<Record<SideServiceKind, Partial<SideServiceChoice>>>, say: (line: string) => void = () => undefined, signal?: AbortSignal): Promise<void> {
    for (const [kind, some] of Object.entries(wanted) as Array<[SideServiceKind, Partial<SideServiceChoice>]>) {
      signal?.throwIfAborted()
      const choice = { ...usualChoice(kind), ...some, isOn: true }
      const stop = () => { void this.services[kind].choose({ ...choice, isOn: false }).catch(() => undefined) }
      signal?.addEventListener('abort', stop, { once: true })
      this.printed = say
      try {
        this.set(kind, choice)
        // The file comes with the checkout, which is there
        await this.services[kind].choose(choice, true)
        // Stopped meanwhile, it is off, and that went well
        signal?.throwIfAborted()
      } catch (error) {
        signal?.throwIfAborted()
        throw new Error(`${SIDE_SERVICE_NAMES[kind]}: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        this.printed = null
        signal?.removeEventListener('abort', stop)
      }
      const { filled } = this.services[kind].state()
      if (filled?.error) throw new Error(`${SIDE_SERVICE_NAMES[kind]}: ${filled.path}: ${filled.error}`)
    }
  }

  /** Which are on, for what an agent is told; null: this workspace cannot have any. */
  running(): Array<{ kind: SideServiceKind; name: string; version: string; port: number; variables: string[] }> | null {
    if (!this.isUsable) return null
    const on = this.chosen().filter(one => one.isOn)
    const names = sideServiceVariables(on, '')
    return on.map(({ kind, version, port }) => ({ kind, name: SIDE_SERVICE_NAMES[kind], version, port, variables: names.filter(one => one.kind === kind).map(one => one.name) }))
  }

  onState(listener: (state: SideServicesState) => void): void {
    this.listeners.add(listener)
  }

  private changed(): void {
    // Many changes of one moment are one
    if (this.isTelling || this.listeners.size === 0) return
    this.isTelling = true
    setTimeout(() => {
      this.isTelling = false
      const state = this.state()
      for (const listener of this.listeners) listener(state)
    }, 20)
  }

  private async sweep(): Promise<void> {
    if (!existsSync(this.o.worktrees)) return
    const named = new Set(readdirSync(this.o.worktrees).map(sideDatabaseName))
    for (const kind of SIDE_SERVICE_KINDS) await this.services[kind].sweep(named).catch(() => undefined)
  }

  /** Every server has written everything and ended: the disk is copied, or the runner goes. */
  shutdown(): Promise<void> {
    clearInterval(this.sweeper)
    this.ending ??= (async () => {
      const at = Date.now()
      await this.gate.close()
      const running = SIDE_SERVICE_KINDS.filter(kind => this.services[kind].isRunning)
      await Promise.all(SIDE_SERVICE_KINDS.map(kind => this.services[kind].close()))
      if (running.length > 0) logEvent('side_services.stopped', { kinds: running.join(), ms: Date.now() - at })
    })()
    return this.ending
  }

  private read(): Settings {
    let kept: Partial<Settings> = {}
    try {
      kept = JSON.parse(readFileSync(this.settingsFile, 'utf8')) as Partial<Settings>
    } catch { /* Nobody chose anything yet */ }
    const services: Settings['services'] = {}
    for (const kind of SIDE_SERVICE_KINDS) {
      const choice = kept.services?.[kind] ? { ...usualChoice(kind), ...kept.services[kind] } : null
      // A version that only a newer image has stays chosen: its files are of no use to another one, and `one-service.ts` says so
      if (choice && [null, 'version'].includes(choiceProblem(kind, choice, services))) services[kind] = choice
    }
    // The disk of another workspace: its passwords stay there
    const isOwn = kept.workspaceId === this.o.workspaceId && !!kept.passwords?.app && !!kept.passwords.admin
    return { workspaceId: this.o.workspaceId, passwords: isOwn ? kept.passwords! : { app: password(), admin: password() }, services }
  }

  private write(): void {
    mkdirSync(join(this.settingsFile, '..'), { recursive: true, mode: 0o700 })
    writeFileSync(`${this.settingsFile}.next`, `${JSON.stringify(this.settings, null, 2)}\n`, { mode: 0o600 })
    renameSync(`${this.settingsFile}.next`, this.settingsFile)
  }
}
