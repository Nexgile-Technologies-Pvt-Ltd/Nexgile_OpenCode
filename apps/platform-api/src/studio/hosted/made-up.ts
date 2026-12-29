/**
 * The provider `made-up` (HST-1): the trials as programs of this computer, for development and tests. It is the real program of a trial (infra/trial/index.ts), with a
 * folder in place of its volume and a database of its own on a PostgreSQL that is there already. The settings refuse it everywhere else.
 *
 * What runs is known to this program alone, and ends with it. The folders and the databases stay, so a trial goes on after a restart as after a sleep.
 */
import { SQL } from 'bun'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Logger } from '../../observability/logger.ts'
import type { FoundMachine, MachinePhase, TrialMachine, TrialMachines } from './machines.ts'

const PROGRAM = join(import.meta.dir, '../../../../../infra/trial/index.ts')

interface Running extends TrialMachine {
  phase: MachinePhase
  url: string | null
  child: ReturnType<typeof Bun.spawn> | null
}

export class MadeUpMachines implements TrialMachines {
  private readonly machines = new Map<string, Running>()

  constructor(private readonly o: { database: string; logger: Logger; folder?: string }) {}

  private folderOf = (trialId: string): string => join(this.o.folder ?? join(tmpdir(), 'nexgile-trials'), trialId)
  private secretOf = ({ trialId, machineId }: Pick<TrialMachine, 'trialId' | 'machineId'>): string => join(this.folderOf(trialId), `${machineId}.json`)
  /** The name stands in statements, where it cannot be a value: nothing but letters, digits and "_" comes through. */
  private databaseOf = (trialId: string): string => {
    const name = `trial_${trialId.replaceAll('-', '')}`
    if (!/^\w{7,60}$/.test(name)) throw new Error('This is no id of a trial.')
    return name
  }

  async makeSpace({ trialId }: TrialMachine): Promise<void> {
    await mkdir(this.folderOf(trialId), { recursive: true, mode: 0o700 })
  }

  refOf = (machineId: string): string => `made-up-${machineId}`

  async make(machine: TrialMachine): Promise<string> {
    const ref = this.refOf(machine.machineId)
    if (!this.machines.has(ref)) {
      await writeFile(this.secretOf(machine), machine.secret, { mode: 0o600 })
      this.machines.set(ref, { ...machine, secret: '', phase: 'made', url: null, child: null })
    }
    return ref
  }

  async start(ref: string): Promise<void> {
    const machine = this.machines.get(ref)
    if (!machine || machine.phase === 'starting' || machine.phase === 'running') return
    const { PATH, HOME, TZ } = process.env
    const child = Bun.spawn([process.execPath, '--no-env-file', PROGRAM], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'inherit',
      env: {
        PATH, HOME, TZ, ...machine.env, NODE_ENV: 'production', NEXGILE_RUNNER_CREDENTIAL_FILE: this.secretOf(machine), NEXGILE_RPC_PORT: '0', NEXGILE_TRIAL_ENDS_WITH_INPUT: '1',
        NEXGILE_TRIAL_FOLDER: this.folderOf(machine.trialId), NEXGILE_TRIAL_DATABASE_URL: this.o.database, NEXGILE_TRIAL_DATABASE_NAME: this.databaseOf(machine.trialId),
      },
    })
    Object.assign(machine, { child, phase: 'starting' satisfies MachinePhase })
    void this.follow(machine, child.stdout)
    void child.exited.then(() => Object.assign(machine, { phase: 'stopped' satisfies MachinePhase, url: null }))
  }

  /** The first line has its port; what goes wrong in it stands in the log of this program. */
  private async follow(machine: Running, output: ReadableStream<Uint8Array>): Promise<void> {
    const text = new TextDecoder()
    let rest = ''
    for await (const piece of output) {
      const lines = (rest + text.decode(piece, { stream: true })).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        const said = lineOf(line)
        if (said?.event === 'trial_listens') Object.assign(machine, { phase: 'running' satisfies MachinePhase, url: `http://127.0.0.1:${said.port}` })
        else if (said?.level === 'error' || said?.level === 'warn') this.o.logger.warn('A line of a trial on this computer', { event: 'studio_trial_said', trial_id: machine.trialId, line: line.slice(0, 1000) })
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
    const child = this.machines.get(ref)?.child
    if (!child || child.exitCode !== null) return
    child.kill('SIGTERM')
    const late = setTimeout(() => child.kill('SIGKILL'), graceSeconds * 1000)
    await child.exited
    clearTimeout(late)
  }

  async remove(ref: string): Promise<void> {
    await this.stop(ref, 0)
    await this.forget(ref)
    this.machines.delete(ref)
  }

  async removeSpace(trialId: string): Promise<number> {
    const folder = this.folderOf(trialId)
    if (!existsSync(folder)) return 0
    const database = this.databaseOf(trialId)
    const sql = new SQL(this.o.database, { max: 1 })
    try {
      // `databaseOf` refuses a name with anything but letters, digits and "_" (OPS-05 custom rules).
      // nosemgrep: sql-built-from-strings
      await sql.unsafe(`drop database if exists ${database} with (force)`)
      // nosemgrep: sql-built-from-strings
      for (const login of ['owner', 'program']) await sql.unsafe(`drop role if exists ${database}_${login}`)
    } finally {
      await sql.close()
    }
    await rm(folder, { recursive: true, force: true })
    return 0
  }

  list = async (): Promise<FoundMachine[]> => [...this.machines].map(([ref, { trialId, machineId }]) => ({ ref, trialId, machineId }))

  /** For tests, and for the end of this program. */
  async close(): Promise<void> {
    await Promise.all([...this.machines.keys()].map((ref) => this.remove(ref)))
  }
}

function lineOf(line: string): { event?: string; level?: string; port?: number } | null {
  try {
    return JSON.parse(line) as { event?: string; level?: string; port?: number }
  } catch {
    return null
  }
}
