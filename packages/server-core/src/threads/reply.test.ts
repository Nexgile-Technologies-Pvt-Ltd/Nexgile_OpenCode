/**
 * Reply to a message in a project's Workstream chat: the reply is kept with the person's message,
 * the coordinator reads which message it answers, and a reply to a message that is gone is refused.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { readProjectChat } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'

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
  dir = mkdtempSync(join(tmpdir(), 'reply-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function coordinatorWith(over: { silentMs?: number } = {}): ProjectCoordinator {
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

describe('reply in the Workstream chat', () => {
  it("keeps the reply with the person's message and tells the coordinator which of its messages it answers", async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    sessions.script = async () => ({ text: 'Two options: Postgres or SQLite.' })
    coordinator.postMessage('ws', project.slug, 'Which database?')
    await coordinator.idle('ws', project.id)
    const answer = readProjectChat(root, project.slug).find(e => e.kind === 'coordinator_message')!

    sessions.script = async () => ({ text: 'SQLite it is.' })
    // The request names a role and words; the chat decides both
    const entry = coordinator.postMessage('ws', project.slug, 'Go with this one', [], { messageId: answer.id, role: 'user', text: 'SQLite', partial: true })
    await coordinator.idle('ws', project.id)

    expect((entry as { inReplyTo?: unknown }).inReplyTo).toEqual({ messageId: answer.id, role: 'assistant', text: 'SQLite', partial: true })
    const stored = readProjectChat(root, project.slug).find(e => e.id === entry.id)
    expect(stored).toMatchObject({ kind: 'user_message', text: 'Go with this one', inReplyTo: { messageId: answer.id, role: 'assistant', text: 'SQLite', partial: true } })
    const wake = sessions.wakes.at(-1)!
    expect(wake).toContain('Go with this one\n[This is a reply to a part of your earlier message in the project chat')
    expect(wake).toContain('> SQLite')
  })

  it("a reply to the whole message quotes the message as the chat has it, and one to the person's own message is theirs", async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const first = coordinator.postMessage('ws', project.slug, 'Add a login page')
    await coordinator.idle('ws', project.id)
    const entry = coordinator.postMessage('ws', project.slug, 'Also with Google sign-in', [], { messageId: first.id, role: 'assistant', text: 'something else' })
    await coordinator.idle('ws', project.id)
    expect((entry as { inReplyTo?: unknown }).inReplyTo).toEqual({ messageId: first.id, role: 'user', text: 'Add a login page' })
    expect(sessions.wakes.at(-1)).toContain('a reply to their own earlier message in the project chat')
  })

  it('refuses a reply to a message that was deleted or is not in the chat, and sends nothing', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const first = coordinator.postMessage('ws', project.slug, 'Add a login page')
    await coordinator.idle('ws', project.id)
    coordinator.deleteMessage('ws', project.slug, first.id)
    const before = readProjectChat(root, project.slug).length
    const wakes = sessions.wakes.length
    expect(() => coordinator.postMessage('ws', project.slug, 'Yes', [], { messageId: first.id, role: 'user', text: 'Add a login page' })).toThrow('no longer in this chat')
    expect(() => coordinator.postMessage('ws', project.slug, 'Yes', [], { messageId: 'nope', role: 'user', text: 'x' })).toThrow('no longer in this chat')
    expect(() => coordinator.postMessage('ws', project.slug, 'Yes', [], 'not a reference')).toThrow('no longer in this chat')
    expect(readProjectChat(root, project.slug)).toHaveLength(before)
    expect(sessions.wakes).toHaveLength(wakes)
  })

  it('a message without a reply is stored as before (IPC may send null)', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = coordinator.postMessage('ws', project.slug, 'Hello', [], null)
    await coordinator.idle('ws', project.id)
    expect('inReplyTo' in entry).toBe(false)
    expect(sessions.wakes.at(-1)).not.toContain('This is a reply')
  })

  it('an edit keeps the reply, and the coordinator reads it again', async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    coordinator.postMessage('ws', project.slug, 'Which database?')
    await coordinator.idle('ws', project.id)
    const answer = readProjectChat(root, project.slug).find(e => e.kind === 'coordinator_message')!
    const entry = coordinator.postMessage('ws', project.slug, 'This', [], { messageId: answer.id, role: 'assistant', text: answer.kind === 'coordinator_message' ? answer.text : '' })
    await coordinator.idle('ws', project.id)
    coordinator.editMessage('ws', project.slug, entry.id, 'This one, please')
    await coordinator.idle('ws', project.id)
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)).toMatchObject({ text: 'This one, please', inReplyTo: { messageId: answer.id } })
    expect(sessions.wakes.at(-1)).toContain('This one, please\n[This is a reply to your earlier message')
  })

  it("the coordinator's reply names no id of an entry or a thread", async () => {
    const coordinator = coordinatorWith()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    sessions.script = async (wake) => {
      const id = /msg_[0-9a-f]{12}/.exec(wake)![0]
      return { text: `I passed your message (${id}) on to the thread.` }
    }
    coordinator.postMessage('ws', project.slug, 'Add a login page')
    await coordinator.idle('ws', project.id)
    expect(readProjectChat(root, project.slug).find(e => e.kind === 'coordinator_message')).toMatchObject({ text: 'I passed your message on to the thread.' })
  })
})
