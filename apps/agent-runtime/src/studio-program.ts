/**
 * The second program of an order of Studio (docs/agents/connect-studio.md): the tests of a draft (STU-8, #1470), and a round of simulated users
 * (QUA-4). It is this program with a command of its own, because a process has one engine, and that of the real work has nothing to do with them.
 */
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrderFailed, type OrderInput, OrderLeft } from '@nexgile/agent-runtime/studio-link'
import type { Log, LogFields } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Settings } from './settings.ts'
import { TESTS_FOLDER } from './test-command.ts'

/** It closes its database and deletes it meanwhile. */
const END_MS = 15_000
const FOLDER = 'nexgile-order-'
/** No run takes so long, and the draft and the locked cases of a killed one shall not stay. */
const LEFT_AFTER_MS = 24 * 60 * 60_000

export interface OrderProgramsOptions {
  settings: Pick<Settings, 'file' | 'folder'>
  env: Environment
  log: Log
  /** What the program is told of the area as it is now, with the keys of its models and its connections for tests: one line. */
  areaNow(area: string, withModelsOf: string): Promise<string>
  /** The file of the program. */
  program?: string
}
/** Writes a file into the folder of the order, which goes with it, and gives its path. */
export type PutFile = (name: string, content: Uint8Array | string) => Promise<string>
export type Signals = Pick<OrderInput, 'stopped' | 'closing' | 'leaving'>

const untilAborted = (signal: AbortSignal): Promise<void> => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })))

export class OrderPrograms {
  /** One after the other: each run is a whole program, and a system for tests that all of them share has one state. */
  private last: Promise<unknown> = Promise.resolve()

  private constructor(private readonly options: OrderProgramsOptions, private readonly file: string) {}

  /** Null: the program does not know the file with its settings, so nobody can start it a second time with them. */
  static of(options: OrderProgramsOptions): OrderPrograms | null {
    return options.settings.file === null ? null : new OrderPrograms(options, options.settings.file)
  }

  /** Waits until the orders before this one are done, and gives it a folder. `over`: nobody waits for it any more, or this program ends. */
  async inTurn<T>({ stopped, closing, leaving }: Signals, work: (put: PutFile, over: AbortSignal) => Promise<T>): Promise<T> {
    // what is half done is of no use here: the next program goes on
    const over = AbortSignal.any([stopped, closing, leaving])
    const before = this.last
    const turn = Promise.withResolvers<void>()
    this.last = before.then(() => turn.promise)
    let own: string | null = null
    try {
      await Promise.race([before, untilAborted(over)])
      endIf(over)
      await deleteLeftovers()
      const folder = (own = await mkdtemp(join(tmpdir(), FOLDER)).catch(noFolder))
      return await work(async (name, content) => {
        await writeFile(join(folder, name), content, { mode: 0o600 })
        return join(folder, name)
      }, over)
    } finally {
      turn.resolve()
      if (own) await rm(own, { recursive: true, force: true })
    }
  }

  /**
   * Runs `command` in the area of the order. Each line of its output is one JSON object for `take`. The answer is its exit code. `withModelsOf`: another
   * area whose models it takes, because somebody there has asked for it.
   */
  async run({ id, area }: OrderInput['order'], [command, ...args]: readonly [string, ...string[]], { over, leaving, take, withModelsOf = area }: { over: AbortSignal; leaving: AbortSignal; take(line: unknown): void; withModelsOf?: string }): Promise<number> {
    const { settings: { folder }, env, log, areaNow, program = join(import.meta.dir, 'main.ts') } = this.options
    const now = await areaNow(area, withModelsOf)
    const child = Bun.spawn([process.execPath, ...process.execArgv, program, command, '--settings', this.file, '--area', area, '--pages-on-input', ...args], { cwd: folder, env: { ...process.env, ...env }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
    let kill: ReturnType<typeof setTimeout> | undefined
    // it ends with its input, also when this program is killed
    const end = () => {
      void child.stdin.end()
      kill ??= setTimeout(() => child.kill('SIGKILL'), END_MS)
    }
    const endNow = () => child.kill('SIGKILL')
    over.addEventListener('abort', end, { once: true })
    leaving.addEventListener('abort', endNow, { once: true })
    if (over.aborted) end()
    else void child.stdin.write(`${now}\n`)
    try {
      await Promise.all([eachLine(child.stdout, (text) => take(JSON.parse(text))), eachLine(child.stderr, (text) => passOn(log, id, text))])
      const code = await child.exited
      endIf(over)
      return code
    } finally {
      over.removeEventListener('abort', end)
      leaving.removeEventListener('abort', endNow)
      clearTimeout(kill)
      if (child.exitCode === null) child.kill('SIGKILL')
    }
  }
}

function endIf(over: AbortSignal): void {
  if (over.aborted) throw new OrderLeft('It was stopped, or this program ends.')
}

/** What people read when the program said nothing of its own about why it ended. `what`: "The tests ended without a report, after 3 runs." */
export const endedWithout = (code: number, what: string): OrderFailed =>
  new OrderFailed('could_not_run', code === 2 ? 'The settings of this Runtime cannot be read any more. Its administrator sees with the command "check" what is wrong.' : `${what} The log of the Runtime has more.`)

/** In a container whose file system is only read, somebody has to give the program a folder for this (docs/agents/runtime.md, "The image"). */
const noFolder = ({ code }: NodeJS.ErrnoException): never => {
  throw new OrderFailed('could_not_run', `This Runtime cannot write into its temporary folder ${tmpdir()} (${code}), which it needs for this. Its administrator gives it one, in a container with "--tmpfs /tmp".`)
}

/** The folders of programs that were killed. The program of the tests has one too, for what it stores. */
async function deleteLeftovers(): Promise<void> {
  const names = await readdir(tmpdir()).catch(() => [])
  for (const name of names.filter((name) => name.startsWith(FOLDER) || name.startsWith(TESTS_FOLDER))) {
    const path = join(tmpdir(), name)
    const made = await stat(path).then(({ mtimeMs }) => mtimeMs, () => Infinity)
    // one of another login stays
    if (made < Date.now() - LEFT_AFTER_MS) await rm(path, { recursive: true, force: true }).catch(() => {})
  }
}

async function eachLine(stream: ReadableStream<Uint8Array>, take: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const bytes of stream) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n')
    rest = lines.pop()!
    for (const line of lines) if (line !== '') take(line)
  }
  if (rest !== '') take(rest)
}

/** What goes wrong in the program of the tests stands in the log of this one. A line that is no line of a log can hold anything, so it is counted out. */
function passOn(log: Log, order: string, text: string): void {
  let line: { level?: unknown; event?: unknown; time?: unknown } & Record<string, unknown>
  try {
    line = JSON.parse(text) as typeof line
  } catch {
    return
  }
  const { level, event, time: _, ...fields } = line
  if ((level === 'warn' || level === 'error') && typeof event === 'string') log[level](event, { ...(fields as LogFields), order })
}
