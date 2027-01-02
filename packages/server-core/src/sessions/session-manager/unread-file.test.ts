/** A chat whose file is there and cannot be read for a moment (too many open files, a disk that does not answer) was taken for an empty one, and the next save wrote that over it (#2305). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionFilePath, listSessions, loadSession, saveSession, type StoredSession } from '@nexgile/shared/sessions'
import { SessionManager } from '../SessionManager.ts'

describe('a chat whose file cannot be read for a moment', () => {
  let root: string
  let sm: SessionManager
  const file = () => getSessionFilePath(root, 'chat')
  /** A folder under the name of the file: it is there, and nobody can read it as a file. */
  const close = () => { renameSync(file(), `${file()}-away`); mkdirSync(file()) }
  const open = () => { rmdirSync(file()); renameSync(`${file()}-away`, file()) }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'unread-file-'))
    await saveSession({
      id: 'chat', workspaceRootPath: root, name: 'Chat', createdAt: 1, lastUsedAt: 1, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 },
      messages: [{ id: 'm1', type: 'user', content: 'What did we agree?', timestamp: 1 }, { id: 'm2', type: 'assistant', content: 'Ten chairs.', timestamp: 2 }],
    } as StoredSession)
    sm = new SessionManager()
    sm.ingestWorkspaceSessions({ id: 'ws', name: 'Workspace', rootPath: root, createdAt: 1 } as never, listSessions(root))
  })
  afterEach(() => { sm.cleanup(); rmSync(root, { recursive: true, force: true }) })

  it('keeps its messages when something else about it is saved meanwhile, and takes that change with the next save', async () => {
    const managed = sm.sessions.get('chat')!
    close()
    managed.name = 'The chairs'
    sm.persistSession(managed)
    await sm.flushSession('chat')
    open()
    expect(loadSession(root, 'chat')?.messages.map(m => m.content)).toEqual(['What did we agree?', 'Ten chairs.'])
    sm.persistSession(managed)
    await sm.flushSession('chat')
    expect(loadSession(root, 'chat')).toMatchObject({ name: 'The chairs', messages: [{ content: 'What did we agree?' }, { content: 'Ten chairs.' }] })
  })

  it('says so when it is opened, and opens at the next try', async () => {
    const managed = sm.sessions.get('chat')!
    close()
    await expect(sm.ensureMessagesLoaded(managed)).rejects.toThrow('cannot be read right now')
    expect(managed.messagesLoaded).toBe(false)
    open()
    await sm.ensureMessagesLoaded(managed)
    expect(managed.messages.map(m => m.content)).toEqual(['What did we agree?', 'Ten chairs.'])
  })
})
