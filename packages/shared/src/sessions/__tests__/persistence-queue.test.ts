import { describe, it, expect } from 'bun:test'
import type { SessionHeader } from '../types'
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getHeaderMetadataSignature, mergeHeaderWithExternalMetadata, SessionPersistenceQueue } from '../persistence-queue'
import { getSessionPath, loadSession } from '../storage'
import type { StoredSession } from '../types'

function makeHeader(overrides: Partial<SessionHeader> = {}): SessionHeader {
  return {
    id: 's1',
    workspaceRootPath: '~/.nexgile-opencode/workspaces/ws',
    createdAt: 1,
    lastUsedAt: 2,
    messageCount: 0,
    tokenUsage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      contextTokens: 0,
    },
    ...overrides,
  }
}

describe('session persistence header conflict helpers', () => {
  it('metadata signature ignores non-metadata fields', () => {
    const a = makeHeader({ name: 'A', lastUsedAt: 100 })
    const b = makeHeader({ name: 'A', lastUsedAt: 999, messageCount: 42 })

    expect(getHeaderMetadataSignature(a)).toBe(getHeaderMetadataSignature(b))
  })

  it('metadata signature changes when metadata changes', () => {
    const a = makeHeader({ name: 'A', labels: ['x'] })
    const b = makeHeader({ name: 'B', labels: ['x'] })

    expect(getHeaderMetadataSignature(a)).not.toBe(getHeaderMetadataSignature(b))
  })

  it('merge preserves external metadata while keeping local computed fields', () => {
    const local = makeHeader({
      name: 'Local Name',
      labels: ['local'],
      isFlagged: false,
      sessionStatus: 'todo',
      permissionMode: 'allow-all',
      hasUnread: true,
      lastReadMessageId: 'm-local',
      messageCount: 99,
      lastUsedAt: 500,
    })

    const disk = makeHeader({
      name: 'Disk Name',
      labels: ['disk'],
      isFlagged: true,
      sessionStatus: 'needs-review',
      permissionMode: 'safe',
      hasUnread: false,
      lastReadMessageId: 'm-disk',
      messageCount: 1,
      lastUsedAt: 50,
    })

    const merged = mergeHeaderWithExternalMetadata(local, disk)

    expect(merged.name).toBe('Disk Name')
    expect(merged.labels).toEqual(['disk'])
    expect(merged.isFlagged).toBe(true)
    expect(merged.sessionStatus).toBe('needs-review')
    expect(merged.permissionMode).toBe('safe')
    expect(merged.hasUnread).toBe(false)
    expect(merged.lastReadMessageId).toBe('m-disk')

    // Local computed/runtime persistence fields remain local
    expect(merged.messageCount).toBe(99)
    expect(merged.lastUsedAt).toBe(500)
  })

  it('startup scenario: external metadata differs from local signature', () => {
    const local = makeHeader({ name: 'Local Name', labels: ['local'] })
    const disk = makeHeader({ name: 'External Name', labels: ['external'] })

    const localSig = getHeaderMetadataSignature(local)
    const diskSig = getHeaderMetadataSignature(disk)

    // This is the condition used by persistence queue at startup:
    // no previousSig yet, disk differs from local → preserve external metadata.
    const hasExternalMetadataChange = diskSig !== localSig
      && (undefined === undefined || diskSig !== undefined)

    expect(hasExternalMetadataChange).toBe(true)

    const merged = mergeHeaderWithExternalMetadata(local, disk)
    expect(merged.name).toBe('External Name')
    expect(merged.labels).toEqual(['external'])
  })
})

// /dev/full answers each write as a disk without room does, which only Linux has
describe.skipIf(process.platform !== 'linux')('a full disk', () => {
  /** Until the write is under way. One before it may still be at its end, which comes only when the loop of events goes round. */
  const begun = async (queue: SessionPersistenceQueue) => { while (queue.hasPending('270101-full-disk')) await new Promise(next => setImmediate(next)) }
  const world = () => {
    const root = mkdtempSync(join(tmpdir(), 'queue-full-'))
    const session = (name: string, text: string): StoredSession => ({
      ...makeHeader({ id: '270101-full-disk', workspaceRootPath: root, name }),
      messages: [{ id: 'm1', type: 'user', content: text, timestamp: 1 }],
    }) as unknown as StoredSession
    const folder = getSessionPath(root, '270101-full-disk')
    const noRoom = () => symlinkSync('/dev/full', join(folder, 'session.jsonl.tmp'))
    const saved = () => loadSession(root, '270101-full-disk')
    return { root, session, folder, noRoom, saved }
  }

  it('the chat waits and is written when there is room, with its new name, and no newer one is replaced by it', async () => {
    const { root, session, folder, noRoom, saved } = world()
    const queue = new SessionPersistenceQueue(1, 40)
    queue.enqueue(session('First', 'before'))
    await queue.flush('270101-full-disk')
    expect(saved()?.name).toBe('First')
    noRoom()
    queue.enqueue(session('Second', 'while it was full'))
    await queue.flush('270101-full-disk')
    expect([saved()?.name, queue.hasPending('270101-full-disk'), existsSync(join(folder, 'session.jsonl.tmp'))]).toEqual(['First', true, false])
    await expectSoon(() => saved()?.messages[0]?.content, 'while it was full')
    expect(saved()?.name).toBe('Second')

    noRoom()
    queue.enqueue(session('Second', 'old'))
    const failing = queue.flush('270101-full-disk')
    await begun(queue)
    queue.enqueue(session('Third', 'new'))
    await failing
    await queue.flushAll()
    expect([saved()?.name, saved()?.messages[0]?.content, queue.pendingCount]).toEqual(['Third', 'new', 0])
    rmSync(root, { recursive: true, force: true })
  })

  it('a chat that is deleted meanwhile does not come back', async () => {
    const { root, session, folder, noRoom } = world()
    const queue = new SessionPersistenceQueue(1, 20)
    queue.enqueue(session('First', 'before'))
    await queue.flush('270101-full-disk')
    noRoom()
    queue.enqueue(session('First', 'again'))
    const failing = queue.flush('270101-full-disk')
    await begun(queue)
    await queue.drop('270101-full-disk')
    await failing
    rmSync(folder, { recursive: true, force: true })
    expect(queue.pendingCount).toBe(0)
    await Bun.sleep(60)
    expect(existsSync(folder)).toBe(false)
    rmSync(root, { recursive: true, force: true })
  })
})

it('a chat that is deleted while it is written is gone, and does not come back with all that was said', async () => {
  const root = mkdtempSync(join(tmpdir(), 'queue-deleted-'))
  const queue = new SessionPersistenceQueue(1, 20)
  const session = (id: string, text: string) => ({ ...makeHeader({ id, workspaceRootPath: root }), messages: [{ id: 'm1', type: 'user', content: text, timestamp: 1 }] }) as unknown as StoredSession
  const long = 'what was said '.repeat(20_000)
  for (let i = 0; i < 120; i++) {
    const id = `270101-deleted-${i}`
    queue.enqueue(session(id, 'before'))
    await queue.flush(id)
    queue.enqueue(session(id, long))
    const writing = queue.flush(id)
    // at every moment of the write
    for (let turns = 0; turns < i % 6; turns++) await new Promise(next => setImmediate(next))
    await queue.drop(id)
    rmSync(getSessionPath(root, id), { recursive: true })
    await writing
    await new Promise(next => setImmediate(next))
    expect([i, existsSync(getSessionPath(root, id)), queue.hasPending(id)]).toEqual([i, false, false])
  }
  rmSync(root, { recursive: true, force: true })
})

const expectSoon = async <T>(read: () => T, wanted: T) => {
  for (let i = 0; i < 100 && read() !== wanted; i++) await Bun.sleep(10)
  expect(read()).toEqual(wanted)
}

describe('the time of a write', () => {
  it('comes while changes follow each other without a pause, with the newest of them', async () => {
    const root = mkdtempSync(join(tmpdir(), 'persistence-queue-'))
    const queue = new SessionPersistenceQueue(100)
    try {
      const session = { ...makeHeader({ id: 'busy', workspaceRootPath: root }), messages: [] as Array<{ id: string; type: string; content: string }> }
      let written = 0
      // An agent with quick steps: until now nothing of them was on the disk before it paused for a moment
      for (let n = 1; n <= 40 && !written; n++) {
        session.messages = [...session.messages, { id: `m${n}`, type: 'user', content: `step ${n}` }]
        queue.enqueue({ ...session } as unknown as StoredSession)
        await Bun.sleep(20)
        written = loadSession(root, 'busy')?.messages.length ?? 0
      }
      expect(written).toBeGreaterThan(1)
      expect(written).toBeLessThan(40)
      queue.enqueue({ ...session, messages: [...session.messages, { id: 'last', type: 'user', content: 'last' }] } as unknown as StoredSession)
      await queue.flush('busy')
      expect(loadSession(root, 'busy')?.messages.at(-1)?.id).toBe('last')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
