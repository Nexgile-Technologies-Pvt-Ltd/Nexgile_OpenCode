/**
 * THR-11 (#152): **Move This Chat to a Thread** and **Move back to my folder**, through the
 * threads service, against a real git repository and a stand-in for the sessions.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { readProjectChat, readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import { threadMoveRef } from '@nexgile/shared/threads/review'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadsService } from './service'
import { ThreadWorktrees } from './worktrees'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// A test here runs git dozens of times; each run takes ~60ms on Windows, a few ms elsewhere
if (process.platform === 'win32') setDefaultTimeout(30_000)

let dir: string
let repo: string
let root: string
let worktrees: ThreadWorktrees

interface FakeChat { id: string; name: string; workingDirectory: string; projectId?: string | null; parentSessionId?: string; isProcessing?: boolean }

class FakeSessions {
  readonly chats = new Map<string, FakeChat>()
  readonly sent = new Map<string, string[]>()
  /** Who the latest message to each chat is from (`SendMessageOptions.sender`). */
  readonly from = new Map<string, string | undefined>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async () => { throw new Error('not in these tests') },
    sendMessage: async (sessionId: string, message: string, _a?: unknown, _s?: unknown, options?: { sender?: string }) => { this.from.set(sessionId, options?.sender); this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), message]) },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
    getSessionSnapshot: (id: string) => this.chats.get(id),
    getSessionWorkingDirectory: (id: string) => this.chats.get(id)?.workingDirectory,
    updateWorkingDirectory: (id: string, path: string) => { this.chats.get(id)!.workingDirectory = path },
    setSessionProjectId: async (id: string, projectId: string | null) => { this.chats.get(id)!.projectId = projectId },
    renameSession: async () => {},
  }
  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText } as SessionCompletionEvent)
  }
}

let sessions: FakeSessions
let service: ThreadsService

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr11-move-')))
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  sh(repo, ['config', 'core.autocrlf', 'false'])
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  root = join(dir, 'workspace')
  worktrees = new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') })
  sessions = new FakeSessions()
  service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    onChanged: () => {},
    sessions: sessions.api as never,
    worktrees,
  })
})

afterEach(async () => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  // On Windows a git the code started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await Bun.sleep(100)
    }
  }
})

function chat(over: Partial<FakeChat> = {}): FakeChat {
  const c: FakeChat = { id: `s${sessions.chats.size + 1}`, name: 'Fix the login', workingDirectory: repo, ...over }
  sessions.chats.set(c.id, c)
  return c
}

describe('Move This Chat to a Thread', () => {
  it('is refused while the project is paused, and once the daily cap is reached (THR-24)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    writeFileSync(join(repo, 'new.ts'), 'new\n')
    const c = chat()
    await service.pauseProject('ws', project.id)
    expect(await service.moveChatToThread('ws', c.id, project.id, [])).toEqual({ outcome: 'refused', reason: 'failed', detail: '"Shop" is paused. Resume it to move a chat into it.' })
    await service.resumeProject('ws', project.id)

    // One thread made today, with a cap of 1: the move would be a second.
    const capped = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      onChanged: () => {},
      sessions: sessions.api as never,
      worktrees,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, dailyCap: 1 }),
    })
    updateThreads(root, project.slug, threads => {
      threads.push({ id: 'thr_today', title: 'Earlier', task: 'x', createdAt: new Date().toISOString(), folder: repo, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [] })
    })
    const refused = await capped.moveChatToThread('ws', c.id, project.id, [])
    expect(refused).toMatchObject({ outcome: 'refused', reason: 'failed' })
    expect(refused.outcome === 'refused' && refused.detail).toContain('The daily cap is reached: 1 new thread a day')
    // Nothing moved.
    expect(readFileSync(join(repo, 'new.ts'), 'utf8')).toBe('new\n')
    expect(readThreadsIndex(root, project.slug).threads.map(t => t.id)).toEqual(['thr_today'])
  })

  it('offers the projects holding the chat\'s folder, and refuses what cannot move', async () => {
    expect(await service.getMoveTargets('ws', chat().id)).toMatchObject({ projects: [], refusal: 'no_project', branch: 'main' })
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const other = createProject(root, { name: 'Elsewhere', workingDirectory: join(dir, 'elsewhere') })
    const targets = await service.getMoveTargets('ws', chat().id)
    expect(targets).toEqual({ projects: [{ id: project.id, slug: project.slug, name: 'Shop' }], folder: repo, branch: 'main' })
    expect(targets.projects.some(p => p.id === other.id)).toBe(false)
    // A chat in a subfolder belongs to the project too.
    mkdirSync(join(repo, 'web'))
    expect((await service.getMoveTargets('ws', chat({ workingDirectory: join(repo, 'web') }).id)).projects).toHaveLength(1)
    // Two projects hold it: the one with the nearest folder is offered first, or the chat's own.
    createProject(root, { name: 'Web', workingDirectory: join(repo, 'web') })
    const names = async (projectId?: string) => (await service.getMoveTargets('ws', chat({ workingDirectory: join(repo, 'web'), projectId }).id)).projects.map(p => p.name)
    expect(await names()).toEqual(['Web', 'Shop'])
    expect(await names(project.id)).toEqual(['Shop', 'Web'])

    expect((await service.getMoveTargets('ws', chat({ parentSessionId: 'p' }).id)).refusal).toBe('subtask')
    expect((await service.getMoveTargets('ws', chat({ isProcessing: true }).id)).refusal).toBe('working')
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    expect((await service.getMoveTargets('ws', chat({ workingDirectory: plain }).id)).refusal).toBe('not_git')
    expect((await service.getMoveTargets('ws', chat({ workingDirectory: join(dir, 'missing') }).id)).refusal).toBe('no_folder')
    sh(repo, ['checkout', '-q', '--detach'])
    expect((await service.getMoveTargets('ws', chat().id)).refusal).toBe('no_branch')
  })

  it('moves the chat and its folder\'s changes into a worktree from the folder\'s branch; the folder is left clean', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    sh(repo, ['checkout', '-qb', 'feature'])
    writeFileSync(join(repo, 'app.ts'), 'export const a = 2\n')
    writeFileSync(join(repo, 'new.ts'), 'new\n')
    const c = chat()

    // Refused while a moved file is unsaved in an editor; nothing changes.
    expect(await service.moveChatToThread('ws', c.id, project.id, [join(repo, 'new.ts')])).toEqual({ outcome: 'refused', reason: 'unsaved', files: ['new.ts'] })
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(0)
    expect(readFileSync(join(repo, 'new.ts'), 'utf8')).toBe('new\n')

    const moved = await service.moveChatToThread('ws', c.id, project.slug, [])
    if (moved.outcome !== 'moved') throw new Error(`refused: ${JSON.stringify(moved)}`)
    expect(moved.files.sort()).toEqual(['app.ts', 'new.ts'])
    const thread = readThreadsIndex(root, project.slug).threads[0]!
    expect(thread).toMatchObject({ id: moved.threadId, title: 'Fix the login', sessionId: c.id, base: 'feature', isolation: 'worktree', movedFromChat: { folder: repo } })
    expect(thread.branch).toMatch(/^nexgile\/thread-[0-9a-f]{8}\/fix-the-login$/)
    // The changes are in the worktree, uncommitted, and saved in the repository.
    expect(readFileSync(join(thread.worktree!, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(readFileSync(join(thread.worktree!, 'new.ts'), 'utf8')).toBe('new\n')
    expect(sh(thread.worktree!, ['status', '--porcelain'])).not.toBe('')
    expect(sh(repo, ['show', `${threadMoveRef(thread.id)}:new.ts`])).toBe('new')
    // The folder is back as its branch has it.
    expect(sh(repo, ['status', '--porcelain'])).toBe('')
    expect(sh(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feature')
    // The chat is the project's now and works in the worktree.
    expect(c.projectId).toBe(project.id)
    expect(c.workingDirectory).toBe(thread.workDir!)
    const events = readProjectChat(root, project.slug)
    expect(events.some(e => e.kind === 'event' && e.event === 'moved_to_thread' && e.threadId === thread.id)).toBe(true)
    expect(events.some(e => e.kind === 'thread_card' && e.threadId === thread.id)).toBe(true)
    // It carries on as the thread, told where it works and how it reports.
    await waitFor(() => (sessions.sent.get(c.id)?.length ?? 0) > 0)
    const told = sessions.sent.get(c.id)![0]!
    expect(sessions.from.get(c.id)).toBe('app')
    expect(told).toContain(thread.worktree!)
    expect(told).toContain('report_to_project')
    expect(readThreadsIndex(root, project.slug).threads[0]!.running).toBe(true)
    // Where its turn started was kept before the message went out (Last turn in Review changes).
    const start = readThreadsIndex(root, project.slug).threads[0]!.turnStart
    expect(start?.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(sh(thread.worktree!, ['show', `${start!.commit}:new.ts`])).toBe('new')
    // A thread's chat is not offered again.
    expect((await service.getMoveTargets('ws', c.id)).refusal).toBe('in_project')
  })

  it('sets the new worktree up before the chat works in it: the setup command runs there (THR-05)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const setupCommand = process.platform === 'win32' ? 'ping -n 2 127.0.0.1 > nul && echo set > .setup-ran' : 'sleep 0.3 && echo set > .setup-ran'
    updateProject(root, project.slug, { environment: { setupCommand } })
    sessions.chats.set('chat', { id: 'chat', name: 'Fix the cart', workingDirectory: repo })

    const result = await service.moveChatToThread('ws', 'chat', project.slug)
    if (result.outcome !== 'moved') throw new Error('not moved')
    const thread = () => readThreadsIndex(root, project.slug).threads.find(t => t.id === result.threadId)!
    // The move is done at once; the chat gets its message once its worktree is set up
    expect(thread().setup?.state).toBe('running')
    expect(sessions.sent.get('chat')).toBeUndefined()
    for (let i = 0; i < 200 && !sessions.sent.get('chat'); i++) await Bun.sleep(25)
    expect(sessions.sent.get('chat')?.[0]).toContain('is now the thread "Fix the cart"')
    expect(thread().setup?.state).toBe('done')
    expect(existsSync(join(thread().workDir!, '.setup-ran'))).toBe(true)
    expect(existsSync(join(repo, '.setup-ran'))).toBe(false)
  })

  it('moves back to the folder: the work is applied there and the thread is resolved, its branch kept', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    writeFileSync(join(repo, 'app.ts'), 'export const a = 2\n')
    const c = chat()
    const moved = await service.moveChatToThread('ws', c.id, project.id)
    if (moved.outcome !== 'moved') throw new Error('expected a move')
    await waitFor(() => (sessions.sent.get(c.id)?.length ?? 0) > 0)
    let thread = readThreadsIndex(root, project.slug).threads[0]!
    expect(await service.moveBackToFolder('ws', project.id, thread.id)).toEqual({ outcome: 'refused', reason: 'working' })
    sessions.end(c.id)
    await waitFor(() => !readThreadsIndex(root, project.slug).threads[0]!.running)

    writeFileSync(join(thread.worktree!, 'more.ts'), 'more\n')
    sh(thread.worktree!, ['add', '.'])
    sh(thread.worktree!, ['commit', '-qm', 'thread work'])
    // An edit of the same file in the folder blocks it, named.
    writeFileSync(join(repo, 'more.ts'), 'mine\n')
    expect(await service.moveBackToFolder('ws', project.id, thread.id)).toEqual({ outcome: 'refused', reason: 'local_edits', files: ['more.ts'] })
    rmSync(join(repo, 'more.ts'))

    const back = await service.moveBackToFolder('ws', project.id, thread.id)
    expect(back).toEqual({ outcome: 'applied', files: ['app.ts', 'more.ts'] })
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(readFileSync(join(repo, 'more.ts'), 'utf8')).toBe('more\n')
    thread = readThreadsIndex(root, project.slug).threads[0]!
    expect(thread.movedToFolderAt).toBeString()
    expect(thread.resolvedAt).toBeString()
    expect(c.projectId).toBeNull()
    expect(c.workingDirectory).toBe(repo)
    expect(sh(repo, ['rev-parse', '--verify', thread.branch!])).toMatch(/^[0-9a-f]{40}$/)
    expect(readProjectChat(root, project.slug).some(e => e.kind === 'event' && e.event === 'moved_to_folder')).toBe(true)
    await waitFor(() => (sessions.sent.get(c.id)?.length ?? 0) > 1)
    expect(sessions.sent.get(c.id)!.at(-1)).toContain(`in the person's folder, ${repo}`)
    // The app's words, so the chat draws no bubble of the person's for them
    expect(sessions.from.get(c.id)).toBe('app')
    // Back in the folder, it can move again.
    expect((await service.getMoveTargets('ws', c.id)).refusal).toBeUndefined()
  })

  it('applies a thread\'s work to the folder without moving its chat', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    writeFileSync(join(repo, 'app.ts'), 'export const a = 2\n')
    const c = chat()
    const moved = await service.moveChatToThread('ws', c.id, project.id)
    if (moved.outcome !== 'moved') throw new Error('expected a move')
    updateThreads(root, project.slug, threads => { threads[0]!.running = undefined })
    const thread = readThreadsIndex(root, project.slug).threads[0]!
    const changes = await service.getThreadChanges('ws', project.id, thread.id)
    expect(changes.files.map(f => f.path)).toEqual(['app.ts'])
    expect(await service.applyToFolder('ws', project.id, thread.id)).toEqual({ outcome: 'applied', files: ['app.ts'] })
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(existsSync(thread.worktree!)).toBe(true)
    expect(c.projectId).toBe(project.id)
  })
})

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting')
    await new Promise(r => setTimeout(r, 10))
  }
}
