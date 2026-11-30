/**
 * WEB-09: the Session files watch on the server (`sessions:watchFiles`). In the browser two Session
 * files lists can watch the same chat at once (the Session info card and the right sidebar); the
 * second request keeps the first one's watcher instead of closing it and opening another, and a
 * replaced watcher is closed in a later task. On Bun before 1.3.13 a watcher closed in the task that
 * opened it could stall the chat's file list (`sessions:getFiles`) for good.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext } from '../../transport/types'
import { cleanupSessionFileWatchForClient, registerSessionsHandlers } from './sessions'

const root = mkdtempSync(join(tmpdir(), 'web09-session-watch-'))
const folders: Record<string, string> = { one: join(root, 'one'), two: join(root, 'two') }
const handlers = new Map<string, HandlerFn>()
const pushes: Array<{ channel: string; clientId: string | undefined; sessionId: unknown }> = []

beforeAll(() => {
  for (const folder of Object.values(folders)) {
    mkdirSync(join(folder, 'src'), { recursive: true })
    writeFileSync(join(folder, 'notes.md'), '# Notes\n')
  }
  const server = {
    handle: (channel: string, fn: HandlerFn) => { handlers.set(channel, fn) },
    push: (channel: string, target: { clientId?: string }, ...args: unknown[]) => { pushes.push({ channel, clientId: target.clientId, sessionId: args[0] }) },
  }
  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
  const sessionManager = { getSessionPath: (id: string) => folders[id] ?? null }
  registerSessionsHandlers(server as never, { sessionManager, platform: { logger } } as never)
})

afterEach(async () => {
  cleanupSessionFileWatchForClient('c1')
  cleanupSessionFileWatchForClient('c2')
  await settle(50)
  pushes.length = 0
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const ctx = (clientId: string) => ({ clientId, workspaceId: 'ws', webContentsId: null }) as unknown as RequestContext
const call = (channel: string, clientId: string, ...args: unknown[]) => handlers.get(channel)!(ctx(clientId), ...args) as Promise<unknown>
const watchFiles = (clientId: string, sessionId: string) => call(RPC_CHANNELS.sessions.WATCH_FILES, clientId, sessionId)
const getFiles = (clientId: string, sessionId: string) => call(RPC_CHANNELS.sessions.GET_FILES, clientId, sessionId) as Promise<Array<{ name: string }>>
const settle = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const changed = (clientId: string) => pushes.filter(p => p.channel === RPC_CHANNELS.sessions.FILES_CHANGED && p.clientId === clientId)

/** Waits until `clientId` was told about a change (the watcher debounces 100 ms), or `ms` passed. */
async function changeSeen(clientId: string, ms = 3_000): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (changed(clientId).length > 0) return true
    await settle(25)
  }
  return false
}

describe('sessions:watchFiles (WEB-09)', () => {
  it('two lists of one chat at once: the file list answers, and one change is told once', async () => {
    // As the browser sends them: list, watch, list, watch in one go
    const [first, , second] = await Promise.all([getFiles('c1', 'one'), watchFiles('c1', 'one'), getFiles('c1', 'one'), watchFiles('c1', 'one')])
    // notes.md is listed; the empty `src` folder is not
    expect(first.map(f => f.name)).toContain('notes.md')
    expect(first.map(f => f.name)).not.toContain('src')
    expect(second).toEqual(first)
    await settle(50)
    writeFileSync(join(folders.one!, 'report.md'), 'x')
    expect(await changeSeen('c1')).toBe(true)
    await settle(300)
    // One watcher, so one (debounced) message, not one per request
    expect(changed('c1')).toEqual([{ channel: RPC_CHANNELS.sessions.FILES_CHANGED, clientId: 'c1', sessionId: 'one' }])
  })

  it('watching another chat replaces the watcher: the first chat\'s changes are no longer told', async () => {
    await watchFiles('c1', 'one')
    await watchFiles('c1', 'two')
    await settle(50)
    writeFileSync(join(folders.one!, 'late.md'), 'x')
    expect(await changeSeen('c1', 600)).toBe(false)
    writeFileSync(join(folders.two!, 'new.md'), 'x')
    expect(await changeSeen('c1')).toBe(true)
    expect(changed('c1').map(p => p.sessionId)).toEqual(['two'])
  })

  it('each client has its own watcher; unwatching one leaves the other, at once', async () => {
    await Promise.all([watchFiles('c1', 'one'), watchFiles('c2', 'one')])
    await settle(50)
    await call(RPC_CHANNELS.sessions.UNWATCH_FILES, 'c1')
    // Before the unwatched watcher has closed (a task later): it tells no one any more
    writeFileSync(join(folders.one!, 'both.md'), 'x')
    expect(await changeSeen('c2')).toBe(true)
    await settle(300)
    expect(changed('c1')).toEqual([])
  })

  it('a watch for a chat with no folder watches nothing, and the list is empty', async () => {
    await watchFiles('c1', 'missing')
    expect(await getFiles('c1', 'missing')).toEqual([])
  })
})
