/**
 * `improve`: a change that would repair a group of mistakes is written and tried (QUA-5), in this program, beside a Runtime with real work, which
 * starts it in one of its areas for tests, as it does with the tests of a draft. The cases are in a file, with made-up data in place of everything that
 * was somebody's. Each line of the standard output is one JSON object for the Runtime. docs/agents/improve.md is the guide.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { strictFinder } from '@nexgile/agent-runtime/case-tests'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { type CasesToTry, NoTry, tryChange } from '@nexgile/agent-runtime/improve'
import { problemsOf } from '@nexgile/agent-runtime/releases'
import { RoundMoney } from '@nexgile/agent-runtime/simulate'
import { type PackageFiles, readPackage } from '@nexgile/agent-spec/files'
import type { ImproveOrder, ImproveReport, ImproveState } from '@nexgile/agent-spec/improve'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { jsonLog } from './log.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { ProgramBench } from './package-tests/bench.ts'
import { TestWorkers } from './package-tests/workers.ts'
import type { Settings } from './settings.ts'
import { type BesideRuntime, inTestArea, settingsForTests } from './test-command.ts'

export const IMPROVE_USAGE = `Usage: improve --package <archive> --work <file> --settings <file> --area <id> [--pages-on-input] [--minutes <number> for one case]
A Runtime with real work starts it, when somebody in Studio asks for a change of an agent.
  --package <archive>  The package, as "nexgile-agents build" packs it
  --work <file>        The order of Studio and the cases, as JSON
  --area <id>          The business systems for tests and the models of this area. It ends when its standard input does
  --pages-on-input    What administrators have saved for the area on pages is the first line of the standard input, with the keys`

const text = { type: 'string' } as const
const OPTIONS = { package: text, work: text, settings: text, area: text, minutes: text, 'pages-on-input': { type: 'boolean' } } as const
const MOST_MINUTES = 24 * 60
/** So often it says how far it is, when there is something new: with a thousand tests, all of it is a large text. */
const TELL_MS = 1_000

export interface ImproveCommand {
  package: string
  work: string
  settings?: string
  area: string
  pagesOnInput?: boolean
  longestMs?: number
}

/** What stands in the file `--work`. */
export interface ImproveWork extends CasesToTry {
  order: ImproveOrder
}

/** One line of what this command prints. */
export type ImproveLine = { state: ImproveState } | { end: ImproveReport } | { problem: string }

/** Null: this is no such command. */
export function readImproveCommand(args: string[]): ImproveCommand | null {
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values']
  try {
    values = parseArgs({ args, options: OPTIONS, allowPositionals: false }).values
  } catch {
    return null
  }
  const { package: archive, work, settings, area, minutes, 'pages-on-input': pagesOnInput } = values
  if (!archive || !work || !area || Object.values(values).includes('')) return null
  if (minutes !== undefined && (!/^[1-9]\d{0,3}$/.test(minutes) || Number(minutes) > MOST_MINUTES)) return null
  return { package: archive, work, area, ...(settings !== undefined && { settings }), ...(pagesOnInput && { pagesOnInput }), ...(minutes !== undefined && { longestMs: Number(minutes) * 60_000 }) }
}

/** The answer is the exit code: 0 when all of it was tried. */
export async function improveCommand(command: ImproveCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal, now: Promise<string> | null = null): Promise<number> {
  return await inTestArea(command.area, settings, output, now, (own, beside) => runCommand(command, own, output, env, signal, beside))
}

/** The package, when it can be installed: no change that breaks it is ever tried. */
function checked(files: PackageFiles): AgentPackage | null {
  const read = readPackage(files)
  return read.ok && problemsOf(read.package).length === 0 ? read.package.model : null
}

async function runCommand(command: ImproveCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal, { refuse = (problem) => (output.err(problem), 2), modelKeys, lent }: BesideRuntime): Promise<number> {
  const log = jsonLog((line) => output.err(line.trimEnd()))
  const unpacked = unpackPackage(await readFile(resolve(settings.folder, command.package)))
  if (!unpacked.ok) return refuse(unpacked.problems[0]!.message)
  const { files } = unpacked
  const pkg = checked(files)
  if (!pkg) return refuse('This version of the package has mistakes, so nothing can be tried with it. Repair them first.')
  const { order, ...work } = JSON.parse(await readFile(resolve(settings.folder, command.work), 'utf8')) as ImproveWork

  const say = (line: ImproveLine) => output.out(JSON.stringify(line))
  const money = new RoundMoney(order.usd, order.state?.spentUsd)
  const workers = TestWorkers.open({ settings, log, signal })
  const bench = new ProgramBench(settingsForTests(settings, pkg).first, { log, env, signal, workers, around: (client) => money.around(client), ...(modelKeys && { modelKeys }), ...(lent && { lent }) })
  let state: ImproveState | null = null
  const tell = () => {
    if (state) say({ state })
    state = null
  }
  const teller = setInterval(tell, TELL_MS)
  try {
    const end = await tryChange({
      ...work, bench, judge: bench.judge, pkg, files, check: checked, order, money, signal,
      models: bench.asked, modelOf: (role) => bench.modelOf(role),
      find: strictFinder(settings.areas[0]!.content, processMeaningFinder({ log })),
      onState: (now) => void (state = now),
      ...(command.longestMs !== undefined && { longestMs: command.longestMs }),
    })
    say({ end })
    return end.end === 'all' ? 0 : 1
  } catch (error) {
    // what fails after it was told to stop fails because of that
    if (signal.aborted) return 130
    if (error instanceof NoTry) return refuse(error.message)
    throw error
  } finally {
    clearInterval(teller)
    // whoever goes on after a stop has what is there
    if (signal.aborted) tell()
    await bench.close()
    await workers?.close()
  }
}
