/**
 * #2305: a thread says "finished", and the app says beside it what it saw of the tests: they failed, they ran before the last change, or they never ran.
 * The thread hears it once while it can still run them, and its second word stands with what the app saw then.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ThreadsToolCallbacks } from '@nexgile/session-tools-core'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import type { RecordMessage } from '@nexgile/shared/look-back/types'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import { createProject, updateProject } from '@nexgile/shared/projects'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { COORDINATOR_NO_REPLY, readThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadsService } from './service'
import { testsOfWork } from './tests-of-work'
import { ThreadWorktrees } from './worktrees'

if (process.platform !== 'linux') setDefaultTimeout(30_000)

let dir: string
let shop: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

let next = 0
const tool = (toolName: string, toolInput: Record<string, unknown>, toolResult = '', isError = false): RecordMessage =>
  ({ id: `m${++next}`, role: 'tool', content: '', timestamp: next, toolName, toolInput, toolResult, isError })
const edit = (path: string) => tool('Edit', { file_path: path }, 'ok')
const GREEN = tool('Bash', { command: 'bun test' }, ' 3 pass\n 0 fail\nRan 3 tests across 1 file. [10.00ms]')
const RED = tool('Bash', { command: 'bun test' }, ' 2 pass\n 1 fail\nRan 3 tests across 1 file. [10.00ms]', true)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tests-of-work-'))
  shop = join(dir, 'shop')
  write(join(shop, 'package.json'), '{"name":"shop"}\n')
  write(join(shop, 'src/vat.ts'), 'export const vat = 19\n')
  write(join(shop, 'src/vat.test.ts'), 'test("vat", () => {})\n')
  write(join(shop, 'tools/package.json'), '{"name":"tools"}\n')
  write(join(shop, 'tools/print.ts'), 'console.log(1)\n')
  git(shop, 'init', '-q', '-b', 'main')
  git(shop, 'config', 'core.autocrlf', 'false')
  git(shop, 'add', '.')
  git(shop, 'commit', '-qm', 'init')
})
afterEach(async () => {
  forgetThreadSessions()
  removeTrustedFolder(shop)
  await removeFolder(dir)
})

describe('the tests of the work in a folder', () => {
  it('goes by what differs from the base, also where a command changed it', async () => {
    expect(await testsOfWork([], [{ folder: shop, base: 'main' }])).toBeNull()
    write(join(shop, 'src/vat.ts'), 'export const vat = 20\n')
    expect(await testsOfWork([], [{ folder: shop, base: 'main' }])).toMatchObject({ state: 'not_run' })
    expect(await testsOfWork([RED], [{ folder: shop, base: 'main' }])).toEqual({ state: 'failed', failed: 1, total: 3 })
    expect(await testsOfWork([RED, GREEN], [{ folder: shop, base: 'main' }])).toBeNull()
  })

  it('says nothing of a package that has no tests', async () => {
    write(join(shop, 'tools/print.ts'), 'console.log(2)\n')
    expect(await testsOfWork([], [{ folder: shop, base: 'main' }])).toBeNull()
    expect(await testsOfWork([], [{ folder: join(shop, 'tools'), base: 'main' }])).toBeNull()
  })

  it('knows a file that got another name, and a new one', async () => {
    renameSync(join(shop, 'src/vat.ts'), join(shop, 'src/tax.ts'))
    git(shop, 'add', '-A')
    const places = [{ folder: shop, base: 'main' }]
    expect(await testsOfWork([GREEN, edit(join(shop, 'src/tax.ts'))], places)).toMatchObject({ state: 'outdated' })
    git(shop, 'commit', '-qm', 'rename')
    write(join(shop, 'src/new.ts'), 'export {}\n')
    expect(await testsOfWork([GREEN, edit(join(shop, 'src/new.ts'))], places.map(place => ({ ...place, base: 'HEAD' })))).toMatchObject({ state: 'outdated' })
  })

  it('in a folder where others work too it goes by what the chat wrote', async () => {
    write(join(shop, 'src/vat.ts'), 'somebody else\n')
    expect(await testsOfWork([], [{ folder: shop }])).toBeNull()
    expect(await testsOfWork([edit(join(shop, 'src/vat.ts'))], [{ folder: shop }])).toMatchObject({ state: 'not_run' })
  })

  it('is silent for a folder that is no repository or is gone', async () => {
    const plain = join(dir, 'plain')
    write(join(plain, 'a.ts'), '')
    for (const folder of [plain, join(dir, 'gone')]) expect(await testsOfWork([edit(join(folder, 'a.ts'))], [{ folder }, { folder, base: 'main' }])).toBeNull()
  })
})

describe('a thread that reports finished', () => {
  const done = new Set<(evt: SessionCompletionEvent) => void>()
  const messages = new Map<string, RecordMessage[]>()
  const sent: string[] = []
  let starts: Parameters<ThreadsToolCallbacks['startThread']>[0] | null
  let service: ThreadsService
  let root: string

  beforeEach(() => {
    done.clear()
    messages.clear()
    sent.length = 0
    starts = null
    root = join(dir, 'workspace')
    const end = (sessionId: string, finalText: string) => { for (const listener of [...done]) listener({ sessionId, workspaceId: 'ws', reason: 'complete', finalText }) }
    let count = 0
    service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, defaultIsolation: 'worktree' }),
      onChanged: () => {},
      worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
      idleSweepMs: 0,
      sessions: {
        createSession: async (_: string, options?: CreateSessionOptions) => ({ id: `${options?.modeSlug === COORDINATOR_MODE_SLUG ? 'coord' : 'work'}-${++count}` }),
        getSession: async (id: string) => ({ id, isProcessing: false }),
        sendMessage: async (id: string) => {
          sent.push(id)
          if (!id.startsWith('coord')) return
          const start = starts
          starts = null
          if (start) await service.coordinator.toolCallbacksFor(id)!.startThread(start)
          end(id, COORDINATOR_NO_REPLY)
        },
        onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
          done.add(listener)
          return () => done.delete(listener)
        },
        onSessionActivity: () => () => {},
        cancelProcessing: async () => {},
        isWaitingForPerson: () => false,
        getSessionSnapshot: (id: string) => ({ id, messages: [] }),
        messagesInMemory: (id: string) => messages.get(id) ?? [],
        setSessionThinkingLevel: () => {},
      } as never,
    })
    addTrustedFolder(shop)
  })

  async function start() {
    const project = createProject(root, { name: 'Shop', workingDirectory: shop })
    updateProject(root, project.slug, { threadSettings: { startPolicy: 'start' } })
    starts = { title: 'Raise VAT', task: 'Raise VAT to 20.' }
    service.coordinator.postMessage('ws', project.id, 'Please')
    await service.coordinator.idle('ws', project.id)
    const thread = () => readThreadsIndex(root, project.slug).threads[0]!
    for (let tries = 0; !(thread()?.sessionId && sent.includes(thread().sessionId!)); tries++) {
      if (tries > 1000) throw new Error('the thread did not start')
      await Bun.sleep(5)
    }
    const { sessionId, worktree } = thread()
    return {
      worktree: worktree!,
      saw: (...list: RecordMessage[]) => messages.set(sessionId!, list),
      report: async (input: Record<string, unknown> = {}) => (await getThreadReportCallbacks(sessionId!)!.report({ outcome: 'finished', summary: 'VAT is 20 now.', did: 'Changed it.', ...input } as never)).message,
      recorded: async () => {
        for (const listener of [...done]) listener({ sessionId: sessionId!, workspaceId: 'ws', reason: 'complete', finalText: 'Done.' })
        while (!thread().lastReport) await Bun.sleep(5)
        return thread().lastReport!.report
      },
    }
  }

  it('hears once that no test ran, runs them, and its second report says nothing of it', async () => {
    const thread = await start()
    const change = edit(join(thread.worktree, 'src/vat.ts'))
    write(join(thread.worktree, 'src/vat.ts'), 'export const vat = 20\n')
    thread.saw(change)
    const first = await thread.report()
    expect(first).toContain('There are tests for what was changed, but the app saw no run of them.')
    expect(first).toContain('Then call report_to_project once more.')
    expect(first).not.toContain('End your turn now.')
    thread.saw(change, GREEN)
    expect(await thread.report()).toEndWith('End your turn now.')
    expect((await thread.recorded()).appChecks).toBeUndefined()
  })

  it('is told once only, and what still holds stands on its report', async () => {
    const thread = await start()
    write(join(thread.worktree, 'src/vat.ts'), 'export const vat = 20\n')
    thread.saw(edit(join(thread.worktree, 'src/vat.ts')), RED)
    expect(await thread.report()).toContain('In the last run of the tests that the app saw, 1 of 3 failed.')
    expect(await thread.report({ summary: 'VAT is 20 now. One test fails for another reason.' })).toEndWith('End your turn now.')
    const report = await thread.recorded()
    expect(report.outcome).toBe('finished')
    expect(report.appChecks).toEqual([{ kind: 'tests_failed', note: 'In the last run of the tests that the app saw, 1 of 3 failed.' }])
  })

  it('is asked nothing when it changed no code, is not finished, or tested its last change', async () => {
    const thread = await start()
    write(join(thread.worktree, 'README.md'), '# Shop\n')
    expect(await thread.report()).toEndWith('End your turn now.')
    write(join(thread.worktree, 'src/vat.ts'), 'export const vat = 20\n')
    expect(await thread.report({ outcome: 'blocked' })).toEndWith('End your turn now.')
    thread.saw(edit(join(thread.worktree, 'src/vat.ts')), GREEN)
    expect(await thread.report()).toEndWith('End your turn now.')
    expect((await thread.recorded()).appChecks).toBeUndefined()
  })
})
