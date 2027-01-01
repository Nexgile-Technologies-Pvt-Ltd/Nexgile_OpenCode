/**
 * MCH-11 (#2336): the runners of a machine without containers (`RunnerProvider`, as for Docker in ../machine.ts). The names of runners and disks are those of the Docker
 * provider, so the platform sees no difference. A runner is a program with a keeper of its own (./keeper.ts), its disk a folder (./disks.ts).
 *
 * What a container gives and this does not: no limit of processors and memory for one workspace, no system of its own for it, and no wall between two workspaces of this
 * machine, which work as the same account. So such a machine is for people who are trusted alike, and the platform says so where somebody chooses it.
 */
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { MACHINE_PLATFORM_URL } from '../../../platform-api/src/modules/own-machines/wire/messages.ts'
import { BOOTSTRAP_FILE_NAME, CONTAINER_PREFIX, containerName, volumeName } from '../../../platform-api/src/modules/runners/providers/docker.ts'
import type { ManagedRunner, RunnerProvider, RunnerSpec, RunnerStatus } from '../../../platform-api/src/modules/runners/provider.ts'
import { gatewayEnv } from '../../../../infra/runner/security/docker-egress.ts'
import { OWN_SYSTEM_ENV } from '@nexgile/shared/sandbox/own-system'
import type { Doors } from '../doors.ts'
import { gatewayVariables } from '../egress.ts'
import { TLS } from '../machine.ts'
import { Refusal } from '../refusal.ts'
import type { CompanyProxy, Settings } from '../settings.ts'
import type { RunnerCertificates } from '../tls.ts'
import type { Account, Command } from './account.ts'
import type { Disks } from './disks.ts'
import { endedIn, keeperState, prepareKeeper, startFileIn, stopKeeper, type StartFile } from './keeper.ts'
import { isId } from './names.ts'
import type { RunnerPackage } from './packages.ts'
import { foldersIn, type NativeSystem } from './system.ts'

const instanceOf = (ref: string): string | null => {
  const id = ref.startsWith(CONTAINER_PREFIX) ? ref.slice(CONTAINER_PREFIX.length) : ''
  return isId(id) ? id : null
}

export interface NativeRunnersOptions {
  folder: string
  /** Null: this program runs from its source code on another system, in a test. */
  system: NativeSystem | null
  settings: Settings
  proxy: CompanyProxy | null
  /** A file with everybody to trust, where the company has certificates of its own. */
  trusted: string | null
  account: Account
  disks: Disks
  doors: Doors
  certificates: RunnerCertificates
  packageOf(id: string): RunnerPackage | null
  /** Starts `nexgile-machine keep <folder>`, which goes on without this program. */
  startKeeper(folder: string): Promise<void>
}

export class NativeRunners implements RunnerProvider {
  readonly name = 'native'
  readonly registers = true
  readonly runnerPlatformUrl = MACHINE_PLATFORM_URL
  /** The keepers that are being started now, by their folder: two for one runner would write to the same disk. */
  private readonly starts = new Map<string, Promise<void>>()
  constructor(private readonly o: NativeRunnersOptions) {}

  reachableFromRunner = (url: string): string => url
  volumeRefOf = (workspaceId: string): string => volumeName(workspaceId)

  private folderOf(ref: string): string | null {
    const id = instanceOf(ref)
    return id ? foldersIn(this.o.folder).runner(id) : null
  }

  async ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    if (spec.volume.from) throw new Refusal('refused', 'a machine without containers has no copies of a workspace for its threads')
    await this.o.disks.ensure(spec)
    return { volumeRef: volumeName(spec.workspaceId) }
  }

  async create(spec: RunnerSpec): Promise<{ providerRef: string }> {
    const ref = containerName(spec.runnerInstanceId)
    const folder = this.folderOf(ref)
    if (!folder) throw new Refusal('invalid', 'the runner is not an id')
    if (startFileIn(folder)) return { providerRef: ref }
    const runner = this.o.packageOf(spec.image)
    if (!runner) throw new Refusal('image_missing', 'this machine does not have that runner')
    const disk = await this.o.disks.ensure(spec)
    const given = foldersIn(this.o.folder).given(spec.runnerInstanceId)
    rmSync(given, { recursive: true, force: true })
    await this.o.account.give(given)
    const { certificate, key } = this.o.certificates.issue(spec.runnerInstanceId)
    for (const [name, text] of Object.entries({ [BOOTSTRAP_FILE_NAME]: spec.bootstrapToken, [TLS.cert]: certificate, [TLS.key]: key })) writeFileSync(join(given, name), text, { mode: 0o600 })
    await this.o.account.take(given)
    prepareKeeper(folder, {
      workspaceId: spec.workspaceId,
      orgId: spec.orgId,
      runnerInstanceId: spec.runnerInstanceId,
      image: spec.image,
      door: this.o.doors.portFileOf(spec.workspaceId),
      runner: this.runnerCommand(spec, runner, disk, given),
      gateway: this.gatewayCommand(spec, runner),
      isSecure: true,
    } satisfies StartFile)
    return { providerRef: ref }
  }

  private runnerCommand(spec: RunnerSpec, runner: RunnerPackage, disk: string, given: string): Command {
    const { system, trusted } = this.o
    const at = (...parts: string[]) => join(disk, ...parts)
    const isWindows = system === 'windows'
    const env: Record<string, string> = {
      ...programsOf(system, runner),
      LANG: 'C.UTF-8',
      ...spec.env,
      ...(system && { [OWN_SYSTEM_ENV]: system }),
      NEXGILE_RUNNER_MODE: 'platform',
      NEXGILE_SANDBOX_REQUIRED: '1',
      NEXGILE_RUNNER_CREDENTIAL_FILE: join(given, BOOTSTRAP_FILE_NAME),
      NEXGILE_RPC_TLS_CERT: join(given, TLS.cert),
      NEXGILE_RPC_TLS_KEY: join(given, TLS.key),
      NEXGILE_RUNNER_DATA_DIR: disk,
      NEXGILE_CONFIG_DIR: at('config'),
      NEXGILE_WORKSPACE_ROOT: at('workspace'),
      HOME: at('home'),
      TMPDIR: at('tmp'),
      NEXGILE_GIT_HELPERS_DIR: runner.helpers,
      NEXGILE_BUNDLED_ASSETS_ROOT: runner.resources,
      NEXGILE_SCRIPTS: join(runner.resources, 'resources', 'scripts'),
      NEXGILE_BUN: runner.bun,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: at('tmp', 'bun'),
      PYTHONNOUSERSITE: '1',
      UV_CACHE_DIR: at('home', '.cache', 'uv'),
      ...(runner.gh && { NEXGILE_REAL_GH: runner.gh }),
      ...(runner.browsers && { PLAYWRIGHT_BROWSERS_PATH: runner.browsers }),
      ...(trusted && { NODE_EXTRA_CA_CERTS: trusted, SSL_CERT_FILE: trusted, REQUESTS_CA_BUNDLE: trusted, PIP_CERT: trusted }),
      // programs on Windows ask for these in place of HOME and TMPDIR
      ...(isWindows && { USERPROFILE: at('home'), APPDATA: at('home', 'AppData', 'Roaming'), LOCALAPPDATA: at('home', 'AppData', 'Local'), TEMP: at('tmp'), TMP: at('tmp') }),
      // Windows has no sockets in folders: there the runner takes a pipe with a name of its own (`defaultSocketPath`)
      ...(!isWindows && { SHELL: '/bin/zsh', NEXGILE_GIT_CREDENTIAL_SOCKET: at('home', '.nexgile', 'git.sock') }),
    }
    return { argv: [runner.bun, 'run', '--no-install', join(runner.app, 'apps', 'cloud-runner', 'src', 'index.ts')], env, cwd: join(runner.app, 'apps', 'cloud-runner') }
  }

  /** The gateway's own variables: what the organisation allows, held against what the machine's administrator allows. */
  private gatewayCommand(spec: RunnerSpec, runner: RunnerPackage): Command {
    const { settings, proxy, trusted, system } = this.o
    const env = Object.fromEntries([...gatewayEnv({ workspaceId: spec.workspaceId, env: spec.env }), ...gatewayVariables(settings, proxy)])
    return {
      argv: [runner.bun, 'run', '--no-install', join(runner.app, 'apps', 'cloud-runner', 'src', 'egress-gateway.ts')],
      env: { ...ofTheSystem(), PATH: pathOf(system).join(delimiter), ...env, ...(trusted && { NODE_EXTRA_CA_CERTS: trusted }) },
      cwd: join(runner.app, 'apps', 'cloud-runner'),
    }
  }

  async start(ref: string): Promise<void> {
    const folder = this.folderOf(ref)
    const what = folder && startFileIn(folder)
    if (!what) throw new Refusal('not_found', 'no such runner')
    const begun = this.starts.get(folder) ?? this.begin(folder, what).finally(() => this.starts.delete(folder))
    this.starts.set(folder, begun)
    return begun
  }

  private async begin(folder: string, what: StartFile): Promise<void> {
    if (await keeperState(folder)) return
    this.o.doors.open(what.workspaceId)
    // of the start before, when this is another one of the same runner
    prepareKeeper(folder, what)
    await this.o.startKeeper(folder)
  }

  private async end(folder: string, graceSeconds: number): Promise<void> {
    await this.starts.get(folder)?.catch(() => {})
    await stopKeeper(folder, graceSeconds)
  }

  async wake(ref: string, spec: RunnerSpec): Promise<{ providerRef: string }> {
    const before = this.folderOf(ref)
    if (before && startFileIn(before)?.workspaceId === spec.workspaceId) await this.delete(ref)
    // one that a broken off `wake` left behind would write to the same disk
    for (const other of await this.listManaged()) if (other.workspaceId === spec.workspaceId && other.runnerInstanceId !== spec.runnerInstanceId) await this.delete(other.providerRef)
    const made = await this.create(spec)
    await this.start(made.providerRef)
    return made
  }

  async stop(ref: string, { graceSeconds }: { graceSeconds: number }): Promise<void> {
    const folder = this.folderOf(ref)
    const what = folder && startFileIn(folder)
    if (!what) return
    await this.end(folder, graceSeconds)
    this.takeGiven(what.runnerInstanceId)
    this.o.doors.close(what.workspaceId)
  }

  async delete(ref: string): Promise<void> {
    const folder = this.folderOf(ref)
    const what = folder && startFileIn(folder)
    if (!what) return
    await this.end(folder, 0)
    this.takeGiven(what.runnerInstanceId)
    const others = (await this.listManaged()).some((r) => r.workspaceId === what.workspaceId && r.providerRef !== ref)
    if (!others) this.o.doors.close(what.workspaceId)
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 })
  }

  async deleteVolume(ref: string): Promise<void> {
    const workspaceId = this.o.disks.workspaceOf(ref)
    if (!workspaceId) return
    for (const r of await this.listManaged()) if (r.workspaceId === workspaceId && (await keeperState(this.folderOf(r.providerRef)!))) throw new Refusal('refused', 'a runner still uses the disk')
    this.o.disks.remove(workspaceId)
  }

  async status(ref: string): Promise<RunnerStatus> {
    const folder = this.folderOf(ref)
    if (!folder || !startFileIn(folder)) return { phase: 'absent' }
    const now = await keeperState(folder)
    if (now) {
      const endpoint = now.phase !== 'starting' && now.rpc && now.health ? { rpcUrl: `${now.isSecure ? 'wss' : 'ws'}://127.0.0.1:${now.rpc}`, healthUrl: `http://127.0.0.1:${now.health}/health` } : undefined
      return { phase: now.phase, startedAt: now.startedAt, ...(endpoint && { endpoint }) }
    }
    const ended = endedIn(folder)
    if (ended) return { phase: ended.exitCode === 0 ? 'stopped' : 'failed', exitCode: ended.exitCode, ...(ended.message && { message: ended.message }) }
    // the keeper itself was killed, or the machine was switched off
    return hasKeeperBegun(folder) ? { phase: 'failed', exitCode: 137, message: 'the machine was switched off, or the program that watches the workspace was ended' } : { phase: 'created' }
  }

  async listManaged(): Promise<ManagedRunner[]> {
    return this.all().map(({ workspaceId, runnerInstanceId }) => ({ providerRef: containerName(runnerInstanceId), workspaceId, runnerInstanceId }))
  }

  private all(): StartFile[] {
    const { runners, runner } = foldersIn(this.o.folder)
    return existsSync(runners) ? readdirSync(runners).flatMap((name) => (isId(name) ? (startFileIn(runner(name)) ?? []) : [])) : []
  }

  /** The runner has its token and its certificate in its memory: nobody else needs them. */
  async onRunning(ref: string): Promise<void> {
    const id = instanceOf(ref)
    if (id) this.takeGiven(id)
  }

  private takeGiven(runnerInstanceId: string): void {
    rmSync(foldersIn(this.o.folder).given(runnerInstanceId), { recursive: true, force: true, maxRetries: 5 })
  }

  /** The packages that runners were made from, which so are not taken away. */
  images(): string[] {
    return this.all().map(({ image }) => image)
  }
}

const hasKeeperBegun = (folder: string): boolean => existsSync(join(folder, 'keeper.json'))

/** What every program of the system needs, from the environment of this program: none of its secrets. */
const OF_THE_SYSTEM = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'DEVELOPER_DIR', 'JAVA_HOME', 'ANDROID_HOME']
const ofTheSystem = (): Record<string, string> => Object.fromEntries(OF_THE_SYSTEM.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : [])))

/** Where a person who signs in finds programs: on Windows that is what the system says, on macOS `/etc/paths` and the usual folder of Homebrew. */
function pathOf(system: NativeSystem | null): string[] {
  if (system === 'macos') return ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  return (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean)
}

/** Where the programs are that a workspace works with. */
export const programsOf = (system: NativeSystem | null, runner: RunnerPackage): Record<string, string> => ({
  ...ofTheSystem(),
  PATH: [...new Set([runner.helpers, ...(runner.programs ? [runner.programs] : []), ...pathOf(system)])].join(delimiter),
  ...(runner.node && { NEXGILE_PTY_NODE: runner.node }),
  ...(system === 'windows' && gitBash()),
})

/** The Bash of Git for Windows, in which the agent's commands run. */
export function gitBash(): { CLAUDE_CODE_GIT_BASH_PATH?: string } {
  const git = Bun.which('git.exe')
  const near = git ? [join(git, '..', '..', 'bin', 'bash.exe'), join(git, '..', '..', '..', 'bin', 'bash.exe')] : []
  const found = [...near, `${process.env.ProgramFiles ?? 'C:\\Program Files'}\\Git\\bin\\bash.exe`].find((path) => existsSync(path))
  return found ? { CLAUDE_CODE_GIT_BASH_PATH: found } : {}
}
