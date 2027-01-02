/**
 * THR-14 (#155): a thread's app, screenshots and recordings.
 *
 * - Two threads' apps run at once on different ports (the Base port plus each thread's number),
 *   real processes that read PORT and answer on it; a taken port moves the app past all the
 *   threads' own ports and the chat says so.
 * - A thread is told its port; `run_app` starts its app and says whether it answers.
 * - A thread that changed a page lists two screenshots in its report: they are copied into the
 *   Library and the card shows the copies. A finished report after a page change that lists none
 *   is sent back once.
 * - The journeys its own reruns passed are its recordings, in its report, the video in the Library.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, forgetThreadSessions } from '@nexgile/shared/agent'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject, listProjectLibrary, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { getSessionPath } from '@nexgile/shared/sessions'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { httpStatusOver, portAnswers, ThreadApps } from './apps'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ProcessHost } from './threads.test-support'

/** An app that answers on PORT with which port it got. */
const RUN_COMMAND = `exec node -e "require('http').createServer((q, s) => s.end('port ' + process.env.PORT)).listen(Number(process.env.PORT), () => console.log('listening on ' + process.env.PORT))"`

class FakeSessions {
  private created = 0
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly messages = new Map<string, string[]>()
  readonly api = {
    createSession: async () => ({ id: `s${++this.created}` }) as never,
    sendMessage: async (sessionId: string, text: string) => {
      this.messages.set(sessionId, [...(this.messages.get(sessionId) ?? []), text])
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions

  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
}

async function eventually(check: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const until = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > until) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

async function get(port: number): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port}/`)
  return response.text()
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let host: ProcessHost
let runner: ThreadRunner
let basePort: number

/** A port where it and the next `count - 1` are free now, so a test's apps do not meet another listener. */
async function freePorts(count: number): Promise<number> {
  const free = (port: number) => new Promise<boolean>(resolve => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '0.0.0.0', () => server.close(() => resolve(true)))
  })
  for (;;) {
    const start = 20_000 + Math.floor(Math.random() * 20_000)
    let ok = true
    for (let i = 0; i < count && ok; i++) ok = await free(start + i)
    if (ok) return start
  }
}
const blockers: Server[] = []

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'thr14-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder })
  writeFileSync(join(folder, 'index.html'), '<h1>Shop</h1>\n')
  writeFileSync(join(folder, 'server.js'), '// the server\n')
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.'], { cwd: folder })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'start'], { cwd: folder })
  sessions = new FakeSessions()
  host = new ProcessHost()
  basePort = await freePorts(2)
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      changed: () => {},
      isFolderTrusted: () => true,
      retries: false,
      apps: new ThreadApps({ host: () => host }),
    },
    (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
  )
})

afterEach(async () => {
  for (const chat of ['s1', 's2']) rmSync(join(CONFIG_DIR, 'browser', 'artifacts', chat), { recursive: true, force: true })
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  await host.stopAll()
  for (const server of blockers.splice(0)) server.close()
  // On Windows a process that just ended can hold a file for a moment (EBUSY)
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

function newProject(runCommand: string | undefined = RUN_COMMAND) {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  updateProject(root, project.slug, { environment: { variables: [], secretNames: [], ...(runCommand ? { runCommand } : {}), basePort } as never })
  return project
}

async function addThread(slug: string, projectId: string, title: string, at: string): Promise<ThreadRecord> {
  const thread: ThreadRecord = {
    id: newThreadsId('thr'), title, task: `Change the ${title} page`, createdAt: at,
    folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [],
  }
  updateThreads(root, slug, threads => { threads.push(thread) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at, kind: 'thread_card', threadId: thread.id, title })
  await runner.schedule('ws', projectId)
  return thread
}

describe("a thread's app", () => {
  it('runs for two threads at once, each on its own port', async () => {
    const project = newProject()
    const first = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    const second = await addThread(project.slug, project.id, 'Cart', '2026-11-11T10:01:00.000Z')

    const a = await runner.runApp('ws', project.id, first.id)
    const b = await runner.runApp('ws', project.id, second.id)
    expect(a.port).toBe(basePort)
    expect(b.port).toBe(basePort + 1)
    await eventually(async () => (await portAnswers(a.port)) && (await portAnswers(b.port)))
    // Both answer at once, each with the port it was given as PORT.
    expect(await get(a.port)).toBe(`port ${basePort}`)
    expect(await get(b.port)).toBe(`port ${basePort + 1}`)

    const apps = await runner.appStatuses('ws', project.id)
    expect(apps.map(app => [app.threadId, app.port, app.running]).sort()).toEqual([[first.id, basePort, true], [second.id, basePort + 1, true]].sort())

    // Run again leaves a running app as it is.
    const again = await runner.runApp('ws', project.id, first.id)
    expect(again.startedAt).toBe(a.startedAt)

    // Stop stops that one only; a resolved thread runs nothing.
    expect(await runner.stopApp('ws', project.id, first.id)).toBe(true)
    await eventually(async () => !(await portAnswers(basePort)))
    expect(await get(basePort + 1)).toBe(`port ${basePort + 1}`)
    await runner.resolveThread('ws', project.id, second.id)
    await eventually(async () => !(await portAnswers(basePort + 1)))
    await expect(runner.runApp('ws', project.id, second.id)).rejects.toThrow('resolved')
  }, 30_000)

  it("moves past all the threads' own ports when its own is taken, and the chat says so", async () => {
    const project = newProject()
    const first = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    await addThread(project.slug, project.id, 'Cart', '2026-11-11T10:01:00.000Z')
    const blocker = createServer()
    blockers.push(blocker)
    await new Promise<void>(resolve => blocker.listen(basePort, '127.0.0.1', resolve))

    const app = await runner.runApp('ws', project.id, first.id)
    expect(app.wantedPort).toBe(basePort)
    expect(app.port).toBe(basePort + 2)
    await eventually(() => portAnswers(app.port))
    expect(await get(app.port)).toBe(`port ${basePort + 2}`)
    const line = readProjectChat(root, project.slug).find(e => e.kind === 'event' && e.event === 'app_port')
    expect(line).toMatchObject({ threadId: first.id, port: basePort + 2, wantedPort: basePort })
  }, 30_000)

  it('refuses without a run command', async () => {
    const project = newProject('')
    const thread = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    await expect(runner.runApp('ws', project.id, thread.id)).rejects.toThrow('no run command')
    // And the thread is not told about an app.
    expect(sessions.messages.get('s1')?.[0]).not.toContain('## Your app')
  })

  it('is named in the first message, and run_app starts it and says it answers', async () => {
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    const first = sessions.messages.get('s1')?.[0] ?? ''
    expect(first).toContain('## Your app')
    expect(first).toContain(`Your app's port is ${basePort}`)
    expect(first).toContain('--device phone')

    const result = await getThreadReportCallbacks('s1')!.runApp!({})
    expect(result.message).toContain(`Your app runs and answers at http://localhost:${basePort}.`)
    expect(result.message).toContain(`listening on ${basePort}`)
    const [status] = await runner.appStatuses('ws', project.id)
    expect(status).toMatchObject({ threadId: thread.id, by: 'thread', running: true, port: basePort })
  }, 30_000)

  it('asks for a Page health check of each changed page, and an Accessibility one only when the instructions ask (THR-14)', async () => {
    const project = newProject()
    await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    const first = sessions.messages.get('s1')?.[0] ?? ''
    expect(first).toContain('"Page health of <path>"')
    expect(first).toContain('Nobody asked for accessibility')

    const a11y = createProject(root, { name: 'Shop A11y', workingDirectory: folder })
    updateProject(root, a11y.slug, { details: 'Every page must meet WCAG 2.2 level AA.', environment: { variables: [], secretNames: [], runCommand: RUN_COMMAND, basePort: basePort + 10 } as never })
    await addThread(a11y.slug, a11y.id, 'Form', '2026-11-11T10:05:00.000Z')
    const second = sessions.messages.get('s2')?.[0] ?? ''
    expect(second).toContain('add a row "Accessibility of <path>"')
  })

  it('run_app says when the app stops at once, with the end of its output', async () => {
    const project = newProject('echo "Error: missing module express" >&2; exit 3')
    await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    const result = await getThreadReportCallbacks('s1')!.runApp!({})
    expect(result.message).toContain('Your app stopped with exit code 3 before it answered')
    expect(result.message).toContain('Error: missing module express')
  }, 30_000)
})

describe('waiting until an application answers (CWK-4)', () => {
  /** A server on `port` (an expression of the script), whose answers `reply` writes. */
  const server = (reply: string, port = 'Number(process.env.PORT)', before = '') => `exec node -e "${before}require('http').createServer((q, s) => { ${reply} }).listen(${port}, () => console.log('ready on http://localhost:' + ${port}))"`

  async function run(command: string, wait: Partial<Parameters<ThreadApps['waitForPage']>[1]> = {}, env: Record<string, string> = {}) {
    const apps = new ThreadApps({ host: () => host })
    await apps.start({ thread: { id: 'shop' }, threads: [{ id: 'shop', createdAt: '2026-12-28T10:00:00.000Z' }], config: { environment: { runCommand: command, basePort } }, cwd: folder, env, by: 'thread' })
    return apps.waitForPage('shop', { path: '/', ms: 8_000, ...wait })
  }

  it('takes the first answer on the port it was given', async () => {
    const found = await run(server(`s.end('shop')`))
    expect(found.page).toEqual({ port: basePort, origin: `http://localhost:${basePort}` })
    expect(found.status).toMatchObject({ running: true, port: basePort })
  }, 20_000)

  it('finds one that ignores PORT, by what the start file says or by the address it writes', async () => {
    const other = basePort + 1
    expect((await run(server(`s.end('shop')`, String(other)))).page).toEqual({ port: other, origin: `http://localhost:${other}` })
    await host.stopAll()
    const silent = `exec node -e "require('http').createServer((q, s) => s.end('shop')).listen(${other})"`
    expect((await run(silent, { ms: 1_500 })).page).toBeUndefined()
    await host.stopAll()
    expect((await run(silent, { port: other })).page?.port).toBe(other)
  }, 30_000)

  it('waits for the path that says it is ready, and takes any answer but an error of the server otherwise', async () => {
    const warmsUp = server(`const ok = Date.now() - t > 1200; s.statusCode = q.url === '/health' ? (ok ? 200 : 404) : 404; s.end('x')`, undefined, 'const t = Date.now(); ')
    const began = Date.now()
    expect((await run(warmsUp, { path: '/health', strict: true })).page?.port).toBe(basePort)
    expect(Date.now() - began).toBeGreaterThan(1_000)
    await host.stopAll()
    expect((await run(server(`s.statusCode = 404; s.end('no page here')`))).page?.port).toBe(basePort)
  }, 30_000)

  it('says the error an application answers with until the time is over', async () => {
    const found = await run(server(`s.statusCode = 500; s.end('no database')`), { ms: 1_200 })
    expect(found.page).toBeUndefined()
    expect(found.error).toBe(500)
    expect(found.status?.running).toBe(true)
  }, 20_000)

  it('ends at once when the application ended, and when it is told to stop', async () => {
    const began = Date.now()
    const ended = await run('echo "Error: connect ECONNREFUSED 127.0.0.1:5432" >&2; exit 4', { ms: 30_000 })
    expect(ended.page).toBeUndefined()
    expect(ended.status).toMatchObject({ running: false, exitCode: 4 })
    expect(ended.status?.output).toContain('ECONNREFUSED')
    let stop = false
    setTimeout(() => { stop = true }, 600)
    const stopped = await run('exec sleep 60', { ms: 30_000, stopped: () => stop })
    expect(stopped.page).toBeUndefined()
    expect(stopped.status?.running).toBe(true)
    expect(Date.now() - began).toBeLessThan(15_000)
  }, 30_000)

  it('asks only what its own command listens on, where the host can tell', async () => {
    const asked: Array<[number, string]> = []
    const apps = new ThreadApps({ host: () => host, open: async (port, owner) => { asked.push([port, owner]); return null } })
    await apps.start({ thread: { id: 'shop' }, threads: [], config: { environment: { runCommand: server(`s.end('shop')`), basePort } }, cwd: folder, env: {}, by: 'thread' })
    expect((await apps.waitForPage('shop', { path: '/', ms: 700 })).page).toBeUndefined()
    expect(new Set(asked.map(([port, owner]) => `${port} ${owner}`))).toEqual(new Set([`${basePort} thread-app-shop`]))
  }, 20_000)

  it('one that has just ended is not called running, although its end is told later than its port closes', async () => {
    let tellsEnd = Number.POSITIVE_INFINITY
    const info = { id: 'one', command: 'npm start', cwd: folder, startedAt: 1, running: true, exitCode: null as number | null }
    const now = () => (Date.now() >= tellsEnd ? { ...info, running: false, exitCode: 7 } : info)
    const slow = { list: async () => [now()], output: async () => ({ server: now(), text: 'Error: no payment provider' }), start: async () => ({ server: info, reused: false }), stop: async () => undefined }
    let isOpen = true
    let closed = 0
    const apps = new ThreadApps({ host: () => slow as never, open: async () => (isOpen ? ({ destroy: () => { closed++ } }) as never : null), answers: async () => false })
    await apps.start({ thread: { id: 'shop' }, threads: [], config: { environment: { runCommand: 'npm start', basePort } }, cwd: folder, env: {}, by: 'thread' })
    const origin = `http://localhost:${basePort}`
    // it answers: nobody waits, and the connection is not left open
    const began = Date.now()
    expect(await apps.settled('shop', origin)).toMatchObject({ running: true })
    expect([Date.now() - began < 1_000, closed]).toEqual([true, 1])
    isOpen = false
    tellsEnd = Date.now() + 300
    expect(await apps.settled('shop', origin)).toMatchObject({ running: false, exitCode: 7, output: 'Error: no payment provider' })
    // one that hangs is still said to run, after the time for it
    tellsEnd = Number.POSITIVE_INFINITY
    expect(await apps.settled('shop', origin, 200)).toMatchObject({ running: true })
    expect(await apps.settled('nobody', origin)).toBeUndefined()
  }, 20_000)

  it('an answer that is no HTTP is none, and neither is silence', async () => {
    const { Duplex } = await import('node:stream')
    const answering = (text: string | null) => new Duplex({ read() {}, write(_chunk, _enc, done) { if (text !== null) this.push(text); done() } })
    expect(await httpStatusOver(answering('SSH-2.0-OpenSSH_9.6 and a long greeting\r\n'), 22, '/', 1_000)).toBeNull()
    expect(await httpStatusOver(answering(null), 80, '/', 50)).toBeNull()
    expect(await httpStatusOver(answering('HTTP/1.1 302 Found\r\n'), 80, '/', 1_000)).toBe(302)
  })
})

describe("a thread's screenshots and recordings", () => {
  const forced = process.env.NEXGILE_SANDBOX_REQUIRED
  afterEach(() => { if (forced === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED; else process.env.NEXGILE_SANDBOX_REQUIRED = forced })

  // In a cloud workspace the folder of all browsers is closed to the agents, and the app still takes out what the thread's own one kept
  it.each(['on a computer', 'in a cloud workspace'])('%s lists two screenshots of the page it changed; the Library keeps them and the card shows the copies', async (place) => {
    if (place === 'in a cloud workspace') process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    writeFileSync(join(folder, 'index.html'), '<h1>Shop, now with a cart</h1>\n')
    // The browser keeps named screenshots in the app's own folder, outside the repository.
    const shots = join(getSessionPath(root, 's1'), 'shots')
    mkdirSync(shots, { recursive: true })
    writeFileSync(join(shots, 'home-desktop.png'), 'png desktop')
    writeFileSync(join(shots, 'home-phone.png'), 'png phone')
    writeFileSync(join(dir, 'elsewhere.png'), 'not its own')
    // ... and there it keeps those of every chat
    const [its, others] = ['s1', 's2'].map(chat => join(CONFIG_DIR, 'browser', 'artifacts', chat, 'screenshots'))
    for (const folder of [its!, others!]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(its!, 'cart.png'), 'png cart')
    writeFileSync(join(others!, 'theirs.png'), 'of another chat')
    // One of its own that leads to another chat's
    symlinkSync(join(others!, 'theirs.png'), join(its!, 'led.png'))
    await getThreadReportCallbacks('s1')!.report({
      outcome: 'finished', summary: 'Added the cart to the home page.', did: 'Changed index.html.',
      screenshots: [join(shots, 'home-desktop.png'), join(shots, 'home-phone.png'), join(dir, 'elsewhere.png'), join(others!, 'theirs.png'), join(its!, 'led.png'), join(its!, 'cart.png')],
    })
    sessions.end('s1')
    await runner.settled()
    await eventually(() => !!readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)?.lastReport)

    const record = readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)!
    const listed = record.lastReport!.report.screenshots!
    expect(listed).toHaveLength(6)
    const library = listProjectLibrary(root, project.slug)
    expect(library.map(e => [e.name, e.threadId, e.threadTitle]).sort()).toEqual([['cart.png', thread.id, 'Home'], ['home-desktop.png', thread.id, 'Home'], ['home-phone.png', thread.id, 'Home']])
    // The three it took are the Library's copies now; one outside its folders stays as it was named, and so does one of another chat.
    expect(listed[0]).toBe(library.find(e => e.name === 'home-desktop.png')!.absolutePath)
    expect(listed[1]).toBe(library.find(e => e.name === 'home-phone.png')!.absolutePath)
    expect(readFileSync(listed[1]!, 'utf8')).toBe('png phone')
    expect(listed.slice(2, 5)).toEqual([join(dir, 'elsewhere.png'), join(others!, 'theirs.png'), join(its!, 'led.png')])
    const card = readProjectChat(root, project.slug).find(e => e.kind === 'thread_report')
    expect(card?.kind === 'thread_report' && card.report.screenshots?.slice(0, 2)).toEqual(listed.slice(0, 2))
    // Not sent back: it took them.
    expect(sessions.messages.get('s1')).toHaveLength(1)
  })

  it('sends a finished report back once when it changed a page and lists no screenshot', async () => {
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    writeFileSync(join(folder, 'index.html'), '<h1>Changed</h1>\n')
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Changed the page.', did: 'Edited index.html.' })
    sessions.end('s1')
    await eventually(() => (sessions.messages.get('s1')?.length ?? 0) === 2)
    const sentBack = sessions.messages.get('s1')![1]!
    expect(sentBack).toContain('Your report lists no screenshots, but you changed `index.html`')
    expect(sentBack).toContain(`http://localhost:${basePort}`)
    let record = readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)!
    expect(record.lastReport).toBeUndefined()
    expect(record.screenshotsAsked).toBeDefined()

    // Its next finish without screenshots is recorded: the send-back happens once.
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Changed the page.', did: 'Edited index.html.', could_not_reach: ['The app would not start here.'] })
    sessions.end('s1')
    await eventually(() => !!readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)?.lastReport)
    record = readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)!
    expect(record.lastReport!.report.outcome).toBe('finished')
    expect(sessions.messages.get('s1')).toHaveLength(2)
  })

  it('keeps the finished report when the thread answers in words that it has no screenshots to take', async () => {
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    writeFileSync(join(folder, 'index.html'), '<h1>Was changed before the thread got the folder</h1>\n')
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Counted 3 files.', did: 'Read the folder.', could_not_reach: ['The database.'] })
    sessions.end('s1')
    await eventually(() => (sessions.messages.get('s1')?.length ?? 0) === 2)
    sessions.end('s1', 'I changed no page, so there is nothing to photograph.')
    await eventually(() => !!readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)?.lastReport)
    const report = readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)!.lastReport!.report
    expect(report).toMatchObject({ outcome: 'finished', summary: 'Counted 3 files.', did: 'Read the folder.' })
    expect(report.couldNotReach).toEqual(['The database.', 'Screenshots of its pages: I changed no page, so there is nothing to photograph.'])
    expect(report.appChecks).toBeUndefined()
    expect(sessions.messages.get('s1')).toHaveLength(2)
  })

  it('does not send back a thread whose budget is spent', async () => {
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Home', '2026-11-11T10:00:00.000Z')
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === thread.id)!.budget = { usd: 1, base: 1, spentUsd: 1.1 } })
    writeFileSync(join(folder, 'index.html'), '<h1>Changed</h1>\n')
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Changed the page.', did: 'Edited index.html.' })
    sessions.end('s1')
    await eventually(() => !!readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)?.lastReport)
    expect(sessions.messages.get('s1')).toHaveLength(1)
  })

  it('does not send back a change no page shows', async () => {
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Server', '2026-11-11T10:00:00.000Z')
    writeFileSync(join(folder, 'server.js'), '// changed\n')
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Changed the server.', did: 'Edited server.js.' })
    sessions.end('s1')
    await eventually(() => !!readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)?.lastReport)
    expect(sessions.messages.get('s1')).toHaveLength(1)
  })

  it('lists the journeys its own reruns passed as recordings; the Library keeps the video, never the trace', async () => {
    const project = newProject()
    const thread = await addThread(project.slug, project.id, 'Checkout', '2026-11-11T10:00:00.000Z')
    const runs = join(getSessionPath(root, 's1'), 'journey-runs', 'r1')
    mkdirSync(runs, { recursive: true })
    for (const f of ['checkout.webm', 'checkout.zip', 'login.webm', 'login.zip']) writeFileSync(join(runs, f), f)
    const callbacks = getThreadReportCallbacks('s1')!
    const columns = [{ key: 'local/desktop', environment: 'local', device: 'desktop', browser: 'chromium' }]
    callbacks.journeysRan!({
      columns,
      journeys: [
        { file: 'e2e/checkout.spec.ts', title: 'checkout', cells: { 'local/desktop': { status: 'pass', video: join(runs, 'checkout.webm'), trace: join(runs, 'checkout.zip') } } },
        { file: 'e2e/login.spec.ts', title: 'login', cells: { 'local/desktop': { status: 'pass', video: join(runs, 'login.webm'), trace: join(runs, 'login.zip') } } },
      ],
    })
    // Its newest rerun of login failed: login has no recording any more.
    callbacks.journeysRan!({ columns, journeys: [{ file: 'e2e/login.spec.ts', title: 'login', cells: { 'local/desktop': { status: 'fail', trace: join(runs, 'login.zip') } } }] })
    await callbacks.report({ outcome: 'finished', summary: 'Checkout works.', did: 'Fixed the pay button.', screenshots: [] })
    sessions.end('s1')
    await eventually(() => !!readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)?.lastReport)

    const report = readThreadsIndex(root, project.slug).threads.find(t => t.id === thread.id)!.lastReport!.report
    expect(report.recordings?.map(r => [r.journey, r.environment, r.video, r.trace])).toEqual([['checkout', 'local · desktop', join(runs, 'checkout.webm'), join(runs, 'checkout.zip')]])
    const library = listProjectLibrary(root, project.slug)
    expect(library.map(e => e.name)).toEqual(['checkout.webm'])
    expect(report.recordings![0]!.copy).toBe(library[0]!.absolutePath)
    // What its reports show is kept from pruning while it is open, and let go of once resolved.
    expect(callbacks.shownRecordings!()).toEqual(expect.arrayContaining([join(runs, 'checkout.webm'), join(runs, 'checkout.zip')]))
    await runner.resolveThread('ws', project.id, thread.id)
    expect(callbacks.shownRecordings!()).toEqual([])
  })
})
