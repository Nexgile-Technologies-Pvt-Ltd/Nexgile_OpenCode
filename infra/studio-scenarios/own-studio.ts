/**
 * Studio's service once more, for a scenario that kills it, stops it or takes its database away. It is the same program with the settings of the
 * one that cloud:dev runs, on the same database, and it does the work of requests alone. The people keep their sessions.
 */
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { freePort, Front } from './own-runtime.ts'
import type { Ask, Answer, Person } from './people.ts'
import { must, short } from './scenario.ts'
import { ROOT } from './studio.ts'

const DATA = join(ROOT, 'infra/.data')
/** The settings that cloud:dev gave to its service, as the system knows them of the program that runs. */
function settingsOfTheOther(): Record<string, string> {
  const { childPid } = JSON.parse(readFileSync(join(DATA, 'pids/platform-api.json'), 'utf8')) as { childPid: number }
  return Object.fromEntries(readFileSync(`/proc/${childPid}/environ`, 'utf8').split('\0').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
}
export const databasePort = (): number => Number(new URL(settingsOfTheOther().DATABASE_URL!).port)

export interface OwnStudioOptions { programs?: number; /** The port at which it finds its database: that of a line to it. */ database?: number; settings?: Record<string, string> }
export class OwnStudio {
  readonly #programs: Array<{ port: number; inside: number; running: Bun.Subprocess | null }>
  readonly #settings: Record<string, string>
  readonly log: string
  private constructor(ports: number[], readonly front: Front, { database, settings }: OwnStudioOptions) {
    this.#programs = ports.filter((_, i) => i % 2 === 0).map((port, i) => ({ port, inside: ports[i * 2 + 1]!, running: null }))
    this.#settings = { ...settingsOfTheOther(), PLATFORM_ROLE: 'api', ...settings }
    if (database) {
      const url = new URL(this.#settings.DATABASE_URL!)
      url.port = String(database)
      this.#settings.DATABASE_URL = url.toString()
    }
    mkdirSync(join(DATA, 'logs'), { recursive: true })
    this.log = join(DATA, `logs/scenarios-own-studio-${front.port}.log`)
  }
  static async make(options: OwnStudioOptions = {}): Promise<OwnStudio> {
    const ports = await Promise.all(Array.from({ length: 2 * (options.programs ?? 1) }, freePort))
    return new OwnStudio(ports, await Front.before(ports.filter((_, i) => i % 2 === 0)), options)
  }
  get url(): string {
    return `http://127.0.0.1:${this.front.port}`
  }

  async start(which = 0): Promise<number> {
    const program = this.#programs[which]!, started = performance.now(), log = openSync(this.log, 'a')
    must(!program.running, 'this program works already')
    program.running = Bun.spawn({ cmd: [process.execPath, 'src/index.ts'], cwd: join(ROOT, 'apps/platform-api'), env: { ...this.#settings, PLATFORM_PORT: String(program.port), PLATFORM_INTERNAL_PORT: String(program.inside) }, stdin: 'ignore', stdout: log, stderr: log })
    closeSync(log)
    while (!(await this.ready(which))) {
      must(program.running.exitCode === null, `the program ended with ${program.running.exitCode}: ${short(readFileSync(this.log, 'utf8').trim().split('\n').slice(-2).join(' | '))}`)
      must(performance.now() - started < 90_000, 'the program was not ready after 90 seconds')
      await Bun.sleep(100)
    }
    return performance.now() - started
  }
  readonly ready = (which = 0): Promise<boolean> => fetch(`http://127.0.0.1:${this.#programs[which]!.port}/readyz`, { signal: AbortSignal.timeout(5_000) }).then(({ ok }) => ok, () => false)
  readonly works = (which = 0): boolean => this.#programs[which]!.running?.exitCode === null
  async end(which: number, signal: 'SIGKILL' | 'SIGTERM'): Promise<number> {
    const program = this.#programs[which]!
    program.running?.kill(signal)
    const code = (await program.running?.exited) ?? 0
    program.running = null
    return code
  }
  /** Replaces a program as a cluster does: it gets no new connection, is told to stop, and another one comes in its place. */
  async replace(which: number): Promise<number> {
    const { port } = this.#programs[which]!
    this.front.out.add(port)
    await Bun.sleep(1_000)
    const code = await this.end(which, 'SIGTERM')
    await this.start(which)
    this.front.out.delete(port)
    return code
  }
  /** Asks this service in place of the other one. Null when nobody answered. */
  readonly ask = <T = any>(who: Person, path: string, ask: Ask = {}): Promise<Answer<T> | null> => who.ask<T>(`${this.url}${path}`, ask).catch(() => null)

  async close(): Promise<void> {
    await Promise.all(this.#programs.map((_, which) => this.end(which, 'SIGKILL')))
    await this.front.close()
  }
}
export async function withOwnStudio<T>(options: OwnStudioOptions, work: (own: OwnStudio) => Promise<T>): Promise<T> {
  const own = await OwnStudio.make(options)
  try {
    return await work(own)
  } finally {
    await own.close()
  }
}
