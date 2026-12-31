/**
 * The provider `made-up`: Runtimes that Nexgile runs as programs of this computer, for development and tests. It is the real program of a trial (HST-1, infra/trial/index.ts) or of a hosted Runtime
 * for real work (RDY-6, infra/hosted/index.ts), with a folder in place of its volume and a database of its own on a PostgreSQL that is there already. The settings refuse it everywhere else.
 *
 * What runs is known to this program alone, and ends with it. The folders and the databases stay, so a Runtime goes on after a restart as after a sleep.
 */
import { SQL, type Subprocess } from 'bun'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Logger } from '../../observability/logger.ts'
import type { FoundMachine, HostedMachine, HostedMachines, MachinePhase } from './machines.ts'

const HERE = join(import.meta.dir, '../../../../..')

/** Which of the two programs it is, and how it is told where its things are. */
export interface MadeUpKind {
  name: 'trial' | 'hosted'
  program: string
  /** The first line that says its port. */
  listens: string
  env(of: { folder: string; database: string | null; postgres: string | null; name: string; size: string }): Record<string, string>
  /** The real gateway stands beside it as a program of its own, and is its only way out. */
  hasGateway: boolean
}

export const MADE_UP_TRIAL: MadeUpKind = {
  name: 'trial', program: join(HERE, 'infra/trial/index.ts'), listens: 'trial_listens', hasGateway: false,
  env: ({ folder, database, name }) => ({ NEXGILE_TRIAL_ENDS_WITH_INPUT: '1', NEXGILE_TRIAL_FOLDER: folder, NEXGILE_TRIAL_DATABASE_URL: database!, NEXGILE_TRIAL_DATABASE_NAME: name }),
}
export const MADE_UP_HOSTED: MadeUpKind = {
  name: 'hosted', program: join(HERE, 'infra/hosted/index.ts'), listens: 'hosted_listens', hasGateway: true,
  env: ({ folder, database, postgres, name, size }) => {
    const all = { NEXGILE_HOSTED_ENDS_WITH_INPUT: '1', NEXGILE_HOSTED_FOLDER: folder, NEXGILE_HOSTED_SIZE: size }
    // several of them run on this computer, each with a PostgreSQL of its own on a port that is free
    if (postgres !== null) return { ...all, NEXGILE_HOSTED_POSTGRES: postgres, NEXGILE_HOSTED_DATABASE_PORT: '0' }
    const dump = Bun.which('pg_dump')
    return { ...all, NEXGILE_HOSTED_DATABASE_URL: database!, NEXGILE_HOSTED_DATABASE_NAME: name, ...(dump && { NEXGILE_HOSTED_POSTGRES: dirname(dump) }) }
  },
}
/** `made-up:1.8.3` is the program of this repository, which calls itself 1.8.3. `made-up:1.8.3-broken` ends as soon as it begins, as a version that cannot work. */
const VERSION_OF = /^made-up:(.+?)(-broken)?$/

const GATEWAY = join(HERE, 'apps/cloud-runner/src/egress-gateway.ts')

interface Running extends HostedMachine {
  phase: MachinePhase
  url: string | null
  child: ReturnType<typeof Bun.spawn> | null
  gateway: ReturnType<typeof Bun.spawn> | null
}

/** Nothing outlives a machine that ends, also not the database that its program started. */
function endWhole(child: Subprocess): void {
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // everything of it is gone, or this computer has no groups of programs
    child.kill('SIGKILL')
  }
}

export class MadeUpMachines implements HostedMachines {
  private readonly machines = new Map<string, Running>()

  /**
   * `database`: an administrator's login of a PostgreSQL that is there, on which each gets a database. `postgres`: a folder with the programs of PostgreSQL, so that each has one of its own in its volume.
   * `reaches`: `host:port` of this computer, which only a gateway for development lets through.
   */
  constructor(private readonly o: { database: string | null; postgres?: string | null; logger: Logger; folder?: string; kind?: MadeUpKind; reaches?: readonly string[] }) {}

  private get kind(): MadeUpKind {
    return this.o.kind ?? MADE_UP_TRIAL
  }
  private folderOf = (spaceId: string): string => join(this.o.folder ?? join(tmpdir(), `nexgile-${this.kind.name === 'trial' ? 'trials' : 'hosted'}`), spaceId)
  private secretOf = ({ spaceId, machineId }: Pick<HostedMachine, 'spaceId' | 'machineId'>): string => join(this.folderOf(spaceId), `${machineId}.json`)
  /** The name stands in statements, where it cannot be a value: nothing but letters, digits and "_" comes through. */
  private databaseOf = (spaceId: string): string => {
    const name = `${this.kind.name}_${spaceId.replaceAll('-', '')}`
    if (!/^\w{7,60}$/.test(name)) throw new Error('This is no id of a hosted Runtime.')
    return name
  }

  async makeSpace({ spaceId }: HostedMachine): Promise<void> {
    await mkdir(this.folderOf(spaceId), { recursive: true, mode: 0o700 })
  }

  refOf = (machineId: string): string => `made-up-${machineId}`

  async make(machine: HostedMachine): Promise<string> {
    const ref = this.refOf(machine.machineId)
    if (!this.machines.has(ref)) {
      await writeFile(this.secretOf(machine), machine.secret, { mode: 0o600 })
      this.machines.set(ref, { ...machine, secret: '', phase: 'made', url: null, child: null, gateway: null })
    }
    return ref
  }

  /** For tests: the machine of this Runtime is gone in the middle of whatever it does. False: there was none. */
  kill(spaceId: string): boolean {
    const machine = [...this.machines.values()].find((one) => one.spaceId === spaceId && one.phase === 'running')
    if (machine?.child) endWhole(machine.child)
    return machine !== undefined
  }

  async start(ref: string): Promise<void> {
    const machine = this.machines.get(ref)
    if (!machine || machine.phase === 'starting' || machine.phase === 'running') return
    machine.phase = 'starting'
    const way = this.kind.hasGateway ? await this.startGateway(machine) : {}
    // it was taken away while its gateway began
    if (this.machines.get(ref) !== machine) return void machine.gateway?.kill()
    const { PATH, HOME, TZ } = process.env
    const [, version, broken] = VERSION_OF.exec(machine.image ?? '') ?? []
    const child = Bun.spawn(broken ? [process.execPath, '-e', 'process.exit(1)'] : [process.execPath, '--no-env-file', this.kind.program], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', detached: true,
      env: {
        PATH, HOME, TZ, ...machine.env, ...way, NODE_ENV: 'production', NEXGILE_RUNNER_CREDENTIAL_FILE: this.secretOf(machine), NEXGILE_RPC_PORT: '0',
        ...(version && { NEXGILE_AGENTS_VERSION: version }),
        ...this.kind.env({ folder: this.folderOf(machine.spaceId), database: this.o.database, postgres: this.o.postgres ?? null, name: this.databaseOf(machine.spaceId), size: machine.size ?? 'small' }),
      },
    })
    machine.child = child
    void this.follow(machine, child.stdout, (said) => {
      if (said.event === this.kind.listens) Object.assign(machine, { phase: 'running' satisfies MachinePhase, url: `http://127.0.0.1:${said.port}` })
    })
    void child.exited.then(() => {
      endWhole(child)
      machine.gateway?.kill()
      Object.assign(machine, { phase: 'stopped' satisfies MachinePhase, url: null })
    })
  }

  /** The variables with which a program goes out through it, once it listens. */
  private async startGateway(machine: Running): Promise<Record<string, string>> {
    const { PATH, HOME } = process.env
    const reaches = this.o.reaches ?? []
    const { NEXGILE_EGRESS_ALLOWED_DOMAINS = '', NEXGILE_EGRESS_LIST_URL = '', NEXGILE_EGRESS_LIST_KEY = '' } = machine.env
    const gateway = Bun.spawn([process.execPath, '--no-env-file', 'run', '--no-install', GATEWAY], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'inherit',
      env: {
        PATH, HOME, NEXGILE_EGRESS_ENDS_WITH_INPUT: '1', NEXGILE_ENV: 'development', NEXGILE_EGRESS_HOST: '127.0.0.1', NEXGILE_EGRESS_PORT: '0', NEXGILE_EGRESS_WORKSPACE_ID: machine.spaceId, NEXGILE_EGRESS_ONLY_LISTED: '1',
        NEXGILE_EGRESS_ALLOWED_DOMAINS, NEXGILE_EGRESS_LIST_URL, NEXGILE_EGRESS_LIST_KEY, NEXGILE_EGRESS_PRIVATE_ALLOW: reaches.join(','),
        // the program calls "localhost" itself, past every gateway: with such a name, what it reaches on this computer goes through it as in a real place
        NEXGILE_EGRESS_HERE: reaches.map((one) => one.split(':')[0]!).filter((host) => host.endsWith('.test')).join(','),
      },
    })
    machine.gateway = gateway
    const { promise, resolve, reject } = Promise.withResolvers<number>()
    void this.follow(machine, gateway.stdout, (said) => {
      if (said.event === 'egress.listening') resolve(said.fields!.port!)
    }).then(() => reject(new Error('The gateway of a hosted Runtime on this computer ended')))
    const proxy = `http://127.0.0.1:${await promise}`
    return { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: '', https_proxy: proxy, http_proxy: proxy, no_proxy: '' }
  }

  /** What goes wrong in it stands in the log of this program. */
  private async follow(machine: Running, output: ReadableStream<Uint8Array>, hear: (said: Said) => void): Promise<void> {
    const text = new TextDecoder()
    let rest = ''
    for await (const piece of output) {
      const lines = (rest + text.decode(piece, { stream: true })).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        const said = lineOf(line)
        if (said) hear(said)
        if (said?.level === 'error' || said?.level === 'warn') this.o.logger.warn('A line of a hosted Runtime on this computer', { event: 'studio_made_up_said', kind: this.kind.name, space_id: machine.spaceId, line: line.slice(0, 1000) })
      }
    }
  }

  async look(ref: string): Promise<{ phase: MachinePhase; url: string | null }> {
    const machine = this.machines.get(ref)
    return machine ? { phase: machine.phase, url: machine.url } : { phase: 'gone', url: null }
  }

  async forget(ref: string): Promise<void> {
    const machine = this.machines.get(ref)
    if (machine) await rm(this.secretOf(machine), { force: true })
  }

  async stop(ref: string, graceSeconds: number): Promise<void> {
    const { child, gateway } = this.machines.get(ref) ?? {}
    // it is gone with its Runtime, also with one that never began
    if (!child) gateway?.kill()
    if (!child || child.exitCode !== null) return
    child.kill('SIGTERM')
    const late = setTimeout(() => endWhole(child), graceSeconds * 1000)
    await child.exited
    clearTimeout(late)
  }

  async remove(ref: string): Promise<void> {
    await this.stop(ref, 0)
    await this.forget(ref)
    this.machines.delete(ref)
  }

  async removeSpace(spaceId: string): Promise<number> {
    const folder = this.folderOf(spaceId)
    if (!existsSync(folder)) return 0
    if (this.o.database !== null) await this.dropDatabase(this.o.database, this.databaseOf(spaceId))
    await rm(folder, { recursive: true, force: true })
    return 0
  }

  private async dropDatabase(address: string, database: string): Promise<void> {
    const sql = new SQL(address, { max: 1 })
    try {
      // `databaseOf` refuses a name with anything but letters, digits and "_" (OPS-05 custom rules).
      // nosemgrep: sql-built-from-strings
      await sql.unsafe(`drop database if exists ${database} with (force)`)
      // nosemgrep: sql-built-from-strings
      for (const login of ['owner', 'program']) await sql.unsafe(`drop role if exists ${database}_${login}`)
    } finally {
      await sql.close()
    }
  }

  list = async (): Promise<FoundMachine[]> => [...this.machines].map(([ref, { spaceId, machineId }]) => ({ ref, spaceId, machineId }))

  /** For tests, and for the end of this program. */
  async close(): Promise<void> {
    await Promise.all([...this.machines.keys()].map((ref) => this.remove(ref)))
  }
}

interface Said {
  event?: string
  level?: string
  port?: number
  /** Where the programs of a runner write what belongs to an event. */
  fields?: { port?: number }
}

function lineOf(line: string): Said | null {
  try {
    return JSON.parse(line) as Said
  } catch {
    return null
  }
}
