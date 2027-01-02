/**
 * MCH-11 (#2336): a machine with Windows or macOS, put together (../host.ts). Without an account of its own, which only an administrator can make, nothing starts:
 * an agent that worked as whoever installed this could read that person's files.
 */
import { chmodSync, chownSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { MachineConsent, MachineFacts, MachineSelf } from '@nexgile/platform-client/schemas/own-machines'
import { MACHINE_PROTOCOL } from '@nexgile/platform-client/schemas/own-machines'
import { runnerLabels, volumeSpec, type RunnerSpec } from '../../../platform-api/src/modules/runners/provider.ts'
import type { MachineSpec } from '../../../platform-api/src/modules/own-machines/wire/messages.ts'
import type { Host, HostOptions } from '../host.ts'
import { consoleLog } from '../log.ts'
import { variablesFor } from '../machine.ts'
import { thisProgram } from '../programs.ts'
import { Refusal } from '../refusal.ts'
import { isLocal, Problem, type Settings } from '../settings.ts'
import { RunnerCertificates } from '../tls.ts'
import { VERSION } from '../version.ts'
import { accountHere, startedAs, type Account, type AccountFacts } from './account.ts'
import { Disks, DiskSnapshots } from './disks.ts'
import { architectureHere, factsOf, missingConsents, NativeLoad, systemVersion, toolsOf } from './facts.ts'
import { endedIn, keep, keeperState } from './keeper.ts'
import { holdBackOnMac, holdBackOnWindows, letGoOnMac } from './network.ts'
import { Packages, type RunnerPackage } from './packages.ts'
import { gitBash, NativeRunners, programsOf } from './runners.ts'
import { logOf } from './service.ts'
import { foldersIn, type NativeSystem } from './system.ts'
import { windowsHost } from './windows-host.ts'

/** What the runner says of this machine (apps/cloud-runner/scripts/own-system-check.ts), started as it will be for a workspace. */
const TRY_MS = 120_000

/** Whether the system lets this program make an account and watch the network. */
export async function isAdministrator(system: NativeSystem): Promise<boolean> {
  if (system === 'macos') return process.getuid?.() === 0
  const asked = Bun.spawnSync([`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\fltmc.exe`], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', windowsHide: true })
  return asked.exitCode === 0
}

export async function accountFor(settings: Pick<Settings, 'folder'>, system: NativeSystem): Promise<Account> {
  if (!(await isAdministrator(system))) throw new Problem(system === 'macos' ? 'This has to run as root: start it with sudo.' : 'This has to run as an administrator: open the terminal with "Run as administrator".')
  return accountHere(system, settings.folder, true)
}

/** Before anything changes: this program takes the rights of its folder from everybody else, and everything in it goes with "remove". */
export function mustBeOurs(folder: string): void {
  const names = existsSync(folder) ? readdirSync(folder) : []
  if (names.length > 0 && !['host', 'packages', 'machine.json'].some((ours) => names.includes(ours))) throw new Problem(`${folder} has other files in it. This program needs a folder of its own, which is new or empty.`)
}

/** The folder of the program, which only administrators read, with a way through it to the workspaces'. */
export async function closeFolder(folder: string, system: NativeSystem): Promise<void> {
  mkdirSync(folder, { recursive: true, mode: 0o711 })
  const { disks, givens, packages } = foldersIn(folder)
  if (system === 'windows') {
    const host = await windowsHost(folder)
    await host.ask(['lock', folder])
    for (const inner of [disks, givens]) await host.ask(['lock', (mkdirSync(inner, { recursive: true }), inner)])
    await host.ask(['share', (mkdirSync(packages, { recursive: true }), packages)])
    return
  }
  chmodSync(folder, 0o711)
  mustKeepOwners(folder)
  for (const [inner, mode] of [[disks, 0o711], [givens, 0o711], [packages, 0o755]] as const) chmodSync((mkdirSync(inner, { recursive: true }), inner), mode)
}

/**
 * The settings, which an administrator may have written by hand, and so for everybody's eyes: they name the company's proxy, perhaps with its password. What the service says on a
 * Mac stands outside of its folder, too. A workspace reads neither. The folder of the settings stays as it is: on Windows other programs of Nexgile have files in it for everybody.
 */
export async function closeFiles({ file, folder }: Pick<Settings, 'file' | 'folder'>, system: NativeSystem, log = logOf(system, folder)): Promise<void> {
  if (system === 'windows') await (await windowsHost(folder)).ask(['lock-file', file])
  else for (const one of [file, log]) if (existsSync(one)) chmodSync(one, 0o600)
}

/** A disk that was connected later can be one on which macOS lets every file belong to whoever looks: nothing would keep the agent's account from the files of this program. */
function mustKeepOwners(folder: string): void {
  if (process.getuid?.() !== 0) return
  const tried = join(folder, '.owner')
  writeFileSync(tried, '')
  chownSync(tried, 1, 1)
  const keeps = statSync(tried).uid === 1
  rmSync(tried)
  if (!keeps) throw new Problem(`The disk of ${folder} does not keep whose a file is. In Finder, Get Info of that disk, switch off "Ignore ownership on this volume".`)
}

async function holdBack(account: Account, { folder, network }: Settings, system: NativeSystem): Promise<void> {
  if (!account.name) return
  if (system === 'macos') await holdBackOnMac(account.name, network.macos)
  else await holdBackOnWindows(account.name, await windowsHost(folder), network.windows)
}

async function tryOut(runner: RunnerPackage, account: Account, system: NativeSystem): Promise<void> {
  if (system === 'windows' && !gitBash().CLAUDE_CODE_GIT_BASH_PATH) throw new Problem('Git for Windows is not installed, and the workspaces work with its Git and its Bash: https://git-scm.com/downloads/win')
  const { argv, env, cwd, uid, gid, first } = startedAs(account.facts(), { argv: [runner.bun, 'run', '--no-install', join(runner.app, 'apps', 'cloud-runner', 'scripts', 'own-system-check.ts')], env: programsOf(system, runner), cwd: join(runner.app, 'apps', 'cloud-runner') }, false)
  const child = Bun.spawn(argv, { env, cwd, stdin: new Blob([first ?? '']), stdout: 'pipe', stderr: 'pipe', timeout: TRY_MS, windowsHide: true, ...(uid !== undefined && { uid, gid }) })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Problem(`The runner does not start on this machine: ${(err || out).trim().split('\n').at(-1)?.slice(0, 300) || `exit ${code}`}`)
}

/** Starts `nexgile-machine keep <folder>`, which goes on when this program ends. Resolves when it answers. */
export async function startKeeper(folder: string, account: Account, program: readonly string[] = thisProgram()): Promise<void> {
  const facts = { account: account.facts(), isSignedIn: account.name !== null && (await account.isSignedIn()) } satisfies KeeperFacts
  const path = join(folder, 'keeper.log')
  const log = openSync(path, 'a', 0o600)
  try {
    const child = Bun.spawn([...program, 'keep', folder], { cwd: folder, stdin: new Blob([JSON.stringify(facts)]), stdout: log, stderr: log, detached: true, windowsHide: true })
    child.unref()
    for (const until = performance.now() + 60_000; performance.now() < until; await Bun.sleep(50)) {
      if ((await keeperState(folder)) || endedIn(folder)) return
      if (child.exitCode !== null) throw new Error(`the program that watches the workspace ended at once (${child.exitCode}): ${readFileSync(path, 'utf8').trim().split('\n').at(-1)?.slice(0, 300) ?? ''}`)
    }
    child.kill()
    throw new Error('the program that watches the workspace did not answer')
  } finally {
    closeSync(log)
  }
}

interface KeeperFacts {
  account: AccountFacts
  isSignedIn: boolean
}

/** The command `keep`. What it needs to know of the account comes on its input: no list of processes and no file has the password. */
export async function keepHere(folder: string): Promise<number> {
  const { account, isSignedIn } = JSON.parse(await Bun.stdin.text()) as KeeperFacts
  await keep({ folder, account, isSignedIn, log: consoleLog })
  return 0
}

export async function nativeHost({ settings, proxy, way, doors, log }: HostOptions): Promise<Host> {
  const { folder } = settings
  const system = settings.system as NativeSystem
  const account = await accountFor(settings, system)
  await closeFolder(folder, system)
  await closeFiles(settings, system)
  await account.ready()
  await holdBack(account, settings, system)
  const architecture = architectureHere()
  const certificates = RunnerCertificates.in(join(folder, 'tls'))
  // beside the packages, as every workspace reads it
  const trusted = way.ca ? join(foldersIn(folder).packages, 'trusted.pem') : null
  if (trusted) writeFileSync(trusted, way.ca!.join('\n'), { mode: 0o644 })
  const disks = new Disks(folder, account)
  const snapshots = new DiskSnapshots(folder, disks, log)
  snapshots.sweep()
  const packages: Packages = new Packages({ folder, way, system, architecture, own: settings.image, tryOut: (runner) => tryOut(runner, account, system), inUse: () => runners.images(), log }, VERSION)
  const runners = new NativeRunners({ folder, system, settings, proxy, trusted, account, disks, doors, certificates, packageOf: (id) => packages.packageOf(id), startKeeper: async (at) => {
    // no workspace starts while somebody has the firewall switched off
    await holdBack(account, settings, system)
    await startKeeper(at, account)
  } })
  const local = isLocal(settings)
  const load = new NativeLoad(folder)
  const named = await systemVersion(system)
  let more: { tools?: string[]; missingConsents?: MachineConsent[] } = {}
  let looked = 0
  return {
    machine: {
      runners,
      snapshots,
      specOf(spec: MachineSpec): RunnerSpec {
        const { env, sizeGiB, ...rest } = spec
        if (!local && env.NEXGILE_ENV !== 'production' && env.NEXGILE_ENV !== 'staging') throw new Refusal('refused', 'a runner for development starts only on a developer\'s own computer')
        return { ...rest, env: variablesFor(env, local), volume: { ...volumeSpec(spec.resourceClass), sizeGiB }, security: { profile: 'none' }, labels: runnerLabels(spec) }
      },
      mayUse: (image) => packages.knows(image),
      ca: certificates.trusted,
    },
    images: packages,
    architecture,
    self: () => selfWith(settings, system, named, factsOf(folder, architecture, settings.limits, more)),
    load: () => load.now(),
    cards: [],
    async look() {
      looked = Date.now()
      // somebody may have changed the rules of the firewall meanwhile
      await holdBack(account, settings, system)
      const consents = await missingConsents(system, account, packages.current ? packages.packageOf(packages.current) : null)
      more = { tools: await toolsOf(system), ...(consents && { missingConsents: consents }) }
    },
    // a person gives the consents while somebody waits for the page to show it
    get isStale() {
      return (more.missingConsents?.length ?? 0) > 0 && Date.now() - looked > 60_000
    },
    living: async () => (await runners.listManaged()).map((r) => r.workspaceId),
  }
}

/** What the machine says of itself before any workspace's program is on it. */
export async function nativeFacts(settings: Settings, system: NativeSystem): Promise<MachineSelf> {
  const facts = factsOf(existsSync(settings.folder) ? settings.folder : dirname(process.execPath), architectureHere(), settings.limits, { tools: await toolsOf(system) })
  return selfWith(settings, system, await systemVersion(system), facts)
}

const selfWith = ({ labels }: Settings, system: NativeSystem, named: string, facts: MachineFacts): MachineSelf => ({ system, systemVersion: named, facts, labels, isolation: 'none', version: VERSION, protocol: MACHINE_PROTOCOL })

/** Everything of the workspaces that a folder alone does not hold: the account with its home folder, and the rule of the firewall. What it says goes only with the next start of Windows. */
export async function removeNative(settings: Pick<Settings, 'folder'>, system: NativeSystem): Promise<string | null> {
  const account = await accountFor(settings, system)
  if (system === 'macos') await letGoOnMac()
  return account.remove()
}
