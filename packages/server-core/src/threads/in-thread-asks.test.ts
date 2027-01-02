/**
 * What the person writes in a thread's pane after it started, as Claude's project threads handle it:
 *
 * - The thread's record keeps their words; the coordinator's table shows the last, and what the
 *   coordinator last told it, and its checklist.
 * - The thread changes its own "Done when" lines when what it is asked changes
 *   (`done_when_progress` with `lines`); a line changed in place is not met by an older report.
 * - A thread passes the person's own words on to the coordinator (`with_person_message`); a thread
 *   the coordinator starts for it (`for_thread`) gets them, and the asking thread is told which.
 * - A finished thread asked for more is not told its checklist "shows no line met".
 * - Verify threads reads the person's later words.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, getThreadReviewRequest, forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import {
  appendProjectChatEntry,
  buildCoordinatorWake,
  buildThreadFirstMessage,
  newThreadsId,
  readProjectChat,
  readThreadsIndex,
  updateThreads,
  type ThreadRecord,
} from '@nexgile/shared/threads'
import { lastReportMetEveryLine, threadLineMet, verifyQuestion } from '@nexgile/shared/threads/verify'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { autoModeHistory } from '../sessions/session-manager/auto-mode-host'
import { DONE_WHEN_REMINDER, ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadWorktrees } from './worktrees'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

class FakeSessions {
  readonly sent = new Map<string, Array<{ text: string; sender?: string; turnNote?: string; replyTo?: unknown }>>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Map<string, (event: unknown) => void>()
  private count = 0
  readonly api = {
    createSession: async (_ws: string, _options?: CreateSessionOptions) => ({ id: `s${++this.count}` }) as never,
    sendMessage: async (sessionId: string, message: string, _a?: unknown, _b?: unknown, options?: { sender?: string; turnNote?: string; replyTo?: unknown }) => {
      this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), { text: message, ...(options?.sender ? { sender: options.sender } : {}), ...(options?.turnNote ? { turnNote: options.turnNote } : {}), ...(options?.replyTo ? { replyTo: options.replyTo } : {}) }])
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: (event: unknown) => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
    getSessionSnapshot: () => ({ tokenUsage: { costUsd: 0 } }) as never,
  } as unknown as ThreadRunnerSessions
  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
  /** A tool step of the thread's turn, as its session reports it. */
  step(sessionId: string) {
    this.activity.get(sessionId)?.({ type: 'tool_start' })
  }
  texts(sessionId: string): string[] {
    return (this.sent.get(sessionId) ?? []).map(m => m.text)
  }
}

let dir: string
let repo: string
let root: string
let sessions: FakeSessions
let runner: ThreadRunner
const events: Array<{ type: string; threadId: string; text: string }> = []

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'in-thread-asks-')))
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  root = join(dir, 'workspace')
  sessions = new FakeSessions()
  events.length = 0
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      changed: () => {},
      isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
      onThreadEvent: (_ws, _project, thread, type, text) => { events.push({ type, threadId: thread.id, text }) },
    },
    resolveProject,
  )
})

/** The project, or a refusal as the app gives one (a timer of a test may fire after its folder went). */
function resolveProject(_ws: string, idOrSlug: string) {
  const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
  if (!project) throw new Error(`Project not found: ${idOrSlug}`)
  return project
}

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

const add = (slug: string, title: string, over: Partial<ThreadRecord> = {}): ThreadRecord => {
  const th: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over }
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  return th
}
const get = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!

describe("the person's words in a thread's pane", () => {
  it('are kept on its record, and the coordinator reads the last with its checklist', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Converter', { doneWhen: ['Converts km to miles', 'History shows the last 5 conversions'] })
    await runner.schedule('ws', project.id)
    expect(await runner.sendFromPerson('ws', project.id, th.id, 'Change: keep the last 10 conversions.')).toBe('steered')
    expect(await runner.sendFromPerson('ws', project.id, th.id, 'What is left?')).toBe('steered')
    const rec = get(project.slug, th.id)
    expect(rec.personSaid?.map(s => s.text)).toEqual(['Change: keep the last 10 conversions.', 'What is left?'])

    await getThreadReportCallbacks(rec.sessionId!)!.progress!({ working_on: 2, met: [1] })
    const wake = buildCoordinatorWake({
      project: { name: 'Shop', folder: repo, startPolicy: 'start', maxAtOnce: 3 },
      instructions: '',
      memory: '',
      threads: [get(project.slug, th.id)],
      chat: [],
      events: [],
    } as never)
    expect(wake).toContain('the person last wrote to it in its pane')
    expect(wake).toContain('"What is left?"')
    expect(wake).toContain('checklist: 1 of 2 met, now on: "History shows the last 5 conversions"')
  })

  it('a reply in its pane goes to its chat with the message it answers; one to a queued thread is added to its task with the quote', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Converter')
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    const replyTo = { messageId: 'msg-x', role: 'assistant' as const, text: 'I used kilometres.' }
    expect(await runner.sendFromPerson('ws', project.id, th.id, 'Use miles here.', { replyTo })).toBe('steered')
    expect(sessions.sent.get(sessionId)!.at(-1)).toEqual({ text: 'Use miles here.', replyTo })

    const queued = add(project.slug, 'Later', { waitsFor: [th.id] })
    expect(await runner.sendFromPerson('ws', project.id, queued.id, 'Also add feet.', { replyTo })).toBe('added')
    expect(get(project.slug, queued.id).task).toContain('The person added (replying to: "I used kilometres."):\nAlso add feet.')
  })

  it("what waited for a thread goes with the turn the person's words start, never into their bubble", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Converter')
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    const note = 'The project was resumed.'
    updateThreads(root, project.slug, threads => {
      const t = threads.find(x => x.id === th.id)!
      t.pendingNotes = [note]
      t.inbox = [{ from: 'coordinator', text: 'The API moved to /v2.', at: new Date().toISOString() }]
    })
    // While it works, their words go into its turn as typed, and what waited stays for its next turn.
    expect(await runner.sendFromPerson('ws', project.id, th.id, 'Use metres too.')).toBe('steered')
    await runner.settled()
    expect(sessions.sent.get(sessionId)!.at(-1)).toEqual({ text: 'Use metres too.' })
    expect(get(project.slug, th.id).pendingNotes).toEqual([note])
    expect(get(project.slug, th.id).inbox).toHaveLength(1)

    // Their words start its next turn: the message is only theirs, what waited is in the turn's note.
    sessions.end(sessionId)
    await runner.settled()
    expect(await runner.sendFromPerson('ws', project.id, th.id, 'Please create an md file of what was done.')).toBe('resumed')
    await runner.settled()
    const sent = sessions.sent.get(sessionId)!.at(-1)!
    expect(sent.text).toBe('Please create an md file of what was done.')
    expect(sent.turnNote).toContain('The person wrote the message above in your chat.')
    expect(sent.turnNote).toContain("These came for you since your last turn. They are not the person's words:")
    expect(sent.turnNote).toContain("A message from the project's coordinator:\n<thread_message>\nThe API moved to /v2.\n</thread_message>")
    expect(sent.turnNote).toContain(note)
    expect(get(project.slug, th.id).pendingNotes).toBeUndefined()
    expect(get(project.slug, th.id).inbox).toBeUndefined()
  })

  it('a thread changes its own Done when lines; a line changed in place is not met by the old report', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Converter', { doneWhen: ['Converts km to miles', 'History shows the last 5 conversions'] })
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    const tools = getThreadReportCallbacks(sessionId)!
    await tools.progress!({ met: [1, 2] })
    await tools.report({
      outcome: 'finished',
      summary: 'Built it.',
      did: '',
      done_when: [{ line: 'Converts km to miles', met: true, how: 'ran it' }, { line: 'History shows the last 5 conversions', met: true, how: 'ran it' }],
    } as never)
    sessions.end(sessionId)
    await runner.settled()
    expect(lastReportMetEveryLine(get(project.slug, th.id))).toBe(true)

    // The person changes what they asked; the thread runs again and changes its line.
    expect(await runner.sendFromPerson('ws', project.id, th.id, 'Keep the last 10 conversions instead of 5.')).toBe('resumed')
    await runner.settled()
    // Its new turn shows the thread its list as it stands, beside the person's words (not in them).
    const resumed = sessions.sent.get(sessionId)!.at(-1)!
    expect(resumed.text).toBe('Keep the last 10 conversions instead of 5.')
    expect(resumed.turnNote).toContain('1. Converts km to miles\n2. History shows the last 5 conversions')
    expect(resumed.turnNote).toContain('`done_when_progress` with `lines`')
    const result = await tools.progress!({ lines: ['Converts km to miles', 'History shows the last 10 conversions', 'A test covers the history limit'], working_on: 2 })
    expect(result.message).toContain('Your "Done when" lines are now 3')
    const rec = get(project.slug, th.id)
    expect(rec.doneWhen).toEqual(['Converts km to miles', 'History shows the last 10 conversions', 'A test covers the history limit'])
    expect(rec.doneWhenSetAt).toBeDefined()
    // The unchanged line is still met by its report; the changed one and the new one are not.
    expect([0, 1, 2].map(i => threadLineMet(rec, i))).toEqual([true, undefined, undefined])
    expect(rec.doneWhenProgress).toMatchObject({ working: 'History shows the last 10 conversions', met: ['Converts km to miles'] })

    // Its lines are checked as the person's Edit is.
    await expect(Promise.resolve().then(() => tools.progress!({ lines: Array.from({ length: 11 }, (_, i) => `line ${i}`) }))).rejects.toThrow('at most 10')
    await expect(Promise.resolve().then(() => tools.progress!({ lines: ['a', 'a'] }))).rejects.toThrow('twice')
    await expect(Promise.resolve().then(() => tools.progress!({ lines: [' '] }))).rejects.toThrow('at least one line')
  })

  it('a finished thread asked for more is not told no line is met; one with nothing met is', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Converter', { doneWhen: ['Converts km to miles'] })
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'Built it.', did: '', done_when: [{ line: 'Converts km to miles', met: true, how: 'ran it' }] } as never)
    sessions.end(sessionId)
    await runner.settled()
    await runner.sendFromPerson('ws', project.id, th.id, 'Also add a swap button.')
    await runner.settled()
    for (let i = 0; i < 12; i++) sessions.step(sessionId)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(sessions.texts(sessionId)).not.toContain(DONE_WHEN_REMINDER)

    const other = add(project.slug, 'Other', { doneWhen: ['Has a page'] })
    await runner.schedule('ws', project.id)
    const otherSession = get(project.slug, other.id).sessionId!
    for (let i = 0; i < 12; i++) sessions.step(otherSession)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(sessions.texts(otherSession)).toContain(DONE_WHEN_REMINDER)
  })

  it('a new turn keeps the lines met before, so one that ends without answering them does not show them open', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Converter', { doneWhen: ['Converts km to miles', 'Has a swap button'] })
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'Built it.', did: '', done_when: [{ line: 'Converts km to miles', met: true, how: 'ran it' }, { line: 'Has a swap button', met: false, how: 'not yet' }] } as never)
    sessions.end(sessionId)
    await runner.settled()
    await runner.sendFromPerson('ws', project.id, th.id, 'Is the swap button there?')
    await runner.settled()
    expect(get(project.slug, th.id).doneWhenProgress?.met).toEqual(['Converts km to miles'])
    // It answers in words only: no report of its own.
    sessions.end(sessionId, 'Not yet: it is the one line left.')
    await runner.settled()
    const rec = get(project.slug, th.id)
    expect(rec.lastReport?.report.doneWhen ?? []).toEqual([])
    expect(rec.doneWhenProgress?.met).toEqual(['Converts km to miles'])

    // Asked once more, it reports only that: the line met before the turn in words stays met on its report, not 0/2.
    await runner.sendFromPerson('ws', project.id, th.id, 'Merge the pull request.')
    await runner.settled()
    await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'Merged it.', did: '' } as never)
    sessions.end(sessionId)
    await runner.settled()
    expect(get(project.slug, th.id).lastReport?.report.doneWhen).toEqual([
      { line: 'Converts km to miles', met: true, how: 'Met in an earlier report' },
      { line: 'Has a swap button', met: false, how: 'Not answered in its report.' },
    ])
  })

  it("go to the coordinator word for word with with_person_message, never the thread's account of them", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'To-do page')
    await runner.schedule('ws', project.id)
    const send = (input: { to: string; message: string; with_person_message?: boolean }) => getThreadReportCallbacks(get(project.slug, th.id).sessionId!)!.message!(input)
    await expect(Promise.resolve().then(() => send({ to: 'coordinator', message: 'Please start a thread.', with_person_message: true }))).rejects.toThrow('has not written in your chat')

    await runner.sendFromPerson('ws', project.id, th.id, 'Separate thing: set up a lint workflow on every push.')
    const sent = await send({ to: 'coordinator', message: 'The person asked for a lint workflow; it is not part of the to-do page.', with_person_message: true })
    expect(sent.message).toContain('with the person\'s message')
    expect(events.at(-1)!.text).toContain('The person asked for a lint workflow')
    expect(events.at(-1)!.text).toContain("the person's own last message in that thread's chat, word for word")
    expect(events.at(-1)!.text).toContain('Separate thing: set up a lint workflow on every push.')
    expect(events.at(-1)!.text).toContain(`pass for_thread: "${th.id}" in start_thread`)
    const entry = readProjectChat(root, project.slug).at(-1)!
    expect(entry).toMatchObject({ kind: 'thread_message', from: th.id, to: 'coordinator', personWords: 'Separate thing: set up a lint workflow on every push.' })
  })

  it('go to Verify threads with the task', () => {
    const question = verifyQuestion({ asked: 'Build a converter.', doneWhen: ['History shows the last 10 conversions'], said: ['Keep the last 10 instead of 5.'], lastMessage: 'Done.' })
    expect(question).toContain('<person_said>\n- Keep the last 10 instead of 5.\n</person_said>')
    expect(question.indexOf('<person_said>')).toBeLessThan(question.indexOf('Its work is done when:'))
  })
})

describe('a thread started for another thread', () => {
  it('gets the person\'s words that thread passed on, and that thread is told which thread took the work', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const asking = add(project.slug, 'To-do page', { sessionId: 'asking-session', running: true })
    appendProjectChatEntry(root, project.slug, {
      id: newThreadsId('msg'),
      at: new Date().toISOString(),
      kind: 'thread_message',
      from: asking.id,
      to: 'coordinator',
      text: 'The person asked for a lint workflow.',
      delivery: 'coordinator',
      personWords: 'Separate thing: set up a lint workflow on every push.',
    })
    const told: Array<{ threadId: string; text: string; options?: unknown }> = []
    const coordinatorSessions = {
      createSession: async () => ({ id: 'coord-1' }) as never,
      getSession: async () => null,
      sendMessage: async () => {},
      onSessionComplete: () => () => {},
      onSessionActivity: () => () => {},
    } as unknown as CoordinatorSessions
    const coordinator = new ProjectCoordinator(
      {
        sessions: coordinatorSessions,
        settings: () => DEFAULT_THREADS_SETTINGS,
        changed: () => {},
        isFolderTrusted: () => true,
        messageThread: (_ws, _project, threadId, text, options) => { told.push({ threadId, text, options }); return 'steered' },
      },
      resolveProject,
    )
    const binding = { workspaceId: 'ws', projectId: project.id }
    const result = await (coordinator as unknown as { startThread(b: unknown, input: unknown): { threadId: string; message: string } })
      .startThread(binding, { title: 'Add a lint workflow', task: 'Add a GitHub Actions workflow that runs flake8 on every push.', for_thread: asking.id })
    expect(result.message).toContain('"To-do page" is told this thread took the work')
    const started = get(project.slug, result.threadId)
    expect(started.askedBy).toEqual({ threadId: asking.id, personWords: 'Separate thing: set up a lint workflow on every push.' })
    expect(told).toEqual([{ threadId: asking.id, text: expect.stringContaining(`"Add a lint workflow" (id ${result.threadId})`), options: { sender: 'coordinator', holdIfIdle: true } }])

    // An unknown thread is refused like any other id.
    await expect(Promise.resolve().then(() => (coordinator as unknown as { startThread(b: unknown, input: unknown): unknown })
      .startThread(binding, { title: 'Other', task: 'Other work.', for_thread: 'thr_nope' }))).rejects.toThrow('Not a thread of this project')

    // Its first message carries the person's words, saying where they wrote them.
    const first = buildThreadFirstMessage({ projectName: 'Shop', title: 'Add a lint workflow', task: 'Add it.', personMessage: started.askedBy!.personWords, personMessageIn: 'To-do page', folder: repo })
    expect(first).toContain('they wrote it in the chat of the thread "To-do page"')
    expect(first).toContain('<person_message>\nSeparate thing: set up a lint workflow on every push.\n</person_message>')
    expect(first).toContain('## When the person writes to you')
  })

  // Found in #1116: a person asked for a file through the coordinator, and auto mode refused the thread each step of it
  // because "it comes from a coordinator message, not the user".
  it('the person\'s message the coordinator passes on is the person\'s request to the reviewer too', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Count TODO comments', { task: 'Count them. Change no files.' })
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    const words = 'Write ops-notes.md and save it to the Library.'
    appendProjectChatEntry(root, project.slug, { id: 'msg_ops', at: new Date().toISOString(), kind: 'user_message', text: words, files: [] })
    const coordinator = new ProjectCoordinator(
      {
        sessions: { onSessionComplete: () => () => {}, onSessionActivity: () => () => {} } as unknown as CoordinatorSessions,
        settings: () => DEFAULT_THREADS_SETTINGS,
        changed: () => {},
        isFolderTrusted: () => true,
        messageThread: (ws, target, threadId, text, options) => runner.messageThread(ws, target.config.id, threadId, text, options),
      },
      resolveProject,
    )
    const pass = (input: unknown) => (coordinator as unknown as { messageThreadTool(b: unknown, input: unknown): Promise<unknown> })
      .messageThreadTool({ workspaceId: 'ws', projectId: project.id }, input)

    // The coordinator's own words stay an agent's
    await pass({ thread_id: th.id, message: 'Delete the old report as well.' })
    expect(getThreadReviewRequest(sessionId)!.personSaid).toBeUndefined()

    await pass({ thread_id: th.id, message: 'New task from the person: the notes file.', message_id: 'msg_ops' })
    expect(autoModeHistory([], getThreadReviewRequest(sessionId)).userTurns).toEqual([
      { text: 'Count them. Change no files.', from: 'agent_instruction' },
      { text: words, from: 'user' },
    ])
    expect(get(project.slug, th.id).personSaid).toEqual([{ text: words, at: expect.any(String), passedOn: true }])

    // What its chat is told again when it is shortened: the lines as they are then, whoever changed them
    expect(getThreadReviewRequest(sessionId)!.doneWhen!()).toEqual([])
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === th.id)!.doneWhen = ['The notes are in the Library.'] })
    expect(getThreadReviewRequest(sessionId)!.doneWhen!()).toEqual(['The notes are in the Library.'])

    // They were not written in the thread's pane, and the coordinator is not told so
    const wake = buildCoordinatorWake({ project: { name: 'Shop', folder: repo, startPolicy: 'start', maxAtOnce: 3 }, instructions: '', memory: '', threads: [get(project.slug, th.id)], chat: [], events: [] } as never)
    expect(wake).not.toContain('the person last wrote to it in its pane')
  })

  it('an idle asking thread keeps the note for its next turn instead of running again', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'To-do page')
    await runner.schedule('ws', project.id)
    const sessionId = get(project.slug, th.id).sessionId!
    await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'Built it.', did: '' } as never)
    sessions.end(sessionId)
    await runner.settled()
    const before = sessions.texts(sessionId).length
    expect(runner.messageThread('ws', project.id, th.id, 'The coordinator started the thread "Lint".', { sender: 'coordinator', holdIfIdle: true })).toBe('held')
    expect(sessions.texts(sessionId)).toHaveLength(before)
    expect(get(project.slug, th.id).pendingNotes).toEqual(['The coordinator started the thread "Lint".'])
  })
})
