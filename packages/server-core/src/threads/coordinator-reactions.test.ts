/**
 * Emoji reactions in the project chat, coordinator side: the person's toggle on their own and the
 * coordinator's messages (wakes nobody), the coordinator's model-picked reaction to the person's
 * message, and reactions shown beside messages in its next wake.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { readProjectChat } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { loadStoredConfig, saveConfig, setAgentReactionsEnabled } from '@nexgile/shared/config/storage'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'

class FakeSessions {
  readonly wakes: string[] = []
  readonly reactionPrompts: Array<{ sessionId: string; prompt: string; purpose: string }> = []
  reaction: string | null | Error = '👀'
  /** Whether a hook may refuse a prompt in the coordinator's chat (#561); undefined: its agent is not running */
  promptHooks: boolean | undefined = false
  pending: Promise<unknown>[] = []
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private count = 0

  readonly api = {
    createSession: async () => ({ id: `coord-${++this.count}` }) as never,
    getSession: async (id: string) => ({ id }) as never,
    sendMessage: async (sessionId: string, message: string) => {
      this.wakes.push(message)
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason: 'complete', finalText: 'On it.' })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    sessionHasPromptHooks: () => this.promptHooks,
    runSessionMiniCompletion: (sessionId: string, prompt: string, purpose: string) => {
      this.reactionPrompts.push({ sessionId, prompt, purpose })
      const answer = this.reaction
      const result = answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
      this.pending.push(result.catch(() => {}))
      return result
    },
  } as unknown as CoordinatorSessions

  /** Waits until `asked` reactions were asked for, then for what the coordinator did with them. */
  async settled(asked: number): Promise<void> {
    for (let waited = 0; this.reactionPrompts.length < asked && waited < 3000; waited += 20) await new Promise(resolve => setTimeout(resolve, 20))
    await Promise.all(this.pending)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let hadConfig: boolean
let changed: number

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-reactions-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  changed = 0
  hadConfig = !!loadStoredConfig()
  if (!hadConfig) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  setAgentReactionsEnabled(true)
})

afterEach(() => {
  setAgentReactionsEnabled(true)
  if (!hadConfig) rmSync(join(resolveConfigDir(), 'config.json'), { force: true })
  rmSync(dir, { recursive: true, force: true })
})

function coordinator(): ProjectCoordinator {
  return new ProjectCoordinator(
    {
      sessions: sessions.api,
      settings: () => DEFAULT_THREADS_SETTINGS,
      changed: () => { changed++ },
      isFolderTrusted: () => true,
    },
    (_ws, idOrSlug) => {
      const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!project) throw new Error(`Project not found: ${idOrSlug}`)
      return project
    },
  )
}

describe('project chat reactions', () => {
  it('the coordinator reacts to the person\'s message with the emoji its utility model picks', async () => {
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = c.postMessage('ws', project.slug, 'Please fix the checkout bug')
    await c.idle('ws', project.id)
    await sessions.settled(1)
    expect(sessions.reactionPrompts).toHaveLength(1)
    expect(sessions.reactionPrompts[0]).toMatchObject({ sessionId: 'coord-1', purpose: 'reaction' })
    expect(sessions.reactionPrompts[0]!.prompt).toContain('Please fix the checkout bug')
    const chat = readProjectChat(root, project.slug)
    expect(chat.find(e => e.id === entry.id)).toMatchObject({ reactions: [{ emoji: '👀', by: 'agent' }] })
    // Its reply still came, under the message
    expect(chat.at(-1)).toMatchObject({ kind: 'coordinator_message', text: 'On it.', replyTo: entry.id })
  })

  it('gives the reply before the message to the model, and reacts with nothing for NONE or a failure', async () => {
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    c.postMessage('ws', project.slug, 'Hello')
    await c.idle('ws', project.id)
    await sessions.settled(1)
    sessions.reaction = 'NONE'
    const second = c.postMessage('ws', project.slug, 'Thanks!')
    await c.idle('ws', project.id)
    await sessions.settled(2)
    expect(sessions.reactionPrompts[1]!.prompt).toContain('On it.')
    sessions.reaction = new Error('rate limited')
    const third = c.postMessage('ws', project.slug, 'One more thing')
    await c.idle('ws', project.id)
    await sessions.settled(3)
    const chat = readProjectChat(root, project.slug)
    expect(chat.find(e => e.id === second.id)).not.toHaveProperty('reactions')
    expect(chat.find(e => e.id === third.id)).not.toHaveProperty('reactions')
  })

  it('does not react while a hook may refuse the coordinator\'s prompt, which carries the message (#561)', async () => {
    sessions.promptHooks = true
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = c.postMessage('ws', project.slug, 'Please fix the checkout bug')
    await c.idle('ws', project.id)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(sessions.reactionPrompts).toEqual([])
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)).not.toHaveProperty('reactions')
    // Its hooks known only once its agent runs: it waits for that, then reacts when none applies
    sessions.promptHooks = undefined
    c.postMessage('ws', project.slug, 'And the cart too')
    await c.idle('ws', project.id)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(sessions.reactionPrompts).toEqual([])
    sessions.promptHooks = false
    await sessions.settled(1)
    expect(sessions.reactionPrompts.map(p => p.prompt).join('\n')).toContain('And the cart too')
  })

  it('does not react with the setting off', async () => {
    setAgentReactionsEnabled(false)
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    c.postMessage('ws', project.slug, 'Please fix the checkout bug')
    await c.idle('ws', project.id)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(sessions.reactionPrompts).toEqual([])
  })

  it('the person\'s reaction is saved and wakes nobody; the coordinator sees it in its next wake', async () => {
    sessions.reaction = 'NONE'
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    c.postMessage('ws', project.slug, 'Please fix the checkout bug')
    await c.idle('ws', project.id)
    await sessions.settled(1)
    const reply = readProjectChat(root, project.slug).find(e => e.kind === 'coordinator_message')!
    const before = changed
    expect(c.toggleReaction('ws', project.slug, reply.id, '🎉')).toMatchObject({ id: reply.id, reactions: [{ emoji: '🎉', by: 'person' }] })
    expect(changed).toBe(before + 1)
    await c.idle('ws', project.id)
    expect(sessions.wakes).toHaveLength(1)

    c.postMessage('ws', project.slug, 'Next: the cart page')
    await c.idle('ws', project.id)
    expect(sessions.wakes[1]).toContain('you: On it. [reactions: the person 🎉]')

    // Toggled again it is taken back
    expect(c.toggleReaction('ws', project.slug, reply.id, '🎉')).not.toHaveProperty('reactions')
  })

  it('keeps on disk who reacted, where several people share the workspace (#1261)', async () => {
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = c.postMessage('ws', project.slug, 'Please fix the checkout bug')
    await c.idle('ws', project.id)
    const dora = { id: 'user_dora', name: 'Dora Decker' }
    const emil = { id: 'user_emil', name: 'Emil Ek' }
    for (const person of [dora, emil, emil]) c.toggleReaction('ws', project.slug, entry.id, '🚀', person)
    const stored = readProjectChat(root, project.slug).find(e => e.id === entry.id)
    expect(stored?.kind === 'user_message' && stored.reactions?.filter(r => r.by === 'person')).toEqual([{ emoji: '🚀', by: 'person', person: dora, at: expect.any(Number) }])
  })

  it('an edited message loses the coordinator\'s old reaction and gets one for its new words', async () => {
    sessions.reaction = '😊'
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = c.postMessage('ws', project.slug, 'Thanks, that worked!')
    await c.idle('ws', project.id)
    await sessions.settled(1)
    c.toggleReaction('ws', project.slug, entry.id, '👍')
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)).toMatchObject({ reactions: [{ emoji: '😊', by: 'agent' }, { emoji: '👍', by: 'person' }] })

    sessions.reaction = 'NONE'
    c.editMessage('ws', project.slug, entry.id, 'Now the cart page crashes')
    // At once: the old reaction is off, the person's stays
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)).toMatchObject({ reactions: [{ emoji: '👍', by: 'person' }] })
    await c.idle('ws', project.id)
    await sessions.settled(2)
    expect(sessions.reactionPrompts[1]!.prompt).toContain('Now the cart page crashes')
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)).toMatchObject({ reactions: [{ emoji: '👍', by: 'person' }] })

    sessions.reaction = '🎉'
    c.editMessage('ws', project.slug, entry.id, 'We shipped it!')
    await c.idle('ws', project.id)
    await sessions.settled(3)
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)!).toMatchObject({ reactions: [{ emoji: '👍', by: 'person' }, { emoji: '🎉', by: 'agent' }] })

    // Only the files changed, or nothing did: no new reaction is asked for
    c.editMessage('ws', project.slug, entry.id, 'We shipped it!')
    await c.idle('ws', project.id)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(sessions.reactionPrompts).toHaveLength(3)
  })

  it('a reaction to the old words that lands after an edit is dropped', async () => {
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    c.postMessage('ws', project.slug, 'Hello')
    await c.idle('ws', project.id)
    await sessions.settled(1)
    // The model answers the next reaction only after the edit
    let answer!: (value: string) => void
    const slow = new Promise<string>(resolve => { answer = resolve })
    const run = (sessions.api as unknown as { runSessionMiniCompletion: (...a: unknown[]) => Promise<unknown> })
    const original = run.runSessionMiniCompletion
    let calls = 0
    run.runSessionMiniCompletion = (...args: unknown[]) => (++calls === 1 ? (sessions.reactionPrompts.push({ sessionId: 's', prompt: String(args[1]), purpose: 'reaction' }), slow) : original(...args))
    const entry = c.postMessage('ws', project.slug, 'Thanks!')
    await c.idle('ws', project.id)
    for (let waited = 0; calls < 1 && waited < 3000; waited += 20) await new Promise(resolve => setTimeout(resolve, 20))
    sessions.reaction = 'NONE'
    c.editMessage('ws', project.slug, entry.id, 'The cart page crashes')
    await c.idle('ws', project.id)
    answer('🎉')
    await sessions.settled(3)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(readProjectChat(root, project.slug).find(e => e.id === entry.id)).not.toHaveProperty('reactions')
  })

  it('refuses a reaction on a deleted message, an unknown one, or a non-emoji', async () => {
    sessions.reaction = 'NONE'
    const c = coordinator()
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const entry = c.postMessage('ws', project.slug, 'Hello')
    await c.idle('ws', project.id)
    await sessions.settled(1)
    expect(() => c.toggleReaction('ws', project.slug, entry.id, 'yay')).toThrow('exactly one emoji')
    expect(() => c.toggleReaction('ws', project.slug, 'msg_missing', '👍')).toThrow('no longer in the chat')
    // A message full of different emoji takes no new one, but its own can still be taken back
    const many = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗', '😙', '🥲', '😚', '🙂']
    for (const emoji of many) c.toggleReaction('ws', project.slug, entry.id, emoji)
    expect(() => c.toggleReaction('ws', project.slug, entry.id, '🎉')).toThrow('at most 20 different emoji')
    expect(c.toggleReaction('ws', project.slug, entry.id, '🙂').reactions).toHaveLength(19)
    c.deleteMessage('ws', project.slug, entry.id)
    expect(() => c.toggleReaction('ws', project.slug, entry.id, '👍')).toThrow('no longer in the chat')
  })
})
