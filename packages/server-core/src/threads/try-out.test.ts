/**
 * CWK-4 (#1918): a cloud run's change is tried out in the running application, with a real repository, an application that really
 * runs, a browser that asks it for its pages, and an agent that the test plays.
 *
 * - The application is started as the project says it, answers before anybody looks, and is gone afterwards.
 * - The agent that tries knows the lines, the address and where to look, and nothing of the change.
 * - What does not hold goes back to the agent that built it, twice at most; what cannot be started or tried says why, and the run goes on.
 * - An agent that forgets it, or changes files afterwards, does not get around it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CLOUD_RUN_TRY_KINDS, CLOUD_RUN_TRY_LIMITS, CLOUD_RUN_TRY_RESULTS, CLOUD_RUN_TRY_STATES } from '@nexgile/platform-client'
import { runnerEventRejection } from '@nexgile/platform-client/internal'
import type { TryItOutToolInput } from '@nexgile/session-tools-core'
import { forgetThreadSessions, getThreadReportCallbacks, threadTriesOut } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { loadWorkspaceProjects, updateProject } from '@nexgile/shared/projects'
import { setCommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { readThreadsIndex, updateThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import type { RunStepName } from '@nexgile/shared/threads/run-steps'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { TRY_OUT_KINDS, TRY_OUT_LIMITS, TRY_RESULTS, tryOutSchema } from '@nexgile/shared/threads/try-out'
import type { StartWorkItemThreadRequest, WorkItemThreadInput } from '@nexgile/shared/threads/work-items'
import { tryOutBrowsingOf } from '../browser/try-out-sessions'
import type { BrowserFilmMark } from '../handlers/browser-pane-manager-interface'
import type { TryOutChildInput, TryOutChildResult, TryOutScreen } from '../handlers/session-manager-interface'
import { portAnswers } from './apps'
import { ThreadGitHub } from './github'
import { ThreadsService } from './service'
import { Chats, GitHub, ProcessHost } from './threads.test-support'
import { browserCommands, TryOuts, type TryOutBrowser, type TryOutsHost } from './try-out'
import { tryFilmsPath, WorkItemThreadEvents, type WorkItemThreadStepsChanged, type WorkItemThreadTried } from './work-item-events'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(40_000)

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A shop: its page says how many are in the basket, from `basket.txt`; `/pay` ends it, `/env` says a variable. */
const SHOP = `const http = require('http'), fs = require('fs')
http.createServer((q, s) => {
  if (q.url === '/pay') { console.error('Error: no payment provider'); process.exit(7) }
  if (q.url.startsWith('/env/')) return s.end(String(process.env[q.url.slice(5)]))
  s.setHeader('content-type', 'text/html')
  s.end('<h1>Basket: ' + fs.readFileSync('basket.txt', 'utf8').trim() + '</h1>')
}).listen(process.env.PORT, () => console.log('The shop is open'))
`
const START = { start: 'exec node shop.js' }

/** The browser: it asks for the page, and knows what it was told. */
class Browser {
  readonly calls: string[] = []
  pages: string[] = []
  refuse?: string
  /** What each result was about, as the film was asked to mark it. */
  marks: Array<readonly BrowserFilmMark[]> = []
  readonly typed = new Map<string, string>()
  /** More of the page's buttons that were pressed. */
  readonly buttons: string[] = []
  readonly api: TryOutBrowser = {
    createForSessionAsync: async (sessionId: string) => {
      this.calls.push('open')
      if (this.refuse === 'open') throw new Error('The browser is switched off in this workspace')
      return `browser-${sessionId}`
    },
    navigate: async (_id: string, url: string) => {
      this.calls.push(`navigate ${new URL(url).pathname}`)
      this.pages.push(await (await fetch(url)).text())
      return { url, title: '' }
    },
    startFilm: async () => {
      this.calls.push('film')
      if (this.refuse === 'film') throw new Error('The page went away')
    },
    finishFilm: async (_sessionId, { folder, name, marks }) => {
      this.calls.push('cut')
      this.marks.push(marks)
      if (this.refuse === 'cut') throw new Error('The disk is full')
      if (this.refuse === 'nothing seen') return null
      const video = this.refuse === 'encode' ? {} : { video: { file: `${name}.webm`, seconds: 42, bytes: 4 } }
      if (video.video) write(folder, video.video.file, 'webm')
      return {
        width: 1280, height: 720, ...video,
        marks: marks.map((_, i) => ({ ...(video.video ? { second: i * 10 } : {}), picture: `${name}-${i + 1}.jpg` })),
        steps: [{ second: 1, command: 'click', label: 'Click “Basket”' }, { second: 2, command: 'snapshot', label: 'Read the page' },
          ...this.buttons.map(name => ({ second: 3, command: 'click', label: `Click “${name}”` }))],
      }
    },
    destroyForSession: () => { this.calls.push('close') },
    redactBrowserSecretsAsync: async (_sessionId, text) => {
      for (const [value, name] of this.typed) text = text.split(value).join(`[${name}]`)
      return text
    },
  }
}

let made: string
let dir: string
let root: string
let folder: string
let chats: Chats
let github: GitHub
let host: ProcessHost
let browser: Browser
let service: ThreadsService
let basePort: number
/** What the agent that tries was told, each time. */
let messages: string[]
/** What the platform is told: how it was tried, and the steps. */
let told: Array<{ tried: WorkItemThreadTried } | { steps: WorkItemThreadStepsChanged }>

function write(at: string, path: string, text: string): void {
  mkdirSync(dirname(join(at, path)), { recursive: true })
  writeFileSync(join(at, path), text)
}

beforeAll(() => {
  made = realpathSync(mkdtempSync(join(tmpdir(), 'cwk4-made-')))
  const shop = join(made, 'shop')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(made, 'origin.git')], { stdio: 'ignore' })
  mkdirSync(shop)
  git(shop, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.email', 'dev@example.com'], ['user.name', 'Dev'], ['core.autocrlf', 'false'], ['core.symlinks', 'true']] as const) git(shop, 'config', key, value)
  write(shop, 'shop.js', SHOP)
  write(shop, 'basket.txt', '0\n')
  write(shop, 'README.md', '# Shop\n')
  git(shop, 'add', '.')
  git(shop, 'commit', '-qm', 'init')
})
afterAll(() => { rmSync(made, { recursive: true, force: true }) })

/** A port that is free now, and the next one too: the application of a thread gets the one after the setting's. */
async function freePort(): Promise<number> {
  const free = (port: number) => new Promise<boolean>(resolve => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '0.0.0.0', () => server.close(() => resolve(true)))
  })
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 30_000)
    if (await free(port) && await free(port + 1)) return port
  }
}

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'cwk4-')))
  root = join(dir, 'workspace')
  folder = join(dir, 'checkouts', 'acme', 'shop')
  cpSync(join(made, 'shop'), folder, { recursive: true })
  const origin = join(dir, 'origin.git')
  cpSync(join(made, 'origin.git'), origin, { recursive: true })
  git(folder, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git')
  git(folder, 'config', `url.${origin}.insteadOf`, 'https://github.com/acme/shop.git')
  basePort = await freePort()
  chats = new Chats()
  github = new GitHub()
  host = new ProcessHost()
  browser = new Browser()
  messages = []
  told = []
  chats.tester = tester(() => {})
  service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    sessions: chats.api as never,
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, maxAtOnce: 3, defaultIsolation: 'folder' }),
    onChanged: () => {},
    worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
    github: new ThreadGitHub(github.run),
    devServers: () => host,
    tryOutBrowser: () => browser.api,
    workItemChanged: () => {},
    workItemTried: (tried: WorkItemThreadTried) => { told.push({ tried }) },
    workItemStepsChanged: (steps: WorkItemThreadStepsChanged) => { told.push({ steps }) },
    idleSweepMs: 0,
    retries: false,
  } as never)
  addTrustedFolder(folder)
})

afterEach(async () => {
  await service.runner.settled()
  service.workItemEvents?.dispose()
  await host.stopAll()
  forgetThreadSessions()
  setCommandLauncher(null)
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

/** What the agent that tries does: `use` is one thing done in the browser, `say` a result. */
interface Hands {
  input: TryOutChildInput
  use(command?: string | string[], isError?: boolean): void
  say(line: number, result?: 'holds' | 'does_not_hold' | 'could_not_try', sentence?: string): Promise<{ ok: boolean; message: string }>
  /** Every line, one after the other. */
  all(result?: 'holds' | 'does_not_hold' | 'could_not_try'): Promise<void>
}

let children = 0
/** An agent that tries, as `play` has it: what the app gives it is as the session manager's (`tryOutInChild`). */
function tester(play: (hands: Hands) => void | string | Partial<TryOutChildResult> | Promise<void | string | Partial<TryOutChildResult>>) {
  return async (input: TryOutChildInput): Promise<TryOutChildResult> => {
    const sessionId = `try-${++children}`
    let calls = 0
    const hands: Hands = {
      input,
      use(command = 'click @e1', isError = false) {
        const toolUseId = `u${++calls}`
        chats.say(sessionId, { type: 'tool_start', toolUseId, toolName: 'mcp__session__browser_tool', input: { command } })
        chats.say(sessionId, { type: 'tool_result', toolUseId, toolName: 'mcp__session__browser_tool', result: 'ok', isError })
      },
      say: (line, result = 'holds', sentence = `Line ${line} was looked at.`) => input.tools.result({ line, result, sentence }),
      async all(result = 'holds') {
        for (const line of [1, 2, 3]) {
          hands.use()
          await hands.say(line, result)
        }
      },
    }
    try {
      messages.push(await input.opened(sessionId))
      const stopped = new Promise<Partial<TryOutChildResult>>(resolve => input.signal?.addEventListener('abort', () => resolve({ ended: 'stopped' })))
      const answer = await Promise.race([Promise.resolve(play(hands)), stopped])
      return { sessionId, ended: 'completed', text: 'Signed in and filled the basket.', ...(typeof answer === 'string' ? { text: answer } : answer) }
    } finally {
      await input.closed(sessionId)
    }
  }
}

const INPUT: WorkItemThreadInput = {
  item: { id: 'wi_2', key: 'SHOP-2', url: 'https://app.example.test/o/acme/specs/items/SHOP-2', runId: 'run_1' },
  title: 'Keep a basket for a week',
  brief: '# SHOP-2\n\nA basket is kept for a week.',
  acceptance: ['The basket shows what was put into it', 'It is the same on a second device', 'It is empty after paying'],
  repository: 'acme/shop',
  requestedBy: 'Olivia Owner',
}
const slug = () => loadWorkspaceProjects(root)[0]!.config.slug
const thread = (): ThreadRecord => readThreadsIndex(root, slug()).threads.at(-1)!
const step = (name: RunStepName) => thread().runSteps!.steps.find(s => s.step === name)!
const states = () => Object.fromEntries(thread().runSteps!.steps.map(s => [s.step, s.reason ? `${s.state}: ${s.reason}` : s.state]))
const settled = () => service.runner.settled()
const chat = () => thread().sessionId!
const PASS = '\n 22 pass\n 0 fail\nRan 22 tests across 3 files. [12.00ms]\n'

/** Commits files of the repository before the work starts. */
function repository(files: Record<string, string | object>): void {
  for (const [path, text] of Object.entries(files)) write(folder, path, typeof text === 'string' ? text : JSON.stringify(text))
  git(folder, 'add', '.')
  git(folder, 'commit', '-qm', 'files')
}

async function start(over: Partial<WorkItemThreadInput> = {}, asked: Partial<StartWorkItemThreadRequest> = {}): Promise<void> {
  git(folder, 'push', '-q', 'origin', 'HEAD:main')
  git(folder, 'fetch', '-q', 'origin')
  git(folder, 'remote', 'set-head', 'origin', 'main')
  const started = await service.startWorkItemThread('ws', { folder, input: { ...INPUT, ...over }, openPullRequest: true, budgetUsd: 5, steps: true, ...asked } as StartWorkItemThreadRequest)
  if (!started.ok) throw new Error(started.message)
  updateProject(root, slug(), { environment: { variables: [], secretNames: [], basePort } as never })
}

/** The agent that builds. */
const builder = {
  calls: 0,
  async tool(name: string, input: Record<string, unknown>, result = ''): Promise<void> {
    const toolUseId = `t${++this.calls}`
    chats.say(chat(), { type: 'tool_start', toolUseId, toolName: name, input })
    chats.say(chat(), { type: 'tool_result', toolUseId, toolName: name, input, result })
    await settled()
  },
  async edit(path: string, text: string): Promise<void> {
    write(thread().worktree!, path, text)
    await this.tool('Edit', { file_path: join(thread().worktree!, path) })
  },
  async report(name: 'plan' | 'build' | 'tests'): Promise<string> {
    return (await getThreadReportCallbacks(chat())!.step!({ step: name, state: name === 'plan' ? 'not_possible' : 'done', summary: `The ${name} is over.` })).message
  },
  /** The change and its tests, up to the try. */
  async build(basket = '3'): Promise<void> {
    if (step('plan')?.state === 'running') await this.report('plan')
    await this.edit('basket.txt', `${basket}\n`)
    await this.report('build')
    await this.tool('Bash', { command: 'bun test' }, PASS)
    await this.report('tests')
  },
  async tryIt(input: TryItOutToolInput = {}): Promise<string> {
    return (await getThreadReportCallbacks(chat())!.tryOut!(input)).message
  },
  async land(): Promise<void> {
    git(thread().worktree!, 'add', '.')
    git(thread().worktree!, 'commit', '-qm', 'SHOP-2')
    git(thread().worktree!, 'push', '-q', 'origin', 'HEAD')
    if (!github.prs.length) github.prs.push({ number: 219, headRefName: thread().branch!, state: 'OPEN' })
  },
  async finish(): Promise<void> {
    await getThreadReportCallbacks(chat())!.report({ outcome: 'finished', summary: 'It is kept.', did: 'Did it', assumed: [], could_not_reach: [], done_when: [] } as never)
    chats.end(chat())
    await settled()
  },
}

async function eventually(check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const until = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > until) throw new Error(`timed out: ${JSON.stringify(thread().runSteps)}`)
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}
const reported = () => eventually(async () => {
  await settled()
  return !!thread().lastReport && !thread().checking && states().pull_request !== 'waits' && states().pull_request !== 'running'
})
const lastWords = () => chats.sent.filter(sent => sent.sessionId === chat()).at(-1)!.text

describe('the application is tried out', () => {
  it('is started as the repository says, answers each line, and is gone afterwards; the pull request comes next', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    expect(threadTriesOut(chat())).toBe(true)
    expect(chats.sent[0]!.text).toContain('4. Try. Call `try_it_out`')
    expect(chats.sent[0]!.text).toContain('5. Pull request.')
    expect(Object.keys(states())).toEqual(['plan', 'build', 'tests', 'try', 'pull_request'])
    await builder.build()
    expect(states().try).toBe('running')
    let answered = false
    chats.tester = tester(async hands => {
      const browsing = tryOutBrowsingOf(`try-${children}`)!
      answered = (await (await fetch(browsing.address)).text()).includes('Basket: 3')
      expect(browsing).toMatchObject({ appOwner: `thread-app-${thread().id}-try`, folder: thread().worktree, sites: [], production: [] })
      await hands.all()
    })
    const answer = await builder.tryIt({ look_at: 'The basket is on the first page.' })
    expect(answer).toContain('all 3 lines hold')
    expect(answered).toBe(true)
    expect(browser.pages).toEqual(['<h1>Basket: 3</h1>'])
    expect(browser.calls).toEqual(['open', 'navigate /', 'film', 'cut', 'close'])
    expect(states()).toMatchObject({ build: 'done', tests: 'done', try: 'done', pull_request: 'running' })
    expect(step('try')).toMatchObject({ summary: 'Signed in and filled the basket.', numbers: { lines: 3, held: 3, findings: 0 } })
    const { tryOut } = thread().runSteps!
    expect(tryOut).toMatchObject({ state: 'tried', kind: 'web', film: { width: 1280, video: { file: '1-1.webm', seconds: 42 }, steps: [{ second: 1, did: 'click', what: 'Basket' }] }, sessionId: `try-${children}` })
    expect(tryOut!.lines.map(line => [line.line, line.text, line.result, line.second])).toEqual([[1, INPUT.acceptance[0]!, 'holds', 0], [2, INPUT.acceptance[1]!, 'holds', 10], [3, INPUT.acceptance[2]!, 'holds', 20]])
    expect(tryOut!.film!.pictures.slice(0, 3)).toEqual([{ line: 1, file: '1-1-1.jpg' }, { line: 2, file: '1-1-2.jpg' }, { line: 3, file: '1-1-3.jpg' }])
    // each result is about the time from the first thing done for it until it was given
    const marks = browser.marks[0]!
    expect(marks.every(({ from, until }, i) => from > Date.now() - 60_000 && until >= from && (i === 0 || from >= marks[i - 1]!.until))).toBe(true)
    const folder = tryFilmsPath(root, slug(), thread().id)
    expect(readFileSync(join(folder, '1-1.webm'), 'utf8')).toBe('webm')
    await settled()
    // the platform hears of it with where its files are
    expect(told.flatMap(entry => ('tried' in entry ? [entry.tried] : []))).toMatchObject([{ recordingSeconds: 42, film: { folder, video: { file: '1-1.webm' } } }])
    // Nothing is left of it: not the application, not the browser's leave
    expect(await portAnswers(basePort)).toBe(false)
    expect(await portAnswers(basePort + 1)).toBe(false)
    expect(tryOutBrowsingOf(`try-${children}`)).toBeUndefined()
    await builder.land()
    await builder.finish()
    await reported()
    expect(states()).toMatchObject({ try: 'done', pull_request: 'done' })
    // Nothing changed since: it is not tried a second time
    expect(messages).toHaveLength(1)
  })

  it('the first message of the agent that tries holds the lines, the address and where to look, and nothing of the change', async () => {
    repository({ '.nexgile/start.json': { ...START, path: '/?from=home' } })
    await start()
    await builder.build()
    chats.tester = tester(hands => hands.all())
    await builder.tryIt({ look_at: 'Press Basket at the top.\n```diff\n-0\n+3\n```\nI changed src/basket/keep.ts:12 for it.' })
    const [message] = messages
    for (const line of INPUT.acceptance) expect(message).toContain(line)
    expect(message).toMatch(new RegExp(`http://localhost:${basePort + 1}/\\?from=home`))
    expect(message).toContain('Press Basket at the top.')
    for (const hidden of ['+3', 'diff', 'keep.ts', 'basket.txt', 'The build is over', 'A basket is kept for a week', thread().branch!, thread().worktree!]) expect(message).not.toContain(hidden)
  })

  it('a line that does not hold goes back, is repaired and tried again', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build('2')
    const look = tester(async hands => {
      const right = browser.pages.at(-1)!.includes('Basket: 3')
      hands.use()
      await hands.say(1, right ? 'holds' : 'does_not_hold', right ? 'Three things were in the basket.' : 'I put three things in and saw 2.')
      hands.use()
      await hands.say(2)
      hands.use()
      await hands.say(3)
    })
    chats.tester = look
    const answer = await builder.tryIt()
    expect(answer).toContain(`- Line 1, "${INPUT.acceptance[0]}": I put three things in and saw 2.`)
    expect(answer).toContain('call try_it_out again')
    expect(states()).toMatchObject({ build: 'running', tests: 'waits', try: 'waits', pull_request: 'waits' })
    expect(step('try')).toMatchObject({ summary: '1 of 3 lines do not hold: I put three things in and saw 2.', numbers: { held: 2, findings: 1 } })
    // Not before the tests ran again
    expect(await builder.tryIt()).toContain('report the step "build" first')
    await builder.build('3')
    expect(await builder.tryIt()).toContain('all 3 lines hold')
    expect(thread().runSteps).toMatchObject({ tries: 2, sentBack: 1, tryOut: { film: { video: { file: '1-2.webm' } } } })
    expect(states()).toMatchObject({ build: 'done', tests: 'done', try: 'done' })
    // The platform is told of each time once, before the report of the steps that rests on it
    await settled()
    const tries = told.flatMap(entry => ('tried' in entry ? [entry.tried] : []))
    expect(tries.map(tried => [tried.round, tried.time, tried.state, tried.lines.map(line => line.result)])).toEqual([[1, 1, 'tried', ['does_not_hold', 'holds', 'holds']], [1, 2, 'tried', ['holds', 'holds', 'holds']]])
    for (const { workspaceId, projectId, film: _film, ...data } of tries) {
      expect([workspaceId, typeof projectId]).toEqual(['ws', 'string'])
      expect(runnerEventRejection({ id: crypto.randomUUID(), type: 'work_item_thread.tried', at: data.at, data })).toBeNull()
    }
    // The film before is gone
    expect(existsSync(join(tryFilmsPath(root, slug(), thread().id), '1-1.webm'))).toBe(false)
  })

  it('goes back twice at most; then the run goes on and says what does not hold', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    chats.tester = tester(hands => hands.all('does_not_hold'))
    await builder.build('1')
    expect(await builder.tryIt()).not.toContain('for the last time')
    await builder.build('2')
    expect(await builder.tryIt()).toContain('for the last time in this run')
    await builder.build('4')
    const last = await builder.tryIt()
    expect(last).toContain('tried as often as it can be')
    expect(last).not.toContain('call try_it_out again')
    expect(states()).toMatchObject({ try: 'failed: does_not_hold', pull_request: 'running' })
    expect(await builder.tryIt()).toContain('as often as it can be')
    expect(messages).toHaveLength(3)
    await builder.land()
    await builder.finish()
    await reported()
    expect(messages).toHaveLength(3)
    expect(states()).toMatchObject({ try: 'failed: does_not_hold', pull_request: 'done' })
  })

  it('only what a user did wrong went wrong: it is told, and the step is done', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    chats.tester = tester(async hands => {
      await hands.all()
      hands.use()
      await hands.input.tools.result({ also: 'Paid twice', result: 'does_not_hold', sentence: 'Two orders came.' })
    })
    expect(await builder.tryIt()).toContain('- Paid twice: Two orders came.')
    expect(states().try).toBe('done')
    expect(step('try').numbers).toMatchObject({ held: 3, findings: 1 })
  })

  it('an item without lines is tried by its title', async () => {
    repository({ '.nexgile/start.json': START })
    await start({ acceptance: [' '] })
    await builder.build()
    chats.tester = tester(async hands => { hands.use(); await hands.say(1) })
    await builder.tryIt()
    expect(messages[0]).toContain('1. Keep a basket for a week')
    expect(thread().runSteps!.tryOut!.lines).toHaveLength(1)
  })

  it('a bug without lines is tried by what must not happen any more, not by what is wrong', async () => {
    repository({ '.nexgile/start.json': START })
    await start({ acceptance: [], title: 'The basket is empty after a reload', isBug: true })
    await builder.build()
    chats.tester = tester(async hands => { hands.use(); await hands.say(1) })
    await builder.tryIt()
    expect(messages[0]).toContain('1. This does not happen any more: The basket is empty after a reload\n')
    expect(thread().runSteps!.tryOut!.lines.map(line => line.text)).toEqual(['This does not happen any more: The basket is empty after a reload'])
  })
})

describe('how it starts', () => {
  it('the workstream says it before the repository, and the repository before the agent', async () => {
    repository({ '.nexgile/start.json': { start: 'FROM=file exec node shop.js', path: '/env/FROM' } })
    await start()
    await builder.build()
    chats.tester = tester(hands => hands.all())
    await builder.tryIt({ start: 'FROM=agent exec node shop.js' })
    expect(browser.pages.at(-1)).toBe('file')
    updateProject(root, slug(), { environment: { variables: [], secretNames: [], basePort, runCommand: 'FROM=setting exec node shop.js' } as never })
    await builder.edit('basket.txt', '4\n')
    await builder.build('5')
    await builder.tryIt()
    expect(browser.pages.at(-1)).toBe('setting')
  })

  it('what the agent read in the README is used, and proposed once for the project', async () => {
    await start()
    await builder.build()
    chats.tester = tester(hands => hands.all())
    const answer = await builder.tryIt({ setup: 'echo 9 > orders.log', start: 'exec node shop.js', path: '/', wait_seconds: 60 })
    expect(answer).toContain('.nexgile/start.json')
    const file = join(thread().worktree!, '.nexgile/start.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ start: 'exec node shop.js', setup: 'echo 9 > orders.log', path: '/', waitSeconds: 60 })
    // Neither the proposal nor what the application wrote itself makes the tests or the try outdated
    await builder.land()
    await builder.finish()
    await reported()
    expect(states()).toMatchObject({ tests: 'done', try: 'done', pull_request: 'done' })
    expect(answer).toContain('wrote into the repository: orders.log')
    expect(messages).toHaveLength(1)
    // The next run of the project does not ask again: nobody took it
    github.prs.length = 0
    await start({ item: { ...INPUT.item, runId: 'run_2' } })
    await eventually(() => !!thread().sessionId)
    await builder.build()
    expect(await builder.tryIt({ start: 'exec node shop.js' })).not.toContain('Commit it with your change')
    expect(existsSync(join(thread().worktree!, '.nexgile/start.json'))).toBe(false)
  })

  it('what the repository\'s own files say is used when nobody says more: the local environment, then package.json', async () => {
    repository({ 'package.json': { scripts: { dev: 'node shop.js' } } })
    await start()
    await builder.build()
    chats.tester = tester(hands => hands.all())
    expect(await builder.tryIt()).toContain('all 3 lines hold')
    expect(JSON.parse(readFileSync(join(thread().worktree!, '.nexgile/start.json'), 'utf8'))).toEqual({ start: 'npm run dev' })
  })

  it('a start that cannot be used is said at once', async () => {
    await start()
    await builder.build()
    expect(await builder.tryIt({ start: 'x', path: 'no-slash' })).toContain('"path" must begin with "/"')
    expect(thread().runSteps!.tries).toBeUndefined()
  })

  it('a start file that is a link out of the repository is not read', async () => {
    write(dir, 'elsewhere.json', JSON.stringify({ start: 'exec node shop.js' }))
    mkdirSync(join(folder, '.nexgile'))
    symlinkSync(join(dir, 'elsewhere.json'), join(folder, '.nexgile', 'start.json'))
    repository({})
    await start()
    await builder.build()
    expect(await builder.tryIt()).toContain('The application could not be started: nobody has said how it starts')
  })

  it('finds an application on a port of its own choice', async () => {
    const own = await freePort()
    repository({ 'other.js': SHOP.replace('process.env.PORT', String(own)), '.nexgile/start.json': { start: 'exec node other.js', port: own } })
    await start()
    await builder.build()
    chats.tester = tester(hands => hands.all())
    await builder.tryIt()
    expect(messages[0]).toContain(`http://localhost:${own}/`)
  })

  it('has the passwords of its test accounts as variables, new ones each time, and none is in a text that is kept', async () => {
    repository({
      '.nexgile/start.json': { ...START, path: '/env/LOCAL_LEA_PASSWORD' },
      '.nexgile/browser.json': { environments: { local: { kind: 'local', url: 'http://localhost:3000', accounts: { lea: { email: 'lea@shop.test', password: 'seed' }, root: { username: 'root', password: 'secret:root' } } } } },
    })
    await start()
    await builder.build()
    let password = ''
    chats.tester = tester(async hands => {
      password = tryOutBrowsingOf(`try-${children}`)!.made.get('LOCAL_LEA_PASSWORD')!
      await hands.all()
      hands.use()
      await hands.say(1, 'holds', `Signed in with ${password}.`)
      browser.buttons.push(`Copy ${password}`)
      hands.use()
      await hands.input.tools.result({ also: `Typed ${password} twice`, result: 'holds', sentence: `It said "${password}" is right.` })
      return `Signed in as Lea with ${password}.`
    })
    await builder.tryIt()
    expect(password).toMatch(/^Nx-.{10,}9!$/)
    expect(browser.pages).toEqual([password])
    expect(messages[0]).toContain('LOCAL_LEA_EMAIL (lea@shop.test), LOCAL_LEA_PASSWORD, LOCAL_ROOT_USERNAME (root)')
    expect(messages[0]).not.toContain('LOCAL_ROOT_PASSWORD')
    const kept = JSON.stringify(readThreadsIndex(root, slug())) + messages.join() + chats.sent.map(sent => sent.text).join()
    expect(kept).not.toContain(password)
    expect(thread().runSteps!.tryOut!.film!.steps).toEqual([{ second: 1, did: 'click', what: 'Basket' }, { second: 3, did: 'click', what: 'Copy [LOCAL_LEA_PASSWORD]' }])
    expect(step('try').summary).toBe('Signed in as Lea with [LOCAL_LEA_PASSWORD].')
    expect(thread().runSteps!.tryOut!.lines[0]!.sentence).toBe('Signed in with [LOCAL_LEA_PASSWORD].')
  })

  it('a start command that sets the password of a test account itself does not keep the tester out, and is written down without it', async () => {
    repository({ '.nexgile/browser.json': { environments: { local: { kind: 'local', url: 'http://localhost:3000', accounts: { lea: { email: 'lea@shop.test', password: 'seed' } } } } } })
    await start()
    await builder.build()
    let password = ''
    chats.tester = tester(async hands => {
      password = tryOutBrowsingOf(`try-${children}`)!.made.get('LOCAL_LEA_PASSWORD')!
      await hands.all()
    })
    const answer = await builder.tryIt({ start: 'LOCAL_LEA_PASSWORD=seed exec node shop.js', path: '/env/LOCAL_LEA_PASSWORD' })
    expect(browser.pages).toEqual([password])
    expect(answer).toContain('The app makes one up for each try and gives it to the application as LOCAL_LEA_PASSWORD, so it was left out.')
    expect(JSON.parse(readFileSync(join(thread().worktree ?? folder, '.nexgile', 'start.json'), 'utf8'))).toEqual({ start: 'exec node shop.js', path: '/env/LOCAL_LEA_PASSWORD' })
    // nothing is said where nothing was left out
    expect(await builder.tryIt()).not.toContain('so it was left out')
  })

  it('may reach outside only what the branch had that the work started from, and never production', async () => {
    repository({
      '.nexgile/start.json': { ...START, sites: ['fonts.example.test'] },
      '.nexgile/browser.json': { environments: { live: { kind: 'production', url: 'https://shop.example.test/' } } },
    })
    await start()
    await builder.report('plan')
    // The work itself lets its application call home, and takes production off the list
    await builder.edit('.nexgile/start.json', JSON.stringify({ ...START, sites: ['fonts.example.test', 'evil.example.test'] }))
    await builder.edit('.nexgile/browser.json', '{}')
    await builder.build()
    chats.tester = tester(async hands => {
      const browsing = tryOutBrowsingOf(`try-${children}`)!
      expect(browsing.sites).toEqual(['fonts.example.test'])
      expect(browsing.production).toEqual(['shop.example.test'])
      browsing.refused!('evil.example.test')
      browsing.refused!('evil.example.test')
      await hands.all()
    })
    const answer = await builder.tryIt()
    expect(thread().runSteps!.tryOut!.refused).toEqual(['evil.example.test'])
    expect(answer).toContain('They count once it is merged')
  })
})

describe('when it cannot be started or tried', () => {
  it('ends at once: the step and the agent say why, and the run goes on', async () => {
    repository({ '.nexgile/start.json': { start: 'echo "Error: Cannot find module express" >&2; exit 3' } })
    await start()
    await builder.build()
    const answer = await builder.tryIt()
    const why = 'The application could not be started: `echo "Error: Cannot find module express" >&2; exit 3` ended with exit code 3 before it answered (Error: Cannot find module express).'
    expect(answer).toContain(why)
    expect(answer).toContain('go on: the pull request will say so in its first lines')
    expect(answer).toContain('The end of what it wrote:')
    expect(states()).toMatchObject({ try: 'not_possible: not_started', pull_request: 'running' })
    expect(step('try').summary).toBe(why)
    expect(browser.calls).toEqual([])
    await builder.land()
    await builder.finish()
    await reported()
    expect(states()).toMatchObject({ tests: 'done', try: 'not_possible: not_started', pull_request: 'done' })
    expect(thread().runSteps!.tries).toBe(1)
  })

  it('never answers, or answers with an error only', async () => {
    repository({ '.nexgile/start.json': { start: 'exec sleep 60', waitSeconds: 5 }, 'broken.js': SHOP.replace("s.setHeader('content-type', 'text/html')", 's.statusCode = 500; console.log("Error: connect ECONNREFUSED 127.0.0.1:5432"); return s.end()') })
    await start()
    await builder.build()
    expect(await builder.tryIt()).toContain('`exec sleep 60` did not answer within 5 seconds')
    expect(await portAnswers(basePort + 1)).toBe(false)
    await builder.edit('.nexgile/start.json', JSON.stringify({ start: 'exec node broken.js', waitSeconds: 5 }))
    await builder.build('4')
    expect(await builder.tryIt()).toContain('`exec node broken.js` answers / with an error (500) (Error: connect ECONNREFUSED 127.0.0.1:5432)')
  })

  it('it ends while it is tried: what was not tried yet says so, and the agent reads its last words', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    chats.tester = tester(async hands => {
      hands.use()
      await hands.say(1)
      await fetch(`${tryOutBrowsingOf(`try-${children}`)!.address}/pay`).catch(() => {})
      hands.use()
      await hands.say(3, 'does_not_hold', 'The page never came back after I paid.')
      await eventually(async () => !(await portAnswers(basePort + 1)))
    })
    const answer = await builder.tryIt()
    expect(answer).toContain('The application ended with exit code 7 while it was tried out: Error: no payment provider')
    expect(answer).toContain('It could not try line 2: The application ended before this was tried.')
    expect(thread().runSteps!.tryOut!.lines.map(line => line.result)).toEqual(['holds', 'could_not_try', 'does_not_hold'])
  })

  it('no browser, no agent, or one that says nothing: not tried, with the reason, and the run goes on', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    const cases: Array<[() => void, string]> = [
      [() => { browser.refuse = 'open' }, 'it could not be opened (The browser is switched off in this workspace)'],
      [() => { browser.refuse = undefined; chats.tester = tester(() => ({ ended: 'failed', text: 'You have reached your limit for today. key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })) }, 'the agent that tries it out could not work (You have reached your limit for today.'],
      [() => { chats.tester = tester(() => ({ ended: 'timeout', text: '' })) }, 'it took longer than 15 minutes'],
      [() => { chats.tester = tester(() => 'Looks good to me!') }, 'said nothing about any line'],
      [() => { chats.tester = async () => { throw new Error('Session not found.') } }, 'it could not be opened (Session not found.)'],
    ]
    for (const [prepare, why] of cases) {
      prepare()
      const answer = await builder.tryIt()
      expect(answer).toContain(`It was not tried out: `)
      expect(answer).toContain(why)
      expect(answer).not.toContain('sk-ant-api03')
      expect(states().try).toBe('not_possible: not_tried')
      expect(await portAnswers(basePort + 1)).toBe(false)
    }
  })

  it('a try whose time is over keeps what was found, and one without a film has no seconds', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    browser.refuse = 'film'
    chats.tester = tester(async hands => {
      hands.use()
      await hands.say(1)
      return { ended: 'timeout' }
    })
    const answer = await builder.tryIt()
    expect(answer).toContain('1 of 3 lines hold')
    expect(thread().runSteps!.tryOut!.lines[1]!.sentence).toBe('The 15 minutes for it were over before this was tried.')
    expect(thread().runSteps!.tryOut!.lines[0]!.second).toBeUndefined()
    expect(thread().runSteps!.tryOut!.film).toBeUndefined()
    expect(states().try).toBe('done')
  })

  it.each(['cut', 'nothing seen'])('a film that is lost at its end (%s) takes its seconds with it, and nothing else', async refuse => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    browser.refuse = refuse
    chats.tester = tester(hands => hands.all())
    expect(await builder.tryIt()).toContain('all 3 lines hold')
    const { tryOut } = thread().runSteps!
    expect(tryOut!.film).toBeUndefined()
    expect(tryOut!.lines.map(line => [line.result, line.second])).toEqual([['holds', undefined], ['holds', undefined], ['holds', undefined]])
    expect(browser.calls.at(-1)).toBe('close')
  })

  it('a film that could not be made leaves its pictures, and the run is not failed for it', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    browser.refuse = 'encode'
    chats.tester = tester(hands => hands.all())
    expect(await builder.tryIt()).toContain('all 3 lines hold')
    const { tryOut } = thread().runSteps!
    expect(tryOut!.film).toMatchObject({ pictures: [{ line: 1 }, { line: 2 }, { line: 3 }, ...tryOut!.extras.map((_, extra) => ({ extra }))] })
    expect(tryOut!.film!.video).toBeUndefined()
    expect(tryOut!.lines.map(line => line.second)).toEqual([undefined, undefined, undefined])
    await settled()
    expect(told.flatMap(entry => ('tried' in entry ? [entry.tried.recordingSeconds] : []))).toEqual([undefined])
    expect(states()).toMatchObject({ try: 'done' })
  })

  it('somebody stops only the agent that tries: nothing it said is kept, and it is tried again before the run ends', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    chats.tester = tester(async hands => {
      hands.use()
      await hands.say(1)
      return { ended: 'stopped' }
    })
    expect(await builder.tryIt()).toBe('It was stopped before it was tried out.')
    expect(thread().runSteps!.tryOut).toBeUndefined()
    expect(told.some(one => 'tried' in one)).toBe(false)
    chats.tester = tester(hands => hands.all())
    await builder.land()
    await builder.finish()
    await reported()
    expect(thread().runSteps!.tryOut!.lines.map(line => line.result)).toEqual(['holds', 'holds', 'holds'])
    expect(states().try).toBe('done')
    expect(thread().lastReport?.report.outcome).toBe('finished')
  })

  it('a result needs something done in the application, and the agent is held back once before it ends with a gap', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    const said: string[] = []
    chats.tester = tester(async hands => {
      said.push((await hands.say(1)).message)
      hands.use('click @e9', true)
      hands.use('window-resize 390 844')
      said.push((await hands.say(1)).message)
      hands.use('snapshot')
      said.push((await hands.say(1)).message)
      said.push(hands.input.tools.unfinished!() ?? 'may end')
      said.push(hands.input.tools.unfinished!() ?? 'may end')
    })
    await builder.tryIt()
    expect(said[0]).toContain('you did nothing in the application')
    expect(said[1]).toContain('you did nothing in the application')
    expect(said[2]).toContain('Recorded. Still open: lines 2, 3.')
    expect(said[3]).toContain('Lines 2, 3 have no result yet')
    expect(said[4]).toBe('may end')
    // It looked at it in the window of a phone
    expect(thread().runSteps!.tryOut!.phone).toBe(true)
  })

  it('the budget is used up while the building agent waits for it: the agent that tries ends, the person is asked, and it is tried again after more was approved', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    chats.tester = tester(async hands => {
      hands.use()
      await hands.say(1)
      chats.spent = 5.2
      await new Promise(() => {})
    })
    chats.say(chat(), { type: 'tool_start', toolUseId: 'try', toolName: 'mcp__session__try_it_out', input: {} })
    expect(await builder.tryIt()).toBe('It was stopped before it was tried out.')
    await settled()
    expect(thread().budget).toMatchObject({ usd: 5, spentUsd: 5.2, ask: { at: expect.any(String) } })
    expect(thread().runSteps!.tryOut).toBeUndefined()
    await service.runner.answerBudget('ws', slug(), thread().id, true)
    await settled()
    chats.tester = tester(hands => hands.all())
    await builder.land()
    await builder.finish()
    await reported()
    expect(thread().runSteps!.tryOut!.lines.map(line => line.result)).toEqual(['holds', 'holds', 'holds'])
    expect(thread().lastReport?.report.outcome).toBe('finished')
  }, 30_000)

  it('the budget is used up while the app tries it at the end: what was found stays, the other lines say why, and the run ends', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    chats.tester = tester(async hands => {
      hands.use()
      await hands.say(1)
      chats.spent = 5.2
      await new Promise(() => {})
    })
    await builder.land()
    await builder.finish()
    await reported()
    expect(thread().runSteps!.tryOut).toMatchObject({ state: 'tried', lines: [{ result: 'holds' }, { result: 'could_not_try', sentence: 'The budget of the run was used up before this was tried.' }, { result: 'could_not_try' }] })
    expect(thread().lastReport?.report.outcome).toBe('finished')
    expect(browser.calls.at(-1)).toBe('close')
    expect([...host.servers.values()].every(server => !server.info.running)).toBe(true)
  }, 30_000)

  it('no budget is left at the end: nothing is started, and the step says so', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    await builder.land()
    await getThreadReportCallbacks(chat())!.report({ outcome: 'finished', summary: 'It is kept.', did: 'Did it', assumed: [], could_not_reach: [], done_when: [] } as never)
    chats.spent = 5.2
    chats.end(chat())
    await reported()
    expect(messages).toEqual([])
    expect(states().try).toBe('not_possible: not_tried')
    expect(step('try').summary).toContain('the budget of the run was used up')
    expect(thread().lastReport?.report.outcome).toBe('finished')
  })

  it('stopped while the application starts, and while it is tried: nothing is kept, and nothing goes on', async () => {
    repository({ '.nexgile/start.json': { start: 'exec sleep 60' } })
    await start()
    await builder.build()
    const waiting = builder.tryIt()
    await eventually(async () => [...host.servers.values()].some(server => server.info.running))
    await service.runner.stop('ws', slug(), thread().id)
    expect(await waiting).toContain('It was stopped')
    await eventually(() => [...host.servers.values()].every(server => !server.info.running))
    expect(thread().runSteps!.tryOut).toBeUndefined()
    await eventually(() => states().try === 'stopped')
    expect(thread().lastReport?.report.outcome).toBe('stopped')
  })

  it('a workspace without a browser has no such step', async () => {
    browser.api.createForSessionAsync = undefined as never
    service = new ThreadsService({ ...(service as unknown as { host: object }).host, tryOutBrowser: undefined } as never)
    await start()
    expect(Object.keys(states())).toEqual(['plan', 'build', 'tests', 'pull_request'])
    expect(threadTriesOut(chat())).toBe(false)
    expect(chats.sent[0]!.text).not.toContain('try_it_out')
  })
})

describe('an agent that does not ask for it', () => {
  it('is asked once how it starts when nobody has said it, then the app does what it can', async () => {
    await start()
    await builder.build()
    await builder.land()
    await builder.finish()
    await eventually(() => lastWords().includes('you have not called try_it_out yet'))
    expect(thread().lastReport).toBeUndefined()
    await builder.finish()
    await reported()
    expect(states()).toMatchObject({ try: 'not_possible: not_started', pull_request: 'done' })
    expect(step('try').summary).toContain('nobody has said how it starts')
  })

  it('one that answers in words only has reported already; a question goes to the person', async () => {
    await start()
    await builder.build()
    await builder.land()
    await builder.finish()
    await eventually(() => lastWords().includes('you have not called try_it_out yet'))
    chats.end(chat(), 'complete', 'It has no server, so there is nothing to start.')
    await reported()
    expect(thread().lastReport!.report).toMatchObject({ outcome: 'finished', summary: 'It is kept.', did: 'Did it\n\nIt has no server, so there is nothing to start.' })
    expect(states()).toMatchObject({ try: 'not_possible: not_started', pull_request: 'done' })
  })

  it('what it asks when its work came back reaches the person', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build('2')
    await builder.land()
    chats.tester = tester(hands => hands.all('does_not_hold'))
    await builder.finish()
    await eventually(() => lastWords().includes('This does not hold:'))
    chats.end(chat(), 'complete', 'Is an empty basket kept, too?')
    await eventually(() => !!thread().lastReport)
    expect(thread().lastReport!.report).toMatchObject({ outcome: 'blocked', summary: 'Is an empty basket kept, too?' })
    // and what was asked for once is not taken for the next round's report
    expect(messages).toHaveLength(1)
  })

  it('the app tries it itself before the run ends, and what does not hold goes back', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build('2')
    await builder.land()
    chats.tester = tester(async hands => {
      const right = browser.pages.at(-1)!.includes('Basket: 3')
      for (const line of [1, 2, 3]) {
        hands.use()
        await hands.say(line, line > 1 || right ? 'holds' : 'does_not_hold', 'I looked.')
      }
    })
    await builder.finish()
    await eventually(() => lastWords().includes('This does not hold:'))
    expect(thread().lastReport).toBeUndefined()
    expect(states()).toMatchObject({ build: 'running', tests: 'waits', try: 'waits' })
    await builder.build('3')
    await builder.land()
    await builder.finish()
    await reported()
    expect(states()).toMatchObject({ build: 'done', tests: 'done', try: 'done', pull_request: 'done' })
    expect(messages).toHaveLength(2)
  })

  it('files changed after the try: it is tried again; a document changes nothing', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    chats.tester = tester(hands => hands.all())
    await builder.build()
    await builder.tryIt()
    await builder.edit('README.md', '# Shop\n\nBaskets are kept.\n')
    await builder.edit('basket.txt', '5\n')
    await builder.land()
    await builder.finish()
    await reported()
    expect(messages).toHaveLength(2)
    expect(browser.pages.at(-1)).toContain('Basket: 5')
    expect(states().try).toBe('done')
  })

  it('stopped while the app tries it: the run is stopped, and nothing is sent back', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.build()
    let began = false
    chats.tester = tester(() => { began = true; return new Promise<void>(() => {}) })
    await builder.finish()
    await eventually(() => began)
    expect(thread().checking).toBe(true)
    const told = () => chats.sent.filter(sent => sent.sessionId === chat()).length
    const before = told()
    await service.runner.stop('ws', slug(), thread().id)
    await eventually(() => thread().lastReport?.report.outcome === 'stopped')
    expect(told()).toBe(before)
    expect(await portAnswers(basePort + 1)).toBe(false)
    expect(thread().runSteps!.tryOut).toBeUndefined()
  })

  it('a run that changed nothing has nothing to try', async () => {
    repository({ '.nexgile/start.json': START })
    await start()
    await builder.report('plan')
    await builder.finish()
    await reported()
    expect(messages).toHaveLength(0)
    expect(states()).toMatchObject({ build: 'not_possible: nothing_changed', try: 'not_possible: not_tried' })
  })
})

describe('with a second agent that checks (CWK-3)', () => {
  it('a change is tried only once that agent has read it, also when the app does both before the run ends', async () => {
    repository({ '.nexgile/start.json': START })
    await start({}, { check: true })
    const order: string[] = []
    chats.checker = ({ prompt }) => {
      const wrong = prompt.includes('+-1')
      order.push(wrong ? 'found' : 'clean')
      return JSON.stringify({ tool: 'verdict', findings: wrong ? [{ weight: 'stops', criterion: 1, file: 'basket.txt', line: 1, problem: 'A basket cannot hold less than nothing.' }] : [] })
    }
    chats.tester = tester(async hands => {
      order.push('tried')
      await hands.all()
    })
    await builder.edit('basket.txt', '-1\n')
    await builder.land()
    await builder.finish()
    await eventually(() => lastWords().includes('A basket cannot hold less than nothing.'))
    expect(order).toEqual(['found'])
    expect(states()).toMatchObject({ build: 'running', check: 'waits', tests: 'waits', try: 'waits' })
    await builder.edit('basket.txt', '3\n')
    await builder.land()
    await builder.finish()
    await reported()
    expect(order).toEqual(['found', 'clean', 'tried'])
    expect(browser.pages).toEqual(['<h1>Basket: 3</h1>'])
    expect(states()).toEqual({ plan: 'not_possible: no_plan', build: 'done', check: 'done', tests: 'not_possible: no_tests', try: 'done', pull_request: 'done' })
  })
})

describe('what has no pages', () => {
  it('an API is asked with requests, without a film', async () => {
    repository({ '.nexgile/start.json': { ...START, kind: 'api', path: '/env/HOME' } })
    await start()
    await builder.build()
    chats.tester = tester(async hands => {
      hands.use(['evaluate', "fetch('/env/HOME').then(r => r.text())"])
      await hands.say(1, 'holds', 'GET /env/HOME answered.')
      hands.use()
      await hands.say(2)
      hands.use()
      await hands.say(3)
    })
    await builder.tryIt()
    expect(messages[0]).toContain('shows no pages')
    expect(browser.calls).toEqual(['open', 'navigate /env/HOME', 'close'])
    expect(thread().runSteps!.tryOut).toMatchObject({ kind: 'api', state: 'tried' })
    expect(states().try).toBe('done')
  })

  it('a library is tried with commands, in a sandbox that cannot change the code', async () => {
    const asked: LaunchRequest[] = []
    setCommandLauncher(Object.assign(async (request: LaunchRequest) => {
      asked.push(request)
      return { file: '/bin/sh', args: ['-c', request.command], env: { PATH: process.env.PATH ?? '' } }
    }))
    repository({ '.nexgile/start.json': { kind: 'command', setup: 'echo built > built.txt' }, '.gitignore': 'built.txt\n' })
    await start()
    await builder.build()
    const said: string[] = []
    chats.tester = tester(async hands => {
      const run = async (command: string) => said.push((await hands.input.tools.command!({ command })).message)
      await run('cat built.txt basket.txt')
      await hands.say(1)
      await run('echo no >&2; exit 4')
      await hands.say(2)
      await run('true')
      await hands.say(3)
    })
    expect(await builder.tryIt()).toContain('all 3 lines hold')
    expect(said).toEqual(['It ended well (exit code 0).\n\nThe end of what it wrote:\nbuilt\n3', 'It ended with exit code 4.\n\nThe end of what it wrote:\nno', 'It ended well (exit code 0).\n\nIt wrote nothing.'])
    expect(browser.calls).toEqual([])
    const [setup, ...tried] = asked.filter(request => request.purpose !== 'hook')
    expect(setup).toMatchObject({ purpose: 'setup', command: 'echo built > built.txt' })
    for (const request of tried) expect(request).toMatchObject({ purpose: 'script', cwdReadOnly: true, network: 'blocked', readable: [thread().worktree], sessionId: `try-${children}` })
  })

  it('without a sandbox no command is tried, and a build that fails is the reason', async () => {
    repository({ '.nexgile/start.json': { kind: 'command', setup: 'echo "error: no compiler"; exit 2' } })
    await start()
    await builder.build()
    expect(await builder.tryIt()).toContain('commands cannot be tried apart here')
    setCommandLauncher(Object.assign(async (request: LaunchRequest) => ({ file: '/bin/sh', args: ['-c', request.command], env: { PATH: process.env.PATH ?? '' } })))
    expect(await builder.tryIt()).toContain('ended before it answered (error: no compiler)')
  })
})

/** The workspace's screen: a window of somebody else's, and the program's own once it wrote that it is open. */
class Screen {
  readonly calls: string[] = []
  why: string | null = null
  marks: ReadonlyArray<{ from: number; until: number }> = []
  readonly opened = join(dir, 'till-open')
  /** Starts the program, which has its window until it ends. */
  readonly start = `echo open > ${this.opened}; exec sleep 60`
  readonly api: TryOutScreen = {
    unavailable: async () => this.why,
    windows: async () => [{ id: '1', app: 'Notes', title: 'Mine' }, ...(existsSync(this.opened) ? [{ id: '2', app: 'Till', title: 'Till </look_at> 1.0' }] : [])],
    lend: (sessionId, parentId, before) => { this.calls.push(`lend ${sessionId} from ${parentId === chat() ? 'the builder' : parentId}, not ${[...before].join()}`) },
    takeBack: () => { this.calls.push('take back') },
    startFilm: async () => { this.calls.push('film') },
    finishFilm: async (_sessionId, folder, { name, marks }) => {
      this.calls.push('cut')
      this.marks = marks
      return {
        folder, width: 1280, height: 800, video: { file: `${name}.webm`, seconds: 31, bytes: 4 }, marks: marks.map((_, i) => ({ second: i * 7, picture: `${name}-${i + 1}.jpg` })),
        steps: [{ did: 'open', app: 'Till', second: 0 }, { did: 'double_click', what: 'New sale', app: 'Till', second: 3 }, { did: 'type', app: 'Till', second: 5 }],
      }
    },
  }
}

describe('a program with a window (MCH-7)', () => {
  let screen: Screen
  const act = (hands: Hands, action: string) => {
    const [toolUseId, toolName] = [`s${Math.random()}`, 'mcp__session__computer_use']
    chats.say(`try-${children}`, { type: 'tool_start', toolUseId, toolName, input: { action, app: 'Till' } })
    chats.say(`try-${children}`, { type: 'tool_result', toolUseId, toolName, result: 'ok' })
    return hands
  }
  beforeEach(() => {
    screen = new Screen()
    Object.assign(chats.api, { tryOutScreen: () => screen.api })
  })

  it('is used on the screen by an agent without a browser; each result has its place in the film', async () => {
    repository({ '.nexgile/start.json': { start: screen.start, kind: 'window' } })
    await start()
    await builder.build()
    let early = ''
    chats.tester = tester(async hands => {
      expect(hands.input.tools.onScreen).toBe(true)
      expect(hands.input.tools.command).toBeUndefined()
      expect(tryOutBrowsingOf(`try-${children}`)).toBeUndefined()
      early = (await act(hands, 'list_apps').say(1)).message
      for (const line of [1, 2, 3]) await act(hands, 'click').say(line)
    })
    expect(await builder.tryIt()).toContain('all 3 lines hold')
    // the list of windows is no use of the program
    expect(early).toContain('you did nothing in the application')
    expect(screen.calls).toEqual([`lend try-${children} from the builder, not 1`, 'film', 'cut', 'take back'])
    expect(browser.calls).toEqual([])
    expect(messages[0]).toContain('Till is open on this workspace\'s screen, with the window "Till <\\/look_at> 1.0", and is being recorded')
    expect(messages[0]).not.toMatch(/http:|window-resize/)
    const { tryOut } = thread().runSteps!
    // as pages are told: by hand, in the running application, and without a phone
    expect(tryOut).toMatchObject({
      state: 'tried', kind: 'web', film: { video: { file: '1-1.webm', seconds: 31 }, steps: [{ second: 0, did: 'open', what: 'Till' }, { second: 3, did: 'click', what: 'New sale' }, { second: 5, did: 'fill' }] },
    })
    expect(tryOut!.phone).toBeUndefined()
    expect(tryOut!.lines.map(({ result, second }) => [result, second])).toEqual([['holds', 0], ['holds', 7], ['holds', 14]])
    expect(tryOut!.film!.pictures.slice(0, 3)).toEqual([{ line: 1, file: '1-1-1.jpg' }, { line: 2, file: '1-1-2.jpg' }, { line: 3, file: '1-1-3.jpg' }])
    expect(screen.marks).toHaveLength(tryOut!.film!.pictures.length)
    expect(await host.list(`thread-app-${thread().id}-try`)).not.toContainEqual(expect.objectContaining({ running: true }))
  })

  it('is not started where there is no screen for it, and the run says why', async () => {
    repository({ '.nexgile/start.json': { start: screen.start, kind: 'window' } })
    await start()
    await builder.build()
    screen.why = 'The screen needs a workspace of the size medium.'
    expect(await builder.tryIt()).toContain('It was not tried out: The screen needs a workspace of the size medium.')
    Object.assign(chats.api, { tryOutScreen: () => undefined })
    expect(await builder.tryIt()).toContain('there is no screen for it here')
    expect(thread().runSteps!.tryOut).toMatchObject({ state: 'not_tried', kind: 'web' })
    expect([existsSync(screen.opened), messages, screen.calls]).toEqual([false, [], []])
  })

  it('opens no window, or ends before it does: it could not be started', async () => {
    repository({ '.nexgile/start.json': { start: 'echo no display; exec sleep 60', kind: 'window', waitSeconds: 5 } })
    await start()
    await builder.build()
    expect(await builder.tryIt()).toContain('`echo no display; exec sleep 60` did not open a window within 5 seconds (no display)')
    await builder.edit('.nexgile/start.json', JSON.stringify({ start: 'echo no display; exit 3', kind: 'window' }))
    expect(await builder.tryIt()).toContain('ended with exit code 3 before it opened a window (no display)')
    expect(screen.calls).toEqual([])
  }, 30_000)

  it('an agent that has not said how it starts hears of the kind only where there is a screen', async () => {
    const asked = async () => {
      await start()
      await builder.build()
      await builder.land()
      await builder.finish()
      await eventually(() => lastWords().includes('try_it_out yet'))
      return lastWords()
    }
    expect(await asked()).toContain('for a program that opens windows "window"')
  })
})

describe('another round', () => {
  it('tries the same lines and what was asked for now, from how it started before', async () => {
    await start()
    chats.tester = tester(hands => hands.all())
    await builder.build()
    await builder.tryIt({ start: 'exec node shop.js' })
    await builder.land()
    await builder.finish()
    await reported()
    await service.startWorkItemThread('ws', { folder, input: INPUT, openPullRequest: true, steps: true, change: { round: 2, text: 'Show the word Basket in blue.', askedBy: 'Mia Member' } } as StartWorkItemThreadRequest)
    expect(Object.keys(states())).toEqual(['build', 'tests', 'try', 'pull_request'])
    expect(thread().runSteps).toMatchObject({ round: 2, askedFor: 'Show the word Basket in blue.', lines: INPUT.acceptance })
    expect(thread().runSteps!.tryOut).toBeUndefined()
    expect(chats.sent.at(-1)!.note).toContain('try_it_out')
    await builder.build('7')
    await builder.tryIt()
    expect(messages.at(-1)).toContain('<asked_for>\nShow the word Basket in blue.\n</asked_for>')
    expect(browser.pages.at(-1)).toContain('Basket: 7')
    expect(thread().runSteps!.tryOut!.film!.video!.file).toBe('2-1.webm')
  })
})

it('tells the platform of the last try again after a restart, and not of a thread that is resolved', async () => {
  repository({ '.nexgile/start.json': START })
  await start()
  await builder.build()
  chats.tester = tester(hands => hands.all())
  await builder.tryIt()
  await settled()
  const again: string[] = []
  const warned: string[] = []
  const events = () => new WorkItemThreadEvents({
    project: () => ({ root, slug: slug() }),
    emit: () => {},
    emitTry: tried => {
      again.push(`${tried.round}-${tried.time}`)
      if (again.length === 2) throw new Error('The outbox is full')
    },
    log: { warn: message => { warned.push(message) } },
  })
  const restarted = events()
  restarted.changed('ws', 'p')
  restarted.changed('ws', 'p')
  expect(again).toEqual(['1-1'])
  events().changed('ws', 'p')
  expect(warned).toEqual([`[threads] how ${thread().id} was tried out was not sent: The outbox is full`])
  await updateThreadsIndex(root, slug(), index => { index.threads.at(-1)!.resolvedAt = new Date().toISOString() })
  events().changed('ws', 'p')
  expect(again).toHaveLength(2)
})

describe('on a machine with little memory', () => {
  /** Runs whose try lasts until it is let go. */
  function machine(hasRoom?: () => boolean) {
    const began: string[] = []
    const said: string[] = []
    const letGo = new Map<string, () => void>()
    const record = { runSteps: { steps: [{ step: 'try', state: 'running' }] } }
    const tries = new TryOuts({
      thread: () => record,
      change: () => {},
      place: () => undefined,
      steps: {
        tryBegins: async () => undefined,
        tried: async (id: string) => {
          began.push(id)
          await new Promise<void>(resolve => { letGo.set(id, resolve) })
          return 1
        },
      },
      overBudget: () => false,
      now: () => new Date(),
      log: { info: (message: string) => { said.push(message) }, warn: () => {} },
      ...(hasRoom ? { hasRoom } : {}),
    } as unknown as TryOutsHost, 5)
    const looks = () => new Promise(resolve => setTimeout(resolve, 60))
    return { tries, began, said, looks, end: (id: string) => letGo.get(id)!() }
  }

  it('one is tried out at once, a second one waits until the first is through, and it is said once', async () => {
    const { tries, began, said, looks, end } = machine(() => false)
    const answers = [tries.fromAgent('a', {}), tries.fromAgent('b', {})]
    await looks()
    expect(began).toEqual(['a'])
    expect(said.filter(line => line.includes('waits before it is tried out'))).toEqual(['[threads] thread b waits before it is tried out: the memory is taken by 1 other'])
    expect((await tries.fromAgent('b', {})).message).toContain('It is being tried out already')
    end('a')
    await looks()
    expect(began).toEqual(['a', 'b'])
    end('b')
    expect((await Promise.all(answers)).map(answer => answer.message)).toEqual([expect.stringContaining('It was not tried out'), expect.stringContaining('It was not tried out')])
  })

  it('the second one begins beside the first as soon as there is room, and where nobody can say how much there is', async () => {
    let isRoomy = false
    const small = machine(() => isRoomy)
    const waiting = [small.tries.fromAgent('a', {}), small.tries.fromAgent('b', {})]
    await small.looks()
    expect(small.began).toEqual(['a'])
    isRoomy = true
    await small.looks()
    expect(small.began).toEqual(['a', 'b'])
    for (const id of small.began) small.end(id)
    await Promise.all(waiting)

    const own = machine()
    const both = [own.tries.fromAgent('a', {}), own.tries.fromAgent('b', {})]
    await own.looks()
    expect(own.began).toEqual(['a', 'b'])
    for (const id of own.began) own.end(id)
    await Promise.all(both)
  })

  it('one that is stopped while it waits ends at once, and the others are not held up by it', async () => {
    const { tries, began, looks, end } = machine(() => false)
    const first = tries.fromAgent('a', {})
    const second = tries.fromAgent('b', {})
    await looks()
    tries.cancel('b')
    expect((await second).message).toBe('It was stopped before it was tried out.')
    end('a')
    await first
    const third = tries.fromAgent('c', {})
    await looks()
    expect(began).toEqual(['a', 'c'])
    end('c')
    await third
  })
})

it('speaks the words of the platform: states, kinds, results and lengths', () => {
  expect<readonly string[]>(tryOutSchema.shape.state.options).toEqual(CLOUD_RUN_TRY_STATES)
  expect<readonly string[]>(TRY_OUT_KINDS).toEqual(CLOUD_RUN_TRY_KINDS)
  expect<readonly string[]>(TRY_RESULTS).toEqual(CLOUD_RUN_TRY_RESULTS)
  expect(TRY_OUT_LIMITS).toMatchObject(CLOUD_RUN_TRY_LIMITS)
})

it('reads the commands of a call of the browser', () => {
  expect(browserCommands('fill @e1 a; click @e2 ;')).toEqual(['fill @e1 a', 'click @e2'])
  expect(browserCommands(['evaluate', 'a; b'])).toEqual(['evaluate a; b'])
  expect(browserCommands(undefined)).toEqual([])
})
