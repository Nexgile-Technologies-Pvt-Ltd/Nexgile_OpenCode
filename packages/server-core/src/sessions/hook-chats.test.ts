/**
 * Chats of hooks with `newChat` (MSH-20): one for each hook and file. Seen with the starter hook "Security scan": a task
 * that wrote one test and repaired it left six chats, all called "Security scan".
 */
import { beforeEach, describe, expect, it } from 'bun:test'
import { SessionManager } from './SessionManager.ts'
import { hookChatName, type HookChatRequest } from './session-manager/hook-chats.ts'
import type { ManagedSession } from './session-manager/managed-session.ts'
import type { ExecutePromptAutomationInput } from '../handlers/session-manager-interface.ts'

const save = (filePath: string | undefined, more: Partial<HookChatRequest> = {}): HookChatRequest =>
  ({ hookId: 'security-scan', scope: 'project', name: 'Security scan', event: 'PostFileSave', prompt: 'Review it.', ...(filePath ? { filePath } : {}), ...more })

describe('chats of hooks with newChat', () => {
  let sm: SessionManager
  let started: ExecutePromptAutomationInput[]
  let sent: Array<{ sessionId: string; prompt: string }>
  let parent: ManagedSession

  /** What the person or a hook wrote, in the chat's memory */
  const write = (sessionId: string, content: string) => (sm.sessions.get(sessionId)!.messages as unknown[]).push({ id: `${Math.random()}`, role: 'user', content, timestamp: 0 })

  beforeEach(() => {
    sm = new SessionManager()
    started = []
    sent = []
    parent = { id: 'parent', workspace: { id: 'ws', rootPath: '/ws' }, workingDirectory: '/repo', messages: [] } as unknown as ManagedSession
    sm.executePromptAutomation = async (input) => {
      started.push(input)
      const id = `chat-${started.length}`
      await Promise.resolve()
      sm.sessions.set(id, { id, messages: [], messagesLoaded: true } as unknown as ManagedSession)
      write(id, input.prompt)
      return { sessionId: id }
    }
    sm.sendMessage = (async (sessionId: string, prompt: string) => {
      sent.push({ sessionId, prompt })
      write(sessionId, prompt)
    }) as never
  })

  it('names the chat after the hook and the file', async () => {
    await sm.startHookChat(parent, save('ui/modules/recentSearches.ts'))
    expect(started[0]).toMatchObject({ automationName: 'Security scan: recentSearches.ts', prompt: 'Review it.', triggerEvent: 'hook:PostFileSave', automationId: 'hook:project:security-scan', workingDirectory: '/repo', waitForCompletion: false })
    expect(hookChatName({ name: 'Prüfen', filePath: 'docs\\概要.md' })).toBe('Prüfen: 概要.md')
    expect(hookChatName({ name: 'Weekly note' })).toBe('Weekly note')
  })

  it('goes on in the same chat when the file is saved again, also when the saves come at once', async () => {
    const chats = await Promise.all([1, 2, 3].map(() => sm.startHookChat(parent, save('a.ts'))))
    chats.push(await sm.startHookChat(parent, save('a.ts')))
    expect(chats).toEqual(Array(4).fill({ sessionId: 'chat-1' }))
    expect(started).toHaveLength(1)
    expect(sent).toEqual(Array(3).fill({ sessionId: 'chat-1', prompt: 'Review it.' }))
  })

  it('keeps files, hooks, events and chats of the person apart', async () => {
    const other = { ...parent, id: 'other', hookChats: undefined } as ManagedSession
    await sm.startHookChat(parent, save('a.ts'))
    await sm.startHookChat(parent, save('b.ts'))
    await sm.startHookChat(parent, save('a.ts', { hookId: 'docs' }))
    await sm.startHookChat(parent, save('a.ts', { scope: 'global' }))
    await sm.startHookChat(parent, save('a.ts', { event: 'PostFileCreate' }))
    await sm.startHookChat(other, save('a.ts'))
    expect(started).toHaveLength(6)
    expect(sent).toEqual([])
  })

  it('starts a chat every time when there is no file', async () => {
    await sm.startHookChat(parent, save(undefined))
    await sm.startHookChat(parent, save(undefined))
    expect(started).toHaveLength(2)
  })

  it('starts a new chat when the person wrote in the first one, archived it or deleted it', async () => {
    await sm.startHookChat(parent, save('a.ts'))
    write('chat-1', 'And what about line 12?')
    expect(await sm.startHookChat(parent, save('a.ts'))).toEqual({ sessionId: 'chat-2' })
    sm.sessions.get('chat-2')!.isArchived = true
    expect(await sm.startHookChat(parent, save('a.ts'))).toEqual({ sessionId: 'chat-3' })
    sm.sessions.delete('chat-3')
    expect(await sm.startHookChat(parent, save('a.ts'))).toEqual({ sessionId: 'chat-4' })
    // Its messages are not in memory: nobody can tell who wrote there
    sm.sessions.get('chat-4')!.messagesLoaded = false
    expect(await sm.startHookChat(parent, save('a.ts'))).toEqual({ sessionId: 'chat-5' })
    expect(sent).toEqual([])
  })

  it('tries again with a new chat after one that could not be started', async () => {
    const start = sm.executePromptAutomation
    sm.executePromptAutomation = async () => { throw new Error('no connection') }
    await expect(sm.startHookChat(parent, save('a.ts'))).rejects.toThrow('no connection')
    sm.executePromptAutomation = start
    expect(await sm.startHookChat(parent, save('a.ts'))).toEqual({ sessionId: 'chat-1' })
  })
})
