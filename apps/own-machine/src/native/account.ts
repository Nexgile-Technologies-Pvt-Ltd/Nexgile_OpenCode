/**
 * MCH-11 (#2336): the account of its own that workspaces work as on a machine without containers. It has no rights beyond those of every user, its home folder is not
 * used, and nobody signs in with it unless the administrator wants the Screen panel. So an agent there cannot read the files of the people of the machine, change the
 * system, or read what this program keeps: its key, and the certificates of the other programs.
 *
 * On macOS this program is root and starts the runner with the numbers of that account. On Windows it is the system's own account, and ../../windows/host.cs starts the
 * runner for it: no program but one in C# or C++ can ask Windows for that.
 */
import { chmodSync, chownSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { Problem } from '../settings.ts'
import { windowsHost, type WindowsHost } from './windows-host.ts'

export interface Command {
  argv: string[]
  env: Record<string, string>
  cwd: string
}
export interface Started extends Command {
  uid?: number
  gid?: number
  /** Written to the program before anything else: what nobody may read in the list of processes. */
  first?: string
}

/** What a keeper, which is another process, needs to know of the account. */
export type AccountFacts = { kind: 'same' } | { kind: 'macos'; name: string; uid: number; gid: number } | { kind: 'windows'; name: string; password: string; host: string }

export interface Account {
  /** Null: everything runs as whoever started this program (a developer, and the tests). */
  readonly name: string | null
  /** Makes the account when it is not there, and everything that it needs. For the program that starts runners alone: on Windows the account gets a new password. */
  ready(): Promise<void>
  /** Whether the account is there, for the other commands. Throws when it is one of an administrator. */
  isThere(): Promise<boolean>
  /**
   * A new, empty folder that belongs to the account alone. From then on this program does nothing in it: what it writes, reads or gives away there, a program of the
   * account leads elsewhere with a link. Whatever has to be done in it is done as the account (`copyFolder` in ./disks.ts).
   */
  give(folder: string): Promise<void>
  /** The same with these files, which are there before the account can come in. */
  put(folder: string, files: Readonly<Record<string, string>>): Promise<void>
  facts(): AccountFacts
  /** Whether somebody is signed in with it, which the Screen panel needs. */
  isSignedIn(): Promise<boolean>
  /** Takes it off the machine, with its home folder. What it says names a folder that goes only when Windows starts again, as something still holds it. */
  remove(): Promise<string | null>
}

export const ACCOUNT = { macos: 'nexgile', windows: 'nexgile-agent' } as const

export interface Ran {
  code: number
  out: string
  err: string
}
export interface RunOptions extends Partial<Pick<Started, 'env' | 'cwd' | 'uid' | 'gid'>> {
  input?: string
  timeoutMs?: number
}
export type Run = (argv: readonly string[], opts?: RunOptions) => Promise<Ran>

export const run: Run = async (argv, { input, timeoutMs = 60_000, ...as } = {}) => {
  const child = Bun.spawn([...argv], { ...as, stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe', timeout: timeoutMs, windowsHide: true })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out: out.trim(), err: err.trim() }
}
const must = async (run: Run, argv: readonly string[], what: string, opts?: { input?: string; timeoutMs?: number }): Promise<string> => {
  const r = await run(argv, opts)
  if (r.code !== 0) throw new Problem(`${what}: ${(r.err || r.out || `exit ${r.code}`).split('\n').at(-1)?.slice(0, 300)}`)
  return r.out
}

function writeNew(folder: string, files: Readonly<Record<string, string>>, done: (path: string) => void = () => {}): void {
  for (const [name, text] of Object.entries(files)) {
    const path = join(folder, name)
    writeFileSync(path, text, { mode: 0o600, flag: 'wx' })
    done(path)
  }
}

export class SameAccount implements Account {
  readonly name = null
  ready = async () => {}
  isThere = async () => true
  give = async (folder: string) => void mkdirSync(folder, { recursive: true, mode: 0o700 })
  async put(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
    await this.give(folder)
    writeNew(folder, files)
  }
  facts = (): AccountFacts => ({ kind: 'same' })
  isSignedIn = async () => true
  remove = async () => null
}

/** Above those that System Settings gives to people, and not shown at the sign-in. */
const FIRST_UID = 560
const LAST_UID = 599

/** Whether somebody sits at this Mac as the account, or left it signed in. */
export const isSignedInOnMac = async (uid: number, run_: Run = run): Promise<boolean> => (await run_(['/bin/launchctl', 'print', `gui/${uid}`])).code === 0

export class MacAccount implements Account {
  readonly name = ACCOUNT.macos
  private ids: { uid: number; gid: number } | null = null
  constructor(private readonly run_: Run = run) {}

  private async find(): Promise<{ uid: number; gid: number } | null> {
    const r = await this.run_(['/usr/bin/dscl', '.', '-read', `/Users/${this.name}`, 'UniqueID', 'PrimaryGroupID'])
    const [uid, gid] = ['UniqueID', 'PrimaryGroupID'].map((key) => Number(new RegExp(`^${key}: (\\d+)$`, 'm').exec(r.out)?.[1]))
    return r.code === 0 && uid! > 0 && gid! > 0 ? { uid: uid!, gid: gid! } : null
  }

  async ready(): Promise<void> {
    this.ids = (await this.find()) ?? (await this.make())
    await this.mustBeNoAdministrator()
  }

  async isThere(): Promise<boolean> {
    this.ids = await this.find()
    if (this.ids) await this.mustBeNoAdministrator()
    return this.ids !== null
  }

  private async mustBeNoAdministrator(): Promise<void> {
    const groups = (await must(this.run_, ['/usr/bin/id', '-Gn', this.name], 'The groups of the account cannot be read')).split(/\s+/)
    if (groups.includes('admin') || groups.includes('wheel')) throw new Problem(`The account "${this.name}" of this Mac is one of its administrators. Workspaces do not run as such an account: take it out of the group "admin".`)
  }

  private async make(): Promise<{ uid: number; gid: number }> {
    const taken = new Set((await must(this.run_, ['/usr/bin/dscl', '.', '-list', '/Users', 'UniqueID'], 'The accounts of this Mac cannot be read')).split('\n').map((line) => Number(line.trim().split(/\s+/).at(-1))))
    const groups = new Set((await must(this.run_, ['/usr/bin/dscl', '.', '-list', '/Groups', 'PrimaryGroupID'], 'The groups of this Mac cannot be read')).split('\n').map((line) => Number(line.trim().split(/\s+/).at(-1))))
    let uid = FIRST_UID
    while (uid <= LAST_UID && (taken.has(uid) || groups.has(uid))) uid++
    if (uid > LAST_UID) throw new Problem('There is no free number for the account of the workspaces on this Mac.')
    const home = `/Users/${this.name}`
    const make = (...args: string[]) => must(this.run_, ['/usr/bin/dscl', '.', '-create', ...args], `The account "${this.name}" could not be made`)
    // a group of its own: in "staff" it would read what the people of this Mac share with each other
    await make(`/Groups/${this.name}`)
    await make(`/Groups/${this.name}`, 'PrimaryGroupID', String(uid))
    await make(`/Users/${this.name}`)
    for (const [key, value] of [['UniqueID', uid], ['PrimaryGroupID', uid], ['UserShell', '/bin/zsh'], ['RealName', 'Nexgile workspaces'], ['NFSHomeDirectory', home], ['IsHidden', 1], ['Password', '*']] as const) await make(`/Users/${this.name}`, key, String(value))
    mkdirSync(home, { recursive: true, mode: 0o700 })
    chownSync(home, uid, uid)
    return { uid, gid: uid }
  }

  private get known(): { uid: number; gid: number } {
    if (!this.ids) throw new Error('the account was not made ready')
    return this.ids
  }

  async give(folder: string): Promise<void> {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(folder, 0o700)
    chownSync(folder, this.known.uid, this.known.gid)
  }

  async put(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
    const { uid, gid } = this.known
    mkdirSync(folder, { mode: 0o700 })
    writeNew(folder, files, (path) => chownSync(path, uid, gid))
    chownSync(folder, uid, gid)
  }

  facts(): AccountFacts {
    return { kind: 'macos', name: this.name, ...this.known }
  }

  async isSignedIn(): Promise<boolean> {
    return this.ids !== null && isSignedInOnMac(this.ids.uid, this.run_)
  }

  async remove(): Promise<null> {
    if (!(await this.find())) return null
    await must(this.run_, ['/usr/bin/dscl', '.', '-delete', `/Users/${this.name}`], `The account "${this.name}" could not be taken away`)
    await this.run_(['/usr/bin/dscl', '.', '-delete', `/Groups/${this.name}`])
    await removeFolder(`/Users/${this.name}`, 10_000)
    return null
  }
}

export class WindowsAccount implements Account {
  readonly name = ACCOUNT.windows
  /** A new one at each start of this program, which alone knows it: it is written down nowhere. */
  private password = ''
  private host: WindowsHost | null = null
  constructor(private readonly folder: string) {}

  async ready(): Promise<void> {
    this.host ??= await windowsHost(this.folder)
    const password = `${Buffer.from(crypto.getRandomValues(new Uint8Array(30))).toString('base64url')}-Aa1`
    await this.host.ask(['account', this.name], password)
    this.password = password
  }

  async isThere(): Promise<boolean> {
    this.host ??= await windowsHost(this.folder)
    return (await this.host.ask(['account-there', this.name])) === 'yes'
  }

  async give(folder: string): Promise<void> {
    if (!this.host) throw new Error('the account was not made ready')
    mkdirSync(folder, { recursive: true })
    await this.host.ask(['give', this.name, folder])
    await this.own(folder)
  }

  /** Git works in no folder that belongs to somebody else. */
  private own(path: string): Promise<string> {
    return must(run, [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\icacls.exe`, path, '/setowner', this.name, '/C', '/L', '/Q'], 'The files could not be given to the account')
  }

  /** The files get their rights from the folder. Its name has the id of a runner that nobody was told yet. */
  async put(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
    await this.give(folder)
    writeNew(folder, files)
    await this.own(join(folder, '*'))
  }

  facts(): AccountFacts {
    if (!this.host) throw new Error('the account was not made ready')
    return { kind: 'windows', name: this.name, password: this.password, host: this.host.program }
  }

  async isSignedIn(): Promise<boolean> {
    return this.host !== null && (await this.host.ask(['signed-in', this.name])) === 'yes'
  }

  async remove(): Promise<string | null> {
    this.host ??= await windowsHost(this.folder)
    return (await this.host.ask(['remove-account', this.name])) || null
  }
}

/** What every program of the system needs, from the environment of this program: none of its secrets. */
const OF_THE_SYSTEM = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'DEVELOPER_DIR', 'JAVA_HOME', 'ANDROID_HOME']
export const ofTheSystem = (): Record<string, string> => Object.fromEntries(OF_THE_SYSTEM.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : [])))

/** How a keeper starts the gateway: as one of the system's own accounts, which may open connections and nothing else here. */
export function guardedAs(account: AccountFacts, command: Command): Started {
  if (account.kind === 'same') return command
  // `daemon`, which every Mac has
  return account.kind === 'macos' ? { ...command, uid: 1, gid: 1 } : { ...command, argv: [account.host, 'start-service', command.cwd, ...command.argv] }
}

/** How a keeper starts `command` as the account. */
export function startedAs(account: AccountFacts, command: Command, isSignedIn: boolean): Started {
  if (account.kind === 'same') return command
  if (account.kind === 'macos') {
    const { uid, gid, name } = account
    // in the session of the account the programs reach its screen and its simulators; `launchctl` starts them as root, so `sudo` gives that away again
    if (isSignedIn) return { ...command, argv: ['/bin/launchctl', 'asuser', String(uid), '/usr/bin/sudo', '-n', '-E', '-u', name, '--', ...command.argv] }
    return { ...command, uid, gid }
  }
  return { ...command, argv: [account.host, 'start', account.name, command.cwd, ...command.argv], first: `${account.password}\n` }
}

/** Runs `command` as the account, to its end. */
export async function runAs(account: AccountFacts, command: Command, { timeoutMs }: Pick<RunOptions, 'timeoutMs'> = {}): Promise<Ran> {
  const { argv, first, ...how } = startedAs(account, command, false)
  return run(argv, { ...how, ...(first !== undefined && { input: first }), ...(timeoutMs !== undefined && { timeoutMs }) })
}

export const accountHere = (system: 'windows' | 'macos', folder: string, isOwn: boolean): Account => (!isOwn ? new SameAccount() : system === 'macos' ? new MacAccount() : new WindowsAccount(folder))
