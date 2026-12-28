/**
 * CWK-2: follows the thread of a cloud run through its steps (`@nexgile/shared/threads/run-steps`): plan, build, a second agent checks
 * (CWK-3), tests, try, pull request.
 *
 * What a step is comes from what this process sees of the thread's chat and checkout, never from the agent's word alone:
 *
 * - the agents that read before anything is changed are the thread's own sub-tasks in the Explore mode, which only reads (`subtasks`);
 * - the first change in the checkout ends the plan and begins the build, also when a command or a sub-task made it;
 * - a run of the tests is read from its output (`readTestOutput`), and what the checkout held then is kept as a Git tree, so a later
 *   change of anything but documents makes it outdated;
 * - the check is asked for here (`checkNow`) and never by the builder: when it says that the build or the tests are over, and at the
 *   thread's report when its change was not checked as it is. While it reads, `report_step` waits; what it finds that stops is the answer;
 * - the try is what another agent found in the running application (CWK-4, `try-out.ts`), and the checkout as it was then;
 * - the pull request is the thread's own (`ThreadRunner.refreshPr`), and the step is done once the Git host has the last commit.
 *
 * The agent says that a step is over with `report_step` (`report`), with a sentence for people. A step that it calls done and that is not
 * is refused with what is missing. When the thread reports, its steps are looked at once more (`settle`), so a run whose agent never
 * called the tool has true steps too.
 *
 * Everything that looks at the checkout runs one after another for a thread; events are only noted in the meantime. A check takes minutes
 * and is not one of them: it goes on beside, and what the checkout held when it began is what it checked.
 */
import { execFile } from 'node:child_process'
import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { classifyModeTool, EXPLORE_MODE_SLUG } from '@nexgile/shared/modes'
import { parseMcpToolName } from '@nexgile/shared/agent/tool-categories'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import {
  beginRunRound, beginRunStep, checkNumbers, countTestRun, endRunStep, judgeRunCheck, judgeRunStep, restRunSteps, resumeRunSteps, runStepAtWork, runStepOf, spendOnRunStep, useModelOnRunStep, useModelsOnRunStep, testNumbers, tryNumbers, waitAgain,
  REPORTED_RUN_STEPS, RUN_PLAN_READERS, RUN_STEP_LIMITS,
  type ReportedRunStep, type RunStep, type RunStepFacts, type RunStepNumbers, type RunTests, type ThreadRunSteps,
} from '@nexgile/shared/threads/run-steps'
import { countTry, judgeTryOut, START_FILE, trySummary, TRY_OUT_LIMITS, type TryOut } from '@nexgile/shared/threads/try-out'
import { countNewTests, isDocumentPath, isTestCommand, readTestOutput } from '@nexgile/shared/threads/test-output'
import {
  afterRunCheck, checksLeft, checkSentBackMessage, checkSummary, findingLine, goesBack, isBuildersNote, stops, withClaims, RUN_CHECK_ROUNDS,
  type FindingAnswer, type RunCheck, type RunCheckResult, type RunClaim,
} from '@nexgile/shared/threads/run-check'
import { runLeft } from '@nexgile/shared/threads/run-left'
import { usedSince, type GivenRunModel, type RunModelUse } from '@nexgile/shared/threads/run-models'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { cutForPeople, cutText } from '@nexgile/shared/threads'
import type { SessionActivityEvent } from '../handlers/session-manager-interface'
import { RUN_FILES_FOLDER } from './run-files'
import { folderChanges } from './verify'

/** A sub-task that a thread's chat started. */
export interface SubtaskSeen {
  id: string
  /** The slug of its mode. */
  mode: string
  status: 'running' | 'completed' | 'stopped' | 'failed'
  /** The files it read, as it named them. */
  read: readonly string[]
}

export interface RunStepsHost {
  /** The thread as it is now, or undefined when it (or its project) is gone. */
  thread(threadId: string): ThreadRecord | undefined
  /** Changes the thread's steps in its record; `change` says whether it did. Who follows the thread is told. */
  change(threadId: string, change: (record: ThreadRunSteps) => boolean): void
  /** The sub-tasks of a chat, oldest first. */
  subtasks(sessionId: string): readonly SubtaskSeen[]
  /** The checkout the thread works in and the branch it started from. */
  checkout(thread: ThreadRecord): { folder: string; base: string } | undefined
  /** What a checkout holds now, as a Git tree. */
  stateTree(folder: string, key: string): Promise<string>
  /** CWK-3: a second agent reads the thread's change as it is now. Absent: there is none here. */
  check?(request: RunStepCheckRequest): Promise<{ result: RunCheckResult; noCriteria: boolean }>
  /** CWK-7: a sentence on the pull request, by the model that the run names for it. Absent, or undefined: none. */
  summarize?(thread: ThreadRecord, onCost: RunStepCheckRequest['onCost']): Promise<string | undefined>
  now(): Date
  log?: { info(message: string): void; warn(message: string): void }
}

export interface RunStepCheckRequest {
  thread: ThreadRecord
  /** What the builder said of earlier findings: nothing else of it may reach the checker. */
  claims: readonly RunClaim[]
  /** The run was stopped: nobody waits for the check any more. */
  signal: AbortSignal
  /** Hears what each request cost (USD), which model answered it, and what the run said of that one (CWK-7). */
  onCost(usd: number, model?: string, given?: GivenRunModel): void
}

/** What `report_step` is given. */
export interface RunStepReport {
  step: string
  state: string
  summary: string
  plan?: string
  answers?: readonly FindingAnswer[]
}

/** What this process remembers of a thread that has steps. */
interface Followed {
  /** Calls whose result is still to come, by id. */
  calls: Map<string, { name: string; input: Record<string, unknown> }>
  /** Commands that went on in the background, by the ids their output is asked for with. */
  shells: Map<string, string>
  /** How many edits were begun: one during a look at the checkout means that the look came too late. */
  edits: number
  /** The looks at the checkout, one after another. */
  work: Promise<void>
  /** A look waits already. */
  looking: boolean
}

const NO_CHANGES = { files: 0, added: 0, removed: 0 }
/** Output of tests is read from its end: that is where runners count. */
const OUTPUT_TAIL_BYTES = 256 * 1024
/** A chat that starts more calls than this without an end of any keeps the newest. */
const CALLS_MAX = 200

const PUSH_COMMAND = /\bgit\b[^\n|;&]*\bpush\b/
const PUSH_REFUSED = /\[(?:remote )?rejected\]|error: failed to push some refs|fatal: (?:unable to access|Authentication failed|could not read (?:Username|Password|from remote repository)|repository .* not found)|remote: Permission to .+ denied|The requested URL returned error: 4\d\d/i

/** The delegation tools: their results are the answers of sub-tasks. */
const DELEGATED = new Set(['new_task', 'new_parallel_tasks', 'message_task'])
/** Tools that give the output of a command that runs in the background. */
const BACKGROUND_OUTPUT = new Set(['bashoutput', 'taskoutput'])

const bareName = (tool: string): string => (parseMcpToolName(tool)?.tool ?? tool).replace(/^session__/, '').toLowerCase()
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** `git` in `folder`: its output, or null when it failed. */
function git(folder: string, args: readonly string[]): Promise<string | null> {
  return new Promise(done => {
    execFile('git', ['-c', 'core.quotePath=false', ...args], { cwd: folder, maxBuffer: 16 * 1024 * 1024, timeout: 30_000 }, (error, stdout) => done(error ? null : stdout))
  })
}

/** What a branch changes against `base`, from Git's own count: with what is not committed yet, or as the pull request has it. */
export async function branchChanges(folder: string, base: string, committed = false): Promise<{ files: number; added: number; removed: number } | undefined> {
  const from = (await git(folder, ['merge-base', 'HEAD', base]))?.trim()
  if (!from) return undefined
  const listed = await git(folder, ['diff', '--numstat', from, ...(committed ? ['HEAD'] : []), '--'])
  if (listed === null) return undefined
  const all = { ...NO_CHANGES }
  for (const line of listed.split('\n')) {
    const [added, removed, path] = line.split('\t')
    if (!path) continue
    all.files++
    all.added += Number(added) || 0
    all.removed += Number(removed) || 0
  }
  if (!committed) {
    for (const path of ((await git(folder, ['ls-files', '--others', '--exclude-standard', '-z'])) ?? '').split('\0').filter(Boolean)) {
      all.files++
      all.added += linesOf(resolve(folder, path))
    }
  }
  return all
}

/** The files that differ between two states of a checkout, or null when Git cannot say it. */
export async function changedBetween(folder: string, before: string, now: string): Promise<string[] | null> {
  if (before === now) return []
  return (await git(folder, ['diff-tree', '-r', '--name-only', '-z', before, now]))?.split('\0').filter(Boolean) ?? null
}

/** Whether a changed file can change what the tests or a try found: no document can, nor the note on how the application starts. */
export const mattersToRun = (path: string): boolean => !isDocumentPath(path) && path !== START_FILE && !path.endsWith(`/${START_FILE}`)

/** The lines of a new file as Git counts them once it is added; none of one that is no text or very large. */
function linesOf(path: string): number {
  try {
    const fd = openSync(path, 'r')
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return 0
    } finally {
      closeSync(fd)
    }
    const text = readFileSync(path)
    if (text.length === 0 || text.includes(0)) return 0
    let lines = 0
    for (const byte of text) if (byte === 10) lines++
    return text[text.length - 1] === 10 ? lines : lines + 1
  } catch {
    return 0
  }
}

/** The end of a file a program wrote its output to, or null when it cannot be read. */
function tailOf(path: string): string | null {
  try {
    const fd = openSync(path, 'r')
    try {
      const { size } = fstatSync(fd)
      const length = Math.min(size, OUTPUT_TAIL_BYTES)
      const buffer = Buffer.alloc(length)
      readSync(fd, buffer, 0, length, size - length)
      return buffer.toString('utf-8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

/** What a command wrote: an engine that shows only the beginning of a long output names the file that has all of it. */
function outputOf(result: string): string {
  const file = /(?:Full output saved to|Full output): (\/\S+)/.exec(result.slice(0, 4000) + result.slice(-1000))?.[1]?.replace(/[)\]>.,]+$/, '')
  return (file && tailOf(file)) || result.slice(-OUTPUT_TAIL_BYTES)
}

/** A command as a short mark: the same command again is the same run of the tests, whatever spaces it has. */
export function commandMark(command: string): string {
  let hash = 5381
  for (const char of command.replace(/\s+/g, ' ').trim()) hash = ((hash * 33) ^ char.codePointAt(0)!) >>> 0
  return hash.toString(36)
}

/** What the files that the agents read are: the documents of the item, and files of the code. */
export function readNumbers(files: readonly string[], checkout: string | undefined): RunStepNumbers {
  const seen = new Set<string>()
  const numbers = { requirements: 0, designs: 0, meetings: 0, documents: 0, filesRead: 0 }
  let brief = false
  for (const file of files) {
    const path = checkout ? within(checkout, file) : null
    if (path === null || seen.has(path)) continue
    seen.add(path)
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (!path.startsWith('.nexgile/')) numbers.filesRead++
    else if (path === `${RUN_FILES_FOLDER}/item.md`) brief = true
    else if (path.startsWith(`${RUN_FILES_FOLDER}/meetings/`)) numbers.meetings++
    else if (/^(?:requirements|bugfix)\.md$/.test(name)) numbers.requirements++
    else if (name === 'design.md') numbers.designs++
    else numbers.documents++
  }
  // An item without a document of its own says what is required itself
  if (brief && numbers.requirements === 0) numbers.requirements = 1
  return Object.fromEntries(Object.entries(numbers).filter(([, n]) => n > 0))
}

/** `file` as a path in the checkout, with "/"; null outside it. */
function within(checkout: string, file: string): string | null {
  const real = (path: string) => {
    try {
      return realpathSync(path)
    } catch {
      return path
    }
  }
  const path = relative(real(checkout), real(isAbsolute(file) ? file : resolve(checkout, file)))
  return path && !path.startsWith('..') && !isAbsolute(path) ? path.split(sep).join('/') : null
}

/** What `report_step` answers when a step is not done yet, for the agent. */
export function missingForStep(step: ReportedRunStep, facts: RunStepFacts): string {
  switch (step) {
    case 'plan':
      return `Not recorded: a plan counts once ${RUN_PLAN_READERS} sub-tasks in mode "${EXPLORE_MODE_SLUG}" have read and answered, and the app saw ${facts.readers === 0 ? 'none' : `only ${facts.readers}`}. Send them with new_parallel_tasks, or, when that is not possible here, report the step again with state "not_possible" and why.`
    case 'build':
      return `Not recorded: ${facts.changes.files === 0 ? 'your branch changes no file yet' : 'nothing changed since this round began'}. Make the change first, or report the step with state "not_possible" and why.`
    case 'tests': {
      const { tests } = facts
      if (!tests) return 'Not recorded: the app saw no run of the tests in this chat. Run them here, in the foreground, or report the step with state "not_possible" and why (for example: the repository has no tests, or they cannot start, with the reason).'
      if (tests.total === undefined) return 'Not recorded: the app saw tests run but could not read how many passed. Run them again so that the command\'s output ends with the counts (no filter such as grep, head or tail on it), or report the step with state "not_possible" and why.'
      if ((tests.failed ?? 0) > 0) return `Not recorded: ${tests.failed} of ${tests.total} tests failed when they last ran. Fix the cause and run them again. When they fail without your change too and you cannot fix them, report the step with state "not_possible" and say so.`
      if (!tests.passed) return 'Not recorded: no test passed when they last ran. Run them again, or report the step with state "not_possible" and why.'
      return 'Not recorded: files changed after the tests last ran. Run them again.'
    }
  }
}

/** The steps of the threads of one project service (`ThreadRunner`). */
export class RunStepsKeeper {
  private readonly followed = new Map<string, Followed>()
  /** Threads whose clock this process has looked at: the time that the workspace was not there counts for no step. */
  private readonly met = new Set<string>()
  /** The checks that go on, by thread. */
  private readonly checking = new Map<string, AbortController>()

  constructor(private readonly host: RunStepsHost) {}

  /** Tests, and a thread that ends: waits until nothing looks at a checkout. */
  async settled(threadId?: string): Promise<void> {
    for (const [id, thread] of this.followed) if (threadId === undefined || id === threadId) await thread.work
  }

  /** A thread that is gone. */
  forget(threadId: string): void {
    this.stopCheck(threadId)
    this.followed.delete(threadId)
    this.met.delete(threadId)
  }

  private of(threadId: string): Followed {
    let thread = this.followed.get(threadId)
    if (!thread) this.followed.set(threadId, thread = { calls: new Map(), shells: new Map(), edits: 0, work: Promise.resolve(), looking: false })
    return thread
  }

  /** `look` after the looks before it; a failure is noted and stops nothing. */
  private queue<T>(threadId: string, look: () => Promise<T>): Promise<T | undefined> {
    const thread = this.of(threadId)
    const run = thread.work.then(look).catch((error: unknown) => {
      this.host.log?.warn(`[threads] the steps of ${threadId} were not looked at: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    })
    thread.work = run.then(() => undefined)
    return run
  }

  // ─── What the thread's chat does ──────────────────────────────────────────

  /** An event of the thread's chat (`onSessionActivity`). Cheap: what costs is queued. */
  heard(threadId: string, sessionId: string, event: SessionActivityEvent): void {
    const { toolUseId } = event
    if (event.parentToolUseId) return
    const thread = this.of(threadId)
    if (event.type === 'tool_start' && toolUseId && event.toolName) {
      if (!thread.calls.has(toolUseId) && classifyModeTool(event.toolName) === 'edit') thread.edits++
      thread.calls.set(toolUseId, { name: event.toolName, input: { ...thread.calls.get(toolUseId)?.input, ...event.input } })
      if (thread.calls.size > CALLS_MAX) thread.calls.delete(thread.calls.keys().next().value!)
      return
    }
    if (event.type === 'shell_backgrounded' && event.shellId) {
      const command = event.command ?? textOf(toolUseId ? thread.calls.get(toolUseId)?.input.command : undefined)
      if (command) thread.shells.set(event.shellId, command)
      return
    }
    if (event.type === 'task_completed' && event.taskId) {
      const command = thread.shells.get(event.taskId)
      const output = command && event.outputFile ? tailOf(event.outputFile) : null
      if (command && output !== null) this.ran(threadId, command, output, event.status === 'failed')
      return
    }
    if (event.type !== 'tool_result') return
    const call = toolUseId ? thread.calls.get(toolUseId) : undefined
    if (toolUseId) thread.calls.delete(toolUseId)
    const name = event.toolName ?? call?.name
    if (!name) return
    const input = { ...call?.input, ...event.input }
    const bare = bareName(name)
    if (DELEGATED.has(bare)) return this.answered(threadId, sessionId)
    if (BACKGROUND_OUTPUT.has(bare)) {
      const command = thread.shells.get(textOf(input.bash_id) || textOf(input.task_id) || textOf(input.shell_id))
      if (command) this.ran(threadId, command, textOf(event.result), event.isError === true)
      return
    }
    switch (classifyModeTool(name)) {
      case 'edit':
        if (!event.isError) this.look(threadId)
        return
      case 'command':
        if (textOf(input.command)) this.ran(threadId, textOf(input.command), textOf(event.result), event.isError === true)
        return
      default:
    }
  }

  /** Sub-tasks answered: those that read are the plan's readers, and one that worked may have changed files. */
  private answered(threadId: string, sessionId: string): void {
    void this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      if (!thread?.runSteps || runStepOf(thread.runSteps, 'plan')?.state !== 'running') return
      const numbers = this.readers(thread, sessionId).numbers
      this.host.change(threadId, record => {
        const plan = runStepOf(record, 'plan')
        if (plan?.state !== 'running') return false
        plan.numbers = { ...plan.numbers, ...numbers }
        return true
      })
    })
    this.look(threadId)
  }

  private readers(thread: ThreadRecord, sessionId: string): { count: number; numbers: RunStepNumbers } {
    const readers = this.host.subtasks(sessionId).filter(task => task.mode === EXPLORE_MODE_SLUG && task.status === 'completed')
    // Seen before the program started again: how a sub-task of then ended is known to nobody any more
    const before = (thread.runSteps && runStepOf(thread.runSteps, 'plan')?.numbers) ?? {}
    if ((before.readers ?? 0) > readers.length) return { count: before.readers!, numbers: before }
    return { count: readers.length, numbers: { readers: readers.length, ...readNumbers(readers.flatMap(task => task.read), this.host.checkout(thread)?.folder) } }
  }

  /** The checkout may have changed: the build's numbers, and the end of a plan that was not reported. Several at once are one look. */
  private look(threadId: string): void {
    const followed = this.of(threadId)
    if (followed.looking) return
    followed.looking = true
    void this.queue(threadId, async () => {
      followed.looking = false
      const thread = this.host.thread(threadId)
      const place = thread?.runSteps && this.host.checkout(thread)
      const changes = place && await branchChanges(place.folder, place.base)
      if (!thread || !changes) return
      const at = this.host.now().toISOString()
      this.host.change(threadId, record => {
        const build = runStepOf(record, 'build')
        if (!build) return false
        let changed = false
        if (changes.files > 0 && runStepOf(record, 'plan')?.state === 'running') {
          this.endPlan(record, thread, at)
          beginRunStep(record, 'build', at)
          changed = true
        }
        if (build.state === 'waits' || (build.numbers?.files === changes.files && build.numbers.added === changes.added && build.numbers.removed === changes.removed)) return changed
        build.numbers = { ...build.numbers, ...changes }
        return true
      })
    })
  }

  /** The plan ends as it stands: the agent went on to the work without a word on it. */
  private endPlan(record: ThreadRunSteps, thread: ThreadRecord, at: string): void {
    const read = thread.sessionId ? this.readers(thread, thread.sessionId) : { count: 0, numbers: {} }
    endRunStep(record, 'plan', judgeRunStep('plan', { readers: read.count, read: read.numbers, changes: NO_CHANGES, changedSinceTests: false, newTests: 0, pr: false, pushed: false, pushRefused: false }), at)
  }

  /** A command ended: a run of the tests, a push, or something that may have changed files. */
  private ran(threadId: string, command: string, result: string, failed: boolean): void {
    const at = this.host.now().toISOString()
    if (PUSH_COMMAND.test(command)) {
      const refused = PUSH_REFUSED.test(result)
      if (refused || !failed) {
        void this.queue(threadId, async () => {
          this.host.change(threadId, record => {
            if ((record.pushRefused ?? false) === refused) return false
            record.pushRefused = refused || undefined
            return true
          })
        })
      }
    }
    if (isTestCommand(command)) {
      const seen = readTestOutput(outputOf(result))
      const followed = this.of(threadId)
      const { edits } = followed
      void this.queue(threadId, async () => {
        const thread = this.host.thread(threadId)
        const place = thread?.runSteps && this.host.checkout(thread)
        // Without its tree the run counts as one that was before a change
        let tree: string | undefined
        if (place) tree = await this.host.stateTree(place.folder, `tests-${threadId}`).catch(() => undefined)
        const tests: RunTests = { at, command: commandMark(command), ...(seen ?? {}), ...(tree && followed.edits === edits ? { tree } : {}) }
        this.host.change(threadId, record => {
          record.tests = countTestRun(record.tests, tests)
          const step = runStepOf(record, 'tests')
          if (step) step.numbers = { ...step.numbers, ...testNumbers(record.tests) }
          return true
        })
      })
    }
    this.look(threadId)
  }

  // ─── The clock and the money ──────────────────────────────────────────────

  /**
   * How the thread stands: a step's time runs only while it works. Called for each change of the project's threads. `spentUsd` is
   * what the thread spent, its sub-tasks included; `uses`: which model of it used what (CWK-7).
   */
  follow(thread: ThreadRecord, spentUsd?: number, uses: readonly RunModelUse[] = []): void {
    const { runSteps } = thread
    if (!runSteps) return
    const works = !!thread.running && !thread.needsYou && !thread.budget?.ask && !thread.retry && !thread.resolvedAt
    const atWork = runStepAtWork(runSteps)
    const first = !this.met.has(thread.id)
    this.met.add(thread.id)
    // The program started again: the step was at work until the thread was last heard of, and is again from now on
    const heardAt = thread.lastActivityAt
    const lost = first && !!atWork?.activeSince && !!heardAt
    const more = (spentUsd !== undefined && spentUsd > runSteps.spentUsd + 0.00005) || usedSince(uses, runSteps.seen ?? {}).length > 0
    if (!lost && !more && (works ? !!atWork?.activeSince || (!atWork && !runSteps.ended) : !atWork?.activeSince)) return
    const at = this.host.now().toISOString()
    this.host.change(thread.id, record => {
      let changed = lost && restRunSteps(record, heardAt)
      changed = useModelsOnRunStep(record, uses, thread.runModels) || changed
      if (spentUsd !== undefined) changed = spendOnRunStep(record, spentUsd) || changed
      return (works ? resumeRunSteps(record, at) : restRunSteps(record, at)) || changed
    })
  }

  // ─── What is true of a step ───────────────────────────────────────────────

  /** `over`: the round has ended, and what its pull request does not have is not part of it. */
  private async facts(thread: ThreadRecord, over = false): Promise<RunStepFacts> {
    const { runSteps } = thread
    const place = this.host.checkout(thread)
    const readers = thread.sessionId ? this.readers(thread, thread.sessionId) : { count: 0, numbers: {} }
    const pr = !!thread.pr
    const facts: RunStepFacts = {
      readers: readers.count, read: readers.numbers, changes: NO_CHANGES, changedSinceTests: true, newTests: 0, pr, pushed: false, pushRefused: runSteps?.pushRefused === true, ...(runSteps?.tests ? { tests: runSteps.tests } : {}),
    }
    if (!place || !runSteps) return facts
    const { folder, base } = place
    const [now, diff, pushed] = await Promise.all([
      this.host.stateTree(folder, `steps-${thread.id}`).catch(() => undefined),
      folderChanges(folder, base),
      pr ? this.pushed(thread, folder) : false,
    ])
    // What the pull request has is what counts once it is there; while a later round builds, that is the round before. Notes that the builder keeps of its work alone are no change
    const onlyNotes = !!diff?.files.length && diff.files.every(file => isBuildersNote(file.path))
    facts.changes = (onlyNotes ? null : await branchChanges(folder, base, pr && (over || pushed))) ?? NO_CHANGES
    facts.pushed = pushed
    facts.newTests = countNewTests(diff?.diff ?? '')
    if (runSteps.fromTree) facts.changedInRound = now === undefined || now !== runSteps.fromTree
    const { tests } = runSteps
    if (tests?.tree && now) facts.changedSinceTests = await this.differs(folder, tests.tree, now)
    const { check, tryOut } = runSteps
    if (check) {
      facts.check = check
      // A change of documents alone is checked as one
      const documents = (diff?.files ?? []).every(file => isDocumentPath(file.path) || isBuildersNote(file.path))
      facts.changedSinceCheck = !check.tree || !now || await this.differs(folder, check.tree, now, documents)
    }
    if (tryOut) {
      facts.tryOut = tryOut
      facts.changedSinceTry = !tryOut.tree || !now || await this.differs(folder, tryOut.tree, now)
    }
    return facts
  }

  /** Whether anything that matters (`documents`: they do too) differs between two states of the checkout. What the builder notes of its work never does. */
  private async differs(folder: string, before: string, now: string, documents = false): Promise<boolean> {
    return (await changedBetween(folder, before, now))?.some(path => !isBuildersNote(path) && (mattersToRun(path) || (documents && isDocumentPath(path)))) ?? true
  }

  /** The Git host has the last commit, and nothing that the work needs is left uncommitted. */
  private async pushed(thread: ThreadRecord, folder: string): Promise<boolean> {
    // Merged: the branch may be gone there, and what it had is in the base
    if (thread.pr?.state === 'merged') return true
    const [status, head] = await Promise.all([git(folder, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '-z']), git(folder, ['rev-parse', 'HEAD'])])
    if (status === null || !head) return false
    if (status.split('\0').some(entry => entry.length > 3 && mattersToRun(entry.slice(3)))) return false
    if ((await git(folder, ['branch', '--remotes', '--contains', 'HEAD', '--format=%(refname:short)']))?.trim()) return true
    // A checkout that fetches one branch only has no record of the others: the host itself says it
    const there = thread.branch ? await git(folder, ['ls-remote', 'origin', `refs/heads/${thread.branch}`]) : null
    return there?.split(/\s/)[0] === head.trim()
  }

  // ─── Reports ──────────────────────────────────────────────────────────────

  /** `report_step`: the agent says that a step is over. The answer is for the agent. */
  async report(threadId: string, input: RunStepReport): Promise<{ message: string }> {
    let check = false
    const answer = await this.queue(threadId, async () => {
      let thread = this.host.thread(threadId)
      if (!thread?.runSteps) return 'This thread has no steps to report.'
      const step = REPORTED_RUN_STEPS.find(name => name === input.step)
      if (!step) return `There is no step "${cutText(String(input.step), 40)}" to report. The steps are: ${REPORTED_RUN_STEPS.join(', ')}. The app finds the pull request itself.`
      if (input.state !== 'done' && input.state !== 'not_possible') return 'A step is reported with state "done" or "not_possible".'
      const summary = cutForPeople(redactSecretsInText(textOf(input.summary).replace(/\s+/g, ' ').trim()), RUN_STEP_LIMITS.summaryChars)
      if (!summary) return 'Not recorded: say in one or two sentences, for people who do not read code, what came of the step (summary).'
      if (!runStepOf(thread.runSteps, step)) return 'This round has no plan of its own: the change is what is asked. Go on with the build.'
      const plan = step === 'plan' && textOf(input.plan).trim() ? cutForPeople(redactSecretsInText(textOf(input.plan).trim()), RUN_STEP_LIMITS.planChars) : undefined
      if (step === 'plan' && input.state === 'done' && !plan) return 'Not recorded: give the plan itself too (plan): what you will change and where, and how you will check it. It is posted on the item.'
      const answers = Array.isArray(input.answers) ? input.answers : []
      const told = thread.runSteps.check
      if (answers.length && told?.findings.length) {
        const claimed = withClaims(told, answers.map(given => ({ finding: Number(given?.finding), because: redactSecretsInText(textOf(given?.because)) })))
        if (!claimed) return `Not recorded: each of \`answers\` takes the number of a finding of the last check (1 to ${told.findings.length}) and one sentence on why it is no problem.`
        this.host.change(threadId, record => {
          record.check = claimed
          return true
        })
        thread = this.host.thread(threadId)
        if (!thread?.runSteps) return 'This thread has no steps to report.'
      }
      const facts = await this.facts(thread)
      const verdict = judgeRunStep(step, facts)
      const refused = input.state === 'done' && verdict.state !== 'done'
      // Sent back by the checker, and nothing came of it
      if (step === 'build' && input.state === 'done' && !refused && told && goesBack(told) && facts.changedSinceCheck === false) {
        return 'Not recorded: nothing changed since the check, and you answered none of its findings. Fix what they show, or give `answers` with the number of the finding and why it is no problem.'
      }
      check = !refused && step !== 'plan' && this.checkDue(thread, facts)
      const at = this.host.now().toISOString()
      let next: string | undefined
      this.host.change(threadId, record => {
        for (const before of record.steps) {
          if (before.step === step) break
          if (before.step === 'check' && check) continue
          if (before.state === 'waits' || before.state === 'running') endRunStep(record, before.step, judgeRunStep(before.step, facts), at)
        }
        if (refused) {
          beginRunStep(record, step, at)
          const row = runStepOf(record, step)!
          row.numbers = { ...row.numbers, ...verdict.numbers }
          return true
        }
        if (plan) record.plan = plan
        // Said again after its end: the words are new, and the time it took is not
        endRunStep(record, step, { ...verdict, summary }, at)
        if (check) beginCheck(record, at)
        else {
          // Nobody reads it again: there is nothing new to read, or it was read as often as it may be
          const waiting = step === 'build' ? runStepOf(record, 'check') : undefined
          if (waiting && isOpen(waiting)) endRunStep(record, 'check', judgeRunStep('check', facts), at)
          next = goOn(record, step, at)
        }
        return true
      })
      if (refused) return missingForStep(step, facts)
      this.host.log?.info(`[threads] thread ${threadId}: step ${step} is ${verdict.state}${verdict.reason ? ` (${verdict.reason})` : ''}`)
      return `Recorded: ${step} is ${verdict.state === 'done' ? 'done' : 'not done, and your words say why'}. ${check ? '' : nextWords(next)}`.trim()
    })
    if (answer !== undefined && check) {
      const checked = await this.checkNow(threadId)
      return { message: `${answer} ${checked.sentBack ?? checked.said}` }
    }
    return { message: answer ?? 'The step was not recorded: the app could not look at the checkout. Go on with your work, and report it again later.' }
  }

  // ─── The second agent (CWK-3) ─────────────────────────────────────────────

  /** Whether the thread's report may have to wait for a check. Cheap: `checkAtEnd` looks. */
  mayCheck(thread: ThreadRecord): boolean {
    return !!this.host.check && !!thread.runSteps && !!runStepOf(thread.runSteps, 'check') && checksLeft(thread.runSteps.check)
  }

  /** The change was not checked as it is now, and a check may still look at it. */
  private checkDue(thread: ThreadRecord, facts: RunStepFacts): boolean {
    if (!this.mayCheck(thread) || facts.changes.files === 0 || facts.changedInRound === false) return false
    return !facts.check?.rounds || facts.changedSinceCheck !== false
  }

  /** The thread is stopped, or its turn is over: nobody waits for its check any more. */
  stopCheck(threadId: string): void {
    this.checking.get(threadId)?.abort()
  }

  /**
   * The check that the thread's agent waited for ended without a result, because that agent's process did, and it begins again. The agent
   * that goes on does not know of it: it would have its change tried out before anybody read it.
   */
  private async checkBrokeOff(threadId: string): Promise<boolean> {
    return await this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      if (!thread?.runSteps || this.checking.has(threadId) || runStepOf(thread.runSteps, 'check')?.state !== 'running') return false
      if (REPORTED_RUN_STEPS.some(step => { const row = runStepOf(thread.runSteps!, step); return row && isOpen(row) })) return false
      if (!this.checkDue(thread, await this.facts(thread))) return false
      const at = this.host.now().toISOString()
      this.host.change(threadId, record => { beginCheck(record, at); return true })
      return true
    }) ?? false
  }

  /**
   * The thread reported that it is finished: its change is checked first when no second agent read it as it is. Returns the message that
   * sends the thread back, when something was found that stops it.
   */
  async checkAtEnd(threadId: string): Promise<string | undefined> {
    const due = await this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      if (!thread?.runSteps || !this.mayCheck(thread)) return false
      const facts = await this.facts(thread)
      if (!this.checkDue(thread, facts)) return false
      const at = this.host.now().toISOString()
      this.host.change(threadId, record => {
        for (const row of record.steps) {
          if ((row.step === 'plan' || row.step === 'build' || row.step === 'tests') && isOpen(row)) endRunStep(record, row.step, judgeRunStep(row.step, facts), at)
        }
        beginCheck(record, at)
        return true
      })
      return true
    })
    return due ? (await this.checkNow(threadId)).sentBack : undefined
  }

  /**
   * Asks a second agent for the change as it is now, and records what it found. `sentBack`: what stops goes to the builder, whose build
   * begins again; `said`: the run goes on, and this is what the builder is told.
   */
  private async checkNow(threadId: string): Promise<{ sentBack?: string; said: string; stopped?: true }> {
    const over = { said: 'The check was stopped, because the run was.', stopped: true } as const
    const thread = this.host.thread(threadId)
    const place = thread?.runSteps && this.host.checkout(thread)
    if (!thread?.runSteps || !place || !this.host.check) return { said: nextWords(undefined) }
    const { round } = thread.runSteps
    this.stopCheck(threadId)
    const controller = new AbortController()
    this.checking.set(threadId, controller)
    let result: RunCheckResult
    let noCriteria = false
    let tree: string | undefined
    try {
      tree = await this.host.stateTree(place.folder, `check-${threadId}`).catch(() => undefined)
      const answer = await this.host.check({
        thread, claims: thread.runSteps.check?.claims ?? [], signal: controller.signal,
        onCost: (usd, model, given) => this.host.change(threadId, record => {
          if (model) useModelOnRunStep(record, { role: 'checker', model, usd: Math.max(0, usd), aside: true }, given)
          else if (usd > 0) record.checkSpentUsd = (record.checkSpentUsd ?? 0) + usd
          else return false
          return true
        }),
      })
      result = answer.result
      noCriteria = answer.noCriteria
    } catch (error) {
      result = { state: 'not_checked', why: 'no_answer', note: error instanceof Error ? error.message : String(error) }
    } finally {
      if (this.checking.get(threadId) === controller) this.checking.delete(threadId)
    }
    if (controller.signal.aborted || (result.state === 'not_checked' && result.why === 'stopped')) return over
    this.host.log?.info(`[threads] thread ${threadId}: ${result.state === 'checked' ? `a second agent read ${result.filesRead} of ${result.files} files and found ${result.findings.length} (${result.findings.filter(stops).length} that stop)` : `not checked, ${result.why}: ${result.note}`}`)
    const at = this.host.now().toISOString()
    let check: RunCheck | undefined
    let next: string | undefined
    this.host.change(threadId, record => {
      // Another round began, or the thread ended, while it read
      if (record.round !== round || record.ended || !runStepOf(record, 'check')) return false
      check = record.check = afterRunCheck(record.check, result, { ...(tree ? { tree } : {}), noCriteria })
      if (goesBack(check)) {
        waitAgain(record, 'check', at)
        const row = runStepOf(record, 'check')!
        row.numbers = { ...row.numbers, ...checkNumbers(check) }
        // What was tested and tried is not what it will be
        for (const again of ['tests', 'try'] as const) waitAgain(record, again, at)
        beginRunStep(record, 'build', at)
        return true
      }
      endRunStep(record, 'check', { ...judgeRunCheck(check, false), summary: checkSummary(check) }, at)
      next = goOn(record, 'check', at)
      return true
    })
    if (!check) return over
    return goesBack(check) ? { sentBack: checkSentBackMessage(check), said: '' } : { said: `${checkedWords(check)} ${nextWords(next)}` }
  }

  // ─── Trying it out (CWK-4) ────────────────────────────────────────────────

  /**
   * The change is about to be tried out. The steps before it end as they stand when the app begins it (`app`: the thread has reported);
   * the thread's agent has to have reported them first. Answers why it cannot begin, for that agent.
   */
  async tryBegins(threadId: string, by: 'agent' | 'app'): Promise<string | undefined> {
    if (by === 'agent' && await this.checkBrokeOff(threadId)) {
      const checked = await this.checkNow(threadId)
      if (checked.sentBack || checked.stopped) return `Not started. ${checked.sentBack ?? checked.said}`
    }
    const answer = await this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      if (!thread?.runSteps || !runStepOf(thread.runSteps, 'try')) return { refused: 'Nothing is tried out in this run. Go on with the next step.' }
      if (by === 'agent' && this.checking.has(threadId)) return { refused: 'Not started: a second agent is reading your change. The answer of report_step says what it found. Call try_it_out again after that.' }
      const open = REPORTED_RUN_STEPS.find(step => ['waits', 'running'].includes(runStepOf(thread.runSteps!, step)?.state ?? ''))
      if (open && by === 'agent') return { refused: `Not started: ${open === 'tests' ? 'run the tests first, then report the step "tests"' : `report the step "${open}" first`} (report_step). Then call try_it_out again.` }
      const facts = open ? await this.facts(thread) : undefined
      const at = this.host.now().toISOString()
      this.host.change(threadId, record => {
        for (const step of REPORTED_RUN_STEPS) {
          const row = runStepOf(record, step)
          if (facts && (row?.state === 'waits' || row?.state === 'running')) endRunStep(record, step, judgeRunStep(step, facts), at)
        }
        beginRunStep(record, 'try', at)
        return true
      })
      return {}
    })
    return answer ? answer.refused : 'Not started: the app could not look at the checkout. Go on with your work, and call try_it_out again later.'
  }

  /**
   * It was tried out: what came of it is kept, and the step ends, or waits again while the building agent repairs what does not hold. `before`:
   * the checkout before the application ran; the check and the tests of it still count when the application itself wrote files. Answers
   * how often it can still be tried in this round.
   */
  async tried(threadId: string, tried: { tryOut: TryOut; summary: string; before?: string }): Promise<number> {
    const left = await this.queue(threadId, async () => {
      const { tryOut } = tried
      const verdict = judgeTryOut(tryOut, false)
      const at = this.host.now().toISOString()
      let more = 0
      this.host.change(threadId, record => {
        record.tryOut = tryOut
        record.tries = (record.tries ?? 0) + 1
        for (const seen of [record.check, record.tests]) if (tried.before && tryOut.tree && seen?.tree === tried.before) seen.tree = tryOut.tree
        const wrong = verdict.state === 'failed'
        if (wrong) record.sentBack = (record.sentBack ?? 0) + 1
        more = Math.max(0, Math.min(TRY_OUT_LIMITS.sendBacks + 1 - (record.sentBack ?? 0), TRY_OUT_LIMITS.tries - record.tries))
        const { held, total } = countTry(tryOut.lines)
        const summary = cutForPeople(tryOut.state === 'tried' && held === total && tried.summary ? tried.summary : trySummary(tryOut), RUN_STEP_LIMITS.summaryChars)
        endRunStep(record, 'try', { ...verdict, summary, numbers: tryNumbers(tryOut) }, at)
        const next = record.steps.slice(record.steps.findIndex(row => row.step === 'try') + 1).find(row => row.state === 'waits')
        if (wrong && more > 0) {
          // It is repaired, checked, tested and tried again; what was found stays to be read meanwhile
          for (const again of ['check', 'tests', 'try'] as const) if (again !== 'check' || checksLeft(record.check)) waitAgain(record, again)
          beginRunStep(record, 'build', at)
        } else if (next && !runStepAtWork(record)) beginRunStep(record, next.step, at)
        return true
      })
      return more
    })
    return left ?? 0
  }

  /**
   * The thread reported. A step still open is judged by what the app saw; the others are looked at again, because work may have gone on
   * after them. One that waits for a person keeps its steps where they are.
   */
  settle(threadId: string, outcome: 'finished' | 'blocked' | 'failed' | 'stopped'): Promise<void> {
    const at = this.host.now().toISOString()
    this.stopCheck(threadId)
    return this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      if (!thread?.runSteps) return
      if (outcome === 'blocked') return this.host.change(threadId, record => restRunSteps(record, at))
      const seen = outcome === 'finished' ? await this.facts(thread, true) : await this.facts(thread, true).catch(() => undefined)
      const facts = outcome === 'finished' ? seen : undefined
      this.host.change(threadId, record => {
        if (record.ended) return false
        for (const row of record.steps) {
          if (row.reason === 'not_wanted' || row.step === 'pull_request') continue
          if (!facts) {
            if (row.state === 'running') endRunStep(record, row.step, { state: outcome === 'failed' ? 'failed' : 'stopped' }, at)
            continue
          }
          const open = isOpen(row)
          if (row.step === 'plan' && !open) continue
          const verdict = judgeRunStep(row.step, facts)
          // "Not possible, because …" in the agent's words stays, unless the app saw that it is done
          if (!open && row.state === 'not_possible' && verdict.state === 'not_possible') continue
          endRunStep(record, row.step, verdict, at)
        }
        const request = runStepOf(record, 'pull_request')
        if (facts && request?.state === 'waits') beginRunStep(record, 'pull_request', at)
        if (!facts && request?.state === 'running') endRunStep(record, 'pull_request', { state: outcome === 'failed' ? 'failed' : 'stopped' }, at)
        record.ended = true
        const check = runStepOf(record, 'check')
        // Nothing to say of a change that is none: what an earlier report of the round left is over with it
        if (check) record.left = check.reason === 'nothing_changed' ? { at, lines: [] } : runLeft(record.check, { at, changedSince: seen?.changedSinceCheck === true })
        return true
      })
    }).then(() => undefined)
  }

  /**
   * The thread's pull request was looked for after it reported (`final`: it is not there, and the app opens none), or one was found later.
   * The step ends with what the Git host has.
   */
  lookedForPullRequest(threadId: string, final: boolean): Promise<void> {
    return this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      const row = thread?.runSteps?.ended ? runStepOf(thread.runSteps, 'pull_request') : undefined
      if (!thread || !row || row.reason === 'not_wanted' || row.state === 'done' || row.state === 'stopped' || (!thread.pr && !final)) return
      const facts = await this.facts(thread, true)
      const verdict = judgeRunStep('pull_request', facts)
      const summary = verdict.state === 'done' && !row.summary ? await this.summarized(thread) : undefined
      const at = this.host.now().toISOString()
      this.host.change(threadId, record => {
        endRunStep(record, 'pull_request', verdict.state === 'running' ? { state: 'failed', reason: 'no_pull_request' } : { ...verdict, ...(summary ? { summary } : {}) }, at)
        const build = runStepOf(record, 'build')
        if (thread.pr && build) build.numbers = { ...build.numbers, ...facts.changes }
        return true
      })
    }).then(() => undefined)
  }

  /** The sentence on the pull request (CWK-7). One that cannot be written holds nothing up. */
  private async summarized(thread: ThreadRecord): Promise<string | undefined> {
    try {
      return await this.host.summarize?.(thread, (usd, model, given) => this.host.change(thread.id, record => {
        if (!model) return false
        useModelOnRunStep(record, { role: 'summary', model, usd: Math.max(0, usd), aside: true }, given)
        return true
      }))
    } catch (error) {
      this.host.log?.warn(`[threads] thread ${thread.id}: its pull request has no sentence: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  /**
   * A change that somebody asked for (`askedFor`, their words) begins `round`, which a second agent checks (`checks`) or not. The same round again changes nothing (a retry after a lost
   * answer). `takeBack` undoes it when the words did not reach the chat.
   */
  async begin(threadId: string, round: number, askedFor = '', checks = false): Promise<{ began: boolean; takeBack(): void }> {
    let before: ThreadRunSteps | undefined
    let began = false
    await this.queue(threadId, async () => {
      const thread = this.host.thread(threadId)
      const { runSteps } = thread ?? {}
      if (!thread || !runSteps || runSteps.round >= round) return
      const place = this.host.checkout(thread)
      const fromTree = place ? await this.host.stateTree(place.folder, `round-${threadId}`).catch(() => undefined) : undefined
      const at = this.host.now().toISOString()
      const words = cutText(redactSecretsInText(askedFor.trim()), RUN_STEP_LIMITS.changeChars)
      this.host.change(threadId, record => {
        before = structuredClone(record)
        const next = beginRunRound({ round, at, opensPullRequest: !thread.noPullRequest, checks, spentUsd: record.spentUsd, before: record, ...(fromTree ? { fromTree } : {}), ...(words ? { askedFor: words } : {}) })
        for (const key of Object.keys(record)) delete (record as Record<string, unknown>)[key]
        Object.assign(record, next)
        began = true
        return true
      })
    })
    return {
      began,
      takeBack: () => {
        const kept = before
        if (!kept) return
        this.host.change(threadId, record => {
          if (record.round !== round) return false
          for (const key of Object.keys(record)) delete (record as Record<string, unknown>)[key]
          Object.assign(record, kept)
          return true
        })
      },
    }
  }
}

const isOpen = (row: RunStep): boolean => row.state === 'waits' || row.state === 'running'

/** The second agent begins to read. What comes after it (the pull request may be there already) waits, and goes on where it was. */
function beginCheck(record: ThreadRunSteps, at: string): void {
  const after = record.steps.slice(record.steps.findIndex(row => row.step === 'check') + 1)
  for (const row of after) if (row.state === 'running') waitAgain(record, row.step, at)
  beginRunStep(record, 'check', at)
}

/** `step` is over: the next one that waits is at work, unless another is. Returns the one at work. */
function goOn(record: ThreadRunSteps, step: RunStep['step'], at: string): string | undefined {
  const after = record.steps.slice(record.steps.findIndex(row => row.step === step) + 1).find(row => row.state === 'waits')
  if (after && !runStepAtWork(record)) beginRunStep(record, after.step, at)
  return runStepAtWork(record)?.step
}

/** What the builder is told of a check after which the run goes on. */
function checkedWords(check: RunCheck): string {
  if (check.notChecked) return 'The second agent could not check the change this time. The app says so in the step, and in the pull request when it stays so.'
  const left = check.findings.filter(stops)
  if (left.length) {
    return [
      `A second agent read your change for the ${check.rounds === RUN_CHECK_ROUNDS ? `${check.rounds}rd and last` : 'last'} time, and ${left.length === 1 ? 'one finding that stops is' : `${left.length} findings that stop are`} left:`,
      ...left.map((finding, i) => `${i + 1}. ${findingLine(finding)}`),
      'The app lists them in the pull request for the person ("Left for you"). Leave the code as it is now: nobody would check another change.',
    ].join('\n')
  }
  const others = check.findings.length
  return `A second agent, which did not see how you built it, read the change and found nothing that stops it.${others ? ` ${others === 1 ? 'One smaller finding is' : `${others} smaller findings are`} for the person: the app lists ${others === 1 ? 'it' : 'them'} in the pull request.` : ''}`
}

const nextWords = (next: string | undefined): string => NEXT[next ?? ''] ?? 'Go on, and end with your report.'

/** What comes after a step, in the answer of `report_step`. */
const NEXT: Readonly<Record<string, string>> = {
  build: 'Now build it, then report the step "build".',
  tests: 'Now run the tests, all that your change can break, then report the step "tests".',
  try: 'Now call try_it_out: another agent tries your change out in the running application, and answers what does not hold.',
  pull_request: 'Now commit what is left, push and open the pull request as your landing rules say, then end with your report.',
}
