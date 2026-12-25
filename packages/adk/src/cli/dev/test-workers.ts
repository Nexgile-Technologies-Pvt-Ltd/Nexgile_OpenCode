/**
 * The workers with the functions of the person, for as long as the tests of their package run (docs/agents/tests.md). `test` starts those for
 * which the settings have a command, and says to the person how to start the others.
 */
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT } from '../exit.ts'
import { writeWhole } from '../whole-file.ts'
import { type Child, startChild } from './child.ts'
import { lastWords } from './docker.ts'
import type { Place } from './place.ts'
import { type DevFile, testWorkersIn } from './settings.ts'

/** For those that the person starts. */
const ENV_FILE = 'worker.env'
/** It has nothing to finish when the tests are over. */
const STOP_MS = 0

const logOf = (name: string): string => `worker-${name}.log`
/** The last thing that went wrong. The kits write each line as JSON. */
function wordsIn(log: string): string {
  const last = lastWords(log)
  try {
    return String((JSON.parse(last) as { message?: unknown }).message ?? last)
  } catch {
    return last
  }
}

const keyFrom = (bytes: Buffer): string => `nxr_${bytes.toString('base64url')}`

export class TestWorkers {
  /** With it they come to the tests, and to nothing else. */
  readonly key: string
  /** Settles when one of them has ended before a test was over: then none will be. */
  readonly failed: Promise<CommandError>
  private fail!: (error: CommandError) => void
  private readonly commands: ReadonlyMap<string, readonly string[]>
  private readonly byHand: readonly string[]
  private readonly children: Child[] = []
  private isStopping = false
  private hasResult = false

  constructor(
    /** The connections of the package that lead to a worker. */
    names: readonly string[],
    private readonly file: DevFile,
    private readonly place: Place,
    private readonly around: Surroundings,
    private readonly tell: (line: string) => void,
  ) {
    const commands = testWorkersIn(file)
    this.commands = new Map(names.flatMap((name) => (commands.has(name) ? [[name, commands.get(name)!] as const] : [])))
    this.byHand = names.filter((name) => !commands.has(name))
    // one that was left over, because somebody killed this command, does not know a new key and ends. One that the person starts can go on for days
    this.key = keyFrom(this.byHand.length === 0 ? randomBytes(32) : createHash('sha256').update(`the workers of the tests: ${place.keys.development}`).digest())
    this.failed = new Promise((resolve) => (this.fail = resolve))
  }

  /** The Runtime waits for them there. */
  start(address: string): void {
    const env = { NEXGILE_RUNTIME: address, NEXGILE_ACCESS_KEY: this.key }
    if (this.byHand.length > 0) void this.askFor(env).catch((error: CommandError) => this.fail(error))
    const cwd = dirname(resolve(this.around.cwd, this.file.name))
    for (const [name, [file, ...args]] of this.commands) {
      const log = this.place.path(logOf(name))
      closeSync(openSync(log, 'w', 0o600))
      const child = startChild(file!, args, { env: { ...this.around.env, ...env }, cwd, log })
      this.children.push(child)
      void child.ended.then((exit) => this.hasEnded(name, exit, child.notBegun()))
    }
  }

  private async askFor(env: Record<string, string>): Promise<void> {
    const text = Object.entries(env).map(([name, value]) => `${name}=${value}\n`).join('')
    await writeWhole([{ path: this.place.path(ENV_FILE), bytes: new TextEncoder().encode(text), secret: true }], 'replace', () => this.place.show(ENV_FILE))
    this.tell(`Start your worker for ${this.byHand.map((name) => `"${name}"`).join(', ')} now, with the two variables in ${this.place.show(ENV_FILE)}. The tests wait a minute for it. With a command below "testWorkers" in ${this.file.name}, it starts by itself.`)
  }

  /** A test is over: from now on, one that ends is a matter of the tests that it leaves alone. */
  sawResult(): void {
    this.hasResult = true
  }

  private hasEnded(name: string, exit: number | null, notBegun: string | null): void {
    if (this.isStopping) return
    const words = notBegun ?? wordsIn(readFileSync(this.place.path(logOf(name)), 'utf8'))
    const how = notBegun === null ? `has ended by itself${exit === null ? '' : ` with ${exit}`}` : 'cannot be started'
    const why = `The worker for "${name}" ${how}${words === '' ? '' : `: ${words}`}${/[.!?]$/.test(words) ? '' : '.'}${notBegun === null ? ` Everything that it wrote is in ${this.place.show(logOf(name))}.` : ''}`
    if (this.hasResult) this.tell(`${why} The tests that are left cannot run without it.`)
    else this.fail(new CommandError(EXIT.problem, 'worker_failed', why))
  }

  async stop(): Promise<void> {
    this.isStopping = true
    await Promise.all(this.children.map((child) => child.stop(STOP_MS)))
  }
}
