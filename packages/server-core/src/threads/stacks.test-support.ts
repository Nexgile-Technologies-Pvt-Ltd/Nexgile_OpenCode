/** PRQ-10: a stack for tests: a real Git server and repository with a worktree for each thread, and a code host whose pull requests merge for real. */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LoadedProject } from '@nexgile/shared/projects'
import type { ThreadPr, ThreadRecord } from '@nexgile/shared/threads'
import type { StackNews, StackUpdate } from '@nexgile/shared/threads/stacks'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import type { ThreadGitHost } from './git-host'
import { StackGit } from './stack-git'
import { ThreadStacks, type StacksHost } from './stacks'

export const project = { config: { id: 'proj_12345678', slug: 'shop' } } as unknown as LoadedProject

/** What a code host does by itself when the branch goes into which a pull request goes is deleted. */
export type OnDelete = 'retargets' | 'closes' | 'nothing'

interface Request { number: number; head: string; into: string; state: 'open' | 'merged' | 'closed'; body: string; method?: 'merge' | 'squash' | 'rebase' }

const quiet = { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.autocrlf', GIT_CONFIG_VALUE_1: 'false', GIT_CONFIG_KEY_2: 'push.negotiate', GIT_CONFIG_VALUE_2: 'false' }

export class StackWorld {
  readonly dir = realpathSync(mkdtempSync(join(tmpdir(), 'prq10-')))
  readonly origin = join(this.dir, 'origin.git')
  readonly repo = join(this.dir, 'shop')
  /** Somebody else's copy: people who push by hand, and the host's own merges. */
  readonly person = join(this.dir, 'person')
  readonly requests: Request[] = []
  threads: ThreadRecord[] = []
  readonly news: Array<StackNews & { threadId: string }> = []
  readonly told: Array<{ threadId: string; text: string }> = []
  readonly busy = new Set<string>()
  readonly far = new Set<string>()
  readonly calls: string[] = []
  how: StackUpdate = 'merge'
  isOn = true
  isFree = true
  noWrite?: string
  /** A thread hears what it is asked. */
  hears = true
  onDelete: OnDelete = 'retargets'
  bases = true
  /** The app has not read yet what happened to the pull requests at the host. */
  isBehind = false
  /** Throws now and then, in place of a kill. */
  cut?: (where: string) => void
  private isTelling = false
  stacks: ThreadStacks

  constructor() {
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', this.origin])
    mkdirSync(this.repo)
    this.sh(this.repo, 'init', '-q', '-b', 'main')
    for (const [key, value] of [['user.name', 'Dev'], ['user.email', 'dev@example.test']]) this.sh(this.repo, 'config', key!, value!)
    this.commit(this.repo, 'init', { 'README.md': '# Shop\n' })
    this.sh(this.repo, 'remote', 'add', 'origin', this.origin)
    this.sh(this.repo, 'push', '-q', '-u', 'origin', 'main')
    this.sh(this.dir, 'clone', '-q', this.origin, this.person)
    for (const [key, value] of [['user.name', 'Ann'], ['user.email', 'ann@example.test']]) this.sh(this.person, 'config', key!, value!)
    this.stacks = this.start()
  }

  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true })
  }

  /** A new process of the app: it knows only what was written down. */
  start(): ThreadStacks {
    this.threads = JSON.parse(JSON.stringify(this.threads)) as ThreadRecord[]
    return (this.stacks = new ThreadStacks(this.host, new CutGit({ scratch: join(this.dir, 'scratch'), noHooks: () => ['-c', `core.hooksPath=${join(this.dir, 'none')}`] }, where => this.cut?.(where)), this.github))
  }

  sh(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...quiet }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim()
  }

  commit(at: string, message: string, files: Record<string, string | null>): string {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) rmSync(join(at, file), { force: true })
      else {
        mkdirSync(join(at, file, '..'), { recursive: true })
        writeFileSync(join(at, file), text)
      }
    }
    this.sh(at, 'add', '-A')
    this.sh(at, 'commit', '-q', '--allow-empty', '-m', message)
    return this.sh(at, 'rev-parse', 'HEAD')
  }

  // ─── Threads ──────────────────────────────────────────────────────────────

  /** A thread that stands on `on`, with its worktree. */
  part(id: string, on?: string): ThreadRecord {
    const below = on ? this.thread(on) : undefined
    const branch = `nexgile/thread-12345678/${id}`
    const worktree = join(this.dir, `wt-${id}`)
    const from = below ? below.branch! : 'main'
    const isThere = this.onServer(from) !== undefined
    if (isThere) this.sh(this.repo, 'fetch', '-q', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`)
    const start = isThere ? `origin/${from}` : from
    this.sh(this.repo, 'worktree', 'add', '-q', '--no-track', '-b', branch, worktree, start)
    const thread = {
      id, title: `Part ${id}`, task: '', createdAt: '2027-01-01T00:00:00.000Z', folder: this.repo, worktree, branch, base: start, running: false,
      stack: below ? { on: below.id, holds: this.sh(worktree, 'rev-parse', 'HEAD') } : {},
    } as unknown as ThreadRecord
    this.threads.push(thread)
    return thread
  }

  thread(id: string): ThreadRecord {
    return this.threads.find(th => th.id === id)!
  }

  /** The thread commits, and pushes unless it says otherwise. */
  work(id: string, files: Record<string, string | null>, { push = true, message = `work of ${id}` } = {}): string {
    const { worktree } = this.thread(id)
    const commit = this.commit(worktree!, `${message}\n\n${threadTrailer(project.config.id, `thr_${id}`)}`, files)
    if (push) this.push(id)
    return commit
  }

  push(id: string): void {
    const { worktree, branch } = this.thread(id)
    try {
      this.sh(worktree!, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
    } catch {
      this.sh(worktree!, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', branch!)
      this.sh(worktree!, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
    }
  }

  /** The thread does what it was told last. `resolve`: what its files say then. */
  doAsTold(id: string, resolve: (file: string) => string): void {
    const text = this.told.filter(one => one.threadId === id).at(-1)!.text
    const command = /`(git merge --no-edit [^`]+)`/.exec(text)![1]!
    const { worktree } = this.thread(id)
    for (const fetch of text.matchAll(/`(git (?:pull|fetch) [^`]+)`/g)) if (!fetch[1]!.startsWith('git push')) execFileSync('bash', ['-c', fetch[1]!], { cwd: worktree!, env: { ...process.env, ...quiet }, stdio: 'ignore' })
    try {
      execFileSync('bash', ['-c', command], { cwd: worktree!, env: { ...process.env, ...quiet }, stdio: 'ignore' })
    } catch {
      for (const file of this.sh(worktree!, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)) writeFileSync(join(worktree!, file), resolve(file))
      this.sh(worktree!, 'add', '-A')
      this.sh(worktree!, 'commit', '-q', '--no-edit')
    }
    this.thread(id).turnStart = { at: new Date(Date.now() + 1000).toISOString() } as never
    this.push(id)
  }

  // ─── The host ─────────────────────────────────────────────────────────────

  onServer(branch: string): string | undefined {
    try {
      return this.sh(this.origin, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`)
    } catch {
      return undefined
    }
  }

  /** Opens the pull request of a thread, into the branch below it. */
  open(id: string, into?: string): Request {
    const thread = this.thread(id)
    const below = thread.stack?.on ? this.thread(thread.stack.on) : undefined
    const request: Request = { number: 220 + this.requests.length, head: thread.branch!, into: into ?? below?.branch ?? 'main', state: 'open', body: `Part ${id} does this.\n\n## How it was checked\nTests.\n` }
    this.requests.push(request)
    this.read()
    return request
  }

  /** What the app reads about the pull requests. */
  read(): void {
    if (this.isBehind) return
    for (const thread of this.threads) {
      const found = this.requests.findLast(one => one.head === thread.branch)
      if (!found) continue
      thread.pr = { ...thread.pr, number: found.number, url: `https://github.com/acme/shop/pull/${found.number}`, repo: 'acme/shop', title: thread.title, state: found.state, checks: 'passing', review: 'approved', mergeable: 'mergeable', into: found.into, at: '2027-01-01T00:00:00.000Z' } satisfies ThreadPr
    }
  }

  of(id: string): Request {
    return this.requests.findLast(one => one.head === this.thread(id).branch)!
  }

  private at(branch: string): void {
    this.sh(this.person, 'fetch', '-q', '--prune', 'origin')
    this.sh(this.person, 'switch', '-q', '-C', `tmp-${branch}`, `origin/${branch}`)
  }

  /** A person commits to a branch by hand, and pushes it. */
  byHand(branch: string, files: Record<string, string | null>, message = 'by hand'): string {
    this.at(branch)
    const commit = this.commit(this.person, message, files)
    this.sh(this.person, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
    return commit
  }

  /** The host merges a pull request. */
  merge(id: string, method: 'merge' | 'squash' | 'rebase', { deletes = false } = {}): void {
    const request = this.of(id)
    this.at(request.into)
    const head = `origin/${request.head}`
    if (method === 'merge') this.sh(this.person, 'merge', '-q', '--no-ff', '-m', `Merge #${request.number}`, head)
    else {
      const from = this.sh(this.person, 'merge-base', 'HEAD', head)
      const tree = this.sh(this.person, 'merge-tree', '--write-tree', 'HEAD', head)
      if (method === 'squash') this.sh(this.person, 'reset', '-q', '--hard', this.sh(this.person, 'commit-tree', tree, '-p', 'HEAD', '-m', `Part ${id} (#${request.number})`))
      else {
        for (const commit of this.sh(this.person, 'rev-list', '--reverse', '--no-merges', `${from}..${head}`, '^HEAD').split('\n').filter(Boolean)) {
          try {
            this.sh(this.person, 'cherry-pick', '--allow-empty', '--keep-redundant-commits', commit)
          } catch {
            // the files of the whole are right at the end, as a host's rebase has them
            this.sh(this.person, 'cherry-pick', '--skip')
          }
        }
        if (this.sh(this.person, 'rev-parse', 'HEAD^{tree}') !== tree) this.sh(this.person, 'reset', '-q', '--hard', this.sh(this.person, 'commit-tree', tree, '-p', 'HEAD', '-m', 'the rest'))
      }
    }
    this.sh(this.person, 'push', '-q', 'origin', `HEAD:refs/heads/${request.into}`)
    Object.assign(request, { state: 'merged', method })
    if (deletes) this.deleteBranch(request.head, request.into)
    this.read()
  }

  deleteBranch(branch: string, mergedInto?: string): void {
    this.sh(this.origin, 'update-ref', '-d', `refs/heads/${branch}`)
    for (const one of this.requests) {
      if (one.state !== 'open') continue
      if (one.head === branch) one.state = 'closed'
      else if (one.into === branch && mergedInto && this.onDelete === 'retargets') one.into = mergedInto
      else if (one.into === branch && !mergedInto && this.onDelete === 'closes') one.state = 'closed'
    }
    this.read()
  }

  close(id: string): void {
    this.of(id).state = 'closed'
    this.read()
  }

  /** The files that a pull request changes, and how: what its page shows. */
  shows(id: string): string {
    const { head, into } = this.of(id)
    const from = this.sh(this.origin, 'merge-base', into, head)
    return this.sh(this.origin, 'diff', '--unified=0', '--no-color', '--no-renames', from, head).split('\n').filter(line => !/^(index|@@|diff|---|\+\+\+ b|new file|deleted file)/.test(line) || line.startsWith('+++')).join('\n')
  }

  file(ref: string, name: string): string | undefined {
    try {
      return this.sh(this.origin, 'show', `${ref}:${name}`)
    } catch {
      return undefined
    }
  }

  readonly github = {
    prView: async (_cwd: string, pr: { number: number }) => {
      if (!this.bases) throw new Error('HTTP 502')
      return { state: this.requests.find(one => one.number === pr.number)!.state.toUpperCase() }
    },
    prBody: async (_cwd: string, pr: { number: number }) => this.requests.find(one => one.number === pr.number)!.body,
    prEditBody: async (_cwd: string, pr: { number: number }, body: string) => {
      this.cut?.('edit')
      this.calls.push(`edit ${pr.number}`)
      this.requests.find(one => one.number === pr.number)!.body = body
    },
    prSetBase: async (_cwd: string, pr: { number: number }, base: string) => {
      this.cut?.('base')
      const request = this.requests.find(one => one.number === pr.number)!
      if (!this.bases) throw new Error('HTTP 502')
      if (request.state !== 'open') throw new Error('Cannot change the base branch of a closed pull request.')
      if (!this.onServer(base)) throw new Error(`Proposed base branch '${base}' was not found`)
      this.calls.push(`base ${pr.number} ${base}`)
      request.into = base
      this.cut?.('base done')
    },
    prReopen: async (_cwd: string, pr: { number: number }) => {
      this.cut?.('reopen')
      const request = this.requests.find(one => one.number === pr.number)!
      if (!this.onServer(request.into)) throw new Error('The base branch was deleted.')
      this.calls.push(`reopen ${pr.number}`)
      request.state = 'open'
    },
  } as unknown as ThreadGitHost

  private readonly host: StacksHost = {
    isOn: () => this.isOn,
    threads: () => this.threads.map(th => structuredClone(th)),
    patch: (_project, id, change) => {
      // what a thread is asked is noted in the same breath
      if (this.isTelling) this.isTelling = false
      else this.cut?.('record')
      const thread = this.threads.find(th => th.id === id)
      if (thread) change(thread)
      return thread
    },
    place: (_project, thread) => (thread.worktree && existsSync(thread.worktree) ? thread.worktree : this.repo),
    isBusy: (_project, thread) => this.busy.has(thread.id),
    isFar: thread => this.far.has(thread.id),
    commits: async () => ({ env: quiet, trailers: [] }),
    how: () => this.how,
    pushesFreely: () => this.isFree,
    mayWrite: async () => { if (this.noWrite) throw new Error(this.noWrite) },
    tell: (_ws, _project, threadId, text) => {
      this.cut?.('tell')
      this.isTelling = true
      if (this.hears) this.told.push({ threadId, text })
      return this.hears
    },
    say: (_ws, _project, threadId, news) => { this.cut?.('say'); if (!news.key || !this.news.some(one => one.key === news.key)) this.news.push({ threadId, ...news }) },
    alone: (_project, _id, work) => work(),
    look: () => {
      this.isBehind = false
      this.read()
    },
    changed: () => undefined,
  }

  settle(): Promise<void> {
    return this.stacks.settle('ws', project)
  }

  read_(path: string): string {
    return readFileSync(path, 'utf8')
  }
}

/** Git that a kill interrupts: before and after each step that leaves something behind. */
class CutGit extends StackGit {
  constructor(options: ConstructorParameters<typeof StackGit>[0], private readonly cut: (where: string) => void) {
    super(options)
  }
  override async push(...args: Parameters<StackGit['push']>) {
    this.cut('push')
    const done = await super.push(...args)
    this.cut('pushed')
    return done
  }
  override async place(...args: Parameters<StackGit['place']>) {
    this.cut('place')
    const done = await super.place(...args)
    this.cut('placed')
    return done
  }
}
