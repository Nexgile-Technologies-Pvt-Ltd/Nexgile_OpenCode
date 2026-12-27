/**
 * THR-09 (#150): Edit and Delete of the person's messages, `/btw` side questions about the
 * project, Retry on a failed coordinator turn, and "hasn't responded in over 5 minutes".
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { readProjectChat, readThreadsIndex, updateThreads, updateThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { PROJECT_SIDE_QUESTION_SYSTEM_PROMPT, SIDE_QUESTIONS_KEEP_MS } from '@nexgile/shared/threads/chat-edits'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'
import { ThreadsService } from './service'
import { sideQuestionsPath, type SideQuestionAsker } from './side-questions'

type Script = (wake: string) => Promise<{ text?: string; reason?: SessionCompletionEvent['reason'] }>

class FakeSessions {
  readonly wakes: string[] = []
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Set<(event?: { type: string; phase?: string; message?: string }) => void>()
  /** An event the coordinator's session emits (THR-09: a retry's backoff and what follows). */
  emit(event: { type: string; phase?: string; message?: string }): void {
    for (const listener of [...this.activity]) listener(event)
  }
  private count = 0
  cancelled: string[] = []
  script: Script = async () => ({ text: 'Hello.' })

  readonly api = {
    createSession: async () => ({ id: `coord-${++this.count}` }) as never,
    getSession: async (id: string) => ({ id }) as never,
    sendMessage: async (sessionId: string, message: string) => {
      this.wakes.push(message)
      const { text, reason = 'complete' } = await this.script(message)
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText: text })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (_sessionId: string, listener: (event?: { type: string; phase?: string; message?: string }) => void) => {
      this.activity.add(listener)
      return () => { this.activity.delete(listener) }
    },
    cancelProcessing: async (sessionId: string) => {
      this.cancelled.push(sessionId)
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason: 'interrupted' })
    },
  } as unknown as CoordinatorSessions
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr09-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function coordinatorWith(over: { silentMs?: number; heardEveryMs?: number; changed?: () => void } = {}): ProjectCoordinator {
  return new ProjectCoordinator(
    {
      sessions: sessions.api,
      settings: () => DEFAULT_THREADS_SETTINGS,
      changed: () => {},
      isFolderTrusted: () => true,
      ...over,
    },
    (_ws, idOrSlug) => {
      const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!project) throw new Error(`Project not found: ${idOrSlug}`)
      return project
    },
  )
}

/** A turn the test lets go of. */
function held(): { release(text?: string): void; script: Script } {
  let release: (text?: string) => void = () => {}
  return {
    release: (text) => release(text),
    script: () => new Promise(resolve => { release = (text = 'Done.') => resolve({ text }) }),
  }
}

describe('a message that is only a file (#1115)', () => {
  it('reaches the coordinator with its file, as an edited one without words does', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const picture = join(folder, 'error.png')
    const entry = coordinator.postMessage('ws', project.slug, '  ', [picture])
    await coordinator.idle('ws', project.id)
    expect(entry).toMatchObject({ kind: 'user_message', text: '', files: [picture] })
    expect(sessions.wakes).toHaveLength(1)
    expect(sessions.wakes[0]).toContain(picture)
  })

  it('needs words when it has no file', () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    expect(() => coordinator.postMessage('ws', project.slug, '  ')).toThrow('The message is empty')
  })
})

describe('Edit and Delete (THR-09)', () => {
  it('Edit resends the message to the coordinator, marked edited, in its place', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = coordinator.postMessage('ws', project.slug, 'Fix the login bug')
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(1)

    sessions.script = async () => ({ text: 'On it, the signup bug.' })
    const edited = coordinator.editMessage('ws', project.slug, entry.id, 'Fix the signup bug')
    expect(edited).toMatchObject({ id: entry.id, text: 'Fix the signup bug', editedAt: expect.any(String) })
    await coordinator.idle('ws', project.id)

    const chat = readProjectChat(root, project.slug)
    expect(chat[0]).toMatchObject({ id: entry.id, kind: 'user_message', text: 'Fix the signup bug' })
    expect(chat.filter(e => e.kind === 'user_message')).toHaveLength(1)
    expect(sessions.wakes).toHaveLength(2)
    expect(sessions.wakes[1]).toContain(`<event source="person" entry="${entry.id}"`)
    expect(sessions.wakes[1]).toContain('edited="true"')
    expect(sessions.wakes[1]).toContain('Fix the signup bug')
    expect(chat.at(-1)).toMatchObject({ kind: 'coordinator_message', text: 'On it, the signup bug.', replyTo: entry.id })
  })

  it('refuses an empty edit, an edit into /btw, and an edit of a deleted message; an unchanged edit does nothing', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = coordinator.postMessage('ws', project.slug, 'Hello')
    await coordinator.idle('ws', project.id)
    expect(() => coordinator.editMessage('ws', project.slug, entry.id, '   ')).toThrow('A message needs words or a file')
    expect(() => coordinator.editMessage('ws', project.slug, entry.id, '/btw what is this?')).toThrow('cannot turn a message into a /btw')
    expect(() => coordinator.editMessage('ws', project.slug, entry.id, '/memory')).toThrow('runs in the app')
    expect(coordinator.editMessage('ws', project.slug, entry.id, 'Hello')).toBeNull()
    expect(sessions.wakes).toHaveLength(1)
    // A coordinator reply is not the person's to edit.
    const reply = readProjectChat(root, project.slug).find(e => e.kind === 'coordinator_message')!
    expect(() => coordinator.editMessage('ws', project.slug, reply.id, 'Mine now')).toThrow('Only your own messages')
    coordinator.deleteMessage('ws', project.slug, entry.id)
    expect(() => coordinator.editMessage('ws', project.slug, entry.id, 'Back')).toThrow('was deleted')
    expect(readProjectChat(root, project.slug)[0]).toMatchObject({ text: '', files: [], deletedAt: expect.any(String) })
  })

  it('in a shared workspace a message keeps its author, and only they can edit it or, with the owner, delete it', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const erin = { id: 'user-erin', name: 'Erin' }
    const entry = coordinator.postMessage('ws', project.slug, 'Add a refund reason', [], undefined, erin)
    await coordinator.idle('ws', project.id)
    const stored = () => readProjectChat(root, project.slug).find(e => e.id === entry.id)
    expect(stored()).toMatchObject({ author: erin })

    expect(() => coordinator.editMessage('ws', project.slug, entry.id, 'Drop the refunds', undefined, 'user-eli')).toThrow('Only your own messages')
    expect(() => coordinator.deleteMessage('ws', project.slug, entry.id, 'user-eli')).toThrow('Only your own messages')
    expect(stored()).toMatchObject({ text: 'Add a refund reason' })

    coordinator.editMessage('ws', project.slug, entry.id, 'Add a refund reason code', undefined, erin.id)
    await coordinator.idle('ws', project.id)
    expect(stored()).toMatchObject({ text: 'Add a refund reason code', author: erin })
    // No name: the workspace's owner, who may take out anybody's
    coordinator.deleteMessage('ws', project.slug, entry.id)
    await coordinator.idle('ws', project.id)
    expect(stored()).toMatchObject({ text: '', author: erin, deletedAt: expect.any(String) })
  })

  it('a message deleted before the coordinator read it never reaches it', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    coordinator.postMessage('ws', project.slug, 'First')
    const second = coordinator.postMessage('ws', project.slug, 'Second, which I take back')
    coordinator.deleteMessage('ws', project.slug, second.id)
    await Bun.sleep(10)
    turn.release('About the first.')
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(1)
    expect(sessions.wakes.join('\n')).not.toContain('Second, which I take back')
  })

  it('a message the running turn read is followed by a note, and the reply does not go under it', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    const entry = coordinator.postMessage('ws', project.slug, 'Delete the database')
    await Bun.sleep(10)
    coordinator.deleteMessage('ws', project.slug, entry.id)
    sessions.script = async () => ({ text: 'NO_REPLY' })
    turn.release('Deleting it now.')
    await coordinator.idle('ws', project.id)

    const reply = readProjectChat(root, project.slug).find(e => e.kind === 'coordinator_message')!
    expect(reply.replyTo).toBeUndefined()
    expect(sessions.wakes).toHaveLength(2)
    expect(sessions.wakes[1]).toContain('kind="message_deleted"')
    expect(sessions.wakes[1]).toContain('Do not act on it any further')
    expect(sessions.wakes[1]).not.toContain('Delete the database')
  })

  it('a message deleted after its answer was stopped is named in the next wake: the chat of the coordinator still holds it', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    const entry = coordinator.postMessage('ws', project.slug, 'Write a story of 600 words')
    await Bun.sleep(10)
    await coordinator.stop('ws', project.slug)
    turn.release('')
    await coordinator.idle('ws', project.id)
    coordinator.deleteMessage('ws', project.slug, entry.id)
    expect(sessions.wakes).toHaveLength(1)

    sessions.script = async () => ({ text: 'Fine.' })
    coordinator.postMessage('ws', project.slug, 'How is the cart?')
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes[1]).toContain(`person (entry="${entry.id}") deleted this message: do not answer it or act on it any more`)
    expect(sessions.wakes[1]).toContain(`the person stopped your reply to entry="${entry.id}"`)
    expect(sessions.wakes[1]).not.toContain('Write a story')
  })

  it('threads started for a message go on when it is edited or deleted', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = coordinator.postMessage('ws', project.slug, 'Do it')
    await coordinator.idle('ws', project.id)
    updateThreads(root, project.slug, threads => {
      threads.push({ id: 'thr_1', title: 'It', task: 'Do it', fromEntryId: entry.id, createdAt: entry.at, lastActivityAt: entry.at, folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [] } as never)
    })
    coordinator.deleteMessage('ws', project.slug, entry.id)
    expect(readThreadsIndex(root, project.slug).threads.map(th => th.id)).toEqual(['thr_1'])
  })

  it('a /btw message never reaches the coordinator', () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    expect(() => coordinator.postMessage('ws', project.slug, '/btw which threads touched login?')).toThrow('side pane')
    expect(readProjectChat(root, project.slug)).toEqual([])
    expect(sessions.wakes).toEqual([])
  })
})

describe('Retry and Restart (THR-09)', () => {
  it('Retry sends what a failed turn carried again', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    sessions.script = async () => ({ reason: 'error' })
    coordinator.postMessage('ws', project.slug, 'Plan the release')
    await coordinator.idle('ws', project.id)
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'event', event: 'coordinator_failed' })

    sessions.script = async () => ({ text: 'Here is the plan.' })
    coordinator.retry('ws', project.slug)
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(2)
    expect(sessions.wakes[1]).toContain('Plan the release')
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'coordinator_message', text: 'Here is the plan.' })
    expect(() => coordinator.retry('ws', project.slug)).toThrow('nothing left to answer')
  })

  it('after a restart of the app, Retry sends the messages it has not answered', async () => {
    const first = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    sessions.script = async () => ({ reason: 'error' })
    first.postMessage('ws', project.slug, 'Unanswered one')
    await first.idle('ws', project.id)
    const second = coordinatorWith()
    sessions.script = async () => ({ text: 'Answered.' })
    second.retry('ws', project.slug)
    await second.idle('ws', project.id)
    expect(sessions.wakes.at(-1)).toContain('Unanswered one')
  })

  it('a reply cut off when the app or the workspace stopped is said under its message after the start, once, with Retry', async () => {
    const first = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    first.postMessage('ws', project.slug, 'Hello')
    await first.idle('ws', project.id)
    // the process ends in the middle of this turn, with a second message waiting
    sessions.script = held().script
    first.postMessage('ws', project.slug, 'Which cache does it use?')
    const waiting = first.postMessage('ws', project.slug, 'And how large is it?')
    await Bun.sleep(10)
    expect(sessions.wakes).toHaveLength(2)

    // the next process: nothing of the first one goes on
    sessions = new FakeSessions()
    const second = coordinatorWith()
    second.resume('ws', project.slug)
    second.resume('ws', project.slug)
    const after = readProjectChat(root, project.slug)
    expect(after.at(-1)).toMatchObject({ kind: 'event', event: 'coordinator_failed', detail: 'Nexgile stopped while it was working', replyTo: waiting.id })
    expect(after.filter(e => e.kind === 'event')).toHaveLength(1)
    // a turn that brought the workspace down does not start again by itself
    expect(sessions.wakes).toHaveLength(0)

    sessions.script = async () => ({ text: 'Redis.' })
    second.retry('ws', project.slug)
    await second.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(1)
    expect(sessions.wakes[0]).toContain('Which cache does it use?')
    expect(sessions.wakes[0]).toContain('And how large is it?')
    expect(readThreadsIndex(root, project.slug).coordinatorOwes).toBeUndefined()

    // nothing is said after a start that found everything answered, also when the answer was no reply
    sessions.script = async () => ({ text: 'NO_REPLY' })
    second.postMessage('ws', project.slug, 'Thanks')
    await second.idle('ws', project.id)
    const third = coordinatorWith()
    const before = readProjectChat(root, project.slug)
    third.resume('ws', project.slug)
    expect(readProjectChat(root, project.slug)).toEqual(before)
  })

  it('a message that waited in a paused project is answered after Resume, also when the workspace was stopped meanwhile', async () => {
    const first = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    sessions.script = held().script
    first.postMessage('ws', project.slug, 'Which cache does it use?')
    await Bun.sleep(10)
    updateThreadsIndex(root, project.slug, index => { index.paused = { at: new Date().toISOString() } })
    await first.pause('ws', project.slug)
    await first.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(1)

    const second = coordinatorWith()
    second.resume('ws', project.slug)
    expect(sessions.wakes).toHaveLength(1)
    updateThreadsIndex(root, project.slug, index => { index.paused = undefined })
    sessions.script = async () => ({ text: 'Redis.' })
    second.resume('ws', project.slug)
    await second.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(2)
    expect(sessions.wakes[1]).toContain('Which cache does it use?')
    expect(readProjectChat(root, project.slug).some(e => e.kind === 'event')).toBe(false)
  })

  it('while its request is retried, the project state carries the retry line, until the session goes on', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    coordinator.postMessage('ws', project.slug, 'Anything?')
    await Bun.sleep(10)
    expect(coordinator.retryingLine(project.id)).toBeUndefined()
    sessions.emit({ type: 'retry', phase: 'backoff', message: 'Rate limited (429). Retrying in 5s (attempt 2/10)...' })
    expect(coordinator.retryingLine(project.id)).toBe('Rate limited (429). Retrying in 5s (attempt 2/10)...')
    sessions.emit({ type: 'retry', phase: 'end' })
    expect(coordinator.retryingLine(project.id)).toBeUndefined()
    sessions.emit({ type: 'retry', phase: 'backoff', message: 'Server error (500). Retrying (attempt 3/10)...' })
    sessions.emit({ type: 'text_delta' })
    expect(coordinator.retryingLine(project.id)).toBeUndefined()
    turn.release('Answered.')
    await coordinator.idle('ws', project.id)
    expect(coordinator.retryingLine(project.id)).toBeUndefined()
  })

  it('while the model is at work, the project state says so now and then: its chat shows none of the steps', async () => {
    // The chat said "No reply from the model yet" after a minute, while the coordinator read files and made an artifact
    let changes = 0
    const coordinator = coordinatorWith({ heardEveryMs: 40, changed: () => { changes++ } })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    coordinator.postMessage('ws', project.slug, 'Anything?')
    await Bun.sleep(10)
    // A request that failed is no word from the model
    sessions.emit({ type: 'retry', phase: 'backoff', message: 'Rate limited (429). Retrying in 5s (attempt 2/10)...' })
    expect(coordinator.heardTimes(project.id)).toBeUndefined()
    changes = 0
    sessions.emit({ type: 'tool_start' })
    expect(coordinator.heardTimes(project.id)).toBe(1)
    expect(changes).toBeGreaterThan(0)
    // Not once for each word it writes
    changes = 0
    for (let i = 0; i < 20; i++) sessions.emit({ type: 'text_delta' })
    expect(coordinator.heardTimes(project.id)).toBe(1)
    expect(changes).toBe(0)
    await Bun.sleep(50)
    sessions.emit({ type: 'text_delta' })
    expect(coordinator.heardTimes(project.id)).toBe(2)
    turn.release('Answered.')
    await coordinator.idle('ws', project.id)
    expect(coordinator.heardTimes(project.id)).toBeUndefined()
  })

  it('a coordinator silent for 5 minutes shows Restart, which hands what it answered to a fresh chat', async () => {
    const coordinator = coordinatorWith({ silentMs: 30 })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    coordinator.postMessage('ws', project.slug, 'Anything?')
    expect(coordinator.isSilent(project.id)).toBe(false)
    await Bun.sleep(60)
    expect(coordinator.isSilent(project.id)).toBe(true)

    sessions.script = async () => ({ text: 'Answered by the fresh chat.' })
    await coordinator.restart('ws', project.slug)
    await coordinator.idle('ws', project.id)
    expect(coordinator.isSilent(project.id)).toBe(false)
    expect(sessions.cancelled).toEqual(['coord-1'])
    const chat = readProjectChat(root, project.slug)
    expect(chat.some(e => e.kind === 'event' && e.event === 'coordinator_restarted')).toBe(true)
    expect(chat.at(-1)).toMatchObject({ kind: 'coordinator_message', text: 'Answered by the fresh chat.' })
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBe('coord-2')
  })

  it('the project state says when the coordinator is silent', async () => {
    const asked: string[] = []
    const service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      onChanged: () => {},
      sessions: sessions.api as never,
      coordinatorSilentMs: 20,
      askSideQuestion: async ({ prompt }) => { asked.push(prompt); return { text: 'x' } },
    })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const turn = held()
    sessions.script = turn.script
    service.coordinator.postMessage('ws', project.slug, 'Hello?')
    await Bun.sleep(50)
    const now = service.getProjectState('ws', project.slug)
    expect(now).toMatchObject({ coordinatorWorking: true, coordinatorSilent: true })
    expect(now.coordinatorWorkingMs).toBeGreaterThanOrEqual(40)
    turn.release()
    await service.coordinator.idle('ws', project.id)
    const after = service.getProjectState('ws', project.slug)
    expect(after).toMatchObject({ coordinatorWorking: false, coordinatorSilent: false })
    expect(after.coordinatorWorkingMs).toBeUndefined()
  })
})

describe('/btw side questions (THR-09)', () => {
  function serviceWith(ask: SideQuestionAsker) {
    return new ThreadsService({ resolveWorkspaceRoot: () => root, onChanged: () => {}, sessions: sessions.api as never, askSideQuestion: ask })
  }

  it('answers from the project as the coordinator knows it, and changes nothing', async () => {
    const calls: Array<{ systemPrompt: string; prompt: string }> = []
    const service = serviceWith(async ({ systemPrompt, prompt }) => {
      calls.push({ systemPrompt, prompt })
      return { text: 'The thread “Fix login” touched it.', model: 'fake-model' }
    })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder, details: 'Keep the API stable.' })
    updateThreads(root, project.slug, threads => {
      threads.push({ id: 'thr_1', title: 'Fix login', task: 'Fix the login code', createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [] } as never)
    })
    const chatBefore = readProjectChat(root, project.slug)
    const indexBefore = JSON.stringify(readThreadsIndex(root, project.slug))

    const answer = await service.askSideQuestion('ws', project.slug, 'Which threads touched the login code?', 'btw-1')
    expect(answer).toMatchObject({ id: 'btw-1', status: 'done', answer: 'The thread “Fix login” touched it.', model: 'fake-model' })
    expect(calls[0]!.systemPrompt).toBe(PROJECT_SIDE_QUESTION_SYSTEM_PROMPT)
    // It answers in the words the person reads in the app
    expect(calls[0]!.systemPrompt).toContain('say workstream for project')
    expect(calls[0]!.prompt).toContain('Keep the API stable.')
    expect(calls[0]!.prompt).toContain('title="Fix login"')
    expect(calls[0]!.prompt).toContain('Which threads touched the login code?')

    // Nothing changed: no chat entry, no thread, the coordinator never woke.
    expect(readProjectChat(root, project.slug)).toEqual(chatBefore)
    expect(JSON.stringify(readThreadsIndex(root, project.slug))).toBe(indexBefore)
    expect(sessions.wakes).toEqual([])

    // The side questions are kept with the project, and the next one reads the earlier ones.
    expect(service.getSideQuestions('ws', project.slug).map(e => e.id)).toEqual(['btw-1'])
    await service.askSideQuestion('ws', project.slug, 'And since?', 'btw-2')
    expect(calls[1]!.prompt).toContain('Which threads touched the login code?')
    expect(existsSync(sideQuestionsPath(root, project.slug))).toBe(true)
    service.clearSideQuestions('ws', project.slug)
    expect(service.getSideQuestions('ws', project.slug)).toEqual([])
  })

  it('Stop ends an answer, a failure says why, and old side questions expire', async () => {
    let release: () => void = () => {}
    const service = serviceWith(({ signal }) => new Promise((resolve, reject) => {
      release = () => resolve({ text: 'late' })
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    }))
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const running = service.askSideQuestion('ws', project.slug, 'Slow one?', 'btw-1')
    await expect(service.askSideQuestion('ws', project.slug, 'Another?', 'btw-2')).rejects.toThrow('being answered')
    service.stopSideQuestion('btw-1')
    expect(await running).toMatchObject({ status: 'stopped' })
    release()

    const failing = serviceWith(async () => { throw new Error('401 Unauthorized') })
    expect(await failing.askSideQuestion('ws', project.slug, 'Fail?', 'btw-3')).toMatchObject({ status: 'error', error: expect.stringContaining('401') })
    const later = Date.now() + SIDE_QUESTIONS_KEEP_MS + 1000
    const { ProjectSideQuestions } = await import('./side-questions')
    expect(new ProjectSideQuestions(async () => ({ text: '' })).history(root, project.slug, later)).toEqual([])
  })
})
