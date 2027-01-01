/** platform-api as a program of its own on a port that it keeps: a test kills it and starts it again, and the people find it at the same address. */
import { rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServerMemory } from '../../../apps/platform-api/scripts/collab-harness.ts'
import { spawnOnDb } from '../../../apps/platform-api/test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../apps/platform-api/test/helpers/process.ts'
import { usageOf, type Usage } from '../agents/measure.ts'

export type ProgramRole = 'api' | 'worker' | 'api,worker'

/** A port that is free now. */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  await new Promise((resolve) => server.close(resolve))
  return port
}

export class Program {
  private now: PlatformProcess | null = null
  /** Lines of the programs that ended. */
  private readonly before: string[] = []
  /** Seconds of a processor that the programs before this one used. */
  private usedBefore = 0
  private readonly clockFile = join(tmpdir(), `walk-clock-${crypto.randomUUID()}`)

  private constructor(
    readonly role: ProgramRole,
    private readonly databaseUrl: string,
    readonly port: number,
    readonly internalPort: number,
    private readonly env: Record<string, string>,
    /** What stands before `bun`, such as `taskset -c 0`. */
    private readonly command: readonly string[],
  ) {}

  /** `env` may name the program's own address, which nobody knows before: `(address) => env`. */
  static async start(role: ProgramRole, databaseUrl: string, env: (address: string) => Record<string, string>, command: readonly string[] = [], internalPort?: number): Promise<Program> {
    const port = await freePort()
    const program = new Program(role, databaseUrl, port, internalPort ?? (await freePort()), env(`http://127.0.0.1:${port}`), command)
    await program.start()
    return program
  }

  get address(): string {
    return `http://127.0.0.1:${this.port}`
  }

  get pid(): number | null {
    return this.now?.proc.pid ?? null
  }

  get lines(): string[] {
    return [...this.before, ...(this.now?.lines ?? [])]
  }

  async start(): Promise<void> {
    if (this.now) throw new Error(`The ${this.role} is there already.`)
    this.now = spawnOnDb(this.databaseUrl, { ...this.env, NEXGILE_TEST_CLOCK_FILE: this.clockFile, PLATFORM_ROLE: this.role, PLATFORM_PORT: String(this.port), PLATFORM_INTERNAL_PORT: String(this.internalPort) }, [...this.command, 'bun', 'test/fixtures/walk-process.ts'])
    await this.now.waitForListening(180_000)
  }

  /** Ends at once, as when its machine is gone. */
  async kill(): Promise<void> {
    const program = this.now
    if (!program) return
    this.usedBefore += this.usage()?.processorSeconds ?? 0
    program.kill('SIGKILL')
    await program.exited
    this.before.push(...program.lines)
    this.now = null
  }

  /** Its clock goes wrong by so many milliseconds from now on, as when the clock of its machine jumps; 0: it is right again. */
  clock(ms: number): void {
    writeFileSync(this.clockFile, String(ms))
    if (this.pid !== null) process.kill(this.pid, 'SIGUSR2')
  }

  async stop(): Promise<void> {
    const program = this.now
    if (!program) return
    program.kill('SIGTERM')
    await Promise.race([program.exited, Bun.sleep(15_000)])
    await this.kill()
    rmSync(this.clockFile, { force: true })
  }

  /** Its memory now, and all seconds of a processor since the first start. */
  usage(): Usage | null {
    const pid = this.pid
    const usage = pid === null ? null : usageOf(pid)
    return usage && { ...usage, processorSeconds: usage.processorSeconds + this.usedBefore }
  }

  /** What it keeps after everything that nobody needs was thrown away. It stands still for that moment. */
  async memory(): Promise<ServerMemory | null> {
    if (!this.role.includes('api')) return null
    const answer = await fetch(`${this.address}/api/v1/test/memory`).catch(() => null)
    return answer?.ok ? ((await answer.json()) as ServerMemory) : null
  }

  /** Its own numbers (`/metrics`), as text; null while it does not answer. */
  async metrics(): Promise<string | null> {
    const answer = await fetch(`http://127.0.0.1:${this.internalPort}/metrics`).catch(() => null)
    return answer?.ok ? answer.text() : null
  }
}
