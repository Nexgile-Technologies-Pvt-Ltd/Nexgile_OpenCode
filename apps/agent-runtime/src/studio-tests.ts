/**
 * The tests of a draft that somebody starts in Studio (STU-8, #1470, docs/agents/connect-studio.md). They run in a process of their own,
 * which is this program with its command `test`: a process has one engine, and that of the real work has nothing to do with them.
 */
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrderFailed, type OrderInput, OrderLeft, type OrderRunner, type StudioLink, StudioRefused } from '@nexgile/agent-runtime/studio-link'
import { writeReport } from '@nexgile/agent-spec/test-report'
import type { Log, LogFields } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Settings } from './settings.ts'
import { TESTS_FOLDER, type TestLine } from './test-command.ts'

/** It closes its database and deletes it meanwhile. */
const END_MS = 15_000
const FOLDER = 'nexgile-order-'
/** No run takes so long, and the draft and the locked cases of a killed one shall not stay. */
const LEFT_AFTER_MS = 24 * 60 * 60_000

export interface StudioTestsOptions {
  settings: Pick<Settings, 'file' | 'folder'>
  env: Environment
  log: Log
  /** The file of the release that the draft is compared with. */
  fileOf: StudioLink['fileForOrder']
  /** What the tests are told of the models that the area has now, with their keys: one line. */
  modelsOf(area: string): Promise<string>
  /** The file of the program. */
  program?: string
}

const untilAborted = (signal: AbortSignal): Promise<void> => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })))

/** Null: the program does not know the file with its settings, so nobody can start it a second time with them. */
export function createStudioTests({ settings: { file, folder }, env, log, fileOf, modelsOf, program = join(import.meta.dir, 'main.ts') }: StudioTestsOptions): OrderRunner<'tests'> | null {
  if (file === null) return null
  /** One after the other: each run is a whole program, and a system for tests that all of them share has one state. */
  let last: Promise<unknown> = Promise.resolve()

  async function run({ order, archive, stopped, closing, leaving }: OrderInput<'tests'>): Promise<{ report: string }> {
    // half of the tests are of no use to the next program: it begins again
    const over = AbortSignal.any([stopped, closing, leaving])
    const isOver = (): never => {
      throw new OrderLeft('The tests were stopped, or this program ends.')
    }
    if (order.tests !== null) throw new OrderFailed('not_supported', 'This Runtime runs all tests of a draft, and not some of them alone.')
    const before = last
    const turn = Promise.withResolvers<void>()
    last = before.then(() => turn.promise)
    let own: string | null = null
    try {
      await Promise.race([before, untilAborted(over)])
      if (over.aborted) isOver()
      await deleteLeftovers()
      const compared = order.before && (await releaseOf(order.before, over))
      const folder = (own = await mkdtemp(join(tmpdir(), FOLDER)).catch(noFolder))
      const put = async (name: string, content: Uint8Array | string): Promise<string> => {
        await writeFile(join(folder, name), content, { mode: 0o600 })
        return join(folder, name)
      }
      const args = ['--package', await put('package', archive), '--release', '--runs', String(order.times), '--by', 'nexgile-studio']
      if (order.locked?.length) args.push('--locked', await put('locked.json', JSON.stringify(order.locked)))
      if (compared) args.push('--before', await put('before', compared))
      return await child(order, args, over, leaving)
    } finally {
      turn.resolve()
      if (own) await rm(own, { recursive: true, force: true })
    }
  }

  const releaseOf = (release: NonNullable<OrderInput<'tests'>['order']['before']>, signal: AbortSignal): Promise<Uint8Array> =>
    fileOf(release, signal).catch((error: unknown) => {
      if (error instanceof StudioRefused && error.code === 'not_found') throw new OrderFailed('could_not_run', `Studio has no file of release ${release.version} any more, which the tests compare with. Start them again.`)
      throw error
    })

  async function child({ id, area }: OrderInput<'tests'>['order'], args: readonly string[], over: AbortSignal, leaving: AbortSignal): Promise<{ report: string }> {
    const models = await modelsOf(area)
    const child = Bun.spawn([process.execPath, ...process.execArgv, program, 'test', '--settings', file!, '--area', area, '--models-on-input', ...args], { cwd: folder, env: { ...process.env, ...env }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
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
    else void child.stdin.write(`${models}\n`)
    try {
      let runs = 0
      let said: Extract<TestLine, { end: unknown } | { problem: string }> | null = null
      await Promise.all([
        eachLine(child.stdout, (text) => {
          const line = JSON.parse(text) as TestLine
          if ('result' in line) runs++
          else if ('end' in line || 'problem' in line) said = line
        }),
        eachLine(child.stderr, (text) => passOn(log, id, text)),
      ])
      const code = await child.exited
      if (over.aborted) throw new OrderLeft('The tests were stopped, or this program ends.')
      const answer = said as Extract<TestLine, { end: unknown } | { problem: string }> | null
      log.info('studio_tests_ended', { order: id, area, code, runs })
      if (answer && 'problem' in answer) throw new OrderFailed('could_not_run', answer.problem)
      if (answer?.end.report) return { report: new TextDecoder().decode(writeReport(answer.end.report)) }
      throw new OrderFailed('could_not_run', code === 2 ? 'The settings of this Runtime cannot be read any more. Its administrator sees with the command "check" what is wrong.' : `The tests ended without a report, after ${runs} runs. The log of the Runtime has more.`)
    } finally {
      over.removeEventListener('abort', end)
      leaving.removeEventListener('abort', endNow)
      clearTimeout(kill)
      if (child.exitCode === null) child.kill('SIGKILL')
    }
  }
  return run
}

/** In a container whose file system is only read, somebody has to give the program a folder for this (docs/agents/runtime.md, "The image"). */
const noFolder = ({ code }: NodeJS.ErrnoException): never => {
  throw new OrderFailed('could_not_run', `This Runtime cannot write into its temporary folder ${tmpdir()} (${code}), which the tests of a draft need. Its administrator gives it one, in a container with "--tmpfs /tmp".`)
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
