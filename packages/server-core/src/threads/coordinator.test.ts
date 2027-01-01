/**
 * THR-03 (#144): the project coordinator. A message in the project chat wakes a hidden
 * Coordinator-mode session; its reply is posted in the chat, or it starts threads whose cards sit
 * under the message. A new project's first open takes a first look only when
 * `exploreOnFirstOpen` is on.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import { COORDINATOR_NO_REPLY, orderProjectChat, readProjectChat, readThreadsIndex, updateThreads, updateThreadsIndex } from '@nexgile/shared/threads'
import { normalFolder } from '@nexgile/shared/threads/folders'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { setNewWorkGuard } from '@nexgile/shared/utils/new-work-guard'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ProjectCoordinator, START_THREAD_REPLY_NOTE, type CoordinatorSessions } from './coordinator'

/** What the fake coordinator model does with one wake. */
type Script = (wake: string, sessionId: string) => Promise<{ text?: string; reason?: SessionCompletionEvent['reason']; refused?: boolean; errorText?: string }>

class FakeSessions {
  readonly created: CreateSessionOptions[] = []
  readonly wakes: string[] = []
  /** Folders given to a chat after it started. */
  readonly folders: Array<[string, string]> = []
  readonly answers: Array<{ sessionId: string; requestId: string; allowed: boolean }> = []
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly ids = new Map<string, { workingDirectory?: string }>()
  private readonly pending = new Map<string, Array<{ requestId: string; toolName?: string; description?: string }>>()
  private readonly activity = new Map<string, () => void>()
  private readonly waiting = new Map<string, () => void>()
  script: Script = async () => ({ text: 'Hello.' })
  /** What Stop on the chat does to the running turn. */
  onCancel?: () => void

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      this.created.push(options!)
      const id = `coord-${this.created.length}`
      this.ids.set(id, { workingDirectory: options?.workingDirectory })
      return { id } as never
    },
    getSession: async (id: string) => (this.ids.has(id) ? ({ id, ...this.ids.get(id) } as never) : null),
    sendMessage: async (sessionId: string, message: string) => {
      this.wakes.push(message)
      const { text, reason = 'complete', refused, errorText } = await this.script(message, sessionId)
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText: text, ...(refused ? { refused } : {}), ...(errorText ? { errorText } : {}) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: () => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    pendingPermissionAsks: (sessionId: string) => [...(this.pending.get(sessionId) ?? [])],
    respondToPermission: (sessionId: string, requestId: string, allowed: boolean) => {
      this.pending.set(sessionId, (this.pending.get(sessionId) ?? []).filter(p => p.requestId !== requestId))
      this.answers.push({ sessionId, requestId, allowed })
      this.waiting.get(requestId)?.()
      return true
    },
    cancelProcessing: async () => { this.onCancel?.() },
    updateWorkingDirectory: (sessionId: string, path: string) => {
      this.folders.push([sessionId, path])
      this.ids.set(sessionId, { workingDirectory: path })
    },
  } as unknown as CoordinatorSessions

  /** The coordinator's agent asks the person (a permission prompt), announcing activity as the app does. */
  ask(sessionId: string, request: { requestId: string; toolName?: string; description?: string }) {
    this.pending.set(sessionId, [...(this.pending.get(sessionId) ?? []), request])
    this.activity.get(sessionId)?.()
  }

  /** Resolves once the prompt is answered. */
  answered(requestId: string): Promise<void> {
    return new Promise(resolve => { this.waiting.set(requestId, resolve) })
  }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let settings: ThreadsSettings
let coordinator: ProjectCoordinator
let changes: number
const started: string[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coordinator-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, exploreOnFirstOpen: true }
  changes = 0
  started.length = 0
  coordinator = new ProjectCoordinator(
    {
      sessions: sessions.api,
      settings: () => settings,
      changed: () => { changes++ },
      isFolderTrusted: () => true,
      onThreadStarted: (_ws, _project, thread) => { started.push(thread.title) },
    },
    (_ws, idOrSlug) => {
      const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!project) throw new Error(`Project not found: ${idOrSlug}`)
      return project
    },
  )
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function newProject(over: { workingDirectory?: string; firstOpen?: boolean } = {}) {
  const project = createProject(root, { name: 'Shop', workingDirectory: 'workingDirectory' in over ? over.workingDirectory : folder })
  if (over.firstOpen !== false) updateThreadsIndex(root, project.slug, index => { index.firstOpenPending = true })
  return updateProject(root, project.slug, { threadSettings: { startPolicy: 'start' } })
}

describe('ProjectCoordinator', () => {
  it('/goal <condition> starts a goal thread at once, its card under the message, without waking the coordinator (MSH-09)', async () => {
    const project = newProject()
    const entry = coordinator.postMessage('ws', project.slug, '/goal all tests pass')
    await coordinator.idle('ws', project.id)
    const chat = readProjectChat(root, project.slug)
    expect(chat.map(e => e.kind)).toEqual(['user_message', 'thread_card'])
    expect(chat[1]).toMatchObject({ title: 'Goal: all tests pass', replyTo: entry.id })
    const [goalThread] = readThreadsIndex(root, project.slug).threads
    expect(goalThread).toMatchObject({ title: 'Goal: all tests pass', task: '/goal all tests pass', fromEntryId: entry.id })
    expect(goalThread!.mode).toBeUndefined()
    expect(started).toEqual(['Goal: all tests pass'])
    expect(sessions.wakes).toEqual([])

    // A project with no folder runs it in Chat mode (the only mode that runs without one)
    const noFolder = newProject({ workingDirectory: undefined })
    coordinator.postMessage('ws', noFolder.slug, '/goal the hostname is shown')
    expect(readThreadsIndex(root, noFolder.slug).threads[0]).toMatchObject({ mode: 'chat', task: '/goal the hostname is shown' })

    // /goal alone and /goal clear run in the app (never posted); an over-long condition is refused
    expect(() => coordinator.postMessage('ws', project.slug, '/goal')).toThrow('runs in the app')
    expect(() => coordinator.postMessage('ws', project.slug, '/goal stop')).toThrow('runs in the app')
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(1)
    expect(() => coordinator.postMessage('ws', project.slug, `/goal ${'x'.repeat(4_001)}`)).toThrow('The limit is 4,000')
  })

  it("never gets the project chat's own commands, but does get /batch", async () => {
    const project = newProject()
    sessions.script = async () => ({ text: 'Posted a plan.' })
    // (`/goal <condition>` is sent: it starts a goal thread, see the /goal test)
    for (const text of ['/goal', '/goal clear', '/memory', '/USAGE', '/context']) {
      expect(() => coordinator.postMessage('ws', project.slug, text)).toThrow('runs in the app')
    }
    expect(readProjectChat(root, project.slug)).toEqual([])
    coordinator.postMessage('ws', project.slug, '/batch Split the API into three services')
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes[0]).toContain('/batch Split the API into three services')
    // It reads what /batch asks, as it reads a command file
    expect(sessions.wakes[0]).toContain('The person ran the /batch command')
    expect(sessions.wakes[0]).toContain('plan_threads (operation "post")')
    expect(readProjectChat(root, project.slug)[0]).toMatchObject({ kind: 'user_message', command: { name: 'batch' } })
  })

  it('gives a message longer than a wake to the coordinator as a file, gone again with the message', async () => {
    const project = newProject()
    sessions.script = async () => ({ text: 'Read.' })
    const long = Array.from({ length: 900 }, (_, i) => `row ${i + 1}: pipeline waits`).join('\n')
    const entry = coordinator.postMessage('ws', project.slug, long)
    await coordinator.idle('ws', project.id)
    const file = sessions.wakes[0]!.match(/the whole message is in the file (.+?): read it there/)?.[1]
    expect(readFileSync(file!, 'utf-8')).toBe(long)
    // The next turn finds it in the recent chat, still with its file
    coordinator.postMessage('ws', project.slug, 'What was in row 900?')
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes[1]).toContain(file!)

    coordinator.editMessage('ws', project.slug, entry.id, 'Never mind the list')
    expect(existsSync(file!)).toBe(false)
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes[2]).not.toContain(file!)

    const again = coordinator.postMessage('ws', project.slug, long)
    await coordinator.idle('ws', project.id)
    const other = sessions.wakes[3]!.match(/the whole message is in the file (.+?): read it there/)?.[1]
    expect(existsSync(other!)).toBe(true)
    coordinator.deleteMessage('ws', project.slug, again.id)
    expect(existsSync(other!)).toBe(false)
  })

  it('answers a question in the chat without starting a thread', async () => {
    const project = newProject()
    sessions.script = async () => ({ text: 'It is a shop: bun, React and a REST API.' })
    const entry = coordinator.postMessage('ws', project.slug, 'What does this project do?')
    expect(coordinator.isWorking(project.id)).toBe(true)
    await coordinator.idle('ws', project.id)
    expect(coordinator.isWorking(project.id)).toBe(false)

    const chat = readProjectChat(root, project.slug)
    expect(chat.map(e => e.kind)).toEqual(['user_message', 'coordinator_message'])
    expect(chat[1]).toMatchObject({ text: 'It is a shop: bun, React and a REST API.', replyTo: entry.id })
    expect(readThreadsIndex(root, project.slug).threads).toEqual([])
    expect(started).toEqual([])
    expect(changes).toBeGreaterThan(0)

    // One hidden Coordinator-mode session, recorded in threads.json, gets the wake.
    expect(sessions.created).toHaveLength(1)
    expect(sessions.created[0]).toMatchObject({ hidden: true, modeSlug: COORDINATOR_MODE_SLUG, modeLocked: true, projectId: project.id, workingDirectory: folder })
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBe('coord-1')
    expect(sessions.wakes[0]).toContain('What does this project do?')
    expect(sessions.wakes[0]).toContain('Name: Shop')
  })

  it('starts one thread for a piece of work, with its card under the message', async () => {
    const project = newProject()
    sessions.script = async (_wake, sessionId) => {
      const tools = coordinator.toolCallbacksFor(sessionId)!
      const result = await tools.startThread({ title: 'Add a health endpoint', task: 'Add GET /health that returns 200 with {"ok":true}.' })
      expect(result.state).toBe('queued')
      expect(await tools.listThreads()).toHaveLength(1)
      return { text: COORDINATOR_NO_REPLY }
    }
    const message = coordinator.postMessage('ws', project.slug, 'Add a health endpoint')
    await coordinator.idle('ws', project.id)

    const threads = readThreadsIndex(root, project.slug).threads
    expect(threads).toHaveLength(1)
    expect(threads[0]).toMatchObject({ title: 'Add a health endpoint', fromEntryId: message.id, folder })
    expect(started).toEqual(['Add a health endpoint'])
    const chat = readProjectChat(root, project.slug)
    // NO_REPLY posts nothing: the card is the answer.
    expect(chat.map(e => e.kind)).toEqual(['user_message', 'thread_card'])
    expect(chat[1]).toMatchObject({ threadId: threads[0]!.id, replyTo: message.id })
    expect(orderProjectChat(chat).map(e => e.id)).toEqual([message.id, chat[1]!.id])
  })

  it('a thread comes from whoever asked for it, whatever the thread came from that asked, and whoever pressed Start (CTL-6)', async () => {
    const project = newProject()
    const erin = { id: 'erin', name: 'Erin' }
    const from = (title: string) => readThreadsIndex(root, project.slug).threads.find(th => th.title === title)?.from
    sessions.script = async (_wake, sessionId) => {
      const tools = coordinator.toolCallbacksFor(sessionId)!
      await tools.startThread({ title: 'Asked', task: 'Do it.' })
      await tools.proposeThreads!({ operation: 'post', threads: [{ key: '1', title: 'Offered', task: 'Do that.' }, { key: '2', title: 'Offered too', task: 'Do that too.' }] })
      return { text: COORDINATOR_NO_REPLY }
    }
    coordinator.postMessage('ws', project.slug, 'Do it', [], undefined, erin)
    await coordinator.idle('ws', project.id)
    expect(from('Asked')).toEqual(['person:erin'])
    const card = readProjectChat(root, project.slug).find(e => e.kind === 'suggested_threads')!
    coordinator.cardAction('ws', project.slug, card.id, { action: 'start', key: '1' }, ['person:mia'])
    expect(from('Offered')).toEqual(['person:mia', 'person:erin'])
    coordinator.cardAction('ws', project.slug, card.id, { action: 'start_all' })
    expect(from('Offered too')).toEqual(['person:erin'])

    // A thread that a door began asks the coordinator for another one
    updateThreads(root, project.slug, (threads) => { Object.assign(threads.find(th => th.title === 'Asked')!, { from: ['person:erin', 'door:chat'] }) })
    const asking = readThreadsIndex(root, project.slug).threads.find(th => th.title === 'Asked')!
    sessions.script = async (_wake, sessionId) => {
      await coordinator.toolCallbacksFor(sessionId)!.startThread({ title: 'For the thread', task: 'Help it.' })
      return { text: COORDINATOR_NO_REPLY }
    }
    coordinator.threadReported('ws', project.id, { ...asking, lastReport: undefined } as never, { outcome: 'finished', summary: 'Done.', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } as never)
    await coordinator.idle('ws', project.id)
    expect(from('For the thread')).toEqual(['person:erin', 'door:chat'])
  })

  it('says what a thread its folder holds back waits for, never that it starts by itself (#337)', async () => {
    const results: Array<{ state: string; message: string }> = []
    const run = async (coord: ProjectCoordinator, project: { slug: string; id: string }, mode?: string) => {
      sessions.script = async (_wake, sessionId) => {
        results.push(await coord.toolCallbacksFor(sessionId)!.startThread({ title: 'Make the booking app', task: `Make a class booking app artifact (${results.length}).`, ...(mode ? { mode } : {}) }))
        return { text: COORDINATOR_NO_REPLY }
      }
      coord.postMessage('ws', project.slug, `Make an app ${results.length}`)
      await coord.idle('ws', project.id)
    }
    // No folder: a Code thread waits for one; a Chat thread runs without
    const noFolder = newProject({ workingDirectory: undefined })
    await run(coordinator, noFolder)
    await run(coordinator, noFolder, 'chat')
    // A folder not trusted yet
    const untrusted = new ProjectCoordinator(
      { sessions: sessions.api, settings: () => settings, changed: () => {}, isFolderTrusted: () => false },
      (_ws, slug) => loadProject(root, slug) ?? loadProjectById(root, slug)!,
    )
    // Start policy "start", as newProject sets it: the default (Propose first) refuses start_thread
    const startNow = (name: string) =>
      updateProject(root, createProject(root, { name, workingDirectory: folder }).slug, { threadSettings: { startPolicy: 'start' } })
    const withFolder = startNow('Gym')
    await run(untrusted, withFolder)
    // A trusted folder: only a place holds it
    const trusted = startNow('Club')
    await run(coordinator, trusted)

    expect(results.map(r => r.state)).toEqual(['queued', 'queued', 'queued', 'queued'])
    expect(results[0]!.message).toContain('is Queued and cannot start: this project has no folder')
    expect(results[0]!.message).toContain('Do not tell the person it starts by itself')
    expect(results[0]!.message).toContain('create_artifact')
    expect(results[0]!.message).not.toContain('starts by itself when it gets a place')
    expect(results[1]!.message).toBe(`Thread "Make the booking app" is Queued: it starts by itself when it gets a place. ${START_THREAD_REPLY_NOTE}`)
    expect(results[2]!.message).toContain('the project\'s folder is not trusted yet')
    expect(results[3]!.message).toBe(`Thread "Make the booking app" is Queued: it starts by itself when it gets a place. ${START_THREAD_REPLY_NOTE}`)
  })

  it('refuses the same start_thread again within 15 minutes (a turn cut off by the app closing came back)', async () => {
    const project = newProject()
    let refusal = ''
    sessions.script = async (_wake, sessionId) => {
      const tools = coordinator.toolCallbacksFor(sessionId)!
      await tools.startThread({ title: 'Add a health endpoint', task: 'Add GET /health.' })
      await tools.startThread({ title: '  add a HEALTH endpoint ', task: 'Add  GET /health.' }).catch((e: Error) => { refusal = e.message })
      // Another task is another thread.
      await tools.startThread({ title: 'Add a health endpoint', task: 'Add GET /healthz.' })
      return { text: COORDINATOR_NO_REPLY }
    }
    coordinator.postMessage('ws', project.slug, 'Add a health endpoint')
    await coordinator.idle('ws', project.id)
    expect(refusal).toContain('You already started "Add a health endpoint"')
    expect(refusal).toContain('Do not start it again')
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(2)
  })

  it('refuses the tools to a session that is no coordinator, and a thread with no task', async () => {
    expect(coordinator.toolCallbacksFor('some-session')).toBeNull()
    const project = newProject()
    let refusal = ''
    sessions.script = async (_wake, sessionId) => {
      await coordinator.toolCallbacksFor(sessionId)!.startThread({ title: 'x', task: '  ' }).catch((e: Error) => { refusal = e.message })
      return { text: 'I need more detail.' }
    }
    coordinator.postMessage('ws', project.slug, 'Do the thing')
    await coordinator.idle('ws', project.id)
    expect(refusal).toBe('A thread needs a task')
    expect(readThreadsIndex(root, project.slug).threads).toEqual([])
  })

  it('wakes once for messages that arrive while it answers, and keeps its session', async () => {
    const project = newProject()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let turns = 0
    sessions.script = async () => {
      turns++
      if (turns === 1) await gate
      return { text: `Answer ${turns}` }
    }
    coordinator.postMessage('ws', project.slug, 'First')
    await Bun.sleep(5)
    coordinator.postMessage('ws', project.slug, 'Second')
    coordinator.postMessage('ws', project.slug, 'Third')
    release()
    await coordinator.idle('ws', project.id)
    expect(turns).toBe(2)
    expect(sessions.wakes[1]).toContain('Second')
    expect(sessions.wakes[1]).toContain('Third')
    expect(sessions.created).toHaveLength(1)
    const answers = readProjectChat(root, project.slug).filter(e => e.kind === 'coordinator_message')
    expect(answers.map(e => e.text)).toEqual(['Answer 1', 'Answer 2'])
  })

  it('says in the chat when a turn fails', async () => {
    const project = newProject()
    sessions.script = async () => ({ reason: 'error' })
    coordinator.postMessage('ws', project.slug, 'Hello')
    await coordinator.idle('ws', project.id)
    const last = readProjectChat(root, project.slug).at(-1)
    expect(last).toMatchObject({ kind: 'event', event: 'coordinator_failed', detail: 'the turn failed' })
  })

  it('says why a turn failed, in the words of the provider', async () => {
    const project = newProject()
    sessions.script = async () => ({ reason: 'error', errorText: 'Billing Error: Insufficient Balance' })
    coordinator.postMessage('ws', project.slug, 'Hello')
    await coordinator.idle('ws', project.id)
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ event: 'coordinator_failed', detail: 'Billing Error: Insufficient Balance' })
  })

  it('on a full disk a turn ends, and the chat says what to do about it, as soon as it can', async () => {
    const project = newProject()
    setNewWorkGuard(kind => (kind === 'thread' ? new Error('This cloud workspace is out of disk space.') : null))
    try {
      sessions.script = async () => ({ reason: 'error', errorText: 'ENOSPC: no space left on device, write' })
      const append = coordinator.room.append
      let isFull = true
      Object.assign(coordinator.room, { againMs: 5, append: ((...args) => {
        if (isFull) throw new Error('ENOSPC: no space left on device, write')
        return append(...args)
      }) as typeof append })
      coordinator.postMessage('ws', project.slug, 'Hello')
      await coordinator.idle('ws', project.id)
      expect(coordinator.isWorking(project.id)).toBe(false)
      const chat = () => readProjectChat(root, project.slug)
      expect(chat().at(-1)).toMatchObject({ kind: 'user_message', text: 'Hello' })
      const said = changes
      isFull = false
      for (let i = 0; i < 200 && chat().length < 2; i++) await Bun.sleep(5)
      expect(chat()).toHaveLength(2)
      expect(chat().at(-1)).toMatchObject({ event: 'coordinator_failed', detail: 'This cloud workspace is out of disk space.', replyTo: chat()[0]!.id })
      expect(changes).toBeGreaterThan(said)
      await Bun.sleep(30)
      expect(chat()).toHaveLength(2)
    } finally {
      setNewWorkGuard(null)
    }
  })

  it('says why a turn was refused before it began: a project at its cost limit', async () => {
    const project = newProject()
    sessions.script = async () => ({ reason: 'error', text: 'The workstream has reached its $1.00 cost limit.', refused: true })
    coordinator.postMessage('ws', project.slug, 'Hello')
    await coordinator.idle('ws', project.id)
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'event', event: 'coordinator_failed', detail: 'The workstream has reached its $1.00 cost limit.' })
  })

  it('reads the folder only once it is trusted', async () => {
    const untrusted = new ProjectCoordinator(
      { sessions: sessions.api, settings: () => settings, changed: () => {}, isFolderTrusted: () => false },
      (_ws, slug) => loadProject(root, slug) ?? loadProjectById(root, slug)!,
    )
    const project = newProject()
    untrusted.postMessage('ws', project.slug, 'Hi')
    await untrusted.idle('ws', project.id)
    expect(sessions.created[0]?.workingDirectory).toBe('none')
    expect(sessions.wakes[0]).toContain('not trusted yet')
  })

  it('reads the folder from its next turn once the person trusts it, in the same chat', async () => {
    let trusted = false
    const later = new ProjectCoordinator(
      { sessions: sessions.api, settings: () => settings, changed: () => {}, isFolderTrusted: () => trusted },
      (_ws, slug) => loadProject(root, slug) ?? loadProjectById(root, slug)!,
    )
    const project = newProject()
    later.postMessage('ws', project.slug, 'Hi')
    await later.idle('ws', project.id)
    expect(sessions.created[0]?.workingDirectory).toBe('none')
    trusted = true
    later.postMessage('ws', project.slug, 'I trusted it')
    await later.idle('ws', project.id)
    later.postMessage('ws', project.slug, 'And again')
    await later.idle('ws', project.id)
    expect(sessions.created).toHaveLength(1)
    expect(sessions.folders).toEqual([['coord-1', folder]])
  })

  it('refuses a permission prompt in its hidden chat, and the turn goes on', async () => {
    const project = newProject()
    sessions.script = async (_wake, sessionId) => {
      sessions.ask(sessionId, { requestId: 'req_1', toolName: 'Ls', description: 'Reads outside the connected folders' })
      await sessions.answered('req_1')
      return { text: 'I could not read that folder.' }
    }
    coordinator.postMessage('ws', project.slug, 'Look around')
    await coordinator.idle('ws', project.id)
    expect(sessions.answers).toEqual([{ sessionId: 'coord-1', requestId: 'req_1', allowed: false }])
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'coordinator_message', text: 'I could not read that folder.' })
  })

  it('Stop ends its reply: the chat says the person stopped it, and nothing is asked again', async () => {
    const project = newProject()
    let cancel: (() => void) | undefined
    sessions.script = () => new Promise(resolve => { cancel = () => resolve({ reason: 'interrupted' }) })
    sessions.onCancel = () => cancel?.()
    coordinator.postMessage('ws', project.slug, 'Build the app')
    await Bun.sleep(5)
    await coordinator.stop('ws', project.slug)
    await coordinator.idle('ws', project.id)
    const chat = readProjectChat(root, project.slug)
    expect(chat.at(-1)).toMatchObject({ kind: 'event', event: 'coordinator_stopped', replyTo: chat[0]!.id })
    expect(chat.some(e => e.kind === 'event' && e.event === 'coordinator_failed')).toBe(false)
    expect(sessions.wakes).toHaveLength(1)
    // Its chat stays (unlike Restart): the next message goes to the same one.
    sessions.script = async () => ({ text: 'Carrying on.' })
    coordinator.postMessage('ws', project.slug, 'Go on')
    await coordinator.idle('ws', project.id)
    expect(sessions.created).toHaveLength(1)
    expect(sessions.wakes[1]).toContain('the person stopped your reply')
  })

  it('a reply that ran into the time limit of one turn says so, with Retry', async () => {
    const project = newProject()
    sessions.script = async () => ({ reason: 'interrupted', errorText: 'This task was stopped at the 240-minute limit.' })
    coordinator.postMessage('ws', project.slug, 'Build the app')
    await coordinator.idle('ws', project.id)
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'event', event: 'coordinator_failed', detail: 'This task was stopped at the 240-minute limit.' })
  })

  describe('first open', () => {
    it('waits for Trust folder before its first look', async () => {
      let trusted = false
      const waiting = new ProjectCoordinator(
        { sessions: sessions.api, settings: () => settings, changed: () => {}, isFolderTrusted: () => trusted },
        (_ws, slug) => loadProject(root, slug) ?? loadProjectById(root, slug)!,
      )
      const project = newProject()
      expect(waiting.firstOpen('ws', project.slug)).toEqual({ firstLook: false })
      expect(readThreadsIndex(root, project.slug).firstOpenPending).toBe(true)
      expect(readProjectChat(root, project.slug)).toEqual([])
      expect(sessions.wakes).toEqual([])
      trusted = true
      expect(waiting.firstOpen('ws', project.slug)).toEqual({ firstLook: true })
      await waiting.idle('ws', project.id)
      expect(sessions.wakes[0]).toContain(`A folder you can read: ${folder}`)
      expect(readThreadsIndex(root, project.slug).firstOpenPending).toBeUndefined()
    })

    it('takes a first look when exploreOnFirstOpen is on, once', async () => {
      const project = newProject()
      sessions.script = async () => ({ text: 'Starting a read-only look at the folder.' })
      expect(coordinator.firstOpen('ws', project.slug)).toEqual({ firstLook: true })
      await coordinator.idle('ws', project.id)
      const chat = readProjectChat(root, project.slug)
      expect(chat[0]).toMatchObject({ kind: 'event', event: 'first_look', folder })
      expect(sessions.wakes[0]).toContain('source="system" kind="first_open"')
      expect(sessions.wakes[0]).toContain(`A folder you can read: ${folder}`)
      // Opened again: nothing new.
      expect(coordinator.firstOpen('ws', project.slug)).toEqual({ firstLook: false })
      expect(readProjectChat(root, project.slug).filter(e => e.kind === 'event')).toHaveLength(1)
      const index = readThreadsIndex(root, project.slug)
      expect(index.firstOpenPending).toBeUndefined()
      expect(index.firstOpenedAt).toEqual(expect.any(String))
    })

    it('takes none when exploreOnFirstOpen is off', () => {
      settings = { ...settings, exploreOnFirstOpen: false }
      const project = newProject()
      expect(coordinator.firstOpen('ws', project.slug)).toEqual({ firstLook: false })
      expect(readProjectChat(root, project.slug)).toEqual([])
      expect(sessions.wakes).toEqual([])
      // It is decided once: turning the setting on later takes no look at this project.
      settings = { ...settings, exploreOnFirstOpen: true }
      expect(coordinator.firstOpen('ws', project.slug)).toEqual({ firstLook: false })
    })

    it('takes none for a project made before Threads, with no folder, or after the person wrote', async () => {
      const old = newProject({ firstOpen: false })
      expect(coordinator.firstOpen('ws', old.slug)).toEqual({ firstLook: false })
      const noFolder = createProject(root, { name: 'Notes' })
      updateThreadsIndex(root, noFolder.slug, index => { index.firstOpenPending = true })
      expect(coordinator.firstOpen('ws', noFolder.slug)).toEqual({ firstLook: false })
      const gone = createProject(root, { name: 'Gone', workingDirectory: join(dir, 'missing') })
      updateThreadsIndex(root, gone.slug, index => { index.firstOpenPending = true })
      expect(coordinator.firstOpen('ws', gone.slug)).toEqual({ firstLook: false })
      const wrote = newProject()
      coordinator.postMessage('ws', wrote.slug, 'Hi')
      await coordinator.idle('ws', wrote.id)
      expect(coordinator.firstOpen('ws', wrote.slug)).toEqual({ firstLook: false })
      expect(readProjectChat(root, wrote.slug).some(e => e.kind === 'event')).toBe(false)
    })
  })

  // THR-13
  it('gives a thread the repositories it names: the first is its folder, the rest each get a worktree', async () => {
    for (const name of ['api', 'web']) mkdirSync(join(folder, name, '.git'), { recursive: true })
    mkdirSync(join(folder, 'notes'), { recursive: true })
    const project = newProject()
    const refusals: string[] = []
    sessions.script = async (_wake, sessionId) => {
      const tools = coordinator.toolCallbacksFor(sessionId)!
      await tools.startThread({ title: 'Items', task: 'API and page', repositories: ['notes'] }).catch((e: Error) => { refusals.push(e.message) })
      await tools.startThread({ title: 'Items', task: 'API and page', repositories: [join(dir, 'elsewhere')] }).catch((e: Error) => { refusals.push(e.message) })
      await tools.startThread({ title: 'Items', task: 'API and page', repositories: ['api', join(folder, 'web')] })
      return { text: COORDINATOR_NO_REPLY }
    }
    coordinator.postMessage('ws', project.slug, 'Add items to the API and the web app')
    await coordinator.idle('ws', project.id)
    expect(refusals[0]).toContain('not a git repository')
    expect(refusals[1]).toContain('not in the project\'s folder')
    const threads = readThreadsIndex(root, project.slug).threads
    expect(threads).toHaveLength(1)
    // The app keeps these folders with `/` (normalFolder); on macOS and Linux that changes nothing
    expect(threads[0]).toMatchObject({ folder: normalFolder(join(folder, 'api')), repoFolders: [normalFolder(join(folder, 'web'))] })
  })

  // THR-04
  it('is woken when a thread reports, and refuses a mode a thread cannot run in', async () => {
    const project = newProject()
    let refusal = ''
    sessions.script = async (_wake, sessionId) => {
      await coordinator.toolCallbacksFor(sessionId)!.startThread({ title: 'x', task: 'y', mode: 'nonsense' }).catch((e: Error) => { refusal = e.message })
      return { text: COORDINATOR_NO_REPLY }
    }
    coordinator.postMessage('ws', project.slug, 'Do it in nonsense mode')
    await coordinator.idle('ws', project.id)
    expect(refusal).toContain('no mode "nonsense"')

    sessions.script = async () => ({ text: '“Health” needs the STRIPE_KEY secret from you.' })
    coordinator.threadReported('ws', project.id, { id: 'thr_1', title: 'Health' }, {
      outcome: 'blocked', summary: 'Needs a key.', asked: '', did: '', assumed: [], couldNotReach: [], waitsOn: 'STRIPE_KEY', doneWhen: [],
    })
    await coordinator.idle('ws', project.id)
    expect(sessions.wakes.at(-1)).toContain('source="thread" kind="thread_report" thread="thr_1"')
    // Its post answers the thread, not the person: it is shown after that thread's report (orderProjectChat)
    const post = readProjectChat(root, project.slug).at(-1)
    expect(post).toMatchObject({ kind: 'coordinator_message', text: '“Health” needs the STRIPE_KEY secret from you.', aboutThread: 'thr_1' })
    expect(post).not.toHaveProperty('replyTo')
  })
})
