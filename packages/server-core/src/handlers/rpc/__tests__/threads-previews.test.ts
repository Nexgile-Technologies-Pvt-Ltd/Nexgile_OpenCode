/**
 * SHW-2 (#2340): what the cloud runner asks of Threads for the app behind a preview address, against real git repositories, programs that really run and a
 * GitHub that the test plays: the address goes into the pull request's text and comes out of it, follows each commit, a thread shares its own app when its
 * workstream says so, an app that does not read its files again starts once more after a commit, and a visitor's comment becomes one message of the thread.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { setHostFolderTrustRule } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadAppOwner } from '@nexgile/shared/threads/apps'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { ThreadGitHub } from '../../../threads/github'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests } from '../../../threads/service'
import { Chats, GitHub, ProcessHost } from '../../../threads/threads.test-support'
import { ThreadWorktrees } from '../../../threads/worktrees'
import { commentToThread, keepThreadPreview, previewProjectRun, previewThread, runPreviewThreadApp, setThreadPreviewHost, type ThreadAppToShare } from '../threads-previews'

const WS = 'ws-shw2-test'
const REMOTE = 'https://github.com/acme/shop.git'
const ADDRESS = { url: 'https://quiet-otter-12.previews.example.test/', until: '2027-01-13T10:00:00.000Z' }
const MIA = { id: '01890000-0000-7000-8000-00000000000a', name: 'Mia Member' }
/** An app that answers with the port that it was given, and does not read its files again. */
const RUN = `exec node -e "require('http').createServer((q, s) => s.end('port ' + process.env.PORT)).listen(Number(process.env.PORT))"`
const configFile = join(CONFIG_DIR, 'config.json')

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

let savedConfig: string | null
let dir: string
let repo: string
let root: string
let github: GitHub
let chats: Chats
let host: ProcessHost
let shared: ThreadAppToShare[]
const runner = () => getThreadsService().runner

beforeEach(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf8') : null
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'shw2-')))
  const origin = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  for (const [key, value] of [['user.email', 'dev@example.test'], ['user.name', 'Dev'], ['core.autocrlf', 'false'], [`url.${origin}.insteadOf`, REMOTE]] as const) sh(repo, ['config', key, value])
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  sh(repo, ['remote', 'add', 'origin', REMOTE])
  sh(repo, ['push', '-q', '-u', 'origin', 'main'])
  sh(repo, ['remote', 'set-head', 'origin', 'main'])
  root = join(dir, 'workspace')
  mkdirSync(root)
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WS, name: 'SHW-2 test', slug: 'shw2', rootPath: root, createdAt: 1 }], activeWorkspaceId: WS }))
  setHostFolderTrustRule(folder => folder.startsWith(dir))
  github = new GitHub()
  chats = new Chats()
  host = new ProcessHost()
  shared = []
  configureThreadsService(() => ({
    resolveWorkspaceRoot: (id: string) => (id === WS ? root : null),
    workspaceRoots: () => [root],
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, maxAtOnce: 3 }),
    sessions: chats.api,
    github: new ThreadGitHub(github.run),
    worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
    devServers: () => host,
    prWatchTimers: { setInterval: () => 0, clearInterval: () => {} },
    onChanged: () => {},
    idleSweepMs: 0,
  }) as never)
})

afterEach(async () => {
  setThreadPreviewHost(null)
  setHostFolderTrustRule(null)
  resetThreadsServiceForTests()
  forgetThreadSessions()
  await host.stopAll()
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  await removeFolder(dir, 10_000)
})

const newProject = (over: Record<string, unknown> = {}) => {
  const project = createProject(root, { name: 'Shop', workingDirectory: repo })
  updateProject(root, project.slug, { environment: { variables: [], secretNames: [], runCommand: RUN, basePort: 21_000 + Math.floor(Math.random() * 20_000) }, ...over } as never)
  return project
}
type Project = ReturnType<typeof newProject>
const get = (project: Project, id: string) => readThreadsIndex(root, project.slug).threads.find(t => t.id === id)!

/** A thread that works in its own folder, with its branch pushed; `open`: with an open pull request too. */
async function threadOf(project: Project, open = true): Promise<ThreadRecord> {
  const thread: ThreadRecord = { id: newThreadsId('thr'), title: 'Voucher total', task: 'Show the total', createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] }
  updateThreads(root, project.slug, threads => { threads.push(thread) })
  appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: thread.createdAt, kind: 'thread_card', threadId: thread.id, title: thread.title })
  await runner().schedule(WS, project.id)
  const started = get(project, thread.id)
  commit(started, 'export const a = 2\n')
  if (open) github.prs.push({ number: 7, headRefName: started.branch!, state: 'OPEN' })
  await turnEnds(started)
  return get(project, thread.id)
}
const commit = (thread: ThreadRecord, text: string): string => {
  writeFileSync(join(thread.worktree!, 'app.ts'), text)
  sh(thread.worktree!, ['commit', '-qam', text.trim()])
  sh(thread.worktree!, ['push', '-q', '-u', 'origin', thread.branch!])
  return sh(thread.worktree!, ['rev-parse', '--short=7', 'HEAD'])
}
const turnEnds = async (thread: ThreadRecord) => {
  chats.end(thread.sessionId!)
  await runner().settled()
}
const nextTurn = async (project: Project, thread: ThreadRecord) => {
  await runner().sendFromPerson(WS, project.id, thread.id, 'Go on.')
  await turnEnds(thread)
}
const linkOf = () => /\*\*See it running:\*\* (\S+)(?: \(shows ([0-9a-f]+)\))?/.exec(github.body)?.slice(1)

describe('the address of a thread\'s app', () => {
  it('goes into the text of its open pull request with the commit, follows the next commit, and comes out again', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    const first = sh(thread.worktree!, ['rev-parse', '--short=7', 'HEAD'])
    const before = github.body
    expect(await keepThreadPreview(thread.id, ADDRESS)).toBe(true)
    expect(linkOf()).toEqual([ADDRESS.url, first])
    expect(github.body).toStartWith(before)
    expect(github.body).toContain('until 2027-01-13')

    // What a person writes around it stays, and there is only ever one of it
    github.body = `${github.body}\n\nReviewed by hand.`
    const second = commit(thread, 'export const a = 3\n')
    expect(second).not.toBe(first)
    await nextTurn(project, thread)
    expect(linkOf()).toEqual([ADDRESS.url, second])
    expect(github.body.match(/See it running/g)).toHaveLength(1)
    expect(github.body).toContain('Reviewed by hand.')
    expect(github.body).toStartWith(before)

    expect(await keepThreadPreview(thread.id, null)).toBe(true)
    expect(github.body).not.toContain('previews.example.test')
    expect(github.body).toContain('Reviewed by hand.')
    expect(github.body).toStartWith(before)
  })

  it('is written when the pull request opens after the app was shared', async () => {
    const project = newProject()
    const thread = await threadOf(project, false)
    await keepThreadPreview(thread.id, ADDRESS)
    expect(linkOf()).toBeUndefined()
    expect(get(project, thread.id).preview).toEqual({ ...ADDRESS, commit: sh(thread.worktree!, ['rev-parse', 'HEAD']) })
    github.prs.push({ number: 7, headRefName: thread.branch!, state: 'OPEN' })
    await nextTurn(project, thread)
    expect(linkOf()?.[0]).toBe(ADDRESS.url)
  })

  it('that ended is told again while GitHub does not take it out; one that goes in waits for the next look', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    github.down = true
    expect(await keepThreadPreview(thread.id, ADDRESS)).toBe(true)
    github.down = false
    expect(linkOf()).toBeUndefined()
    await nextTurn(project, thread)
    expect(linkOf()?.[0]).toBe(ADDRESS.url)

    github.down = true
    await expect(keepThreadPreview(thread.id, null)).rejects.toThrow('still stands in the pull request')
    github.down = false
    expect(linkOf()?.[0]).toBe(ADDRESS.url)
    expect(await keepThreadPreview(thread.id, null)).toBe(true)
    expect(linkOf()).toBeUndefined()
  })

  it('never changes a merged pull request, and no thread is no error', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    github.prs[0]!.state = 'MERGED'
    await nextTurn(project, thread)
    const before = github.body
    expect(await keepThreadPreview(thread.id, ADDRESS)).toBe(true)
    expect(github.body).toBe(before)
    expect(await keepThreadPreview('thr_gone', ADDRESS)).toBe(false)
    expect(previewThread('thr_gone')).toBeUndefined()
  })

  it('that is no address of ours is not written anywhere', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    const before = github.body
    await keepThreadPreview(thread.id, { ...ADDRESS, url: 'https://x.test/) [click](https://evil.test' })
    expect(github.body).toBe(before)
  })
})

describe('a workstream whose pull requests carry the address', () => {
  const says = (answer: () => Promise<typeof ADDRESS | null>) => setThreadPreviewHost(async (app) => {
    shared.push(app)
    return answer()
  })

  it('asks once for the app of a thread whose pull request is open, and writes it', async () => {
    says(async () => ADDRESS)
    const project = newProject({ threadSettings: { previewInPullRequest: true } })
    const waiting = await threadOf(project, false)
    expect(shared).toEqual([])
    github.prs.push({ number: 7, headRefName: waiting.branch!, state: 'OPEN' })
    await nextTurn(project, waiting)
    expect(shared).toEqual([{ sessionId: waiting.sessionId!, owner: threadAppOwner(waiting.id), port: expect.any(Number), title: 'Voucher total', command: RUN, branch: waiting.branch }])
    expect(linkOf()?.[0]).toBe(ADDRESS.url)
    // Its report names the commit as well, before there is a second one
    expect(get(project, waiting.id).preview?.commit).toBe(sh(waiting.worktree!, ['rev-parse', 'HEAD']))

    // Ended by a person: it does not come back by itself
    await keepThreadPreview(waiting.id, null)
    commit(waiting, 'export const a = 4\n')
    await nextTurn(project, waiting)
    expect(shared).toHaveLength(1)
    expect(linkOf()).toBeUndefined()
  })

  it('asks again after a failure, and not after a no', async () => {
    let answer: () => Promise<typeof ADDRESS | null> = async () => { throw new Error('unavailable') }
    says(() => answer())
    const project = newProject({ threadSettings: { previewInPullRequest: true } })
    const thread = await threadOf(project)
    expect(shared).toHaveLength(1)
    expect(linkOf()).toBeUndefined()
    answer = async () => null
    await nextTurn(project, thread)
    await nextTurn(project, thread)
    expect(shared).toHaveLength(2)
    expect(linkOf()).toBeUndefined()
  })

  it('asks for nothing without the setting, without a run command, and on a computer', async () => {
    says(async () => ADDRESS)
    await threadOf(newProject())
    github.prs.length = 0
    await threadOf(newProject({ threadSettings: { previewInPullRequest: true }, environment: { variables: [], secretNames: [], basePort: 3000 } }))
    expect(shared).toEqual([])
    setThreadPreviewHost(null)
    github.prs.length = 0
    await threadOf(newProject({ threadSettings: { previewInPullRequest: true } }))
    expect(linkOf()).toBeUndefined()
  })
})

describe('the app of a thread', () => {
  const until = async (isSo: () => Promise<boolean>) => {
    const end = Date.now() + 10_000
    while (!(await isSo())) {
      if (Date.now() > end) throw new Error('It did not happen')
      await Bun.sleep(25)
    }
  }
  const running = async (thread: ThreadRecord) => (await host.list(threadAppOwner(thread.id))).filter(server => server.running)

  it('that is shared starts again after a commit when it does not read its files, once for each commit', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    await runPreviewThreadApp(thread.id)
    await keepThreadPreview(thread.id, ADDRESS)
    const [before] = await running(thread)
    await nextTurn(project, thread)
    expect((await running(thread)).map(({ id }) => id)).toEqual([before!.id])
    // Its clock counts whole seconds
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'later'], { cwd: thread.worktree!, env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() + 60_000).toISOString() } })
    await nextTurn(project, thread)
    await until(async () => (await running(thread)).some(({ id }) => id !== before!.id))
    const [after] = await running(thread)
    await nextTurn(project, thread)
    expect((await running(thread)).map(({ id }) => id)).toEqual([after!.id])
  })

  it('that is not shared, or reads its files itself, goes on as it is', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    await runPreviewThreadApp(thread.id)
    const [before] = await running(thread)
    const later = () => execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'later'], { cwd: thread.worktree!, env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() + 60_000).toISOString() } })
    later()
    await nextTurn(project, thread)
    expect((await running(thread)).map(({ id }) => id)).toEqual([before!.id])
  })

  it('of a thread that is over does not start; a workstream\'s own run is found by its id', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    expect(previewThread(thread.id)).toEqual({ isOver: false, isElsewhere: false })
    await runner().resolveThread(WS, project.id, thread.id, 'person')
    expect(previewThread(thread.id)).toEqual({ isOver: true, isElsewhere: false })
    expect(previewProjectRun(project.id)).toBeDefined()
    expect(previewProjectRun('no-such')).toBeUndefined()
    await expect(runPreviewThreadApp('thr_gone')).rejects.toThrow('gone')
  })
})

describe('a visitor\'s comment', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const comment = (over: Partial<Parameters<typeof commentToThread>[1]> = {}) => ({ id: 'c1', by: MIA, text: 'The total has no currency.', picture: PNG, ...over })
  let options: unknown[]
  beforeEach(() => {
    options = []
    const { sendMessage } = chats.api
    chats.api.sendMessage = (id, text, a, b, more) => {
      options.push(more)
      return sendMessage(id, text, a, b, more)
    }
  })
  const said = () => chats.sent.filter(({ text }) => text.includes('no currency'))

  it('is one message of the thread, by its author, with the picture as a file, and approves nothing', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    expect(await commentToThread(thread.id, comment())).toBe('sent')
    expect(said()).toHaveLength(1)
    const { text } = said()[0]!
    // The chat shows whose words they are, and gives them no right
    expect(options.at(-1)).toMatchObject({ author: MIA, outside: { door: 'preview', id: 'c1' } })
    expect(get(project, thread.id).personSaid?.at(-1)).toMatchObject({ outside: true })
    const file = /[^\s"'`(]+preview-comment[^\s"'`)]*\.png/.exec(text)?.[0]
    expect(file && existsSync(file)).toBe(true)
    // The same one again, as when an answer was lost on the way
    expect(await commentToThread(thread.id, comment())).toBe('again')
    expect(said()).toHaveLength(1)
  })

  it('is refused by a thread that is over, and there is nothing without a thread', async () => {
    const project = newProject()
    const thread = await threadOf(project)
    await runner().resolveThread(WS, project.id, thread.id, 'person')
    expect(await commentToThread(thread.id, comment())).toBe('closed')
    expect(await commentToThread('thr_gone', comment())).toBe('gone')
    expect(said()).toEqual([])
    expect(threadStateOf(project, thread.id)).toBeDefined()
  })
})
const threadStateOf = (project: Project, id: string) => get(project, id).resolvedAt
