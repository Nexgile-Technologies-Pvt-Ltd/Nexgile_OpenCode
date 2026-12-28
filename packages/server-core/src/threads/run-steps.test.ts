/**
 * CWK-2 (#1916): the steps of a cloud run's thread, with a real repository, a chat that the test writes and a GitHub that the test keeps.
 *
 * - A run goes through its steps: two agents read, the plan, the build, the tests, the pull request; the numbers are the pull request's.
 * - A step that the agent calls done and that is not is refused, whatever it says, and an agent that never says a word has true steps.
 * - A change that somebody asks for is another round of the same thread, taken once.
 * - Time runs only while the thread works, and what it spent is on its steps, its sub-tasks included.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CLOUD_RUN_STEP_LIMITS, CLOUD_RUN_STEP_REASONS, CLOUD_RUN_STEP_STATES, CLOUD_RUN_STEPS, CloudRunStepNumbers } from '@nexgile/platform-client'
import { forgetThreadSessions, getThreadReportCallbacks, threadHasRunSteps } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { RUN_STEP_LIMITS, RUN_STEP_REASONS, RUN_STEP_STATES, RUN_STEPS, runStepNumbersSchema, type RunStepName } from '@nexgile/shared/threads/run-steps'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { StartWorkItemThreadRequest, WorkItemThreadInput } from '@nexgile/shared/threads/work-items'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionActivityEvent, SessionSubtask } from '../handlers/session-manager-interface'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadGitHub, type CommandRunner } from './github'
import { ThreadsService } from './service'
import type { WorkItemThreadChanged, WorkItemThreadStepsChanged } from './work-item-events'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(process.platform === 'win32' ? 60_000 : 20_000)

const REMOTE = 'https://github.com/acme/shop.git'
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** The chats: what is sent to them, and what the test lets them do. */
class Chats {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent: Array<{ sessionId: string; text: string; note?: string }> = []
  readonly subtasks = new Map<string, SessionSubtask[]>()
  spent = 0
  waiting = false
  refuse?: Error
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Map<string, (event?: SessionActivityEvent) => void>()
  private readonly turns = new Map<string, () => void>()
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: async (sessionId: string, text: string, _a?: unknown, _b?: unknown, options?: { turnNote?: string }) => {
      if (this.refuse) throw this.refuse
      this.sent.push({ sessionId, text, ...(options?.turnNote ? { note: options.turnNote } : {}) })
      await new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: (event?: SessionActivityEvent) => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    cancelProcessing: async (sessionId: string) => { this.end(sessionId, 'interrupted') },
    isWaitingForPerson: () => this.waiting,
    getSession: async () => null,
    getSessionSnapshot: () => null,
    getProjectUsage: async () => null,
    setSessionThinkingLevel: () => {},
    subtasksOf: (sessionId: string) => this.subtasks.get(sessionId) ?? [],
    costWithSubtasks: () => this.spent,
  }
  say(sessionId: string, event: SessionActivityEvent) { this.activity.get(sessionId)?.(event) }
  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText = 'Done.') {
    for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText })
    this.turns.get(sessionId)?.()
  }
}

/** GitHub as `gh` answers for acme/shop; `git` runs for real. */
class GitHub {
  readonly prs: Array<{ number: number; headRefName: string; state: string }> = []
  down = false
  readonly run: CommandRunner = async (command, args, { cwd }) => {
    if (command === 'git') {
      const result = spawnSync('git', [...args], { cwd, encoding: 'utf8' })
      return { code: result.status, stdout: result.stdout, stderr: result.stderr }
    }
    if (this.down) return { code: 1, stdout: '', stderr: 'HTTP 502' }
    const head = args[args.indexOf('--head') + 1]
    if (args[0] === 'pr' && args[1] === 'list') {
      return { code: 0, stdout: JSON.stringify(this.prs.filter(pr => pr.headRefName === head).map(pr => ({ ...pr, baseRefName: 'main', title: 't', body: '', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [], url: `https://github.com/acme/shop/pull/${pr.number}` }))), stderr: '' }
    }
    return { code: 1, stdout: '', stderr: `unknown command: gh ${args.join(' ')}` }
  }
}

let dir: string
let root: string
let folder: string
let chats: Chats
let github: GitHub
let service: ThreadsService
let told: WorkItemThreadStepsChanged[]
let heard: WorkItemThreadChanged[]

function makeService(): ThreadsService {
  return new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    sessions: chats.api as never,
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, maxAtOnce: 3, defaultIsolation: 'folder' }),
    onChanged: () => {},
    worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
    github: new ThreadGitHub(github.run),
    idleSweepMs: 0,
    retries: false,
    workItemChanged: (change: WorkItemThreadChanged) => { heard.push(change) },
    workItemStepsChanged: (steps: WorkItemThreadStepsChanged) => { told.push(steps) },
  } as never)
}

/** A checkout with one commit and its origin, made once and copied for each test. */
let made: string
beforeAll(() => {
  made = realpathSync(mkdtempSync(join(tmpdir(), 'cwk2-made-')))
  const origin = join(made, 'origin.git')
  const shop = join(made, 'shop')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { stdio: 'ignore' })
  mkdirSync(shop)
  git(shop, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.email', 'dev@example.com'], ['user.name', 'Dev'], ['core.autocrlf', 'false'], ['core.symlinks', 'true']] as const) git(shop, 'config', key, value)
  write(shop, 'src/basket.ts', 'export const total = 1\n')
  write(shop, 'src/basket.test.ts', 'test("a", () => {})\n')
  git(shop, 'add', '.')
  git(shop, 'commit', '-qm', 'init')
  git(shop, 'remote', 'add', 'origin', origin)
  git(shop, 'push', '-q', '-u', 'origin', 'main')
  git(shop, 'remote', 'set-head', 'origin', 'main')
  git(shop, 'remote', 'set-url', 'origin', REMOTE)
})
afterAll(() => { rmSync(made, { recursive: true, force: true }) })

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'cwk2-')))
  root = join(dir, 'workspace')
  folder = join(dir, 'checkouts', 'acme', 'shop')
  const origin = join(dir, 'origin.git')
  cpSync(join(made, 'origin.git'), origin, { recursive: true })
  cpSync(join(made, 'shop'), folder, { recursive: true })
  // origin names GitHub, as a real clone's does; git reaches the bare repository in its place
  git(folder, 'config', `url.${origin}.insteadOf`, REMOTE)
  chats = new Chats()
  github = new GitHub()
  told = []
  heard = []
  service = makeService()
  addTrustedFolder(folder)
})

afterEach(async () => {
  await service.runner.settled()
  service.workItemEvents?.dispose()
  forgetThreadSessions()
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

function write(at: string, path: string, text: string): void {
  mkdirSync(dirname(join(at, path)), { recursive: true })
  writeFileSync(join(at, path), text)
}

const INPUT: WorkItemThreadInput = {
  item: { id: 'wi_2', key: 'SHOP-2', url: 'https://app.example.test/o/acme/specs/items/SHOP-2', runId: 'run_1' },
  title: 'Keep a basket for a week',
  brief: '# SHOP-2\n\nA basket is kept for a week.',
  acceptance: ['A basket is there after six days', 'It is gone after eight'],
  repository: 'acme/shop',
  requestedBy: 'Olivia Owner',
}
const start = (over: Partial<StartWorkItemThreadRequest> = {}) =>
  service.startWorkItemThread('ws', { folder, input: INPUT, openPullRequest: true, budgetUsd: 5, steps: true, ...over } as StartWorkItemThreadRequest)
const slug = () => loadWorkspaceProjects(root)[0]!.config.slug
const thread = (): ThreadRecord => readThreadsIndex(root, slug()).threads[0]!
const step = (name: RunStepName) => thread().runSteps!.steps.find(s => s.step === name)!
const states = () => Object.fromEntries(thread().runSteps!.steps.map(s => [s.step, s.reason ? `${s.state}: ${s.reason}` : s.state]))
const settled = () => service.runner.settled()

/** The thread's agent, as the test plays it. */
const agent = {
  calls: 0,
  async tool(name: string, input: Record<string, unknown>, result = '', isError = false): Promise<void> {
    const toolUseId = `t${++this.calls}`
    chats.say('s1', { type: 'tool_start', toolUseId, toolName: name, input })
    chats.say('s1', { type: 'tool_result', toolUseId, toolName: name, input, result, isError })
    await settled()
  },
  async edit(path: string, text: string): Promise<void> {
    write(thread().worktree!, path, text)
    await this.tool('Edit', { file_path: join(thread().worktree!, path) })
  },
  bash(command: string, result = '', isError = false): Promise<void> {
    return this.tool('Bash', { command }, result, isError)
  },
  /** Two agents that only read, one for what is wanted and one for the code. */
  async read(files: readonly string[][] = [['.nexgile/run/item.md', '.nexgile/run/design.md'], ['src/basket.ts', 'src/basket.test.ts']], over: Partial<SessionSubtask> = {}): Promise<void> {
    const at = thread().worktree!
    chats.subtasks.set('s1', files.map((read, i) => ({ id: `r${i}`, mode: 'explore', status: 'completed', read: read.map(path => join(at, path)), ...over })))
    await this.tool('mcp__session__new_parallel_tasks', { tasks: [] }, 'answers')
  },
  async report(name: string, state: 'done' | 'not_possible' = 'done', summary = `The ${name} is over.`, plan = name === 'plan' ? '1. Keep it for a week' : undefined): Promise<string> {
    return (await getThreadReportCallbacks('s1')!.step!({ step: name as 'plan', state, summary, ...(plan ? { plan } : {}) })).message
  },
  commit(message = 'SHOP-2: keep it'): void {
    git(thread().worktree!, 'add', '.')
    git(thread().worktree!, 'commit', '-qm', message)
  },
  push(): void {
    git(thread().worktree!, 'push', '-q', 'origin', 'HEAD')
  },
  openPr(): void {
    if (!github.prs.length) github.prs.push({ number: 219, headRefName: thread().branch!, state: 'OPEN' })
  },
  /** Its report to the project, and the end of its turn. */
  async finish(outcome: 'finished' | 'blocked' | 'failed' = 'finished'): Promise<void> {
    await getThreadReportCallbacks('s1')!.report({ outcome, summary: 'It is kept for a week.', did: 'Did it', assumed: [], could_not_reach: [], done_when: [], ...(outcome === 'blocked' ? { question: 'Which week?' } : {}) } as never)
    chats.end('s1')
    await settled()
    await settled()
  },
}
const PASS = '\n 22 pass\n 0 fail\nRan 22 tests across 3 files. [12.00ms]\n'
const FAIL = '\n 14 pass\n 8 fail\nRan 22 tests across 3 files. [12.00ms]\n'

/** Up to the pull request, as a run goes that has nothing to complain about. */
async function goodRun(): Promise<void> {
  await start()
  await agent.read()
  await agent.report('plan')
  await agent.edit('src/basket.ts', 'export const total = 2\nexport const week = 7\n')
  await agent.edit('src/keep.test.ts', 'test("six days", () => {})\ntest("eight days", () => {})\n')
  await agent.report('build')
  await agent.bash('bun test', PASS)
  await agent.report('tests')
  agent.commit()
  agent.push()
  agent.openPr()
  await agent.bash('git push origin HEAD && gh pr create', 'https://github.com/acme/shop/pull/219')
  await agent.finish()
}

describe('the names', () => {
  it('are the platform\'s: steps, states, reasons, numbers and limits', () => {
    expect<readonly string[]>(RUN_STEPS).toEqual(CLOUD_RUN_STEPS)
    expect<readonly string[]>(RUN_STEP_STATES).toEqual(CLOUD_RUN_STEP_STATES)
    expect([...RUN_STEP_REASONS].sort()).toEqual([...CLOUD_RUN_STEP_REASONS].sort() as never)
    expect(Object.keys(runStepNumbersSchema.shape).sort()).toEqual(Object.keys(CloudRunStepNumbers.shape).sort())
    expect(RUN_STEP_LIMITS).toMatchObject({ rounds: CLOUD_RUN_STEP_LIMITS.rounds, summaryChars: CLOUD_RUN_STEP_LIMITS.summaryChars, planChars: CLOUD_RUN_STEP_LIMITS.planChars, changeChars: CLOUD_RUN_STEP_LIMITS.changeChars })
  })
})

describe('a run goes through its steps', () => {
  it('starts with the plan at work, tells the agent of the steps and offers it the tool; the item\'s documents are files that git does not see', async () => {
    const result = await start({ input: { ...INPUT, specDocuments: [{ kind: 'requirements', markdown: '# Kept baskets' }, { kind: 'design', markdown: '# Design' }], projectDocuments: [{ kind: 'steering', title: 'Our tests!', markdown: 'Run bun test' }], meetings: [{ title: 'Kick-off', date: '3 December 2026', markdown: 'Olivia: a week' }] } })
    expect(result).toMatchObject({ ok: true, round: 1 })
    expect(states()).toEqual({ plan: 'running', build: 'waits', tests: 'waits', pull_request: 'waits' })
    expect(threadHasRunSteps('s1')).toBe(true)
    const { text } = chats.sent[0]!
    expect(text).toContain('## The steps of this run')
    for (const file of ['item.md', 'requirements.md', 'design.md', 'documents/1-our-tests.md', 'meetings/1-kick-off.md']) expect(text).toContain(`\`.nexgile/run/${file}\``)
    const at = thread().worktree!
    expect(readFileSync(join(at, '.nexgile/run/item.md'), 'utf8')).toContain('1. A basket is there after six days')
    expect(readFileSync(join(at, '.nexgile/run/meetings/1-kick-off.md'), 'utf8')).toBe('# Kick-off (3 December 2026)\n\nOlivia: a week\n')
    expect(git(at, 'status', '--porcelain')).toBe('')
  })

  it('a run without steps, one that only reads and a task without an item have none, and no tool for them', async () => {
    await start({ steps: false })
    expect(thread().runSteps).toBeUndefined()
    expect(threadHasRunSteps('s1')).toBe(false)
    expect(chats.sent[0]!.text).not.toContain('The steps of this run')
    expect(existsSync(join(thread().worktree!, '.nexgile'))).toBe(false)
    expect(await start({ mode: 'chat', input: { ...INPUT, item: { ...INPUT.item, runId: 'run_2' } } })).not.toHaveProperty('round')
    expect(readThreadsIndex(root, slug()).threads.some(th => th.runSteps)).toBe(false)
  })

  it('plan, build, tests, pull request: each is done with what the app saw, and the numbers are the pull request\'s', async () => {
    await goodRun()
    expect(states()).toEqual({ plan: 'done', build: 'done', tests: 'done', pull_request: 'done' })
    expect(step('plan')).toMatchObject({ summary: 'The plan is over.', numbers: { readers: 2, requirements: 1, designs: 1, filesRead: 2 } })
    // as GitHub counts them
    const [files, added, removed] = [git(thread().worktree!, 'diff', '--numstat', 'main...HEAD').split('\n').length, 4, 1]
    expect(files).toBe(2)
    expect(step('build').numbers).toEqual({ files, added, removed })
    expect(step('tests').numbers).toEqual({ passed: 22, failed: 0, skipped: 0, total: 22, newTests: 2 })
    expect(thread().runSteps).toMatchObject({ round: 1, ended: true, plan: '1. Keep it for a week' })
    for (const s of thread().runSteps!.steps) expect([s.step, !!s.startedAt, !!s.endedAt, s.activeSince]).toEqual([s.step, true, true, undefined])
  })

  it('what it says of a step is masked and cut, and a step without words or with a name that is none is not recorded', async () => {
    await start()
    await agent.read()
    expect(await agent.report('plan', 'done', '  ')).toContain('Not recorded')
    expect(await agent.report('plan', 'done', 'x', ' ')).toContain('give the plan itself too')
    expect(await agent.report('review')).toContain('There is no step "review"')
    expect(await agent.report('plan', 'finished' as never)).toContain('"done" or "not_possible"')
    expect(states()).toMatchObject({ plan: 'running' })
    await agent.report('plan', 'done', `The key is ghp_${'a1B2'.repeat(9)}. ${'Long. '.repeat(100)}`)
    expect(step('plan').summary).not.toContain('ghp_a1B2')
    expect(step('plan').summary!.length).toBeLessThanOrEqual(300)
  })

  it('a change ends a plan that nobody reported, also one that a command or a sub-task made; a scratch file elsewhere does not', async () => {
    await start()
    await agent.tool('Write', { file_path: join(dir, 'scratch.md') })
    write(thread().worktree!, '.nexgile/run/notes.md', 'a')
    await agent.bash('echo a > .nexgile/run/notes.md')
    expect(states()).toMatchObject({ plan: 'running', build: 'waits' })
    write(thread().worktree!, 'src/a.ts', 'a\nb')
    await agent.bash('printf "a\\nb" > src/a.ts')
    expect(states()).toMatchObject({ plan: 'not_possible: no_plan', build: 'running' })
    expect(step('build').numbers).toEqual({ files: 1, added: 2, removed: 0 })
  })

  it('the tests that run while it builds are shown at once', async () => {
    await start()
    await agent.read()
    await agent.report('plan')
    await agent.edit('src/basket.ts', 'a\n')
    await agent.bash('bun test', FAIL, true)
    expect(states()).toMatchObject({ build: 'running', tests: 'waits' })
    expect(step('tests').numbers).toMatchObject({ passed: 14, total: 22 })
  })

  it('reads the tests of a command that went on in the background', async () => {
    await start()
    await agent.edit('src/basket.ts', 'a\n')
    const file = join(dir, 'output.txt')
    writeFileSync(file, `${'line\n'.repeat(1000)}${PASS}`)
    chats.say('s1', { type: 'tool_start', toolUseId: 'b1', toolName: 'Bash', input: { command: 'bun test', run_in_background: true } })
    chats.say('s1', { type: 'shell_backgrounded', toolUseId: 'b1', shellId: 'sh1', command: 'bun test' })
    chats.say('s1', { type: 'task_completed', taskId: 'sh1', status: 'completed', outputFile: file })
    await settled()
    expect(step('tests').numbers).toMatchObject({ passed: 22, total: 22 })
  })
})

describe('done is what the app saw, not what is said', () => {
  const upToTests = async () => {
    await start()
    await agent.read()
    await agent.report('plan')
    await agent.edit('src/basket.ts', 'a\n')
    await agent.report('build')
  }

  it('a plan before two agents have read', async () => {
    await start()
    expect(await agent.report('plan')).toContain('the app saw none')
    await agent.read(undefined, { mode: 'code' })
    expect(await agent.report('plan')).toContain('the app saw none')
    await agent.read(undefined, { status: 'stopped' })
    expect(await agent.report('plan')).toContain('the app saw none')
    await agent.read([['src/basket.ts']])
    expect(await agent.report('plan')).toContain('only 1')
    expect(states()).toMatchObject({ plan: 'running', build: 'waits' })
  })

  it('a build that changed nothing', async () => {
    await start()
    await agent.read()
    await agent.report('plan')
    expect(await agent.report('build')).toContain('your branch changes no file yet')
    expect(states()).toMatchObject({ build: 'running' })
  })

  it('tests that nobody ran, that failed, that cannot be read, or that ran before the last change', async () => {
    await upToTests()
    expect(await agent.report('tests')).toContain('no run of the tests')
    await agent.bash('bun test', FAIL, true)
    expect(await agent.report('tests')).toContain('8 of 22 tests failed')
    // a few that pass do not stand for all of them
    await agent.bash('bun test src/basket.test.ts', '\n 8 pass\n 0 fail\nRan 8 tests across 1 file. [1ms]\n')
    expect(await agent.report('tests')).toContain('8 of 22 tests failed')
    await agent.bash('bun test', 'Something went by')
    expect(await agent.report('tests')).toContain('could not read how many passed')
    await agent.bash('bun test', PASS)
    await agent.edit('src/basket.ts', 'b\n')
    expect(await agent.report('tests')).toContain('files changed after the tests')
    expect(states()).toMatchObject({ tests: 'running', pull_request: 'waits' })
    // documents do not make them outdated, and neither does a commit
    await agent.bash('bun test', PASS)
    await agent.edit('README.md', 'a\n')
    agent.commit()
    expect(await agent.report('tests')).toContain('Recorded: tests is done')
  })

  it('an edit while the app still looks at what the tests ran on: they ran before it', async () => {
    await upToTests()
    chats.say('s1', { type: 'tool_start', toolUseId: 'x1', toolName: 'Bash', input: { command: 'bun test' } })
    chats.say('s1', { type: 'tool_result', toolUseId: 'x1', toolName: 'Bash', result: PASS })
    chats.say('s1', { type: 'tool_start', toolUseId: 'x2', toolName: 'Edit', input: { file_path: 'src/basket.ts' } })
    write(thread().worktree!, 'src/basket.ts', 'raced\n')
    chats.say('s1', { type: 'tool_result', toolUseId: 'x2', toolName: 'Edit', result: '' })
    await settled()
    expect(await agent.report('tests')).toContain('files changed after the tests')
  })

  it('an agent that never reports a step: they end with what is true', async () => {
    await start()
    await agent.edit('src/basket.ts', 'a\n')
    await agent.bash('bun test', FAIL, true)
    agent.commit()
    await agent.finish()
    expect(states()).toEqual({ plan: 'not_possible: no_plan', build: 'done', tests: 'failed: tests_failed', pull_request: 'failed: no_pull_request' })
  })

  it('work after the tests were reported makes them outdated when it finishes', async () => {
    await upToTests()
    await agent.bash('bun test', PASS)
    await agent.report('tests')
    await agent.edit('src/basket.ts', 'later\n')
    agent.commit()
    agent.push()
    agent.openPr()
    await agent.finish()
    expect(states()).toEqual({ plan: 'done', build: 'done', tests: 'not_possible: tests_outdated', pull_request: 'done' })
  })

  it('a pull request that does not have the last commit, and one whose push the host refused', async () => {
    await upToTests()
    agent.commit()
    agent.push()
    agent.openPr()
    await agent.edit('src/basket.ts', 'not pushed\n')
    agent.commit('more')
    await agent.finish()
    expect(states()).toMatchObject({ pull_request: 'failed: not_pushed' })
  })

  it('a push that the host refused says so; one that went through later takes it back', async () => {
    await upToTests()
    agent.commit()
    await agent.bash('git push -u origin HEAD', ' ! [remote rejected] HEAD -> b (protected branch hook declined)\nerror: failed to push some refs', true)
    await agent.finish()
    expect(states()).toMatchObject({ pull_request: 'failed: push_refused' })
    await service.runner.sendFromPerson('ws', slug(), thread().id, 'Try again')
    await agent.bash('git push -u origin HEAD', 'branch set up to track')
    agent.push()
    agent.openPr()
    await agent.finish()
    expect(states()).toMatchObject({ pull_request: 'done' })
  })

  it('a file that was left out of the commit: the pull request does not have the work', async () => {
    await upToTests()
    agent.commit()
    agent.push()
    agent.openPr()
    write(thread().worktree!, 'src/forgotten.ts', 'a\n')
    write(thread().worktree!, 'shot.png', 'a')
    await agent.finish()
    expect(states()).toMatchObject({ pull_request: 'failed: not_pushed' })
  })

  it('a step that cannot be done says why in the agent\'s words, and the run goes on; the app does not take back what it saw', async () => {
    await start()
    expect(await agent.report('plan', 'not_possible', 'No agents can be sent here.')).toContain('Now build it')
    await agent.edit('src/basket.ts', 'a\n')
    await agent.report('build')
    expect(await agent.report('tests', 'not_possible', 'This repository has no tests.')).toContain('Recorded')
    expect(step('tests')).toMatchObject({ state: 'not_possible', reason: 'no_tests', summary: 'This repository has no tests.' })
    agent.commit()
    agent.push()
    agent.openPr()
    await agent.finish()
    expect(states()).toEqual({ plan: 'not_possible: no_plan', build: 'done', tests: 'not_possible: no_tests', pull_request: 'done' })
    expect(step('tests').summary).toBe('This repository has no tests.')
  })

  it('tests that fail without the change too: said, but never done', async () => {
    await upToTests()
    await agent.bash('bun test', FAIL, true)
    await agent.report('tests', 'not_possible', 'Eight fail without this change too.')
    expect(step('tests')).toMatchObject({ state: 'failed', reason: 'tests_failed', summary: 'Eight fail without this change too.' })
  })

  it('a run that opens no pull request says so from the start', async () => {
    await start({ openPullRequest: false })
    expect(states()).toMatchObject({ pull_request: 'not_possible: not_wanted' })
    await agent.edit('src/basket.ts', 'a\n')
    agent.commit()
    await agent.finish()
    expect(states()).toMatchObject({ build: 'done', pull_request: 'not_possible: not_wanted' })
  })

  it('a pull request that is found later finishes the step', async () => {
    await upToTests()
    agent.commit()
    agent.push()
    github.down = true
    await agent.finish()
    expect(states()).toMatchObject({ pull_request: 'failed: no_pull_request' })
    github.down = false
    agent.openPr()
    await service.runner.refreshPr('ws', slug(), thread().id)
    await settled()
    expect(states()).toMatchObject({ pull_request: 'done' })
  })
})

describe('another round', () => {
  const ask = (round: number, text = 'Keep it for two weeks') => service.startWorkItemThread('ws', { folder, input: INPUT, change: { round, text, askedBy: 'Olivia Owner' } })

  it('a change goes to the same thread with who asked, and its steps begin again without a plan; what was spent stays', async () => {
    chats.spent = 1.2
    await goodRun()
    const before = thread()
    const answer = await ask(2)
    expect(answer).toEqual({ ok: true, projectId: expect.any(String) as never, threadId: before.id, branch: before.branch!, round: 2 })
    expect(readThreadsIndex(root, slug()).threads).toHaveLength(1)
    const sent = chats.sent.at(-1)!
    expect(sent).toMatchObject({ sessionId: 's1', text: 'Keep it for two weeks' })
    expect(sent.note).toContain('Olivia Owner looked at the result')
    expect(sent.note).toContain('round 2')
    expect(sent.note).toContain('push to the same branch')
    expect(states()).toEqual({ build: 'running', tests: 'waits', pull_request: 'waits' })
    expect(thread().runSteps).toMatchObject({ round: 2, asked: true, spentUsd: 1.2 })
    // nothing new yet, although the branch has the changes of the first round
    expect(await agent.report('build')).toContain('nothing changed since this round began')
    await agent.edit('src/basket.ts', 'export const week = 14\n')
    chats.spent = 1.5
    expect(await agent.report('build')).toContain('Recorded')
    await agent.bash('bun test', PASS)
    await agent.report('tests')
    agent.commit('two weeks')
    agent.push()
    await agent.finish()
    expect(states()).toEqual({ build: 'done', tests: 'done', pull_request: 'done' })
    expect(thread().runSteps!.steps.reduce((sum, s) => sum + s.costUsd, 0)).toBeCloseTo(0.3, 5)
  })

  it('that the thread had finished is never said of the round that begins', async () => {
    await goodRun()
    // the platform hears of a thread at most every two seconds: what is new after them is said at once
    for (let i = 0; i < 100 && heard.at(-1)?.state !== 'finished'; i++) await Bun.sleep(50)
    expect(heard.at(-1)).toMatchObject({ state: 'finished' })
    await Bun.sleep(2_100)
    const before = heard.length
    await ask(2)
    await Bun.sleep(2_100)
    const said = heard.slice(before).map(({ round = 1, state }) => `${round} ${state}`)
    expect(said).not.toContain('2 finished')
    expect(said.at(-1)).toBe('2 working')
  })

  it('a second round that changes nothing says so, and tests of the first do not count for it', async () => {
    await goodRun()
    await ask(2)
    await agent.finish()
    expect(states()).toEqual({ build: 'not_possible: nothing_changed', tests: 'not_possible: no_tests', pull_request: 'done' })
  })

  it('the same round twice, also at the same time, is taken once', async () => {
    await goodRun()
    const count = chats.sent.length
    const [one, two] = await Promise.all([ask(2), ask(2)])
    expect(one).toEqual(two)
    expect(await ask(2)).toEqual(one)
    expect(chats.sent.length).toBe(count + 1)
  })

  it('a thread that is gone, a round that is none, no words, and a paused project are refused, and nothing changes', async () => {
    expect(await ask(2)).toMatchObject({ ok: false, code: 'thread_gone' })
    await goodRun()
    for (const [round, text] of [[1, 'a'], [21, 'a'], [2.5, 'a'], [2, '  '], [2, 'a'.repeat(20_000)]] as const) expect(await ask(round, text)).toMatchObject({ ok: false, code: 'invalid_input' })
    await service.pauseProject('ws', slug())
    expect(await ask(2)).toMatchObject({ ok: false, code: 'paused' })
    expect(thread().runSteps).toMatchObject({ round: 1, ended: true })
  })

  it('a thread that was resolved and whose worktree went is there again for the change', async () => {
    await goodRun()
    await service.runner.resolveThread('ws', slug(), thread().id)
    expect(thread().worktreeRemovedAt).toBeTruthy()
    expect(await ask(2)).toMatchObject({ ok: true, round: 2 })
    await settled()
    expect(thread()).toMatchObject({ running: true })
    expect(thread().resolvedAt).toBeUndefined()
    // it is set up before the turn begins
    for (let i = 0; i < 100 && chats.sent.at(-1)!.text !== 'Keep it for two weeks'; i++) await Bun.sleep(50)
    expect(chats.sent.at(-1)!.text).toBe('Keep it for two weeks')
    expect(existsSync(join(thread().worktree!, '.nexgile/run/item.md'))).toBe(true)
    await agent.edit('src/basket.ts', 'export const week = 14\n')
    expect(await agent.report('build')).toContain('Recorded')
  })
})

describe('time, money and what the platform hears', () => {
  it('the cost of its sub-tasks is on the step and in the budget; the steps together are what it spent', async () => {
    await start()
    chats.spent = 0.4
    await agent.read()
    await agent.report('plan')
    chats.spent = 1.1
    await agent.edit('src/basket.ts', 'a\n')
    await agent.report('build')
    chats.spent = 1.4
    await agent.finish()
    const { steps, spentUsd } = thread().runSteps!
    expect(spentUsd).toBe(1.4)
    expect(steps.reduce((sum, s) => sum + s.costUsd, 0)).toBeCloseTo(1.4, 6)
    expect(step('plan').costUsd).toBeGreaterThan(0)
    expect(thread().budget?.spentUsd).toBe(1.4)
  })

  it('a thread at its budget rests in the middle of the build, and goes on with the same step once more is approved', async () => {
    await start()
    await agent.edit('src/basket.ts', 'a\n')
    chats.spent = 5.5
    chats.end('s1')
    await settled()
    expect(thread().budget?.ask).toBeTruthy()
    expect(step('build')).toMatchObject({ state: 'running' })
    expect(step('build').activeSince).toBeUndefined()
    await service.runner.answerBudget('ws', slug(), thread().id, true)
    expect(step('build').activeSince).toBeTruthy()
  })

  it('a question of the agent rests the step; its answer goes on with it', async () => {
    await start()
    await agent.edit('src/basket.ts', 'a\n')
    await agent.finish('blocked')
    expect(step('build')).toMatchObject({ state: 'running' })
    expect(step('build').activeSince).toBeUndefined()
    await service.runner.sendFromPerson('ws', slug(), thread().id, 'The first one')
    expect(step('build').activeSince).toBeTruthy()
  })

  it('two runs in one workspace: what one does is on no step of the other, and neither is its end', async () => {
    await start()
    await start({ input: { ...INPUT, item: { id: 'wi_3', key: 'SHOP-3', url: 'https://app.example.test/o/acme/specs/items/SHOP-3', runId: 'run_2' }, title: 'Empty the basket' } })
    const run = (key: string) => readThreadsIndex(root, slug()).threads.find(th => th.workItem?.key === key)!
    const of = (key: string) => Object.fromEntries(run(key).runSteps!.steps.map(s => [s.step, s.state]))
    expect(run('SHOP-2').worktree).not.toBe(run('SHOP-3').worktree)
    // the first plans and builds; the second only reads
    const first = run('SHOP-2'), second = run('SHOP-3')
    const act = async (th: ThreadRecord, name: string, input: Record<string, unknown>, result = '') => {
      const call = { toolUseId: `two${++agent.calls}`, toolName: name, input }
      chats.say(th.sessionId!, { type: 'tool_start', ...call })
      chats.say(th.sessionId!, { type: 'tool_result', ...call, result, isError: false })
      await settled()
    }
    write(first.worktree!, 'src/basket.ts', 'export const total = 2\n')
    await act(first, 'Edit', { file_path: join(first.worktree!, 'src/basket.ts') })
    await getThreadReportCallbacks(first.sessionId!)!.step!({ step: 'build', state: 'done', summary: 'It is kept.' })
    await act(first, 'Bash', { command: 'bun test' }, PASS)
    expect(of('SHOP-2')).toMatchObject({ build: 'done', tests: 'running' })
    expect(run('SHOP-2').runSteps!.steps.find(s => s.step === 'tests')!.numbers).toMatchObject({ passed: 22 })
    expect(of('SHOP-3')).toEqual({ plan: 'running', build: 'waits', tests: 'waits', pull_request: 'waits' })
    expect(run('SHOP-3').runSteps!.steps.every(s => Object.keys(s.numbers ?? {}).length === 0)).toBe(true)
    // the second is stopped: the first goes on
    await service.runner.stop('ws', slug(), second.id)
    await settled()
    expect(of('SHOP-3')).toMatchObject({ plan: 'stopped', build: 'waits' })
    expect(of('SHOP-2')).toMatchObject({ build: 'done', tests: 'running' })
  })

  it('stopped by a person: what was at work is stopped, what did not begin waits, and the branch stays', async () => {
    await start()
    await agent.edit('src/basket.ts', 'a\n')
    agent.commit()
    const { branch } = thread()
    await service.runner.stop('ws', slug(), thread().id)
    await settled()
    expect(states()).toEqual({ plan: 'not_possible: no_plan', build: 'stopped', tests: 'waits', pull_request: 'waits' })
    expect(git(folder, 'branch', '--list', branch!)).toContain(branch!)
  })

  it('failed: the step at work failed', async () => {
    await start()
    await agent.finish('failed')
    expect(states()).toMatchObject({ plan: 'failed', build: 'waits' })
  })

  it('the program ended after two agents had read: the plan still counts them', async () => {
    await start()
    await agent.read()
    service.workItemEvents?.dispose()
    service = makeService()
    chats.subtasks.clear()
    service.changed('ws', loadWorkspaceProjects(root)[0]!.config.id)
    await service.runner.sendFromPerson('ws', slug(), thread().id, 'Go on')
    expect(await agent.report('plan')).toContain('Recorded: plan is done')
    expect(step('plan').numbers).toMatchObject({ readers: 2, requirements: 1, filesRead: 2 })
  })

  it('the program ended in the middle: the time it was not there is on no step, and the steps go on', async () => {
    await start()
    await agent.edit('src/basket.ts', 'a\n')
    // two hours ago by the record, last heard of ten minutes later
    const long = new Date(Date.now() - 7_200_000)
    updateThreads(root, slug(), threads => {
      const build = threads[0]!.runSteps!.steps.find(s => s.step === 'build')!
      Object.assign(build, { startedAt: long.toISOString(), activeSince: long.toISOString() })
      threads[0]!.lastActivityAt = new Date(long.getTime() + 600_000).toISOString()
    })
    service.workItemEvents?.dispose()
    service = makeService()
    service.changed('ws', loadWorkspaceProjects(root)[0]!.config.id)
    expect(step('build').ms).toBe(600_000)
    expect(Date.now() - Date.parse(step('build').activeSince!)).toBeLessThan(10_000)
  })

  it('tells the platform the steps of the round with the plan once, at most every two seconds', async () => {
    await start()
    expect(told[0]).toMatchObject({ runId: 'run_1', threadId: thread().id, round: 1, workspaceId: 'ws' })
    await agent.read()
    await agent.report('plan')
    await agent.edit('src/basket.ts', 'a\n')
    const early = told.length
    await Bun.sleep(2_100)
    expect(told.length).toBeGreaterThan(early)
    expect(told.length).toBeLessThanOrEqual(3)
    expect(told.at(-1)).toMatchObject({ plan: '1. Keep it for a week' })
    expect(told.at(-1)!.steps.map(s => s.state)).toEqual(['done', 'running', 'waits', 'waits'])
    await agent.report('build')
    await Bun.sleep(2_100)
    expect(told.at(-1)!.steps.map(s => s.state)).toEqual(['done', 'done', 'running', 'waits'])
    expect(told.at(-1)).not.toHaveProperty('plan')
  })

  it('a repository that has a link where the documents go is not written through, and the run starts without them', async () => {
    mkdirSync(join(dir, 'elsewhere'))
    symlinkSync(join(dir, 'elsewhere'), join(folder, '.nexgile'))
    git(folder, 'add', '.')
    git(folder, 'commit', '-qm', 'link')
    git(folder, 'push', '-q', 'origin', 'main')
    expect(await start()).toMatchObject({ ok: true })
    expect(existsSync(join(dir, 'elsewhere', 'run'))).toBe(false)
    expect(chats.sent[0]!.text).toContain('give it the item\'s brief and criteria')
  })
})
