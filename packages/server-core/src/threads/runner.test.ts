/**
 * THR-04 (#145): running a project's threads. With a limit of 3 the 4th thread is Queued and
 * starts when one stops; each report shows under its card with Finished / Blocked / Failed /
 * Stopped; a thread started in Chat mode runs in Chat.
 *
 * THR-06 (#147): Verify threads sends back a thread whose "Done when" line is not met, and a pass
 * shows Verified; Second opinion's findings go back once.
 *
 * THR-07 (#148): the pane's message box, Offer insights when a thread had trouble, and a thread's own profile.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { getThreadReportCallbacks, isThreadSession, forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, orderProjectChat, readProjectChat, readThreadsIndex, updateThreads, writeProjectChat, type ThreadRecord, type ThreadReport } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { threadStateLabelKey } from '@nexgile/shared/threads/waits'
import { normalFolder, threadFolderRefusal } from '@nexgile/shared/threads/folders'
import { setBuiltinSkillsDirForTests } from '@nexgile/shared/skills'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { secondOpinionLine, verificationLine } from '@nexgile/shared/threads/verify'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { doubtAbout, fallbackReport, GO_ON_MESSAGE, reportFromTool, ThreadRunner, threadModeSlug, type ThreadRunnerSessions } from './runner'
import { CHECK_MAX_TURNS, type ThreadCheckAsk } from './verify'

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent = new Map<string, string>()
  readonly cancelled: string[] = []
  waiting = new Set<string>()
  readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Map<string, () => void>()
  private readonly turns = new Map<string, () => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    // As the session manager's: the send resolves once the turn it starts has ended, and `onAck` says that the turn is there.
    sendMessage: async (sessionId: string, message: string, ...rest: unknown[]) => {
      this.sent.set(sessionId, message)
      const ended = new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
      const onAck = rest[5] as (() => void) | undefined
      if (this.takingIn) {
        await this.takingIn
        this.inTurn.add(sessionId)
        onAck?.()
      }
      return ended
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: () => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    cancelProcessing: async (sessionId: string) => {
      // As the session manager's: with no turn there is nothing to end
      if (this.takingIn && !this.inTurn.has(sessionId)) return
      this.cancelled.push(sessionId)
      this.end(sessionId, 'interrupted')
    },
    isWaitingForPerson: (sessionId: string) => this.waiting.has(sessionId),
    // `/goal` set on a thread's chat (MSH-09)
    setSessionGoal: (sessionId: string, condition: string) => { this.goals.set(sessionId, condition) },
  } as unknown as ThreadRunnerSessions
  readonly goals = new Map<string, string>()
  /** Set: a message is taken in only when this resolves, and until then its session has no turn. */
  takingIn?: Promise<void>
  readonly inTurn = new Set<string>()

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText?: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
    this.turns.get(sessionId)?.()
  }

  poke(sessionId: string) { this.activity.get(sessionId)?.() }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let settings: ThreadsSettings
let trusted: boolean
let runner: ThreadRunner
const reports: Array<{ title: string; outcome: string }> = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }
  trusted = true
  reports.length = 0
  runner = newRunner()
})

const newRunner = () => new ThreadRunner(
  {
    sessions: sessions.api,
    settings: () => settings,
    changed: () => {},
    isFolderTrusted: () => trusted,
    retries: false,
    onReport: (_ws, _p, thread, report) => { reports.push({ title: thread.title, outcome: report.outcome }) },
  },
  (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
)

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

/** A turn that reports Finished with `report_to_project`, then ends. */
async function finishTurn(sessionId: string, summary: string): Promise<void> {
  await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary, did: '' })
  sessions.end(sessionId, 'complete', summary)
}

let clock = 0
function addThreads(slug: string, titles: string[], over: Partial<ThreadRecord> = {}): ThreadRecord[] {
  const made = titles.map(title => ({
    id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date(Date.UTC(2026, 10, 10, 0, 0, clock++)).toISOString(),
    folder, isolation: 'worktree' as const, waitsFor: [], doneWhen: [], labels: [], ...over,
  }))
  updateThreads(root, slug, threads => { threads.push(...made) })
  for (const th of made) appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title: th.title })
  return made
}

const states = (slug: string) => Object.fromEntries(readThreadsIndex(root, slug).threads.map(th => [th.title, threadState(th)]))
const thread = (slug: string, title: string) => readThreadsIndex(root, slug).threads.find(th => th.title === title)!

describe('ThreadRunner', () => {
  it('/goal: a thread whose task starts with /goal works under it; /goal in its pane sets one (MSH-09)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Goal: tests pass'], { task: '/goal all tests pass' })
    await runner.schedule('ws', project.id)
    expect(sessions.goals.get('s1')).toBe('all tests pass')
    // The task it reads is the goal and how it is checked, not the raw command
    expect(sessions.sent.get('s1')).toContain('<goal_condition>\nall tests pass\n</goal_condition>')
    expect(sessions.sent.get('s1')).toContain('independent evaluator')
    expect(sessions.sent.get('s1')).not.toContain('<task>\n/goal')

    // An ordinary thread gets none. The person's /goal in its pane, while it is idle, goes as typed:
    // its chat reads it as a chat does (sets the goal, shows /goal)
    addThreads(project.slug, ['Plain'])
    await runner.schedule('ws', project.id)
    expect(sessions.goals.has('s2')).toBe(false)
    sessions.end('s2', 'complete', 'Done.')
    await runner.schedule('ws', project.id)
    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Plain').id, '/goal the README lists every command')).toBe('resumed')
    await new Promise(r => setTimeout(r, 20))
    expect(sessions.sent.get('s2')).toBe('/goal the README lists every command')
    expect(sessions.goals.has('s2')).toBe(false)

    // While it works, the words reach the running turn, where a typed /goal is not read: the runner
    // sets the goal and tells the thread what it is
    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Plain').id, '/goal the CHANGELOG has an entry')).toBe('steered')
    await new Promise(r => setTimeout(r, 20))
    expect(sessions.goals.get('s2')).toBe('the CHANGELOG has an entry')
    expect(sessions.sent.get('s2')).toContain('<goal_condition>\nthe CHANGELOG has an entry\n</goal_condition>')
  })

  it('with limit 3, the 4th thread is Queued and starts when one stops', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['One', 'Two', 'Three', 'Four'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ One: 'working', Two: 'working', Three: 'working', Four: 'queued' })
    expect(sessions.created.map(s => s.name)).toEqual(['One', 'Two', 'Three'])
    expect(sessions.created[0]).toMatchObject({ modeSlug: 'code', projectId: project.id, workingDirectory: folder })
    expect(sessions.sent.get('s1')).toContain('<task>\nDo One\n</task>')
    expect(isThreadSession('s1')).toBe(true)

    await runner.stop('ws', project.id, thread(project.slug, 'One').id)
    await runner.schedule('ws', project.id)
    expect(sessions.cancelled).toEqual(['s1'])
    expect(states(project.slug)).toEqual({ One: 'stopped', Two: 'working', Three: 'working', Four: 'working' })
    expect(sessions.created.map(s => s.name)).toEqual(['One', 'Two', 'Three', 'Four'])
    expect(thread(project.slug, 'One').stopped?.reason).toBe('person')
  })

  // Found in the app: the skill list points a thread at a shipped skill's SKILL.md, and a thread
  // was refused wcag-audit's as "outside your folders"
  // The scheduler calls a project by its id, its page by its slug (#1193)
  it('starts a thread once when it is asked for by both names of the project at the same moment', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd: folder, stdio: 'pipe' })
    git('init', '-q')
    writeFileSync(join(folder, 'a.txt'), 'a')
    git('add', '.')
    git('commit', '-qm', 'First')
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['One', 'Two', 'Three', 'Four'])
    await Promise.all([runner.schedule('ws', project.id), runner.schedule('ws', project.slug), runner.schedule('ws', project.id)])
    expect(sessions.created.map(s => s.name)).toEqual(['One', 'Two', 'Three'])
    expect(states(project.slug)).toEqual({ One: 'working', Two: 'working', Three: 'working', Four: 'queued' })
    expect(reports).toEqual([])
  }, 30_000)

  // `cat` read notes beside the repositories of a cloud workspace without a question to the person
  it("counts the home folder, what lies beside the thread's folder and a cloud workspace as the person's files", () => {
    const before = process.env.NEXGILE_WORKSPACE_ROOT
    process.env.NEXGILE_WORKSPACE_ROOT = '/data/workspace'
    try {
      const project = createProject(root, { name: 'Shop', workingDirectory: folder })
      const [th] = addThreads(project.slug, ['Audit'])
      const personal = (thread: typeof th) => runner.folderAccessOf(loadProject(root, project.slug)!, thread!).personal
      expect(personal({ ...th!, folder })).toEqual([homedir(), dirname(folder), '/data/workspace'].map(normalFolder))
      expect(personal({ ...th!, folder: '/repo' })).toEqual([homedir(), '/data/workspace'].map(normalFolder))
      // A thread that had just installed Go was refused `ls ~/go`: in a workspace's own container the home folder holds programs and packages, nobody's files
      process.env.NEXGILE_SANDBOX_REQUIRED = '1'
      const there = runner.folderAccessOf(loadProject(root, project.slug)!, { ...th!, folder })
      expect(there.personal).toEqual([dirname(folder), '/data/workspace'].map(normalFolder))
      expect(there.always).toContain(normalFolder(homedir()))
      const reads = (path: string) => threadFolderRefusal('Bash', { command: `cat ${path}` }, there, one => one, [{ path, program: 'cat' }])
      expect(reads(join(homedir(), 'go', 'pkg', 'mod', 'x.go'))).toBeNull()
      expect(reads('/data/workspace/notes.md')).toContain('is outside your folders')
    } finally {
      delete process.env.NEXGILE_SANDBOX_REQUIRED
      if (before === undefined) delete process.env.NEXGILE_WORKSPACE_ROOT
      else process.env.NEXGILE_WORKSPACE_ROOT = before
    }
  })

  it('lets a thread read the skills the app ships', () => {
    const shipped = join(dir, 'app', 'resources', 'skills')
    mkdirSync(join(shipped, 'wcag-audit'), { recursive: true })
    setBuiltinSkillsDirForTests(shipped)
    try {
      const project = createProject(root, { name: 'Shop', workingDirectory: folder })
      const [th] = addThreads(project.slug, ['Audit'])
      expect(runner.folderAccessOf(loadProject(root, project.slug)!, th!).always).toContain(normalFolder(shipped))
      setBuiltinSkillsDirForTests(null)
      expect(runner.folderAccessOf(loadProject(root, project.slug)!, th!).always).not.toContain(normalFolder(shipped))
    } finally {
      setBuiltinSkillsDirForTests(undefined)
    }
  })

  it('starts a Queued thread as soon as Threads at once is raised, and lowering it stops nothing (THR-04-14, THR-04-15)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['One', 'Two', 'Three', 'Four'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ One: 'working', Two: 'working', Three: 'working', Four: 'queued' })

    // Raised to 4: the 4th starts now, with no thread stopping first.
    settings = { ...settings, maxAtOnce: 4 }
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ One: 'working', Two: 'working', Three: 'working', Four: 'working' })

    // Lowered to 1 with 4 working, and a 5th Queued: the running threads go on, none is stopped,
    // and nothing new starts until fewer than 1 are working.
    addThreads(project.slug, ['Five'])
    settings = { ...settings, maxAtOnce: 1 }
    await runner.schedule('ws', project.id)
    expect(sessions.cancelled).toEqual([])
    expect(states(project.slug)).toMatchObject({ One: 'working', Two: 'working', Three: 'working', Four: 'working', Five: 'queued' })
    for (const id of ['s1', 's2', 's3']) {
      sessions.end(id, 'complete', 'Done.')
      await runner.schedule('ws', project.id)
      expect(thread(project.slug, 'Five').sessionId).toBeUndefined()
    }
    sessions.end('s4', 'complete', 'Done.')
    await runner.schedule('ws', project.id)
    expect(states(project.slug).Five).toBe('working')

    // A project's own Threads at once wins over Settings → Workstreams'.
    const other = createProject(root, { name: 'Blog', workingDirectory: folder })
    updateProject(root, other.slug, { threadSettings: { threadsAtOnce: 2 } } as never)
    addThreads(other.slug, ['A', 'B', 'C'])
    await runner.schedule('ws', other.id)
    expect(states(other.slug)).toEqual({ A: 'working', B: 'working', C: 'queued' })
  })

  // Threads start one after another, each with a worktree and a chat of its own: the person does not wait for the last one
  it('whoever lowers Threads at once, pauses or archives while threads start stops those that have not begun', async () => {
    const changes: Array<[string, (slug: string) => void | Promise<void>, (slug: string) => void | Promise<void>]> = [
      ['the number of everybody', () => { settings = { ...settings, maxAtOnce: 1 } }, () => { settings = { ...settings, maxAtOnce: 3 } }],
      ['its own number', slug => { updateProject(root, slug, { threadSettings: { threadsAtOnce: 1 } } as never) }, slug => { updateProject(root, slug, { threadSettings: { threadsAtOnce: 3 } } as never) }],
      ['a pause', slug => runner.pause('ws', slug), slug => runner.resume('ws', slug)],
      ['the archive', slug => { updateProject(root, slug, { archivedAt: Date.now() } as never) }, slug => { updateProject(root, slug, { archivedAt: null } as never) }],
    ]
    for (const [what, change, back] of changes) {
      const project = createProject(root, { name: `Shop, ${what}`, workingDirectory: folder })
      addThreads(project.slug, ['One', 'Two', 'Three'])
      const begin = sessions.api.createSession
      let changed: void | Promise<void> = undefined
      sessions.api.createSession = async (ws, options) => {
        sessions.api.createSession = begin
        changed = change(project.slug)
        return begin(ws, options)
      }
      await runner.schedule('ws', project.id)
      await changed
      expect({ what, ...states(project.slug) }).toMatchObject({ what, Two: 'queued', Three: 'queued' })
      await back(project.slug)
      await runner.schedule('ws', project.id)
      expect({ what, ...states(project.slug) }).toMatchObject({ what, Two: 'working', Three: 'working' })
    }
  })

  it('puts each report under its card: Finished, Blocked, Failed and Stopped', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Done', 'Stuck', 'Broken', 'Halted'])
    settings = { ...settings, maxAtOnce: 4 }
    await runner.schedule('ws', project.id)
    const [done, stuck, broken, halted] = sessions.created.map(s => s.id)

    // No report (#343): Blocked, never Finished; the turn's last message is its summary.
    sessions.end(done!, 'complete', 'Added GET /health; the test passes.')
    // report_to_project
    await getThreadReportCallbacks(stuck!)!.report({ outcome: 'blocked', summary: 'Needs the API key.', did: 'Read the client.', waits_on: 'The STRIPE_KEY secret' })
    sessions.end(stuck!, 'complete', 'Blocked.')
    sessions.end(broken!, 'error')
    await runner.stop('ws', project.id, thread(project.slug, 'Halted').id)
    await runner.schedule('ws', project.id)

    expect(states(project.slug)).toEqual({ Done: 'blocked', Stuck: 'blocked', Broken: 'failed', Halted: 'stopped' })
    expect(thread(project.slug, 'Done').lastReport?.report).toMatchObject({ summary: 'Added GET /health; the test passes.', appChecks: [{ kind: 'no_report' }] })
    expect(thread(project.slug, 'Stuck').lastReport?.report.appChecks).toBeUndefined()
    expect(thread(project.slug, 'Stuck').lastReport?.report).toMatchObject({ outcome: 'blocked', waitsOn: 'The STRIPE_KEY secret', asked: 'Do Stuck' })
    expect(halted).toBeDefined()

    // Each report right under its card.
    const chat = orderProjectChat(readProjectChat(root, project.slug))
    for (const title of ['Done', 'Stuck', 'Broken', 'Halted']) {
      const id = thread(project.slug, title).id
      const at = chat.findIndex(e => e.kind === 'thread_card' && e.threadId === id)
      expect(chat[at + 1]).toMatchObject({ kind: 'thread_report', threadId: id })
    }
    expect(reports.map(r => `${r.title}:${r.outcome}`).sort()).toEqual(['Broken:failed', 'Done:blocked', 'Halted:stopped', 'Stuck:blocked'])
  })

  // OSS test (#1111): the thread had installed its JDK, thought about the build, and ended its turn with nothing: Blocked, for a person to press Retry
  it('asks a thread once to go on when its turn ended with neither a word nor a report', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Quiet', 'Mute', 'Said'])
    settings = { ...settings, maxAtOnce: 3 }
    await runner.schedule('ws', project.id)
    const [quiet, mute, words] = sessions.created.map(s => s.id)

    sessions.end(quiet!, 'complete', ' ')
    expect(sessions.sent.get(quiet!)).toBe(GO_ON_MESSAGE)
    expect(states(project.slug).Quiet).toBe('working')
    expect(thread(project.slug, 'Quiet').lastReport).toBeUndefined()
    await getThreadReportCallbacks(quiet!)!.report({ outcome: 'finished', summary: 'The project builds.', did: 'Wrote the build.' })
    // a report is the end of the work, also without another word
    sessions.end(quiet!, 'complete')
    await runner.schedule('ws', project.id)
    expect(states(project.slug).Quiet).toBe('finished')

    // twice without a word: the person looks
    sessions.end(mute!, 'complete')
    sessions.sent.delete(mute!)
    sessions.end(mute!, 'complete')
    expect(sessions.sent.has(mute!)).toBe(false)
    expect(thread(project.slug, 'Mute').lastReport?.report).toMatchObject({ outcome: 'blocked', summary: 'Ended without a report or a last message.' })

    // words, a stop and a failure are what they were
    sessions.sent.delete(words!)
    sessions.end(words!, 'complete', 'All done.')
    expect(sessions.sent.has(words!)).toBe(false)
    expect(states(project.slug).Said).toBe('blocked')
  })

  it('runs a thread started in Chat mode in Chat, and an unknown mode in Code', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Answer'], { mode: 'chat' })
    addThreads(project.slug, ['Odd'], { mode: 'nonsense' })
    await runner.schedule('ws', project.id)
    expect(sessions.created.map(s => [s.name, s.modeSlug])).toEqual([['Answer', 'chat'], ['Odd', 'code']])
    // Its project chose the mode: the thread's session keeps it
    expect(sessions.created.every(s => s.modeLocked === true)).toBe(true)
    expect(sessions.sent.get('s1')).toContain('You run in Chat mode')
    expect(threadModeSlug('coordinator')).toBe('code')
  })

  it('keeps threads Queued while the folder is not trusted, and starts them once it is', async () => {
    trusted = false
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Wait'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ Wait: 'queued' })
    trusted = true
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ Wait: 'working' })
  })

  it('frees the place of a thread that waits on the person', async () => {
    settings = { ...settings, maxAtOnce: 1 }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Asks', 'Next'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ Asks: 'working', Next: 'queued' })
    sessions.waiting.add('s1')
    sessions.poke('s1')
    await Bun.sleep(200)
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ Asks: 'needs_you', Next: 'working' })
  })

  it('stops a thread whose Stop was pressed before its first message was taken in (EVR-2)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Just started', 'Other'])
    let takenIn!: () => void
    sessions.takingIn = new Promise(resolve => { takenIn = resolve })
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ 'Just started': 'working', Other: 'working' })
    await runner.stop('ws', project.id, thread(project.slug, 'Just started').id)
    expect(sessions.cancelled).toEqual([])

    takenIn()
    await new Promise(r => setTimeout(r, 20))
    expect(sessions.cancelled).toEqual(['s1'])
    expect(states(project.slug)).toEqual({ 'Just started': 'stopped', Other: 'working' })
    expect(thread(project.slug, 'Just started').stopped?.reason).toBe('person')
  })

  it('sends nothing to a thread whose Stop was pressed while its folder was made ready (EVR-2)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Just started'])
    let takenIn!: () => void
    sessions.takingIn = new Promise(resolve => { takenIn = resolve })
    const starting = runner.schedule('ws', project.id)
    while (states(project.slug)['Just started'] !== 'working') await new Promise(r => setTimeout(r, 1))
    const isSentAlready = sessions.sent.has('s1')
    await runner.stop('ws', project.id, thread(project.slug, 'Just started').id)
    await starting
    takenIn()
    await new Promise(r => setTimeout(r, 20))
    expect(isSentAlready).toBe(false)
    expect(sessions.sent.has('s1')).toBe(false)
    expect(states(project.slug)).toEqual({ 'Just started': 'stopped' })
  })

  it('takes a Queued thread out of the queue when stopped, and marks threads a closed app cut off', async () => {
    settings = { ...settings, maxAtOnce: 1 }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Was running'], { sessionId: 'old', running: true })
    addThreads(project.slug, ['Queued one', 'Last'])
    await runner.schedule('ws', project.id)
    expect(thread(project.slug, 'Was running').stopped?.reason).toBe('app_closed')
    expect(states(project.slug)).toMatchObject({ 'Queued one': 'working', Last: 'queued' })
    await runner.stop('ws', project.id, thread(project.slug, 'Last').id)
    expect(states(project.slug).Last).toBe('stopped')
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'thread_report')).toHaveLength(2)
  })

  it('a stop between the record of a report and the chat loses neither the report nor what follows from it, and does nothing twice', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Told', 'Cut off'])
    await runner.schedule('ws', project.id)
    await finishTurn('s1', 'Done, and told.')
    await finishTurn('s2', 'Done, and cut off.')
    const summaries = () => readProjectChat(root, project.slug).flatMap(e => e.kind === 'thread_report' ? [e.report.summary] : [])
    while (summaries().length < 2) await new Promise(r => setTimeout(r, 1))
    // The process was killed after the record of the second one was written, and before the chat was
    const { id, lastReport } = thread(project.slug, 'Cut off')
    writeProjectChat(root, project.slug, readProjectChat(root, project.slug).filter(e => !('threadId' in e && e.threadId === id && e.at >= lastReport!.at)))
    expect(summaries()).toEqual(['Done, and told.'])
    for (let start = 0; start < 2; start++) {
      reports.length = 0
      sessions.complete.clear()
      runner = newRunner()
      await runner.schedule('ws', project.id)
      await runner.markCutOff('ws', project.id)
      expect(summaries()).toEqual(['Done, and told.', 'Done, and cut off.'])
      expect(readProjectChat(root, project.slug).find(e => e.kind === 'thread_report' && e.threadId === id)?.at).toBe(lastReport!.at)
      // The coordinator hears of it once
      expect(reports).toEqual(start === 0 ? [{ title: 'Cut off', outcome: 'finished' }] : [])
    }

    // Somebody took it out of a chat that went on, or the whole chat is new: it stays out
    const without = readProjectChat(root, project.slug).filter(e => !(e.kind === 'thread_report' && e.threadId === id))
    for (const chat of [[...without, { id: newThreadsId('msg'), at: new Date(Date.parse(lastReport!.at) + 1).toISOString(), kind: 'event' as const, event: 'cost_limit' as const }], []]) {
      writeProjectChat(root, project.slug, chat)
      await new Promise(r => setTimeout(r, 5))
      sessions.complete.clear()
      runner = newRunner()
      await runner.schedule('ws', project.id)
      expect(summaries()).toEqual(chat.length ? ['Done, and told.'] : [])
      expect(reports).toEqual([])
    }
  })

  it('marks a thread that reported unread (THR-18)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Reports'])
    await runner.schedule('ws', project.id)
    expect(thread(project.slug, 'Reports').unread).toBeUndefined()
    sessions.end('s1', 'complete', 'Done.')
    expect(thread(project.slug, 'Reports').unread).toBe(true)
  })
})

describe('reports', () => {
  const th = { task: 'Add GET /health' }
  it('reads report_to_project', () => {
    const report: ThreadReport = reportFromTool(th, {
      outcome: 'finished', summary: ' Done. ', did: 'Added it.', assumed: ['bun', ''], could_not_reach: [], done_when: [{ line: 'GET /health returns 200', met: true, how: 'curl' }],
    })
    expect(report).toEqual({ outcome: 'finished', summary: 'Done.', asked: 'Add GET /health', did: 'Added it.', assumed: ['bun'], couldNotReach: [], doneWhen: [{ line: 'GET /health returns 200', met: true, how: 'curl' }] })
    expect(() => reportFromTool(th, { outcome: 'finished', summary: ' ', did: '' })).toThrow('summary')
    // THR-22: a blocked report can put a question to the person, with up to four suggested answers.
    const asking = reportFromTool(th, {
      outcome: 'blocked', summary: 'Needs a provider.', did: '', question: { text: ' Which provider? ', suggestions: ['Stripe', 'Stripe', 'PayPal', ' ', 'Adyen', 'Square', 'Mollie'] },
    })
    expect(asking.question).toEqual({ text: 'Which provider?', suggestions: ['Stripe', 'PayPal', 'Adyen', 'Square'] })
    expect(reportFromTool(th, { outcome: 'finished', summary: 'Done.', did: '', question: { text: 'Anything else?' } }).question).toBeUndefined()
    expect(() => reportFromTool(th, { outcome: 'stopped' as never, summary: 'x', did: '' })).toThrow('outcome')
  })

  it('takes a null that a model wrote as a word for nothing', () => {
    const report = reportFromTool(th, { outcome: 'finished', summary: 'Done.', asked: 'null', did: 'Added it.', assumed: ['none'], could_not_reach: ['None.', 'npm'], waits_on: 'null', question: { text: 'null' } })
    expect(report).toEqual({ outcome: 'finished', summary: 'Done.', asked: 'Add GET /health', did: 'Added it.', assumed: [], couldNotReach: ['npm'], doneWhen: [] })
    expect(reportFromTool(th, { outcome: 'blocked', summary: 'Waits.', did: '', waits_on: ' None of the hosts answers ', question: { text: 'null' } })).toMatchObject({ waitsOn: 'None of the hosts answers' })
    expect(reportFromTool(th, { outcome: 'blocked', summary: 'Waits.', did: '', question: { text: 'null' } }).question).toBeUndefined()
    // an answer that is this word can be suggested
    expect(reportFromTool(th, { outcome: 'blocked', summary: 'Waits.', did: '', question: { text: 'Which one?', suggestions: ['None', 'The first'] } }).question?.suggestions).toEqual(['None', 'The first'])
  })

  it('is asked back when it says "finished" and, in the same breath, that it did not see it', () => {
    const seen = { line: 'node supplier.mjs orders the pots', met: true, how: 'Ran it against a made-up supplier' }
    const open = { line: 'node newsletter.mjs sends the newsletter', met: false, how: 'The address is blocked' }
    const supposed = { did: 'Added it.', assumed: ['The supplier refuses orders without a content type'], could_not_reach: ['SUPPLIER_KEY is not set'] }
    const doubt = (input: Parameters<typeof reportFromTool>[1]) => doubtAbout(reportFromTool(th, input))
    expect(doubt({ outcome: 'finished', summary: 'Repaired.', did: '', done_when: [seen, open] })).toContain('But the line "node newsletter.mjs sends the newsletter" is not met.')
    const guessed = doubt({ outcome: 'finished', summary: 'Repaired.', ...supposed, done_when: [seen] })
    expect(guessed).toContain('you could not reach "SUPPLIER_KEY is not set", and you assumed "The supplier refuses orders without a content type"')
    expect(guessed).toContain('with the outcome "blocked"')
    // one of the two alone is an ordinary report, and so is one that does not say "finished"
    expect(doubt({ outcome: 'finished', summary: 'Repaired.', did: '', assumed: supposed.assumed, done_when: [seen] })).toBe('')
    expect(doubt({ outcome: 'finished', summary: 'Repaired.', did: '', could_not_reach: supposed.could_not_reach })).toBe('')
    expect(doubt({ outcome: 'blocked', summary: 'Needs the key.', ...supposed, done_when: [open] })).toBe('')
    expect(doubt({ outcome: 'failed', summary: 'There is no such page.', ...supposed, done_when: [open] })).toBe('')
  })

  it('falls back by how the turn ended', () => {
    // #343: a turn that ended without a report is never Finished, whatever its last message says.
    expect(fallbackReport(th, { reason: 'complete', finalText: 'All done.' }, false)).toMatchObject({ outcome: 'blocked', summary: 'All done.', appChecks: [{ kind: 'no_report' }] })
    // the note stands on the person's card: it names no tool
    expect(fallbackReport(th, { reason: 'complete', finalText: 'All done.' }, false).appChecks?.[0]?.note).not.toContain('_')
    expect(fallbackReport(th, { reason: 'complete' }, false)).toMatchObject({ outcome: 'blocked', summary: 'Ended without a report or a last message.' })
    expect(fallbackReport(th, { reason: 'interrupted' }, false).outcome).toBe('stopped')
    expect(fallbackReport(th, { reason: 'complete' }, true).outcome).toBe('stopped')
    expect(fallbackReport(th, { reason: 'error' }, false).outcome).toBe('failed')
    expect(fallbackReport(th, { reason: 'timeout' }, false).outcome).toBe('failed')
    // the app stopped it at the time limit of one turn: not a person's Stop, and the report says why
    expect(fallbackReport(th, { reason: 'interrupted', errorText: 'This task was stopped at the 240-minute limit.', finalText: 'Half of it' }, false)).toMatchObject({ outcome: 'failed', summary: 'This task was stopped at the 240-minute limit.', did: 'Half of it' })
    expect(fallbackReport(th, { reason: 'interrupted', errorText: 'This task was stopped at the 240-minute limit.' }, true).outcome).toBe('stopped')
    expect(fallbackReport(th, { reason: 'error', errorText: 'Billing Error: Insufficient Balance' }, false)).toMatchObject({ outcome: 'failed', summary: 'Its turn failed before it reported. Billing Error: Insufficient Balance' })
    expect(fallbackReport(th, { reason: 'error', finalText: 'The cost limit is reached.', refused: true }, false)).toMatchObject({ outcome: 'failed', summary: 'The cost limit is reached.', did: '' })
  })
})

describe('checks (THR-06)', () => {
  /** A runner whose project has Verify (and Second opinion) on, asking `ask`. */
  function checkedRunner(ask: ThreadCheckAsk, opts: { secondOpinion?: boolean; base?: string } = {}): ThreadRunner {
    return new ThreadRunner(
      {
        sessions: sessions.api,
        settings: () => settings,
        changed: () => {},
        isFolderTrusted: () => true,
        checks: () => ({ verify: true, secondOpinion: !!opts.secondOpinion }),
        ...(opts.base ? { workBase: () => ({ folder, base: opts.base! }) } : {}),
        ask: () => ask,
      },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
  }
  // These tests wait for checks that spawn git and read files: a loaded machine (a full test run
  // beside an app build) slowed them past bun's 5 s default once, so they get 20 s.
  const checkIt = (name: string, fn: () => Promise<void>) => it(name, fn, 20_000)
  // Up to 10 s: the check spawns git and reads files, which a loaded machine can slow well past 2 s.
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 1_000 && !done(); i++) await Bun.sleep(10)
    expect(done()).toBe(true)
  }
  const verdicts = (...answers: string[]) => {
    const asked: string[] = []
    const ask: ThreadCheckAsk = async ({ prompt }) => {
      asked.push(prompt)
      return answers.shift() ?? '{"tool": "verdict", "ok": true}'
    }
    return { ask, asked }
  }

  checkIt('sends back a thread whose "npm test passes" line is not met, then shows Verified once it is', async () => {
    const { ask, asked } = verdicts(
      '{"tool": "glob", "pattern": "**/*.test.js"}',
      '{"tool": "verdict", "ok": false, "reason": "npm test passes: sum.test.js still expects 3."}',
      '{"tool": "verdict", "ok": true}',
    )
    runner = checkedRunner(ask)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Fix tests'], { doneWhen: ['npm test passes'] })
    await runner.schedule('ws', project.id)
    expect(sessions.sent.get('s1')).toContain('a separate check')

    await finishTurn('s1', 'Fixed the tests.')
    await until(() => sessions.sent.get('s1')?.includes('sent it back (1 of 2)') ?? false)
    expect(sessions.sent.get('s1')).toContain('sum.test.js still expects 3.')
    expect(asked[0]).toContain('1. npm test passes')
    expect(asked[1]).toContain('<turn n="1"')
    expect(thread(project.slug, 'Fix tests')).toMatchObject({ running: true, verification: { state: 'failed', rounds: 1 } })
    expect(threadState(thread(project.slug, 'Fix tests'))).toBe('working')
    expect(thread(project.slug, 'Fix tests').lastReport).toBeUndefined()

    await finishTurn('s1', 'Fixed sum.test.js too.')
    await until(() => thread(project.slug, 'Fix tests').lastReport !== undefined)
    expect(thread(project.slug, 'Fix tests').verification).toMatchObject({ state: 'passed', rounds: 1 })
    expect(verificationLine(thread(project.slug, 'Fix tests'))?.key).toBe('threads.verify.verified')
    expect(threadState(thread(project.slug, 'Fix tests'))).toBe('finished')
  })

  // "The check could not be set up" after each stop of a workspace, when it was the coordinator that wrote to the thread (#2305)
  checkIt('checks a thread that goes on after a restart too, whoever writes to it', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Fix tests'], { doneWhen: ['npm test passes'] })
    runner = checkedRunner(verdicts().ask)
    await runner.schedule('ws', project.id)
    await finishTurn('s1', 'Fixed the tests.')
    await until(() => thread(project.slug, 'Fix tests').lastReport !== undefined)

    // The process before hears nothing any more
    sessions.complete.clear()
    const { ask, asked } = verdicts('{"tool": "verdict", "ok": false, "reason": "sum.test.js still expects 3."}')
    runner = checkedRunner(ask)
    expect(runner.messageThread('ws', project.id, thread(project.slug, 'Fix tests').id, 'Run them again.', { sender: 'coordinator' })).toBe('ran')
    await until(() => sessions.sent.get('s1')?.includes('Run them again.') ?? false)
    await finishTurn('s1', 'They pass.')
    await until(() => sessions.sent.get('s1')?.includes('sent it back') ?? false)
    expect(asked).toHaveLength(1)
    await finishTurn('s1', 'Fixed sum.test.js too.')
    await until(() => threadState(thread(project.slug, 'Fix tests')) === 'finished')
    expect(thread(project.slug, 'Fix tests').verification).toMatchObject({ state: 'passed' })
  })

  checkIt('says that it checks a thread\'s work while the check runs, and gives it what Git says', async () => {
    let answer = (_text: string) => {}
    let asked = ''
    runner = checkedRunner(({ prompt }) => {
      asked = prompt
      return new Promise(resolve => { answer = resolve })
    })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Count'], { doneWhen: ['count.sh is committed'] })
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder })
    await runner.schedule('ws', project.id)
    expect(threadStateLabelKey(thread(project.slug, 'Count'))).toBe('threads.state.working')

    await finishTurn('s1', 'Done.')
    await until(() => asked !== '')
    expect(threadState(thread(project.slug, 'Count'))).toBe('working')
    expect(threadStateLabelKey(thread(project.slug, 'Count'))).toBe('threads.state.checking')
    expect(asked).toContain('<git>\nBranch: main\nChanges in no commit:')

    // Sent back it works again, and once it is through nothing says that it is checked
    answer('{"tool": "verdict", "ok": false, "reason": "count.sh is in no commit."}')
    await until(() => sessions.sent.get('s1')?.includes('(1 of 2)') ?? false)
    expect(threadStateLabelKey(thread(project.slug, 'Count'))).toBe('threads.state.working')
    asked = ''
    // Its person opens a pull request from its card meanwhile: the check hears whose it is
    updateThreads(root, project.slug, threads => {
      threads[0]!.pr = { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop', state: 'open', checks: 'none', review: 'none', at: 'now' }
    })
    appendProjectChatEntry(root, project.slug, { id: 'msg_pr7', at: new Date().toISOString(), kind: 'pr_card', threadId: thread(project.slug, 'Count').id, number: 7, url: 'https://github.com/acme/shop/pull/7', by: 'person' })
    await finishTurn('s1', 'Committed.')
    await until(() => asked !== '')
    expect(asked).toContain('Pull request: #7 (open), opened by the person themselves in the app, not by the thread')
    answer('{"tool": "verdict", "ok": true}')
    await until(() => thread(project.slug, 'Count').lastReport !== undefined)
    await Bun.sleep(20)
    expect(thread(project.slug, 'Count').checking).toBeUndefined()
    expect(threadStateLabelKey(thread(project.slug, 'Count'))).toBe('threads.state.finished')
  })

  checkIt('sends a thread back at most twice, then lets it finish as Not verified', async () => {
    const no = '{"tool": "verdict", "ok": false, "reason": "npm test fails."}'
    const { ask } = verdicts(no, no, no)
    runner = checkedRunner(ask)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Stubborn'], { doneWhen: ['npm test passes'] })
    await runner.schedule('ws', project.id)
    await finishTurn('s1', 'Done.')
    await until(() => sessions.sent.get('s1')?.includes('(1 of 2)') ?? false)
    await finishTurn('s1', 'Done again.')
    await until(() => sessions.sent.get('s1')?.includes('(2 of 2)') ?? false)
    await finishTurn('s1', 'Done a third time.')
    await until(() => thread(project.slug, 'Stubborn').lastReport !== undefined)
    expect(thread(project.slug, 'Stubborn').verification).toMatchObject({ state: 'failed', rounds: 2 })
    expect(verificationLine(thread(project.slug, 'Stubborn'))).toEqual({ key: 'threads.verify.notVerified', values: { note: 'npm test fails.' } })
    // #345: it reported Finished, but the check still failed: recorded Blocked, with the check's note.
    expect(thread(project.slug, 'Stubborn').lastReport?.report).toMatchObject({
      outcome: 'blocked', reportedOutcome: 'finished', summary: 'Done a third time.',
      appChecks: [{ kind: 'not_verified', note: 'It reported Finished, but Verify threads found its work short of its "Done when" lines after its last round: npm test fails.' }],
    })
    expect(threadState(thread(project.slug, 'Stubborn'))).toBe('blocked')
  })

  checkIt('finishes a thread with no "Done when" lines unchecked, and says when the check reached no verdict', async () => {
    // Every turn, and the one more after a last turn without a verdict
    const answers = Array.from({ length: CHECK_MAX_TURNS + 1 }, () => 'not json')
    const { ask, asked } = verdicts(...answers)
    runner = checkedRunner(ask)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['No lines'])
    addThreads(project.slug, ['Mute check'], { doneWhen: ['GET /health returns 200'] })
    await runner.schedule('ws', project.id)
    await finishTurn('s1', 'Done.')
    expect(thread(project.slug, 'No lines').verification).toBeUndefined()
    expect(threadState(thread(project.slug, 'No lines'))).toBe('finished')
    await finishTurn('s2', 'Done.')
    await until(() => thread(project.slug, 'Mute check').lastReport !== undefined)
    expect(asked).toHaveLength(answers.length)
    expect(verificationLine(thread(project.slug, 'Mute check'))).toEqual({ key: 'threads.verify.unchecked', values: { note: 'the check reached no verdict.' } })
  })

  checkIt('sends second-opinion findings back once, then counts those addressed', async () => {
    execFileSync('git', ['init', '-q'], { cwd: folder })
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: folder })
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: folder, encoding: 'utf-8' }).trim()
    writeFileSync(join(folder, 'health.ts'), 'export const health = () => 500\n')
    const { ask, asked } = verdicts(
      '{"tool": "verdict", "ok": true}',
      '{"tool": "verdict", "findings": [{"file": "health.ts", "line": 1, "problem": "Returns 500, not 200.", "severity": "high"}]}',
      '{"tool": "verdict", "ok": true}',
    )
    runner = checkedRunner(ask, { secondOpinion: true, base })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Health'], { doneWhen: ['GET /health returns 200'] })
    await runner.schedule('ws', project.id)
    await finishTurn('s1', 'Added it.')
    await until(() => sessions.sent.get('s1')?.includes('Returns 500, not 200.') ?? false)
    expect(asked[1]).toContain('health.ts')
    expect(thread(project.slug, 'Health').secondOpinion).toMatchObject({ state: 'sent', findings: [{ file: 'health.ts', severity: 'high' }] })

    writeFileSync(join(folder, 'health.ts'), 'export const health = () => 200\n')
    await finishTurn('s1', 'Fixed it.')
    await until(() => thread(project.slug, 'Health').lastReport !== undefined)
    expect(asked).toHaveLength(3) // verified again; not reviewed a second time
    expect(thread(project.slug, 'Health').secondOpinion).toMatchObject({ state: 'settled', addressed: 1 })
    expect(secondOpinionLine(thread(project.slug, 'Health').secondOpinion)).toEqual({ key: 'threads.secondOpinion.addressed', values: { count: 1, addressed: 1 } })
  })

  checkIt('reviews a thread at its next finish when the first review gave no answer', async () => {
    execFileSync('git', ['init', '-q'], { cwd: folder })
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: folder })
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: folder, encoding: 'utf-8' }).trim()
    writeFileSync(join(folder, 'health.ts'), 'export const health = () => 200\n')
    let reviews = 0
    const ask: ThreadCheckAsk = async ({ systemPrompt }) => {
      if (!systemPrompt.includes('second opinion')) return '{"tool": "verdict", "ok": true}'
      if (++reviews === 1) throw new Error('503 busy')
      return '{"tool": "verdict", "findings": []}'
    }
    runner = checkedRunner(ask, { secondOpinion: true, base })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Health'], { doneWhen: ['GET /health returns 200'] })
    await runner.schedule('ws', project.id)
    await finishTurn('s1', 'Added it.')
    await until(() => thread(project.slug, 'Health').secondOpinion !== undefined)
    expect(thread(project.slug, 'Health').secondOpinion).toMatchObject({ state: 'unreviewed', note: 'the review could not ask the model: 503 busy.' })
    await until(() => thread(project.slug, 'Health').lastReport !== undefined)

    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Health').id, 'Push it.')).not.toBe('added')
    await finishTurn('s1', 'Pushed it.')
    await until(() => thread(project.slug, 'Health').secondOpinion?.state === 'none')
    expect(reviews).toBe(2)
  })
})

describe('the thread pane (THR-07)', () => {
  it('adds the person\'s words to a Queued thread\'s task, steers a Working one, and a finished one carries on', async () => {
    settings = { ...settings, maxAtOnce: 1 }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Busy', 'Waiting'])
    await runner.schedule('ws', project.id)
    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Waiting').id, ' Use pnpm. ')).toBe('added')
    expect(thread(project.slug, 'Waiting').task).toBe('Do Waiting\n\nThe person added:\nUse pnpm.')

    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Busy').id, 'Also update the README.')).toBe('steered')
    expect(sessions.sent.get('s1')).toBe('Also update the README.')

    await finishTurn('s1', 'Done.')
    expect(states(project.slug).Busy).toBe('finished')
    updateThreads(root, project.slug, threads => { threads[0]!.verification = { state: 'passed', rounds: 0, at: new Date().toISOString() } })
    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Busy').id, 'One more thing: the footer.')).toBe('resumed')
    expect(states(project.slug).Busy).toBe('working')
    expect(thread(project.slug, 'Busy').verification).toBeUndefined()
    expect(sessions.sent.get('s1')).toBe('One more thing: the footer.')
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Footer done.', did: 'Edited it.' })
    sessions.end('s1', 'complete', 'Reported.')
    expect(thread(project.slug, 'Busy').lastReport?.report.summary).toBe('Footer done.')
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'thread_report' && e.threadId === thread(project.slug, 'Busy').id)).toHaveLength(2)

    // Resolved by itself after that report: the person's words reopen it and it carries on (as Claude's project threads do)
    updateThreads(root, project.slug, threads => {
      threads[0]!.resolvedAt = new Date().toISOString()
      threads[0]!.resolvedBy = 'auto'
    })
    expect(threadState(thread(project.slug, 'Busy'))).toBe('resolved')
    // Empty words reopen nothing
    await expect(runner.sendFromPerson('ws', project.id, thread(project.slug, 'Busy').id, '   ')).rejects.toThrow('A message needs words.')
    expect(thread(project.slug, 'Busy').resolvedAt).toBeDefined()
    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Busy').id, 'And the header.')).toBe('resumed')
    expect(thread(project.slug, 'Busy').resolvedAt).toBeUndefined()
    expect(thread(project.slug, 'Busy').resolvedBy).toBeUndefined()
    expect(states(project.slug).Busy).toBe('working')
    expect(sessions.sent.get('s1')).toBe('And the header.')
    expect(thread(project.slug, 'Busy').personSaid?.at(-1)?.text).toBe('And the header.')
  })

  it('a resolved thread that never started takes the words into its task and is Queued again; a moved one refuses them', async () => {
    settings = { ...settings, maxAtOnce: 1 }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Busy', 'Later'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ Busy: 'working', Later: 'queued' })
    await runner.resolveThread('ws', project.id, thread(project.slug, 'Later').id, 'person')
    expect(states(project.slug).Later).toBe('resolved')

    expect(await runner.sendFromPerson('ws', project.id, thread(project.slug, 'Later').id, 'Use the new logo.')).toBe('added')
    expect(thread(project.slug, 'Later').resolvedAt).toBeUndefined()
    expect(states(project.slug).Later).toBe('queued')
    expect(thread(project.slug, 'Later').task).toBe('Do Later\n\nThe person added:\nUse the new logo.')

    // A thread whose chat moved back to the person's folder goes on there
    const moved = new Date().toISOString()
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.title === 'Later')!
      th.resolvedAt = moved
      th.resolvedBy = 'person'
      th.movedToFolderAt = moved
    })
    await expect(runner.sendFromPerson('ws', project.id, thread(project.slug, 'Later').id, 'x')).rejects.toThrow('moved back to your folder')
    expect(thread(project.slug, 'Later').resolvedAt).toBe(moved)
  })

  it('offers What went wrong? under a thread that failed, only with Offer insights on', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Broken', 'Fine'])
    await runner.schedule('ws', project.id)
    sessions.end('s1', 'error')
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'event')).toHaveLength(0)

    updateProject(root, project.slug, { threadSettings: { offerInsights: true } })
    addThreads(project.slug, ['Broken again'])
    await runner.schedule('ws', project.id)
    const broken = sessions.created.find(s => s.name === 'Broken again')!.id
    sessions.end(broken, 'error')
    await finishTurn('s2', 'Done.')
    const offers = readProjectChat(root, project.slug).filter(e => e.kind === 'event' && e.event === 'insights_offer')
    expect(offers).toEqual([expect.objectContaining({ threadId: thread(project.slug, 'Broken again').id, reason: 'failed' })])
    // Under its card, after its report.
    const chat = orderProjectChat(readProjectChat(root, project.slug))
    const card = chat.findIndex(e => e.kind === 'thread_card' && e.threadId === thread(project.slug, 'Broken again').id)
    expect(chat.slice(card + 1, card + 3).map(e => e.kind)).toEqual(['thread_report', 'event'])
  })

  it('starts a thread on its own profile and effort', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    addThreads(project.slug, ['Own'], { profile: { connection: 'cheap', effort: 'high' } })
    await runner.schedule('ws', project.id)
    expect(sessions.created[0]).toMatchObject({ llmConnection: 'cheap', thinkingLevel: 'high' })
  })
})
