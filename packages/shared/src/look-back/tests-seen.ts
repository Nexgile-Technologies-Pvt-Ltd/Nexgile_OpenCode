/**
 * What the app saw of the tests in a chat, held against "finished" (#2305). A person who was away reads a thread's last words and not its steps: with a real
 * model those words named no test that had not run, but a small change was called finished without a run of the tests and without a word about that.
 *
 * It goes by the chat alone: which commands ran tests, what they counted, and which files were written after them. Where the app cannot know (a sub-task has
 * a chat of its own), it says nothing. Pure and browser-safe.
 */
import { classifyModeTool } from '../modes/tool-groups.ts'
import { isTestCommand, isTestPath, readTestOutput } from '../threads/test-output.ts'
import { commandWork } from './command.ts'
import type { RecordMessage } from './types.ts'

/** `failed`: the last run had a failure. `outdated`: files were changed after it. `no_result`: tests were started and nothing was counted. `not_run`: none ran. */
export type TestsSeenState = 'failed' | 'outdated' | 'no_result' | 'not_run'
export interface TestsSeen {
  state: TestsSeenState
  /** How many failed in the last run, and of how many; 0 of 0 when the run ended with an error and counted no failure. */
  failed: number
  total: number
}

/** Code: what a test can depend on. A style sheet, a page of text or a picture is not asked for a run of the tests. */
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|go|rs|java|kts?|scala|groovy|clj[cs]?|cs|fs|vb|php|rb|exs?|erl|swift|dart|mm?|cc?|cpp|cxx|hh?|hpp|zig|lua|pl|pm|r|jl|hs|sql|sh|ps1)$/i
export const isCodePath = (path: string): boolean => CODE.test(path)

const BACKGROUND = /(?:^|__)(?:bashoutput|taskoutput)$/i
const SUBTASKS = /(?:^|__)(?:task|agent|new_task|new_parallel_tasks|message_task)$/i

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const nameOf = (path: string): string => path.replaceAll('\\', '/').split('/').pop() ?? path
/** The file that a tool call wrote; '' when it wrote none, or does not name it. */
function writtenBy({ toolName = '', toolInput: input, isError }: RecordMessage): string {
  if (isError || classifyModeTool(toolName) !== 'edit') return ''
  return textOf(input?.file_path) || textOf(input?.notebook_path) || textOf(input?.path)
}

/** The files below `folder` that the chat wrote with its tools, by their paths in it: for a chat that works in a folder where others work too. */
export function writtenFiles(messages: readonly RecordMessage[], folder: string): string[] {
  const root = `${folder.replaceAll('\\', '/').replace(/\/+$/, '')}/`
  const paths = messages.filter(({ role }) => role === 'tool').map(writtenBy).filter(Boolean).map((path) => path.replaceAll('\\', '/'))
  const inside = paths.flatMap((path) => (path.startsWith(root) ? path.slice(root.length) : /^(?:\/|[a-z]:)/i.test(path) ? [] : path.replace(/^\.\//, '')))
  return [...new Set(inside)]
}

/** What the app saw of the tests when the files of `changed` are the work, by their paths in the repository. Null: nothing to say. */
export function testsSeen(messages: readonly RecordMessage[], changed: readonly string[]): TestsSeen | null {
  const code = changed.filter(isCodePath)
  if (code.length === 0) return null
  const names = new Set(code.map(nameOf))
  let last: { failed: number; total: number; isBroken: boolean; isOld: boolean } | null = null
  for (const message of messages) {
    if (message.role !== 'tool' || !message.toolName) continue
    if (SUBTASKS.test(message.toolName)) return null
    const command = textOf(message.toolInput?.command)
    const output = message.toolResult ?? ''
    if (command ? isTestCommand(command) : BACKGROUND.test(message.toolName)) {
      const count = readTestOutput(output, command)
      // What a command in the background wrote so far may be no result yet: the one that was started says that nothing was counted
      if (command || count) last = { failed: count?.failed ?? 0, total: count?.total ?? 0, isBroken: !!message.isError, isOld: false }
      continue
    }
    if (!last || message.isError) continue
    const path = writtenBy(message)
    if (path ? names.has(nameOf(path)) : command && commandWork(command).isEdit && [...names].some((name) => command.includes(name))) last.isOld = true
  }
  if (!last) return { state: 'not_run', failed: 0, total: 0 }
  const { failed, total } = last
  // Changed since: whether it still fails nobody knows
  if (last.isOld) return { state: 'outdated', failed: 0, total: 0 }
  if (failed > 0 || (last.isBroken && total > 0)) return { state: 'failed', failed, total }
  // A runner that is not known here and ended well counts as a run
  return last.isBroken ? { state: 'no_result', failed: 0, total: 0 } : null
}

const PACKAGE = /(?:^|\/)(?:package\.json|deno\.jsonc?|pyproject\.toml|setup\.py|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|[^/]+\.(?:cs|fs|vb)proj|composer\.json|Gemfile|mix\.exs|pubspec\.yaml|Package\.swift)$/

/** Whether there are tests where something was changed: in its package, or in the whole repository when that names no packages. */
export function hasTestsFor(files: readonly string[], changed: readonly string[]): boolean {
  const packages = new Set(files.filter((file) => PACKAGE.test(file)).map((file) => file.slice(0, file.lastIndexOf('/') + 1)))
  const packageOf = (file: string): string => {
    for (let at = file.lastIndexOf('/'); at >= 0; at = file.lastIndexOf('/', at - 1)) if (packages.has(file.slice(0, at + 1))) return file.slice(0, at + 1)
    return ''
  }
  const touched = new Set(changed.filter(isCodePath).map(packageOf))
  return files.some((file) => isCodePath(file) && isTestPath(file) && touched.has(packageOf(file)))
}

// ─── The app's words ────────────────────────────────────────────────────────

export const TESTS_CHECK_NOTES = {
  broken: 'The last run of the tests that the app saw ended with an error.',
  outdated: 'Files were changed after the last run of the tests that the app saw.',
  no_result: 'The tests were started, but the app saw no result of them.',
  not_run: 'There are tests for what was changed, but the app saw no run of them.',
} as const
/** "In the last run …, 2 of 14 failed.", and the two numbers of it. */
const FAILED_NOTE = /^In the last run of the tests that the app saw, (\d+) of (\d+) failed\.$/

/** For the record of a report: in English, as a page reads it again (`failedIn`) and says it in the language of its reader. */
export function testsCheckNote({ state, failed, total }: TestsSeen): string {
  if (state !== 'failed') return TESTS_CHECK_NOTES[state]
  return failed > 0 ? `In the last run of the tests that the app saw, ${failed} of ${total} failed.` : TESTS_CHECK_NOTES.broken
}
export function failedIn(note: string): { failed: number; total: number } | null {
  const [, failed, total] = FAILED_NOTE.exec(note) ?? []
  return failed && total ? { failed: Number(failed), total: Number(total) } : null
}

/** What an agent hears once when it reports "finished". Model-facing. */
export function testsDoubt(seen: TestsSeen): string {
  const then = 'The person who reads your report was not here and decides by its summary.'
  const again = 'Then call report_to_project once more.'
  const cannot = 'When they cannot run here, or what fails has nothing to do with your change, say that in one sentence of the summary, with the reason.'
  const note = testsCheckNote(seen)
  return seen.state === 'failed'
    ? ` But: ${note} ${then} Repair what your change broke and run them again. ${cannot} ${again}`
    : ` But: ${note} ${then} Run the tests of what you changed now, and repair what fails. ${cannot} ${again}`
}
