/** The Claude engine keeps a record of each chat in a folder of its own. It goes with the chat, and not while another one still needs it. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'
import { SessionManager, createManagedSession } from './SessionManager.ts'

const RECORD = '11111111-1111-4222-8333-444444444444'
const OTHER = '22222222-1111-4222-8333-444444444444'

describe('the record of a deleted chat', () => {
  const before = process.env.CLAUDE_CONFIG_DIR
  let root: string
  let sm: SessionManager
  const fileOf = (id: string) => join(root, 'claude', 'projects', '-data-shop', `${id}.jsonl`)

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-records-'))
    process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
    for (const id of [RECORD, OTHER]) {
      mkdirSync(dirname(fileOf(id)), { recursive: true })
      writeFileSync(fileOf(id), '{}\n')
    }
    sm = new SessionManager()
    sm.setEventSink(() => {})
  })
  afterEach(() => {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = before
    removeFolderNow(root)
  })

  const chat = (id: string, more: { sdkSessionId?: string; branchFromSdkSessionId?: string }) => {
    const managed = createManagedSession({ id, name: id }, { id: 'ws-test', name: 'Test', rootPath: join(root, 'workspace'), createdAt: 1 } as never, { messagesLoaded: true })
    Object.assign(managed, more)
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    return managed
  }

  it('goes with it, and the ones of other chats stay', async () => {
    chat('shop', { sdkSessionId: RECORD })
    chat('docs', { sdkSessionId: OTHER })
    await sm.deleteSession('shop')
    expect(existsSync(fileOf(RECORD))).toBe(false)
    expect(existsSync(fileOf(OTHER))).toBe(true)
  })

  it('stays while a branch of the chat has not begun yet, which begins from it', async () => {
    chat('shop', { sdkSessionId: RECORD })
    chat('branch', { branchFromSdkSessionId: RECORD })
    await sm.deleteSession('shop')
    expect(existsSync(fileOf(RECORD))).toBe(true)
  })

  it('a chat that never ran has none', async () => {
    chat('shop', {})
    await sm.deleteSession('shop')
    expect(existsSync(fileOf(RECORD)) && existsSync(fileOf(OTHER))).toBe(true)
  })
})
