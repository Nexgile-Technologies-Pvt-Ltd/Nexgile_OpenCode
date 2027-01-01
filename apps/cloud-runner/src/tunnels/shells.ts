/**
 * The shells that people reach from their own computer with SSH (CLI-4, docs/cloud/ssh.md), and the ports that they reach the same way.
 *
 * - **Where they run:** in the sandbox of a terminal, one for each person, like every command of the workspace: the same user, the workspace's variables, its Git
 *   sign-in (in the person's own name, where the organisation chose that), the secrets that are the person's own (CTL-8), its network list and its process limit. `door.mjs` is the program that the sandbox was
 *   made for; it hands each connection to OpenSSH's own server there.
 * - **What a person keeps** (`<data>/.nexgile-ssh/people/<holder>`, which no other command sees): the key by which their programs know the workspace again, the history
 *   of their shells, and the folders in which editors on their computer keep their part (`EDITOR_FOLDERS`).
 * - **Ports:** first what listens in the person's own sandbox, where the workspace's databases and containers are too, then the port router (`dev-server-ports.ts`),
 *   which knows the sandboxes of all the others. Neither of them ever connects to an address, so the runner's own ports are out of reach.
 * - **When it ends:** when nobody was connected for `IDLE_MS` and nothing runs any more, or for `LONGEST_MS` in any case; at once when the platform says that the
 *   person may not be there any more, when it is switched off, and with the runner. What goes on without a connection has nobody whom the platform could cut off: so
 *   the platform is asked at each look whether one of the sign-ins that the person came with still holds (`stillMay`), and without one it ends.
 * - **Too many processes:** the workspace's commands share one limit. A person's shells get a part of it, so that the others can work whatever runs in there. When it is
 *   used up and nobody is connected, the sandbox ends: not even its person would get a shell there to stop what uses it.
 *
 * Logs carry the person's id, results, counts and times; never a command, a path or a key.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Duplex } from 'node:stream'
import { TUNNEL_LIMITS } from '@nexgile/platform-client/schemas/tunnels'
import { SSH_DOOR_PORT, TUNNEL_PEOPLE, TUNNEL_SIGN_INS, type TunnelSignIn } from '@nexgile/platform-client/internal'
import type { TunnelNo, TunnelWhat } from '@nexgile/platform-client/tunnel-line'
import { connectThroughInbound, type InboundSocket, type PortRouterWithOutcome } from '@nexgile/server-core/dev-servers/port-router'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { SANDBOX_SYSTEM_ENV, systemTree } from '@nexgile/shared/sandbox/system-tree'
import { logEvent } from '../log.ts'
import type { OwnSecrets } from '../own-secrets/index.ts'
import { terminalEnv } from '../terminal.ts'
import { shellsFolder } from './folder.ts'

export const DOOR_SCRIPT = join(import.meta.dir, 'door.mjs')

/** Without a connection for so long, and with nothing that still runs, a person's shells give their memory back. */
export const IDLE_MS = 30 * 60_000
/** A job that somebody left in tmux goes on for so long without them. */
export const LONGEST_MS = 12 * 60 * 60_000
/** Of the processes that the workspace's commands may have together, so many stay for the others. */
const PROCESSES_OF_OTHERS = 256
/** What a person's shells may have of `all`. */
export const processesOf = (all: number): number => Math.max(Math.ceil(all / 2), all - PROCESSES_OF_OTHERS)
/** From here on a person's shells count as full: a new one would not get far. */
const isFull = (processes: number, most: number): boolean => processes >= most * 0.9
const START_LIMIT_MS = 20_000
const STOP_LIMIT_MS = 5_000
const ANSWER_MS = 10_000
const LOOK_MS = 30_000
/** Of what goes over the connections within one look, so much is a person and not the signs of life of a program. */
const PERSON_UP_BYTES = 8 * 1024
const PERSON_DOWN_BYTES = 256 * 1024

/** Folders of the home folder in which the part of an editor that runs here keeps what is one person's. The home folder itself is read-only for commands. */
const EDITOR_FOLDERS = ['.vscode-server', '.vscode-server-insiders', '.vscode-remote', '.vscodium-server', '.zed_server', '.config/JetBrains'] as const

/** Who comes: the person, or the service token that did. */
export interface Visitor {
  holder: string
  /** In whose name Git signs in; null: the workspace's own way. */
  person: string | null
  /** The workspace's name in a form for a host. */
  host: string
  /** With what they signed in. Left out by an older platform: then nobody can be asked about it. */
  signIn?: TunnelSignIn
}

export interface PersonShellsOptions {
  launch: CommandLauncher
  dataDir: string
  configDir: string
  homeDir: string
  workspaceRoot: string
  /** Node.js, which the door runs on. */
  node: string
  /** The environment of the workspace's commands before the launcher's own. */
  env: () => Readonly<Record<string, string | undefined>>
  /** The workspace's variables, which a shell has from its sandbox's start on. */
  variables?: () => Readonly<Record<string, string>>
  /** Where a shell starts. */
  startFolder?: () => string
  isOn: () => boolean
  /** Whether those who came with these may still be there, in this order. It throws when the platform cannot be asked. */
  stillMay?: (signIns: TunnelSignIn[]) => Promise<boolean[]>
  /** How many processes the workspace's commands may have together; none: there is no limit. */
  processes?: () => number | undefined
  personGit?: { shellOpened(sessionId: string, personId: string | null): Promise<void> }
  /** The secrets that are one person's own (CTL-8): their shells find them, and those of a service token nobody's. */
  ownSecrets?: Pick<OwnSecrets, 'isOn' | 'shellOpens' | 'shellClosed'>
  ports: Pick<PortRouterWithOutcome, 'attempt'>
  /** What the workspace has on a port of its own: a database or a container. */
  whatIs?: (port: number) => TunnelWhat | null
  door?: string
  timeScale?: number
  now?: () => number
}

/** One start of one person's sandbox. */
interface Run {
  child: ChildProcess | null
  key: string
  socket: string | null
  startedAt: number
  variables: string
  /** Why it did not come up; null once it is there. */
  settled: Promise<Error | null>
}

class Shells {
  run: Run | null = null
  hostKey: string | null = null
  readonly lines = new Map<ShellLine, (why: GoneWhy) => void>()
  /** With what its person came since this start. */
  readonly signIns = new Map<string, TunnelSignIn>()
  /** Programs that run without a connection. */
  others = 0
  typedAt = 0
  usedAt = 0
  /** When somebody was connected last. */
  seenAt = 0
  up = 0
  down = 0
  /** The end of the start before: two sandboxes would write into each other's files. */
  ending: Promise<void> = Promise.resolve()
  constructor(readonly holder: string, public visitor: Visitor) {}
}

/** One connection of a person. */
export interface ShellLine {
  /** Bytes went over it. */
  bytes(up: number, down: number): void
  /** It is over. `mayNot`: the platform closed it because the person may not be there any more. */
  over(mayNot?: boolean): void
  /** What it leads to ends, for this reason; called at once when it has ended already. */
  onGone(listener: (why: GoneWhy) => void): void
}

export type GoneWhy = Extract<TunnelNo, 'off' | 'workspace_stopped' | 'lost'>

export type Entered = { no: Extract<TunnelNo, 'off' | 'too_many' | 'nothing_there' | 'failed'> } | { stream: Duplex; line: ShellLine; hostKey?: string; user?: string; what?: TunnelWhat }

/** The name of a person's sandbox: the same for every start, and none that a chat can have. */
export const sandboxOf = (holder: string): string => `sh-${createHash('sha256').update(holder).digest('hex').slice(0, 20)}`

const readOr = (file: string, or: string): string => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return or
  }
}

/** Who one is there: the runner's own user, with a shell instead of `nologin`. */
export function usersFile(passwd: string, homeDir: string, uid = process.getuid?.() ?? 0, gid = process.getgid?.() ?? 0): { text: string; user: string } {
  const lines = passwd.split('\n').filter(Boolean)
  const mine = lines.find((line) => line.split(':')[2] === String(uid))
  const user = mine?.split(':')[0] ?? 'nexgile'
  const own = `${user}:x:${uid}:${gid}::${homeDir}:/bin/bash`
  return { text: `${[...lines.filter((line) => line !== mine && line.split(':')[0] !== user), own].join('\n')}\n`, user }
}

/** Without a group `tty` a terminal belongs to its user's group, and the server need not be root to make one. */
export const groupsFile = (group: string): string => `${group.split('\n').filter((line) => line && !line.startsWith('tty:')).join('\n')}\n`

/** The one public key, handed to the door; it answers when the server has the connection. */
async function throughDoor(stream: Duplex, door: string, key: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let heard = Buffer.alloc(0)
    const finish = (error?: Error) => {
      clearTimeout(timer)
      stream.off('readable', onReadable).off('close', onClose).off('error', onClose)
      if (error) reject(error)
      else resolve()
    }
    const onClose = () => finish(new Error('The SSH server took no connection.'))
    const onReadable = () => {
      for (let part = stream.read() as Buffer | null; part !== null; part = stream.read() as Buffer | null) {
        heard = Buffer.concat([heard, part])
        if (heard.length < 3) continue
        if (heard.toString('latin1', 0, 3) !== 'OK\n') return finish(new Error('The SSH server answered something else.'))
        // the server speaks at once
        if (heard.length > 3) stream.unshift(heard.subarray(3))
        return finish()
      }
    }
    const timer = setTimeout(() => finish(new Error('The SSH server did not answer in time.')), ANSWER_MS)
    stream.on('readable', onReadable).once('close', onClose).once('error', onClose)
    stream.write(`${JSON.stringify({ door, key })}\n`)
  })
}

export class PersonShells {
  private readonly people = new Map<string, Shells>()
  private readonly folder: string
  private readonly now: () => number
  private readonly scale: number
  private readonly timer: ReturnType<typeof setInterval>
  private isOver = false

  constructor(private readonly o: PersonShellsOptions) {
    this.folder = shellsFolder(o.dataDir)
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    // There from the start on: a command that began before the first shell would see a folder that comes later
    mkdirSync(join(this.folder, 'people'), { recursive: true, mode: 0o700 })
    this.timer = setInterval(() => this.lookAround(), Math.max(100, LOOK_MS * this.scale))
    this.timer.unref?.()
  }

  /** A connection to the SSH server, on which this one key signs in. */
  async ssh(visitor: Visitor, key: string): Promise<Entered> {
    return this.enter(visitor, async (shells, line) => {
      const stream = await connectThroughInbound(shells.run!.socket!, SSH_DOOR_PORT, ANSWER_MS, true)
      stream.on('error', () => undefined)
      try {
        await throughDoor(stream, shells.run!.key, key)
      } catch (error) {
        stream.destroy()
        throw error
      }
      return { stream, line, hostKey: shells.hostKey!, user: usersFile(readOr('/etc/passwd', ''), this.o.homeDir).user }
    })
  }

  /** A connection to a port: of the person's own programs, of a database or a container, or of a program that somebody else started. */
  async port(visitor: Visitor, port: number): Promise<Entered> {
    if (port === SSH_DOOR_PORT) return { no: 'nothing_there' }
    return this.enter(visitor, async (shells, line) => {
      const own = await connectThroughInbound(shells.run!.socket!, port, ANSWER_MS, true).catch(() => null)
      const { stream, result } = own ? { stream: own, result: 'ok' as const } : await this.o.ports.attempt(port, { isKept: true, attemptMs: ANSWER_MS })
      if (!stream) return { no: result === 'limit' ? 'too_many' : 'nothing_there' }
      stream.on('error', () => undefined)
      return { stream, line, what: this.o.whatIs?.(port) ?? 'program' }
    })
  }

  /** For the port router: what a person starts in one of these shells opens in the workspace's browser like what they start in its own terminal. */
  inboundSockets(): InboundSocket[] {
    return [...this.people.values()].flatMap(({ holder, run }) => (run?.socket ? [{ owner: `ssh-${holder}`, terminalId: sandboxOf(holder), socket: run.socket, startedAt: run.startedAt, except: [SSH_DOOR_PORT] }] : []))
  }

  /** Whose commands run in this sandbox; null: it is none of these, or a service token's. */
  personOf(sandbox: string): string | null {
    for (const { holder, visitor } of this.people.values()) if (sandboxOf(holder) === sandbox) return visitor.person
    return null
  }

  /** People who did something in the last while, as `activeShells` of the terminals counts them. */
  active(withinMs: number): number {
    const since = this.now() - withinMs
    return [...this.people.values()].filter(({ run, usedAt }) => run !== null && usedAt > 0 && usedAt >= since).length
  }

  count(): { people: number; lines: number } {
    const running = [...this.people.values()].filter(({ run }) => run !== null)
    return { people: running.length, lines: running.reduce((sum, { lines }) => sum + lines.size, 0) }
  }

  /** It was switched off, or the terminal was. */
  async applySwitch(): Promise<number> {
    if (this.o.isOn()) return 0
    return this.stopAll('switched_off')
  }

  async shutdown(): Promise<void> {
    this.isOver = true
    clearInterval(this.timer)
    await this.stopAll('runner_stopping')
  }

  // ── a person's sandbox ─────────────────────────────────────────────────────

  private async stopAll(why: string): Promise<number> {
    const running = [...this.people.values()].filter(({ run }) => run !== null)
    await Promise.all(running.map((shells) => this.stop(shells, why)))
    return running.length
  }

  private async enter(visitor: Visitor, connect: (shells: Shells, line: ShellLine) => Promise<Entered>): Promise<Entered> {
    if (this.isOver || !this.o.isOn()) return { no: 'off' }
    let shells = this.people.get(visitor.holder)
    if (!shells) this.people.set(visitor.holder, shells = new Shells(visitor.holder, visitor))
    if (shells.lines.size >= TUNNEL_LIMITS.perPerson) return { no: 'too_many' }
    const line = this.lineOf(shells, visitor)
    try {
      const problem = await this.running(shells, visitor)
      if (problem === 'too_many') return line.over(), { no: 'too_many' }
      if (problem || !shells.run) throw problem ?? new Error('It ended at once.')
      this.remember(shells, visitor)
      const entered = await connect(shells, line)
      if ('no' in entered) line.over()
      else this.used(shells)
      return entered
    } catch (error) {
      line.over()
      logEvent('ssh.connection', { person: visitor.holder, result: 'failed', reason: (error instanceof Error ? error.message : String(error)).slice(0, 300) }, 'warn')
      return { no: 'failed' }
    }
  }

  /** The person's sandbox runs. With other variables of the workspace it starts again, when nothing is in it. */
  private async running(shells: Shells, visitor: Visitor): Promise<Error | 'too_many' | null> {
    await shells.run?.settled
    const isEmpty = shells.lines.size <= 1 && shells.others === 0
    if (shells.run && isEmpty && (shells.run.variables !== this.variables() || shells.visitor.host !== visitor.host)) await this.stop(shells, 'changed')
    if (!shells.run) {
      if ([...this.people.values()].filter(({ run }) => run !== null).length >= TUNNEL_PEOPLE) return 'too_many'
      shells.visitor = visitor
      const run: Run = { child: null, key: randomBytes(24).toString('base64url'), socket: null, startedAt: this.now(), variables: this.variables(), settled: Promise.resolve(null) }
      shells.run = run
      Object.assign(shells, { others: 0, typedAt: 0, up: 0, down: 0 })
      const began = performance.now()
      run.settled = this.start(shells, run).then(() => {
        logEvent('ssh.start', { person: shells.holder, result: 'ready', ms: Math.round(performance.now() - began) })
        return null
      }, (error: unknown) => {
        this.end(shells, run)
        const reason = error instanceof Error ? error : new Error(String(error))
        logEvent('ssh.start', { person: shells.holder, result: 'failed', ms: Math.round(performance.now() - began), reason: reason.message.slice(0, 300) }, 'warn')
        return reason
      })
    }
    return shells.run!.settled
  }

  private variables = (): string => createHash('sha256').update(JSON.stringify(Object.entries(this.o.variables?.() ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('base64')

  /** The newest last; of more than `TUNNEL_SIGN_INS` the oldest is forgotten. */
  private remember({ signIns }: Shells, { signIn }: Visitor): void {
    if (!signIn) return
    const key = JSON.stringify(signIn)
    signIns.delete(key)
    signIns.set(key, signIn)
    if (signIns.size > TUNNEL_SIGN_INS) signIns.delete(signIns.keys().next().value!)
  }

  private lineOf(shells: Shells, { signIn }: Visitor): ShellLine {
    let gone: GoneWhy | null = null
    let listener: (why: GoneWhy) => void = () => undefined
    const line: ShellLine = {
      bytes: (up, down) => {
        shells.up += up
        shells.down += down
      },
      over: (mayNot = false) => {
        if (!shells.lines.delete(line)) return
        shells.seenAt = this.now()
        if (!mayNot) return
        // What they left running does not go on in their name, unless they came in another way, too, which still holds
        if (signIn) shells.signIns.delete(JSON.stringify(signIn))
        if (shells.lines.size > 0) return
        if (shells.signIns.size === 0) void this.stop(shells, 'not_allowed')
        else void this.askStill([shells])
      },
      onGone: (then) => {
        listener = then
        if (gone) then(gone)
      },
    }
    shells.lines.set(line, (why) => {
      gone = why
      listener(why)
    })
    return line
  }

  private used(shells: Shells): void {
    shells.usedAt = this.now()
  }

  private async start(shells: Shells, run: Run): Promise<void> {
    const { homeDir, workspaceRoot, configDir } = this.o
    const { person, host } = shells.visitor
    await shells.ending
    const home = join(this.folder, 'people', shells.holder)
    // Their sandbox writes in `own` alone. What is mounted elsewhere is not in there: a link in its place would lead anywhere on the volume
    const [own, system, folders] = [join(home, 'own'), join(home, 'system'), join(home, 'editors')]
    for (const path of [own, system]) mkdirSync(path, { recursive: true, mode: 0o700 })
    const mounts = EDITOR_FOLDERS.map((name) => ({ source: join(folders, name), target: join(homeDir, name) }))
    for (const { source, target } of mounts) for (const path of [source, target]) mkdirSync(path, { recursive: true, mode: 0o700 })
    const etc = join(systemTree(process.env[SANDBOX_SYSTEM_ENV])?.folder ?? '/', 'etc')
    const files = {
      passwd: usersFile(readOr(join(etc, 'passwd'), ''), homeDir).text,
      group: groupsFile(readOr(join(etc, 'group'), '')),
    }
    for (const [name, text] of Object.entries(files)) {
      rmSync(join(system, name), { force: true })
      writeFileSync(join(system, name), text, { mode: 0o644 })
    }
    const sandbox = sandboxOf(shells.holder)
    await this.o.personGit?.shellOpened(sandbox, person)
    if (person !== null) await this.o.ownSecrets?.shellOpens(sandbox, sandbox, person)
    const door = [this.o.node, this.o.door ?? DOOR_SCRIPT]
    const most = this.most()
    // In the sandbox, whose user namespace counts its own processes alone: outside of it the limit is the one of all commands
    const [command, ...args] = most === undefined ? door : ['/bin/bash', '-c', 'ulimit -u "$0" && exec "$@"', String(most), ...door]
    const plan = await this.o.launch({
      command: command!, args, cwd: workspaceRoot, purpose: 'terminal', interactive: true, sessionId: sandbox,
      env: { ...terminalEnv(this.o.env(), { homeDir, sessionId: sandbox, hasOwnSecrets: person !== null && this.o.ownSecrets?.isOn === true }), HISTFILE: join(own, 'bash_history'), NEXGILE_SSH_HOST: host },
      writable: [join(configDir, 'worktrees'), own],
      mounts: [...mounts, ...Object.keys(files).flatMap((name) => (existsSync(join('/etc', name)) ? [{ source: join(system, name), target: join('/etc', name), isReadOnly: true }] : []))],
      inbound: { id: `sh-${randomBytes(6).toString('hex')}` },
    })
    if (shells.run !== run) throw new Error('It was stopped.')
    if (!plan.inboundSocket) throw new Error('This workspace gives its commands no network of their own, so nobody can reach them from outside.')
    // Not of the runner's own terminal, when it has one
    const child = spawn(plan.file, plan.args, { env: plan.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    run.child = child
    child.stdin!.on('error', () => undefined)
    let said = ''
    child.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString()).slice(-2_000) })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('It did not start in time.')), START_LIMIT_MS)
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      createInterface({ input: child.stdout! }).on('line', (text) => {
        let news: { event?: string } & Record<string, unknown>
        try {
          news = JSON.parse(text) as typeof news
        } catch {
          return
        }
        if (news.event === 'ready') {
          clearTimeout(timer)
          shells.hostKey = String(news.hostKey)
          run.socket = plan.inboundSocket!
          resolve()
        } else if (news.event === 'failed') said = String(news.why ?? '')
        else if (news.event === 'state' && shells.run === run) this.hear(shells, news)
      })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        reject(new Error(said.trim().split('\n').at(-1)?.slice(0, 300) || (signal ? `it was ended by ${signal}` : `exit ${code}`)))
        if (shells.run !== run || !run.socket) return
        this.end(shells, run)
        logEvent('ssh.end', { person: shells.holder, why: 'ended', code, ms: this.now() - run.startedAt }, 'warn')
      })
      child.stdin!.write(`${JSON.stringify({ port: SSH_DOOR_PORT, key: run.key, home: own, folder: this.o.startFolder?.() ?? workspaceRoot, lookMs: Math.max(100, LOOK_MS * this.scale) })}\n`)
    })
  }

  private hear(shells: Shells, news: Record<string, unknown>): void {
    shells.others = Math.max(0, Number(news.others) || 0)
    const typedAt = Math.min(Number(news.typedAt) || 0, this.now())
    if (typedAt <= shells.typedAt) return
    shells.typedAt = typedAt
    this.used(shells)
  }

  private async stop(shells: Shells, why: string): Promise<void> {
    const { run } = shells
    if (!run) return shells.ending
    this.end(shells, run, why === 'switched_off' ? 'off' : why === 'runner_stopping' ? 'workspace_stopped' : 'lost')
    logEvent('ssh.end', { person: shells.holder, why, ms: this.now() - run.startedAt })
    await shells.ending
  }

  /** This run is not the person's any more. Its programs end, the connections with them, and its sandbox goes with its /tmp. */
  private end(shells: Shells, run: Run, why: GoneWhy = 'lost'): void {
    if (shells.run !== run) return
    // Those that still wait for the start hear of it there
    if (run.socket) {
      const lines = [...shells.lines.values()]
      shells.lines.clear()
      for (const gone of lines) gone(why)
    }
    shells.run = null
    shells.signIns.clear()
    shells.others = 0
    shells.ending = this.endOf(run).then(() => {
      run.socket = null
      if (shells.run !== null) return
      this.o.ownSecrets?.shellClosed(sandboxOf(shells.holder))
      this.o.launch.release?.({ purpose: 'terminal', sessionId: sandboxOf(shells.holder), interactive: true })
    })
  }

  private async endOf({ child }: Run): Promise<void> {
    if (!child || child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
    const closed = new Promise((resolve) => child.once('close', resolve))
    // the door ends, and bubblewrap everything else with it
    child.stdin?.end()
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_LIMIT_MS)
    await closed
    clearTimeout(timer)
  }

  private most(): number | undefined {
    const all = this.o.processes?.()
    return all === undefined ? undefined : processesOf(all)
  }

  /** Nobody is connected there. Without one sign-in that still holds, what runs there ends. */
  private async askStill(people: Shells[]): Promise<void> {
    const asked = people.flatMap((shells) => [...shells.signIns].map(([key, signIn]) => ({ shells, key, signIn })))
    if (!this.o.stillMay || asked.length === 0) return
    let may: boolean[]
    try {
      may = await this.o.stillMay(asked.map(({ signIn }) => signIn))
    } catch {
      // The platform is away, or older than this question: at the next look
      return
    }
    for (const [i, { shells, key }] of asked.entries()) if (may[i] === false) shells.signIns.delete(key)
    for (const shells of people) if (shells.run && shells.lines.size === 0 && shells.signIns.size === 0) void this.stop(shells, 'not_allowed')
  }

  private lookAround(): void {
    const now = this.now()
    const most = this.most()
    const left: Shells[] = []
    for (const shells of this.people.values()) {
      if (shells.up >= PERSON_UP_BYTES || shells.down >= PERSON_DOWN_BYTES) this.used(shells)
      Object.assign(shells, { up: 0, down: 0 })
      if (!shells.run?.socket || shells.lines.size > 0) continue
      if (most !== undefined && isFull(shells.others, most)) {
        void this.stop(shells, 'too_many_processes')
        continue
      }
      if (shells.signIns.size > 0) left.push(shells)
      const isSilentFor = now - Math.max(shells.seenAt, shells.run.startedAt)
      if (isSilentFor > (shells.others > 0 ? LONGEST_MS : IDLE_MS) * this.scale) void this.stop(shells, 'idle')
    }
    void this.askStill(left)
  }
}
