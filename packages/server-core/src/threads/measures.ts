/**
 * SCN-5: the numbers of a repair, before it and after it, of a thread that was started with `tellMeasured`. The tool `measure` says which number is to be kept, and
 * here it is read from what the thread's chat saw a program say: the output of a command, the answer of the accessibility check, or a coverage file. So a number is
 * never the agent's own word. What does not hold together is refused with what to do about it: a command that says its number itself, a run that is older than the
 * last change, another command than before the repair.
 *
 * What the chat did is kept in memory only: after a restart of the program the agent is told to run it again.
 */
import { closeSync, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { MeasureSchema } from '@nexgile/session-tools-core/measure'
import { classifyModeTool } from '@nexgile/shared/modes'
import { COVERAGE_LIMITS, coverageOf, percentOf } from '@nexgile/shared/security-scan/coverage'
import {
  barriersIn, isOnlyWords, MEASURE_LIMITS, MEASURED_LINE, measuredIn, type Measurement, MeasureProblem, measureWords, type MeasureUnit,
} from '@nexgile/shared/security-scan/measure'
import { isTestCommand, readTestOutput } from '@nexgile/shared/threads/test-output'
import type { SessionActivityEvent } from '../handlers/session-manager-interface'
import { bareName, outputOf, tailOf } from './run-steps'

/** What a command runs that builds or checks a program and is no test. */
const BUILDS = /\b(?:build|compile|typecheck|type-check|check|lint|tsc|vet)\b|\b(?:mvnw?|gradlew?|make|msbuild|xcodebuild|cargo|go|dotnet)\b/
const CALLS_MAX = 200

interface Ran {
  command: string
  passed: boolean
  /** How many changes of files came before it. */
  edits: number
}
/** Threads that are remembered: of an older one the agent runs it again. */
const THREADS_MAX = 200
interface Heard {
  calls: Map<string, { name: string; input: Record<string, unknown> }>
  shells: Map<string, string>
  edits: number
  /** The newest command that printed a number, the newest run of tests or a build, and the newest check of a page. */
  counted: (Ran & NonNullable<ReturnType<typeof measuredIn>>) | null
  checked: (Ran & { tests: ReturnType<typeof readTestOutput> }) | null
  page: { page: string; barriers: number; edits: number } | null
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const no = (message: string): never => {
  throw new MeasureProblem(message)
}
const sameCommand = (a: string | null, b: string | null): boolean => (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim()
/** A page by its path: the port of a program that was started again is another one. */
const pathOf = (page: string | null): string => {
  try {
    const { pathname, search } = new URL(page ?? '')
    return `${pathname}${search}`
  } catch {
    return page ?? ''
  }
}

export class Measures {
  private readonly heardOf = new Map<string, Heard>()

  private of(threadId: string): Heard {
    let heard = this.heardOf.get(threadId)
    if (!heard) {
      this.heardOf.set(threadId, (heard = { calls: new Map(), shells: new Map(), edits: 0, counted: null, checked: null, page: null }))
      if (this.heardOf.size > THREADS_MAX) this.heardOf.delete(this.heardOf.keys().next().value!)
    }
    return heard
  }

  /** An event of the thread's chat, also of one of its helpers. */
  heard(threadId: string, event: SessionActivityEvent): void {
    const { toolUseId } = event
    const heard = this.of(threadId)
    if (event.type === 'tool_start' && toolUseId && event.toolName) {
      if (!heard.calls.has(toolUseId) && classifyModeTool(event.toolName) === 'edit') heard.edits++
      heard.calls.set(toolUseId, { name: event.toolName, input: { ...heard.calls.get(toolUseId)?.input, ...event.input } })
      if (heard.calls.size > CALLS_MAX) heard.calls.delete(heard.calls.keys().next().value!)
      return
    }
    if (event.type === 'shell_backgrounded' && event.shellId) {
      const command = event.command ?? textOf(toolUseId ? heard.calls.get(toolUseId)?.input.command : undefined)
      if (command) heard.shells.set(event.shellId, command)
      return
    }
    if (event.type === 'task_completed' && event.taskId) {
      const command = heard.shells.get(event.taskId)
      const output = command && event.outputFile ? tailOf(event.outputFile) : null
      if (command && output !== null) this.ran(heard, command, output, event.status !== 'failed')
      return
    }
    if (event.type !== 'tool_result') return
    const call = toolUseId ? heard.calls.get(toolUseId) : undefined
    if (toolUseId) heard.calls.delete(toolUseId)
    const name = event.toolName ?? call?.name
    if (!name) return
    const input = { ...call?.input, ...event.input }
    const said = textOf(event.result)
    if (bareName(name) === 'browser_tool') {
      const found = event.isError ? null : barriersIn(said)
      if (found) heard.page = { ...found, edits: heard.edits }
    } else if (classifyModeTool(name) === 'command' && textOf(input.command)) this.ran(heard, textOf(input.command), outputOf(said), event.isError !== true)
  }

  private ran(heard: Heard, command: string, output: string, passed: boolean): void {
    const ran: Ran = { command, passed, edits: heard.edits }
    const number = measuredIn(output)
    if (number) heard.counted = { ...ran, ...number }
    const isTest = isTestCommand(command)
    if (isTest || BUILDS.test(command)) heard.checked = { ...ran, tests: isTest ? readTestOutput(output, command) : undefined }
  }

  /** What the tool was asked to keep, with the number that was seen. Throws a `MeasureProblem` whose message says what to do. */
  take(threadId: string, raw: unknown, kept: readonly Measurement[], place: { folder: string | undefined; now: Date }): Measurement {
    const { success, data, error } = MeasureSchema.safeParse(raw)
    if (!success) return no(`${error.issues[0]?.path.join('.') || 'the call'}: ${error.issues[0]?.message ?? 'cannot be read'}`)
    const { finding, moment, way } = data
    if (finding > MEASURE_LIMITS.findings) no(`there is no finding ${finding}`)
    const base = { finding, moment, way, of: measureWords(data.of, MEASURE_LIMITS.of), at: place.now.toISOString() }
    const missing = measureWords(data.missing, MEASURE_LIMITS.missing)
    if (missing) return { ...base, value: null, unit: null, by: null, passed: null, missing }
    const heard = this.of(threadId)
    const before = moment === 'after' ? kept.find((one) => one.finding === finding && one.moment === 'before' && one.way === way && one.missing === null) : undefined
    const count = (value: number | null, unit: MeasureUnit | null, by: string | null, passed: boolean | null, of?: string): Measurement => ({ ...base, value, unit, by: measureWords(by, MEASURE_LIMITS.by), passed, missing: null, ...(of ? { of: measureWords(of, MEASURE_LIMITS.of) } : {}) })
    const isOld = (edits: number) => edits < heard.edits

    if (way === 'command') {
      const ran = heard.counted ?? no(`no command of this chat printed a line "${MEASURED_LINE}". Let the test or the script print it, such as "MEASURED 214 questions", run it, and call measure again`)
      if (isOnlyWords(ran.command)) no('the command itself holds the number that it printed. A test or a script in a file has to count it: put the counting there, and run the file')
      if (isOld(ran.edits)) no('files changed after that run. Run the same command again, and call measure then')
      const { value, unit } = ran
      if (!unit) no('the printed line names no unit that people know. Print "MEASURED <number> <unit>" with one of: questions, requests, rounds, rows, kilobytes, milliseconds, lines')
      if (before && !sameCommand(before.by, measureWords(ran.command, MEASURE_LIMITS.by))) no(`the number before the repair came from another command: ${before.by}. Run that one again, unchanged, so that the two can be compared`)
      if (before && before.unit !== unit) no(`the number before the repair counted ${before.unit}, and this one counts ${unit}`)
      return count(value, unit, ran.command, ran.passed)
    }
    if (way === 'page') {
      const seen = heard.page ?? no('no page was checked in this chat. Open it with browser_tool, run check-accessibility on it, and call measure again')
      if (isOld(seen.edits)) no('files changed after that check. Load the page again, run check-accessibility on it once more, and call measure then')
      if (before && pathOf(before.by) !== pathOf(seen.page)) no(`before the repair another page was checked: ${before.by}. Check that one`)
      return count(seen.barriers, 'barriers', seen.page, null)
    }
    if (way === 'checks') {
      const ran = heard.checked ?? no('no run of the tests or the build was seen in this chat. Run them, and call measure again')
      if (isOld(ran.edits)) no('files changed after that run. Run it again, and call measure then')
      const { tests } = ran
      return count(null, null, ran.command, ran.passed && !tests?.failed, base.of ?? (tests ? `${tests.passed} of ${tests.total - tests.skipped} tests passed` : undefined))
    }
    const [file, code] = [data.file?.trim(), data.code?.trim().replace(/^\.\//, '')]
    if (!file || !code) return no('name the coverage file with "file", and the file whose coverage counts with "code"')
    if (before && before.of !== measureWords(code, MEASURE_LIMITS.of)) no(`before the repair the coverage of another file was kept: ${before.of}`)
    return count(this.covered(file, code, place.folder), 'percent', file, null, code)
  }

  /** How much of a file tests run through, in percent, from a coverage file in the thread's folder. */
  private covered(file: string, code: string, folder: string | undefined): number {
    if (!folder) return no('this thread has no folder with files')
    let text: string
    try {
      const root = realpathSync(folder)
      const path = realpathSync(isAbsolute(file) ? file : resolve(root, file))
      const from = relative(root, path)
      if (from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from)) return no('the coverage file lies outside your folder. Let the tool write it into the folder, and do not commit it')
      const fd = openSync(path, 'r')
      try {
        if (!fstatSync(fd).isFile() || fstatSync(fd).size > COVERAGE_LIMITS.fileBytes) return no('the coverage file is no file that can be read, or too large')
        text = readFileSync(fd, 'utf-8')
      } finally {
        closeSync(fd)
      }
    } catch (error) {
      if (error instanceof MeasureProblem) throw error
      return no(`there is no file ${file}. Run the tests with coverage first, in a form that is read here: lcov, Cobertura, JaCoCo, Clover, coverage-final.json or Go's`)
    }
    const mine = coverageOf([text], [code])?.files.get(code) ?? no(`${file} says nothing about ${code}. Look which paths stand in it, or whether the tests load that file at all`)
    return mine.lines === 0 ? 0 : percentOf(mine.covered, mine.lines)
  }

  /** The words that the tool answers with. */
  static said(kept: Measurement): string {
    if (kept.missing) return `Kept: finding ${kept.finding} could not be measured ${kept.moment} the repair. Say the same in your report and in the pull request.`
    const number = kept.value === null ? (kept.passed ? 'green' : 'red') : `${kept.value} ${kept.unit}`
    return `Kept: ${number} ${kept.moment} the repair of finding ${kept.finding}${kept.passed === false && kept.value !== null ? ', though the command failed' : ''}. ${kept.moment === 'before' ? 'Repair it now, then measure again in the same way with moment "after".' : 'The person sees both numbers. Name them in the pull request too.'}`
  }
}
