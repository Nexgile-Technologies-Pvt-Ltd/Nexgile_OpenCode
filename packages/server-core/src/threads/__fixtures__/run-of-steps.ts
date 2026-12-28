/**
 * A cloud run with steps, for tests (CWK-2, CWK-3): a real repository and its origin, a chat that the test writes, a GitHub that the test
 * keeps, and the agent of the thread as the test plays it. `useRunOfSteps()` in a test file gives each test one of its own; `chats`,
 * `github`, `service`, `told` and `heard` are those of the test that runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { readThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import type { RunStepName } from '@nexgile/shared/threads/run-steps'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { StartWorkItemThreadRequest, WorkItemThreadInput } from '@nexgile/shared/threads/work-items'
import type { SessionSubtask } from '../../handlers/session-manager-interface'
import { ThreadGitHub } from '../github'
import { ThreadsService } from '../service'
import { Chats, GitHub } from '../threads.test-support'
import type { WorkItemThreadChanged, WorkItemThreadStepsChanged } from '../work-item-events'
import { ThreadWorktrees } from '../worktrees'

const REMOTE = 'https://github.com/acme/shop.git'
export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

export let dir: string
export let root: string
export let folder: string
export let chats: Chats
export let github: GitHub
export let service: ThreadsService
export let told: WorkItemThreadStepsChanged[]
export let heard: WorkItemThreadChanged[]
/** CWK-7: the model connections that the workspace has. */
export const connections = new Set<string>()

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
    hasConnection: (slug: string) => connections.has(slug),
    workItemChanged: (change: WorkItemThreadChanged) => { heard.push(change) },
    workItemStepsChanged: (steps: WorkItemThreadStepsChanged) => { told.push(steps) },
  } as never)
}

/** The program starts again: another service with the same threads. */
export function startAgain(): void {
  service = makeService()
}

/** A checkout with one commit and its origin, made once and copied for each test. */
let made: string

/** Gives each test of a file a repository, a chat, a GitHub and a service of its own. */
export function useRunOfSteps(): void {
  setDefaultTimeout(process.platform === 'win32' ? 60_000 : 20_000)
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
}

export function write(at: string, path: string, text: string): void {
  mkdirSync(dirname(join(at, path)), { recursive: true })
  writeFileSync(join(at, path), text)
}

export const INPUT: WorkItemThreadInput = {
  item: { id: 'wi_2', key: 'SHOP-2', url: 'https://app.example.test/o/acme/specs/items/SHOP-2', runId: 'run_1' },
  title: 'Keep a basket for a week',
  brief: '# SHOP-2\n\nA basket is kept for a week.',
  acceptance: ['A basket is there after six days', 'It is gone after eight'],
  repository: 'acme/shop',
  requestedBy: 'Olivia Owner',
}
export const start = (over: Partial<StartWorkItemThreadRequest> = {}) =>
  service.startWorkItemThread('ws', { folder, input: INPUT, openPullRequest: true, budgetUsd: 5, steps: true, ...over } as StartWorkItemThreadRequest)
export const slug = () => loadWorkspaceProjects(root)[0]!.config.slug
export const thread = (): ThreadRecord => readThreadsIndex(root, slug()).threads[0]!
export const step = (name: RunStepName) => thread().runSteps!.steps.find(s => s.step === name)!
export const states = () => Object.fromEntries(thread().runSteps!.steps.map(s => [s.step, s.reason ? `${s.state}: ${s.reason}` : s.state]))
export const settled = () => service.runner.settled()

/** The thread's agent, as the test plays it. */
export const agent = {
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
  async report(name: string, state: 'done' | 'not_possible' = 'done', summary = `The ${name} is over.`, plan = name === 'plan' ? '1. Keep it for a week' : undefined, answers?: Array<{ finding: number; because: string }>): Promise<string> {
    return (await getThreadReportCallbacks('s1')!.step!({ step: name as 'plan', state, summary, ...(plan ? { plan } : {}), ...(answers ? { answers } : {}) })).message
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
    // CWK-3: its change may be checked first
    while (thread().checking) await Bun.sleep(5)
    await settled()
    await settled()
  },
}
export const PASS = '\n 22 pass\n 0 fail\nRan 22 tests across 3 files. [12.00ms]\n'
export const FAIL = '\n 14 pass\n 8 fail\nRan 22 tests across 3 files. [12.00ms]\n'

/** Up to the pull request, as a run goes that has nothing to complain about. */
export async function goodRun(): Promise<void> {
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

