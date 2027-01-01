/**
 * `simulate`: simulated users talk with an agent of a package (QUA-4), in this program, with settings and a database that are for nothing else, as
 * the tests of a package do. Each line of the standard output is one JSON object for a program, and a conversation is told as soon as it is over.
 * docs/agents/simulated-users.md is the guide.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { NoRound, RoundMoney, runRound } from '@nexgile/agent-runtime/simulate'
import { parseJson } from '@nexgile/agent-spec/json-text'
import { type RoundOrder, RoundOrderSchema, type RoundReport, type TalkReport } from '@nexgile/agent-spec/simulate'
import { jsonLog } from './log.ts'
import type { Output } from './main.ts'
import { assertNoStoredKeys } from './models-for-tests.ts'
import type { Environment } from './models-part.ts'
import { areaIn, ProgramBench } from './package-tests/bench.ts'
import { TestWorkers } from './package-tests/workers.ts'
import type { Settings } from './settings.ts'
import { type BesideRuntime, inTestArea, openArchive, settingsForTests } from './test-command.ts'

export const SIMULATE_USAGE = `Usage: simulate --package <archive> --round <file> [--minutes <number> for one conversation]
With --settings <file>, which has "development" and a database of its own.
Or, beside a Runtime with real work: its --settings, and --area <id>, one for tests. The round gets a new database at "studio.testDatabase".
  --package <archive>  The package, as "nexgile-agents build" packs it. The path begins in the folder of the settings
  --round <file>       What the round is, as JSON: users, wishes, turns, usd, atOnce and seed
  --area <id>          The business systems for tests and the models of this area. It ends when its standard input does
  --pages-on-input    With --area: what administrators have saved for it on pages is the first line of the standard input, with the keys`

const text = { type: 'string' } as const
const OPTIONS = { package: text, round: text, settings: text, area: text, minutes: text, 'pages-on-input': { type: 'boolean' } } as const
const MOST_MINUTES = 24 * 60
/** How often it says what was spent while conversations are under way. */
const SPENT_MS = 2_000

export interface SimulateCommand {
  package: string
  round: string
  settings?: string
  area?: string
  pagesOnInput?: boolean
  longestMs?: number
}

/** One line of what this command prints. */
export type SimulateLine =
  /** Before the first message: about what it is going to cost. */
  | { expected: { usd: string } }
  /** A conversation is over. `spentUsd`: of the whole round, those that are under way too. */
  | { talk: TalkReport; spentUsd: string }
  | { spentUsd: string }
  /** The last one. */
  | { end: RoundReport }
  /** Why there is no round, for the person who started it. */
  | { problem: string }

/** Null: this is no such command. */
export function readSimulateCommand(args: string[]): SimulateCommand | null {
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values']
  try {
    values = parseArgs({ args, options: OPTIONS, allowPositionals: false }).values
  } catch {
    return null
  }
  const { package: archive, round, settings, area, minutes, 'pages-on-input': pagesOnInput } = values
  if (!archive || !round || Object.values(values).includes('')) return null
  if (pagesOnInput && area === undefined) return null
  if (minutes !== undefined && (!/^[1-9]\d{0,3}$/.test(minutes) || Number(minutes) > MOST_MINUTES)) return null
  return {
    package: archive, round,
    ...(settings !== undefined && { settings }),
    ...(area !== undefined && { area }),
    ...(pagesOnInput && { pagesOnInput }),
    ...(minutes !== undefined && { longestMs: Number(minutes) * 60_000 }),
  }
}

/** The answer is the exit code: 0 when every conversation is good. */
export async function simulateCommand(command: SimulateCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal, now: Promise<string> | null = null): Promise<number> {
  return await inTestArea(command.area, settings, output, now, (own, beside) => runCommand(command, own, output, env, signal, beside))
}

async function readRound(path: string): Promise<RoundOrder | { problem: string }> {
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => error)
  if (text instanceof Error) return { problem: `cannot be read (${text.code})` }
  let given: unknown
  try {
    given = parseJson(text)
  } catch {
    return { problem: 'is no JSON' }
  }
  const read = RoundOrderSchema.safeParse(given)
  return read.success ? read.data : { problem: `${read.error.issues[0]!.path.join('.') || 'the round'}: ${read.error.issues[0]!.message}` }
}

async function runCommand(command: SimulateCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal, { refuse = (problem) => (output.err(problem), 2), modelKeys, lent }: BesideRuntime): Promise<number> {
  const log = jsonLog((line) => output.err(line.trimEnd()))
  const { id: area } = areaIn(settings)
  if (!modelKeys) assertNoStoredKeys(settings, area)
  const opened = await openArchive(resolve(settings.folder, command.package))
  if ('problem' in opened) return refuse(command.area === undefined ? `${command.package}: ${opened.problem}` : opened.problem)
  const order = await readRound(resolve(settings.folder, command.round))
  if ('problem' in order) return refuse(command.area === undefined ? `${command.round}: ${order.problem}` : order.problem)

  const { package: pkg } = opened
  const say = (line: SimulateLine) => output.out(JSON.stringify(line))
  const money = new RoundMoney(order.usd, order.spentUsd)
  const workers = TestWorkers.open({ settings, log, signal })
  // a room for each conversation: with fewer, the program would begin anew in the middle
  const rooms = order.users.length * order.wishes.length
  const bench = new ProgramBench(settingsForTests(settings, pkg).first, { log, env, signal, workers, rooms, around: (client) => money.around(client), ...(modelKeys && { modelKeys }), ...(lent && { lent }) })
  let told = money.spentUsd
  const tell = setInterval(() => {
    if (told !== money.spentUsd) say({ spentUsd: (told = money.spentUsd) })
  }, SPENT_MS)
  let isGood = true
  try {
    const end = await runRound({
      bench, pkg, order, money, signal,
      models: bench.asked, modelOf: (role) => bench.modelOf(role), pricesOf: bench.judgingPrices,
      ...(command.longestMs !== undefined && { longestMs: command.longestMs }),
      onExpected: (usd) => say({ expected: { usd } }),
      onTalk: (talk) => {
        isGood &&= talk.result === 'good'
        say({ talk, spentUsd: (told = money.spentUsd) })
      },
    })
    say({ end })
    return isGood && end.end === 'all' ? 0 : 1
  } catch (error) {
    // what fails after it was told to stop fails because of that
    if (signal.aborted) return 130
    if (error instanceof NoRound) return refuse(error.message)
    throw error
  } finally {
    clearInterval(tell)
    await bench.close()
    await workers?.close()
  }
}
