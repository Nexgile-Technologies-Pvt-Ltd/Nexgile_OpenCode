/**
 * THR-13 (#154): a thread across several repositories and a thread that asks for another folder,
 * against real git repositories and a GitHub CLI played by the test.
 *
 * - A thread over two repositories gets a worktree and branch in each, names both in its first
 *   message, and its two pull requests link each other; resolving removes both worktrees and
 *   Reopen brings both back.
 * - A folder request waits for the person (Needs you, its place freed) and the thread cannot read
 *   the folder before Allow; Allow reading opens it to reads, Allow changes gives a worktree and
 *   branch in that repository, Deny gives nothing. Only the person's answer counts.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadBranches, getThreadFolderAccess, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { foldersBeside, mayChangeFolder, normalFolder, threadFolderRefusal } from '@nexgile/shared/threads/folders'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadGitHub, type CommandRunner } from './github'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadWorktrees } from './worktrees'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// A test here runs git dozens of times; each run takes ~60ms on Windows, a few ms elsewhere
if (process.platform === 'win32') setDefaultTimeout(30_000)

/** A pull request as the fake `gh` keeps it, in one of two repositories. */
interface FakePr { repo: string; number: number; headRefName: string; title: string; body: string }

/** GitHub as `gh` answers for acme/api and acme/web (told apart by the folder's `origin`); `git` runs for real. */
class FakeGitHub {
  readonly prs: FakePr[] = []
  readonly edits: Array<{ repo: string; number: number; body: string }> = []
  open(repo: string, head: string, body = ''): FakePr {
    const pr: FakePr = { repo, number: this.prs.filter(p => p.repo === repo).length + 1, headRefName: head, title: head, body }
    this.prs.push(pr)
    return pr
  }
  private repoOf(cwd: string): string {
    const url = spawnSync('git', ['config', '--get', 'remote.origin.url'], { cwd, encoding: 'utf8' }).stdout.trim()
    return /github\.com\/(.+?)(?:\.git)?$/.exec(url)?.[1] ?? ''
  }
  readonly run: CommandRunner = async (command, args, { cwd, input }) => {
    if (command === 'git') {
      const result = spawnSync('git', [...args], { cwd, encoding: 'utf8' })
      return { code: result.status, stdout: result.stdout, stderr: result.stderr }
    }
    const view = (pr: FakePr) => ({ number: pr.number, headRefName: pr.headRefName, baseRefName: 'main', title: pr.title, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [], url: `https://github.com/${pr.repo}/pull/${pr.number}` })
    const named = () => {
      const repo = args[args.indexOf('-R') + 1]!
      return this.prs.find(p => p.repo === repo && p.number === Number(args[2]))
    }
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1]
      const repo = this.repoOf(cwd)
      return { code: 0, stdout: JSON.stringify(this.prs.filter(pr => pr.repo === repo && pr.headRefName === head).map(view)), stderr: '' }
    }
    if (args[0] === 'pr' && args[1] === 'view' && args.includes('body')) {
      const pr = named()
      return pr ? { code: 0, stdout: JSON.stringify({ body: pr.body }), stderr: '' } : { code: 1, stdout: '', stderr: 'no such PR' }
    }
    if (args[0] === 'pr' && args[1] === 'edit') {
      const pr = named()
      if (!pr) return { code: 1, stdout: '', stderr: 'no such PR' }
      pr.body = input ?? ''
      this.edits.push({ repo: pr.repo, number: pr.number, body: pr.body })
      return { code: 0, stdout: '', stderr: '' }
    }
    return { code: 1, stdout: '', stderr: `unknown command: gh ${args.join(' ')}` }
  }
}

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent = new Map<string, string[]>()
  /** Each session's extra folders. */
  readonly extra = new Map<string, string[]>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}-${Math.random().toString(36).slice(2, 8)}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: async (sessionId: string, message: string) => { this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), message]) },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
    getSessionSnapshot: (sessionId: string) => ({ id: sessionId, additionalDirectories: this.extra.get(sessionId) }),
    setSessionAdditionalDirectories: (sessionId: string, dirs: string[]) => { this.extra.set(sessionId, dirs); return dirs },
  } as unknown as ThreadRunnerSessions
  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
  last(sessionId: string): string {
    return this.sent.get(sessionId)?.at(-1) ?? ''
  }
}

let dir: string
let work: string
let root: string
let github: FakeGitHub
let sessions: FakeSessions
let runner: ThreadRunner

/** A git repository at `path` with one commit, whose origin is github.com/acme/<name> (a local bare repository underneath). */
function makeRepo(path: string, name: string): void {
  const origin = join(dir, `${name}.git`)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  mkdirSync(path, { recursive: true })
  sh(path, ['init', '-q', '-b', 'main'])
  sh(path, ['config', 'user.email', 'dev@example.com'])
  sh(path, ['config', 'user.name', 'Dev'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  sh(path, ['config', 'core.autocrlf', 'false'])
  const remote = `https://github.com/acme/${name}.git`
  sh(path, ['config', `url.${origin}.insteadOf`, remote])
  writeFileSync(join(path, 'README.md'), `# ${name}\n`)
  sh(path, ['add', '.'])
  sh(path, ['commit', '-qm', 'init'])
  sh(path, ['remote', 'add', 'origin', remote])
  sh(path, ['push', '-q', '-u', 'origin', 'main'])
}

beforeEach(() => {
  // The long form git gives too (a Windows temp path can be an 8.3 short name, ADMINI~1)
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'thr13-')))
  work = join(dir, 'work')
  makeRepo(join(work, 'api'), 'api')
  makeRepo(join(work, 'web'), 'web')
  makeRepo(join(dir, 'lib'), 'lib')
  mkdirSync(join(dir, 'notes'))
  root = join(dir, 'workspace')
  github = new FakeGitHub()
  sessions = new FakeSessions()
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 1 }),
      changed: () => {},
      isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
      github: new ThreadGitHub(github.run),
      retries: false,
    },
    (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
  )
})

afterEach(async () => {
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

const add = (slug: string, title: string, over: Partial<ThreadRecord> = {}): ThreadRecord => {
  const th: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date().toISOString(), folder: join(work, 'api'), isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over }
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  return th
}
const get = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!

/** Commits a file in a worktree and pushes its branch. */
function commitAndPush(worktree: string, branch: string, file: string): void {
  writeFileSync(join(worktree, file), 'export {}\n')
  sh(worktree, ['add', file])
  sh(worktree, ['commit', '-qm', `add ${file}`])
  sh(worktree, ['push', '-q', 'origin', `${branch}:${branch}`])
}

describe('a thread across several repositories', () => {
  it('works in a worktree in each and opens two pull requests that link each other', async () => {
    const project = createProject(root, { name: 'Store', workingDirectory: work })
    const thread = add(project.slug, 'Items end to end', { repoFolders: [join(work, 'web')] })
    await runner.schedule('ws', project.id)

    const started = get(project.slug, thread.id)
    expect(threadState(started)).toBe('working')
    expect(started.worktree && existsSync(started.worktree)).toBe(true)
    expect(started.repos).toHaveLength(1)
    const web = started.repos![0]!
    // The app keeps folders with `/` (normalFolder); on macOS and Linux that changes nothing
    expect(web.folder).toBe(normalFolder(join(work, 'web')))
    expect(existsSync(web.worktree)).toBe(true)
    expect(sh(web.worktree, ['branch', '--show-current'])).toBe(web.branch)
    const first = sessions.sent.get(started.sessionId!)![0]!
    expect(first).toContain('## Your other repositories')
    expect(first).toContain(`- ${normalFolder(join(work, 'web'))}: work in ${web.worktree}, on the branch \`${web.branch}\``)
    // It works in both: the web worktree is one of its own folders.
    const access = getThreadFolderAccess(started.sessionId!)!
    expect(access.own).toContain(normalFolder(web.worktree))
    // HND-07: auto mode lets the reviewer decide only the landing push of these, its own branches
    expect(getThreadBranches(started.sessionId!)).toEqual({ branches: [...new Set([started.branch!, web.branch])], worktrees: [started.worktree!, web.worktree] })

    // The thread commits in each, pushes and opens a PR in each.
    commitAndPush(started.worktree!, started.branch!, 'items.ts')
    commitAndPush(web.worktree, web.branch, 'items-view.ts')
    github.open('acme/api', started.branch!, 'The items API.')
    github.open('acme/web', web.branch, 'The items page.')
    await getThreadReportCallbacks(started.sessionId!)!.report({ outcome: 'finished', summary: 'Items API and page, one PR each.', did: 'Two PRs.' })
    sessions.end(started.sessionId!)
    await runner.refreshPr('ws', project.id, thread.id)

    const done = get(project.slug, thread.id)
    expect(done.pr?.url).toBe('https://github.com/acme/api/pull/1')
    expect(done.repos![0]!.pr?.url).toBe('https://github.com/acme/web/pull/1')
    const cards = readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')
    expect(cards.map(c => c.kind === 'pr_card' ? [c.url, c.repo] : [])).toEqual([
      ['https://github.com/acme/api/pull/1', undefined],
      ['https://github.com/acme/web/pull/1', normalFolder(join(work, 'web'))],
    ])
    // Each body links the other, and keeps its own words.
    const api = github.prs.find(p => p.repo === 'acme/api')!
    const page = github.prs.find(p => p.repo === 'acme/web')!
    expect(api.body).toContain('The items API.')
    expect(api.body).toContain('- acme/web#1: https://github.com/acme/web/pull/1')
    expect(page.body).toContain('- acme/api#1: https://github.com/acme/api/pull/1')
    // Looking again changes nothing.
    const edits = github.edits.length
    await runner.refreshPr('ws', project.id, thread.id)
    expect(github.edits.length).toBe(edits)

    // Resolve removes both worktrees; Reopen brings both back.
    await runner.resolveThread('ws', project.id, thread.id)
    const resolved = get(project.slug, thread.id)
    expect(resolved.worktreeRemovedAt).toBeDefined()
    expect(resolved.repos![0]!.removedAt).toBeDefined()
    expect(existsSync(web.worktree)).toBe(false)
    await runner.reopenThread('ws', project.id, thread.id)
    const reopened = get(project.slug, thread.id)
    expect(reopened.repos![0]!.removedAt).toBeUndefined()
    expect(existsSync(web.worktree)).toBe(true)

    // Resolved again, the person's message reopens it: both worktrees are back before it reads it.
    await runner.resolveThread('ws', project.id, thread.id)
    expect(existsSync(started.worktree!)).toBe(false)
    expect(existsSync(web.worktree)).toBe(false)
    expect(await runner.sendFromPerson('ws', project.id, thread.id, 'Add paging to both.')).toBe('resumed')
    const end = Date.now() + 10_000
    while (!sessions.sent.get(started.sessionId!)?.includes('Add paging to both.')) {
      if (Date.now() > end) throw new Error('the words never reached the thread')
      await new Promise(r => setTimeout(r, 20))
    }
    const again = get(project.slug, thread.id)
    expect(again.resolvedAt).toBeUndefined()
    expect(again.worktreeRemovedAt).toBeUndefined()
    expect(again.repos![0]!.removedAt).toBeUndefined()
    expect(existsSync(started.worktree!)).toBe(true)
    expect(existsSync(web.worktree)).toBe(true)
  })
})

describe('the setup command across several repositories', () => {
  it('runs in the thread\'s worktree and in each of its other repositories\' worktrees', async () => {
    const project = createProject(root, { name: 'Store', workingDirectory: work })
    updateProject(root, project.slug, { environment: { setupCommand: 'echo set > .setup-ran' } })
    const thread = add(project.slug, 'Items end to end', { repoFolders: [join(work, 'web')] })
    await runner.schedule('ws', project.id)
    const until = async (check: () => boolean) => {
      const end = Date.now() + 25_000
      while (!check()) {
        if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(get(project.slug, thread.id).setup)}`)
        await new Promise(r => setTimeout(r, 20))
      }
    }
    await until(() => !!get(project.slug, thread.id).setup && get(project.slug, thread.id).setup!.state !== 'running')
    expect(get(project.slug, thread.id).setup).toMatchObject({ state: 'done' })
    const started = get(project.slug, thread.id)
    expect(existsSync(join(started.worktree!, '.setup-ran'))).toBe(true)
    expect(existsSync(join(started.repos![0]!.worktree, '.setup-ran'))).toBe(true)
  }, 30_000)
})

describe('a thread that asks for another folder', () => {
  const lib = () => join(dir, 'lib')

  async function startOne() {
    const project = createProject(root, { name: 'Store', workingDirectory: join(work, 'api') })
    const thread = add(project.slug, 'Use the shared lib')
    const other = add(project.slug, 'Next in line')
    await runner.schedule('ws', project.id)
    const started = get(project.slug, thread.id)
    return { project, thread: started, other, callbacks: getThreadReportCallbacks(started.sessionId!)! }
  }

  it('waits for the person, and cannot read the folder before Allow reading', async () => {
    const { project, thread, other, callbacks } = await startOne()
    const sessionId = thread.sessionId!
    expect(threadState(get(project.slug, other.id))).toBe('queued')

    const asked = await callbacks.requestFolder!({ path: lib(), reason: 'The shared money helpers live there.', access: 'read' })
    expect(asked.message).toContain('waiting for the person')
    await expect(callbacks.requestFolder!({ path: join(dir, 'notes'), reason: 'x', access: 'read' })).rejects.toThrow('already')
    const expand = (p: string) => p
    expect(threadFolderRefusal('Read', { file_path: join(lib(), 'README.md') }, getThreadFolderAccess(sessionId)!, expand)).toContain('has not allowed it')
    expect(threadFolderRefusal('Bash', { command: `cat ${lib()}/README.md` }, getThreadFolderAccess(sessionId)!, expand)).toContain('has not allowed it')

    // Its turn ends: Needs you, and its place goes to the next thread.
    sessions.end(sessionId, 'Asked for the lib folder.')
    await runner.schedule('ws', project.id)
    const waiting = get(project.slug, thread.id)
    expect(threadState(waiting)).toBe('needs_you')
    expect(waiting.lastReport).toBeUndefined()
    expect(threadState(get(project.slug, other.id))).toBe('working')

    // A stale answer is refused; the person's Allow reading opens it.
    await expect(runner.answerFolderRequest('ws', project.id, thread.id, 'fold_other', 'read')).rejects.toThrow('answered already')
    await runner.answerFolderRequest('ws', project.id, thread.id, waiting.folderRequest!.id, 'read')
    const allowed = get(project.slug, thread.id)
    expect(allowed.folderRequest).toBeUndefined()
    expect(allowed.readFolders).toEqual([normalFolder(lib())])
    expect(allowed.folderGrants?.map(g => g.access)).toEqual(['read'])
    expect(threadFolderRefusal('Read', { file_path: join(lib(), 'README.md') }, getThreadFolderAccess(sessionId)!, expand)).toBeNull()
    expect(sessions.last(sessionId)).toContain(`The person allowed you to read ${normalFolder(lib())}`)
    expect(threadState(allowed)).toBe('working')
    const answer = readProjectChat(root, project.slug).find(e => e.kind === 'event' && e.event === 'folder_answer')
    expect(answer?.kind === 'event' && [answer.folder, answer.detail, answer.threadId]).toEqual([normalFolder(lib()), 'read', thread.id])
  })

  it('denying a change leaves the reading allowed before as it was', async () => {
    const { project, thread, callbacks } = await startOne()
    const sessionId = thread.sessionId!
    const answer = async (choice: 'read' | 'deny') => {
      sessions.end(sessionId)
      await runner.answerFolderRequest('ws', project.id, thread.id, get(project.slug, thread.id).folderRequest!.id, choice)
    }
    await callbacks.requestFolder!({ path: lib(), reason: 'The shop calls its helper.', access: 'read' })
    await answer('read')
    const asked = await callbacks.requestFolder!({ path: lib(), reason: 'The helper needs a fix.', access: 'change' })
    expect(asked.message).toContain('you may read that folder, as before, but not change it')
    await answer('deny')
    expect(getThreadFolderAccess(sessionId)!.closed).toEqual([])
    expect(threadFolderRefusal('Read', { file_path: join(lib(), 'README.md') }, getThreadFolderAccess(sessionId)!, p => p)).toBeNull()
    expect(sessions.last(sessionId)).toContain(`The person did not allow changes in ${normalFolder(lib())}. You may still read`)
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'event' && e.event === 'folder_answer').map(e => e.kind === 'event' && e.detail)).toEqual(['read', 'changeDenied'])
  })

  it('Allow changes gives a worktree and branch in that repository; Deny gives nothing', async () => {
    const { project, thread, callbacks } = await startOne()
    const sessionId = thread.sessionId!
    await callbacks.requestFolder!({ path: lib(), reason: 'The helper needs a fix.', access: 'change' })
    // The card says its branch, and that it is not one of the project's folders.
    expect(get(project.slug, thread.id).folderRequest).toMatchObject({ git: true, branch: 'main' })
    expect(get(project.slug, thread.id).folderRequest?.inProject).toBeUndefined()
    sessions.end(sessionId)
    await runner.answerFolderRequest('ws', project.id, thread.id, get(project.slug, thread.id).folderRequest!.id, 'change')
    const given = get(project.slug, thread.id)
    expect(given.repos).toHaveLength(1)
    const repo = given.repos![0]!
    expect(repo).toMatchObject({ folder: normalFolder(lib()), granted: true })
    expect(existsSync(repo.worktree)).toBe(true)
    expect(sh(repo.worktree, ['branch', '--show-current'])).toBe(repo.branch)
    expect(sessions.last(sessionId)).toContain(`You have a git worktree of your own in that repository: ${repo.worktree}`)
    expect(getThreadFolderAccess(sessionId)!.own).toContain(normalFolder(repo.worktree))
    expect(getThreadBranches(sessionId)).toEqual({ branches: [...new Set([given.branch!, repo.branch])], worktrees: [given.worktree!, repo.worktree] })

    // Deny: the folder stays closed, and the thread is told to carry on without it.
    sessions.end(sessionId)
    await callbacks.requestFolder!({ path: join(dir, 'notes'), reason: 'Meeting notes.', access: 'read' })
    sessions.end(sessionId)
    await runner.answerFolderRequest('ws', project.id, thread.id, get(project.slug, thread.id).folderRequest!.id, 'deny')
    const denied = get(project.slug, thread.id)
    expect(denied.readFolders ?? []).toEqual([])
    expect(denied.folderGrants?.map(g => g.access)).toEqual(['change', 'denied'])
    expect(getThreadFolderAccess(sessionId)!.closed).toEqual([normalFolder(join(dir, 'notes'))])
    expect(sessions.last(sessionId)).toContain(`The person did not allow ${normalFolder(join(dir, 'notes'))}`)
  })

  /** The card said "Changes allowed in …", and the thread's first edit there asked the person again. */
  it('Allow changes in a folder that is no repository makes it one of the session\'s folders; Allow reading does not', async () => {
    const { project, thread, callbacks } = await startOne()
    const sessionId = thread.sessionId!
    const notes = join(dir, 'notes')
    const answer = async (access: 'read' | 'change', given: 'read' | 'change') => {
      await callbacks.requestFolder!({ path: notes, reason: 'The minutes go there.', access })
      sessions.end(sessionId)
      await runner.answerFolderRequest('ws', project.id, thread.id, get(project.slug, thread.id).folderRequest!.id, given)
      return get(project.slug, thread.id)
    }
    const read = await answer('change', 'read')
    expect(mayChangeFolder(read, notes)).toBe(false)
    expect(foldersBeside(read, thread.folder!)).toEqual([normalFolder(notes)])
    expect(sessions.extra.get(sessionId)).toBeUndefined()

    const changed = await answer('change', 'change')
    expect(sessions.extra.get(sessionId)).toEqual([normalFolder(notes)])
    expect(changed.repos ?? []).toEqual([])
    expect(mayChangeFolder(changed, notes)).toBe(true)
    expect(foldersBeside(changed, thread.folder!)).toEqual([normalFolder(notes)])
    expect(sessions.last(sessionId)).toContain(`The person allowed changes in ${normalFolder(notes)}. You may read, search and edit files there`)
  })

  it('refuses a folder it works in, one around its own, and one that is not there', async () => {
    const { callbacks } = await startOne()
    await expect(callbacks.requestFolder!({ path: join(work, 'api', 'src'), reason: 'x', access: 'read' })).rejects.toThrow('already one of your folders')
    await expect(callbacks.requestFolder!({ path: work, reason: 'x', access: 'read' })).rejects.toThrow('holds your own folder')
    await expect(callbacks.requestFolder!({ path: join(dir, 'missing'), reason: 'x', access: 'read' })).rejects.toThrow('not a folder on this computer')
    await expect(callbacks.requestFolder!({ path: 'lib', reason: 'x', access: 'read' })).rejects.toThrow('full path')
  })
})
