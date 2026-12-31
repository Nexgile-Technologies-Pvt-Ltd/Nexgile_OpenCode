/**
 * PRQ-11 (#2325): every way in which a pull request is opened, on every host, follows the team's template: a real thread runner and
 * a real PR watcher over real git, with the host played by the test. Another way that comes belongs into `WAYS`.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { appendProjectChatEntry, getProjectThreadsPath, newThreadsId, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import type { TemplateHost } from '@nexgile/shared/threads/pr-template'
import { FILL_THE_TEMPLATE, THREAD_PR_SIGNATURE } from '@nexgile/shared/threads/pull-requests'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { batchPublishStep } from '@nexgile/shared/slash-commands/batch'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import type { ThreadGitHost } from './git-host'
import { runCommand, ThreadGitHub } from './github'
import { PR_WATCH_FILE, ThreadPrWatcher } from './pr-watcher'
import { repositoryTemplate, type TemplateFor } from './pr-template'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(30_000)

const TEMPLATE = '## Summary\n<!-- what, and why -->\n\n## Testing\n\n## Risk\n\n## Checklist\n- [ ] I have added tests\n- [ ] app.ts exports 2\n- [x] A person looked at it\n'
const HEADINGS = ['## Summary', '## Testing', '## Risk', '## Checklist']
const headings = (text: string) => text.split('\n').filter(l => l.startsWith('## '))
const HOSTS: Readonly<Record<TemplateHost, { origin: string; pr: (n: number) => string; file: string; max: number }>> = {
  github: { origin: 'https://github.com/acme/shop.git', pr: n => `https://github.com/acme/shop/pull/${n}`, file: '.github/pull_request_template.md', max: 65_536 },
  gitlab: { origin: 'https://gitlab.example.test/acme/shop.git', pr: n => `https://gitlab.example.test/acme/shop/-/merge_requests/${n}`, file: '.gitlab/merge_request_templates/Default.md', max: 1_000_000 },
  azure_devops: { origin: 'https://dev.azure.com/acme/web/_git/shop', pr: n => `https://dev.azure.com/acme/web/_git/shop/pullrequest/${n}`, file: '.azuredevops/pull_request_template.md', max: 4_000 },
  bitbucket: { origin: 'https://bitbucket.org/acme/shop.git', pr: n => `https://bitbucket.org/acme/shop/pull-requests/${n}`, file: '.bitbucket/pull_request_template.md', max: 32_768 },
}
const KINDS = Object.keys(HOSTS) as TemplateHost[]

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** A host that keeps its pull requests in memory and reads templates as the real ones do. */
class FakeHost implements ThreadGitHost {
  readonly prs: Array<{ number: number; head: string; title: string; body: string }> = []
  edits = 0
  /** Fails the next calls of these names. */
  readonly failing = new Set<string>()
  private readonly git = new ThreadGitHub()
  constructor(readonly kind: TemplateHost) {}
  open(head: string, title: string, body: string): ThreadPr {
    const pr = { number: this.prs.length + 1, head, title, body }
    this.prs.push(pr)
    return this.record(pr)
  }
  private record(pr: { number: number; title: string }): ThreadPr {
    return { number: pr.number, url: HOSTS[this.kind].pr(pr.number), repo: 'acme/shop', title: pr.title, state: 'open', checks: 'none', review: 'none', at: new Date().toISOString() }
  }
  private may(call: string): void {
    if (this.failing.delete(call)) throw new Error(`${call}: HTTP 502`)
  }
  async requestsBy() { return this.kind === 'github' ? 'agent' as const : this.kind }
  async prForBranch(_cwd: string, branch: string) {
    const found = this.prs.findLast(p => p.head === branch)
    return found && this.record(found)
  }
  async prCreate(_cwd: string, o: { head: string; title: string; body: string }) { return this.open(o.head, o.title, o.body) }
  branchOnRemote(cwd: string, branch: string) { return this.git.branchOnRemote(cwd, branch) }
  async prTemplate(cwd: string, change: TemplateFor) { return repositoryTemplate(runCommand, cwd, this.kind, change) }
  async prBody(_cwd: string, pr: { number: number }) { this.may('prBody'); return this.prs[pr.number - 1]!.body }
  async prEditBody(_cwd: string, pr: { number: number }, body: string) { this.may('prEditBody'); this.edits++; this.prs[pr.number - 1]!.body = body }
  async prView(_cwd: string, pr: { number: number }) {
    this.may('prView')
    return { number: pr.number, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [], comments: [], reviews: [], headRefOid: 'a'.repeat(40), baseRefName: 'main', url: HOSTS[this.kind].pr(pr.number) } as never
  }
  async prInlineComments() { return [] }
  async viewerLogin() { return 'me' }
  async mergeMethod() { return 'merge' as const }
  async prMerge() { throw new Error('nobody asked for a merge') }
}

let dir: string
let repo: string
let root: string
let host: FakeHost
let runner: ThreadRunner
let watcher: ThreadPrWatcher
let slug: string
let projectId: string
let complete: Set<(evt: SessionCompletionEvent) => void>
let sent: string[]
let sessionCount: number
let log: string[]

/** A repository with `files` on its main branch, whose origin is at the host. */
function repository(name: string, kind: TemplateHost, files: Record<string, string>): string {
  const origin = join(dir, `${name}.git`)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  const folder = join(dir, name)
  mkdirSync(folder)
  sh(folder, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.email', 'dev@example.test'], ['user.name', 'Dev'], ['commit.gpgsign', 'false'], ['push.negotiate', 'false'], ['core.autocrlf', 'false'], [`url.${origin}.insteadOf`, HOSTS[kind].origin]] as const) sh(folder, 'config', key, value)
  for (const [path, text] of Object.entries({ 'app.ts': 'export const a = 1\n', ...files })) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  sh(folder, 'add', '-A')
  sh(folder, 'commit', '-qm', 'init')
  sh(folder, 'remote', 'add', 'origin', HOSTS[kind].origin)
  sh(folder, 'push', '-q', '-u', 'origin', 'main')
  sh(folder, 'remote', 'set-head', 'origin', 'main')
  return folder
}

function start(kind: TemplateHost, files: Record<string, string> = { [HOSTS[kind].file]: TEMPLATE }): void {
  host = new FakeHost(kind)
  repo = repository('shop', kind, files)
  const project = createProject(root, { name: 'Shop', workingDirectory: repo })
  slug = project.slug
  projectId = project.id
  open()
}

/** The app starts: a runner and a watcher over what is on the disk. */
function open(): void {
  const resolve = (_ws: string, idOrSlug: string) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!
  complete = new Set()
  const sessions = {
    createSession: async (_ws: string, _options?: CreateSessionOptions) => ({ id: `s${++sessionCount}` }),
    sendMessage: async (_id: string, message: string) => { sent.push(message) },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => { complete.add(listener); return () => complete.delete(listener) },
    onSessionActivity: () => () => {}, cancelProcessing: async () => {}, isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions
  const logs = { info: (m: string) => { log.push(m) }, warn: (m: string) => { log.push(m) } }
  runner = new ThreadRunner({
    sessions, settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }), changed: () => {}, isFolderTrusted: () => true, log: logs,
    worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }), github: host,
  } as ConstructorParameters<typeof ThreadRunner>[0], resolve)
  watcher = new ThreadPrWatcher({
    projects: () => [{ workspaceId: 'ws', projectId }], resolve, pollMinutes: () => 2, place: (project, thread) => runner.prPlaceOf(project, thread),
    notifyThread: () => true, resolveThread: async () => {}, changed: () => {}, log: logs,
    followTemplate: (...args) => runner.followTemplate(...args),
  }, host, { setInterval: () => 1, clearInterval: () => {} })
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'prq11w-')))
  root = join(dir, 'workspace')
  sent = []
  log = []
  sessionCount = 0
})
afterEach(async () => {
  await runner?.settled()
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

const get = (id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!
async function begin(over: Partial<ThreadRecord> = {}): Promise<ThreadRecord> {
  const th: ThreadRecord = { id: newThreadsId('thr'), title: 'Fix the price', task: 'Fix it', createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: ['app.ts exports 2'], labels: [], workItem: { id: 'item', key: 'NEX-12', url: 'https://app.example.test/i/12', runId: 'run' }, ...over }
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title: th.title })
  await runner.schedule('ws', projectId)
  return get(th.id)
}
const change = (cwd: string, branch: string) => {
  writeFileSync(join(cwd, 'app.ts'), 'export const a = 2\n')
  writeFileSync(join(cwd, 'app.test.ts'), 'test\n')
  sh(cwd, 'add', '-A')
  sh(cwd, 'commit', '-qm', 'Fix the price')
  sh(cwd, 'push', '-q', '-u', 'origin', branch)
}
/** Its turn ends with this report. */
async function report(met = true): Promise<void> {
  await getThreadReportCallbacks(`s${sessionCount}`)!.report({ outcome: 'finished', summary: 'The price is right.', did: 'Changed app.ts.', done_when: [{ line: 'app.ts exports 2', met, how: 'read it' }] })
  for (const l of [...complete]) l({ sessionId: `s${sessionCount}`, workspaceId: 'ws', reason: 'complete', finalText: 'Done.' })
  await runner.settled()
}
const landing = (value: string) => updateProject(root, slug, { threadSettings: { landing: value } } as never)

/** Each way to a pull request: what a person or an agent does, and the descriptions that come of it. */
const WAYS: Readonly<Record<string, (kind: TemplateHost) => Promise<string[]>>> = {
  'Create PR': async () => {
    landing('push_branch')
    const th = await begin()
    change(th.worktree!, th.branch!)
    await report()
    expect(host.prs).toEqual([])
    await runner.prAction('ws', projectId, th.id, 'create_pr')
    return host.prs.map(p => p.body)
  },
  'a thread that opens its own': async (kind) => {
    const th = await begin()
    change(th.worktree!, th.branch!)
    if (kind === 'github') host.open(th.branch!, 'Fix the price', `The price is right.\n\n### Tests\nRan them.\n\n${THREAD_PR_SIGNATURE}`)
    await report()
    await watcher.poll('ws', projectId, th.id)
    return host.prs.map(p => p.body)
  },
  'a cloud run that opens one when it is done': async (kind) => {
    landing('push_branch')
    const th = await begin({ opensPullRequest: true })
    change(th.worktree!, th.branch!)
    if (kind === 'github') host.open(th.branch!, 'NEX-12: Fix the price', `Done.\n\nWork item: [NEX-12](https://app.example.test/i/12)\n\n${THREAD_PR_SIGNATURE}`)
    await report()
    await watcher.poll('ws', projectId, th.id)
    return host.prs.map(p => p.body)
  },
  'each repository of a thread across several': async (kind) => {
    landing('push_branch')
    const other = repository('docs-site', kind, { [HOSTS[kind].file]: TEMPLATE })
    const th = await begin()
    sh(other, 'checkout', '-q', '-b', 'nexgile/other')
    updateThreads(root, slug, threads => { threads.find(t => t.id === th.id)!.repos = [{ folder: other, worktree: other, branch: 'nexgile/other', base: 'origin/main' }] })
    change(th.worktree!, th.branch!)
    change(other, 'nexgile/other')
    await report()
    await runner.prAction('ws', projectId, th.id, 'create_pr')
    expect(host.prs).toHaveLength(2)
    return host.prs.map(p => p.body)
  },
}

describe('every way follows the template of the team', () => {
  for (const kind of KINDS) for (const [way, go] of Object.entries(WAYS)) it(`${kind}: ${way}`, async () => {
    start(kind)
    for (const body of await go(kind)) {
      expect(headings(body)).toEqual(HEADINGS)
      expect(body).toContain('Work item: [NEX-12](https://app.example.test/i/12)')
      expect(body).toContain('- [x] I have added tests\n- [x] app.ts exports 2\n- [ ] A person looked at it')
      expect(body).toContain('## Risk\n\nNot known')
      expect(body).not.toContain('<!-- what')
      expect(body.length).toBeLessThanOrEqual(HOSTS[kind].max)
    }
  })

  it('/batch: its workers are told, and the app looks at what their gh opened (tool-callbacks.test.ts)', () => {
    expect(batchPublishStep({ kind: 'pull-request' }, { title: 'x', branch: 'batch/x' })).toContain(FILL_THE_TEMPLATE)
  })

  it('no other place of the app writes a description of its own', () => {
    const files = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
      const path = join(folder, name)
      return statSync(path).isDirectory() ? (/^(?:__tests__|__fixtures__|node_modules)$/.test(name) ? [] : files(path)) : /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
    })
    const uses = files(join(import.meta.dir, '..')).flatMap(path => (readFileSync(path, 'utf8').match(/^.*\bprCreate\((?!cwd: |cwd, o)[\s\S]{0,400}/gm) ?? []).map(use => ({ path, use })))
    const own = uses.filter(({ path }) => path.endsWith('runner.ts'))
    expect(own).toHaveLength(3)
    for (const { use } of own) expect(use).toContain('body: await this.prDescription(')
    expect(uses.filter(({ path }) => !/runner\.ts$|git-host\.ts$|github\.ts$/.test(path))).toEqual([])
  })
})

describe('without a template', () => {
  for (const kind of KINDS) it(`${kind}: the text is as it was`, async () => {
    start(kind, {})
    const bodies = await WAYS['Create PR']!(kind)
    expect(bodies).toEqual(['The price is right.\n\nWork item: [NEX-12](https://app.example.test/i/12)\n\nOpened by Nexgile OpenCode from the thread "Fix the price".'])
  })

  it("an agent's own words stay as they are", async () => {
    start('github', {})
    const [body] = await WAYS['a thread that opens its own']!('github')
    expect(body).toBe(`The price is right.\n\n### Tests\nRan them.\n\n${THREAD_PR_SIGNATURE}`)
    expect(host.edits).toBe(0)
  })
})

describe('a pull request that a thread opened itself', () => {
  const words = `The price is right.\n\n${THREAD_PR_SIGNATURE}`
  async function opened(body = words): Promise<ThreadRecord> {
    start('github')
    const th = await begin()
    expect(sent[0]).toContain(FILL_THE_TEMPLATE)
    change(th.worktree!, th.branch!)
    host.open(th.branch!, 'Fix the price', body)
    await report()
    return th
  }
  const look = (th: ThreadRecord) => watcher.poll('ws', projectId, th.id)

  it('is put under the template once: what a person writes there later stays', async () => {
    const th = await opened()
    await look(th)
    expect(headings(host.prs[0]!.body)).toEqual(HEADINGS)
    expect(host.edits).toBe(1)
    host.prs[0]!.body = `A person says it in one line.\n\n${THREAD_PR_SIGNATURE}`
    await look(th)
    open()
    await look(th)
    expect(host.prs[0]!.body).toBe(`A person says it in one line.\n\n${THREAD_PR_SIGNATURE}`)
    expect(host.edits).toBe(1)
  })

  it('stays when a person opened it from the branch', async () => {
    const th = await opened('My own words.')
    await look(th)
    expect(host.prs[0]!.body).toBe('My own words.')
  })

  it('is looked at again after a call that failed, after a restart too, and given up after the third', async () => {
    const th = await opened()
    host.failing.add('prView')
    await look(th)
    expect(host.edits).toBe(0)
    host.failing.add('prBody')
    await look(th)
    expect(log.join('\n')).toContain("the description of #1 was not put under the team's template: prBody: HTTP 502")
    open()
    host.failing.add('prEditBody')
    await look(th)
    expect(host.edits).toBe(0)
    await look(th)
    expect(headings(host.prs[0]!.body)).toEqual(HEADINGS)

    host.prs[0]!.body = words
    host.edits = 0
    updateThreads(root, slug, threads => { delete threads.find(t => t.id === th.id)!.pr })
    host.open(th.branch!, 'Again', words)
    await runner.refreshPr('ws', projectId, th.id)
    for (let i = 0; i < 4; i++) {
      host.failing.add('prBody')
      await look(th)
    }
    host.failing.clear()
    await look(th)
    expect(host.edits).toBe(0)
  })

  it('that was watched before this came is left alone', async () => {
    const th = await opened()
    await runner.settled()
    host.prs[0]!.body = words
    host.edits = 0
    open()
    writeFileSync(join(getProjectThreadsPath(root, slug), PR_WATCH_FILE), JSON.stringify({ version: 1, threads: { [th.id]: { number: 1, seen: [], polledAt: '2026-12-30T10:00:00.000Z' } } }))
    await look(th)
    expect(host.edits).toBe(0)
  })

  it('ticks nothing that the thread says is not done', async () => {
    start('github')
    const th = await begin()
    change(th.worktree!, th.branch!)
    host.open(th.branch!, 'Fix the price', words)
    await report(false)
    await look(th)
    expect(host.prs[0]!.body).toContain('- [ ] app.ts exports 2')
  })
})

describe('a template that cannot be used', () => {
  it('the pull request is opened with our own text, and a line says why', async () => {
    start('gitlab', { [HOSTS.gitlab.file]: `## Summary\n${'x'.repeat(120_000)}` })
    const [body] = await WAYS['Create PR']!('gitlab')
    expect(body).toBe('The price is right.\n\nWork item: [NEX-12](https://app.example.test/i/12)\n\nOpened by Nexgile OpenCode from the thread "Fix the price".\n\nThe template `.gitlab/merge_request_templates/Default.md` was not used: it is too large.')
  })

  it('of three the one that fits, and the text says which', async () => {
    const folder = '.github/PULL_REQUEST_TEMPLATE'
    start('github', { [`${folder}/bug_fix.md`]: TEMPLATE, [`${folder}/feature.md`]: '## Feature\n', [`${folder}/release.md`]: '## Release\n' })
    const [body] = await WAYS['Create PR']!('github')
    expect(headings(body!)).toEqual(HEADINGS)
    expect(body).toContain(`Template: \`${folder}/bug_fix.md\``)
  })
})
