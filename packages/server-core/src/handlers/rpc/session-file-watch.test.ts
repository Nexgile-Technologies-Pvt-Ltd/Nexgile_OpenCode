/**
 * WEB-09: the Session files watch on the server (`sessions:watchFiles`). In the browser two Session
 * files lists can watch the same chat at once (the Session info card and the right sidebar), and the
 * card is opened and closed several times a second. A chat folder has one watcher, shared by every
 * client, closed only once it has been idle for a while: on Bun 1.3.10 a recursive watcher closed soon
 * after it opened, while folders are made or removed under it, stopped every file call of the process
 * for good (the chat's file list, `sessions:getFiles`, then never answered).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext } from '../../transport/types'
import { cleanupSessionFileWatchForClient, registerSessionsHandlers, SESSION_FOLDER_WATCH_IDLE_MS, sessionFolderWatchesForTests } from './sessions'

const root = mkdtempSync(join(tmpdir(), 'web09-session-watch-'))
const folders: Record<string, string> = { one: join(root, 'one'), two: join(root, 'two'), busy: join(root, 'busy'), saving: join(root, 'saving') }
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
  sessionFolderWatchesForTests.setIdleMs(SESSION_FOLDER_WATCH_IDLE_MS)
  rmSync(root, { recursive: true, force: true })
})

const ctx = (clientId: string) => ({ clientId, workspaceId: 'ws', webContentsId: null }) as unknown as RequestContext
const call = (channel: string, clientId: string, ...args: unknown[]) => handlers.get(channel)!(ctx(clientId), ...args) as Promise<unknown>
const watchFiles = (clientId: string, sessionId: string) => call(RPC_CHANNELS.sessions.WATCH_FILES, clientId, sessionId)
const getFiles = (clientId: string, sessionId: string) => call(RPC_CHANNELS.sessions.GET_FILES, clientId, sessionId) as Promise<Array<{ name: string; children?: Array<{ name: string }> }>>
const unwatchFiles = (clientId: string) => call(RPC_CHANNELS.sessions.UNWATCH_FILES, clientId)
const settle = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
/** The answer, or 'timeout' after `ms`. */
const within = <T>(work: Promise<T>, ms: number) => Promise.race([work, settle(ms).then(() => 'timeout' as const)])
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

describe('one watcher per chat folder, closed once idle', () => {
  beforeAll(() => sessionFolderWatchesForTests.setIdleMs(400))

  it('two clients of one chat share its watcher, and each is told of a change', async () => {
    await Promise.all([watchFiles('c1', 'one'), watchFiles('c2', 'one')])
    expect(sessionFolderWatchesForTests.open().filter(folder => folder === folders.one)).toHaveLength(1)
    await settle(50)
    writeFileSync(join(folders.one!, 'shared.md'), 'x')
    expect(await changeSeen('c1')).toBe(true)
    expect(await changeSeen('c2')).toBe(true)
  })

  it('the card closed and opened again keeps the one watcher; it closes only after it was idle', async () => {
    await watchFiles('c1', 'two')
    await unwatchFiles('c1')
    // Idle, not closed: taken up again by the next watch
    expect(sessionFolderWatchesForTests.open()).toContain(folders.two!)
    await settle(100)
    await watchFiles('c1', 'two')
    await settle(500)
    expect(sessionFolderWatchesForTests.open()).toContain(folders.two!)
    writeFileSync(join(folders.two!, 'again.md'), 'x')
    expect(await changeSeen('c1')).toBe(true)
    await unwatchFiles('c1')
    await settle(700)
    expect(sessionFolderWatchesForTests.open()).not.toContain(folders.two!)
  })

  it('the card opened and closed 600 times while the chat makes and removes folders: every file call still answers', async () => {
    const busy = folders.busy!
    for (const folder of ['src', 'site', 'checkpoints/a', 'file-baselines', 'attachments']) mkdirSync(join(busy, folder), { recursive: true })
    for (let i = 0; i < 40; i++) writeFileSync(join(busy, i % 2 ? 'src' : 'site', `f${i}.txt`), 'x'.repeat(1_000))
    for (let round = 0; round < 600; round++) {
      await watchFiles('c1', 'busy')
      // The chat writes into a folder it just made, and the list is read, while the card closes
      const made = join(busy, 'work', `d${round}`)
      mkdirSync(join(made, 'a', 'b'), { recursive: true })
      const inFlight = [...Array.from({ length: 10 }, (_, i) => writeFile(join(made, 'a', `e${i}.txt`), String(round))), getFiles('c1', 'busy')]
      await unwatchFiles('c1')
      if (round >= 5) rmSync(join(busy, 'work', `d${round - 5}`), { recursive: true, force: true })
      expect(await within(Promise.all(inFlight), 5_000), `the file calls in round ${round + 1}`).not.toBe('timeout')
    }
    const files = await within(getFiles('c1', 'busy'), 5_000)
    expect(files).not.toBe('timeout')
    expect((files as Array<{ name: string }>).map(file => file.name)).toEqual(expect.arrayContaining(['site', 'src', 'work']))
  }, 60_000)
})

describe('sessions:getFiles while the chat saves (DSK-06)', () => {
  it('leaves out the transcript\'s save copies, and a file gone when it is looked at, instead of emptying the list', async () => {
    const folder = folders.saving!
    // Each save writes session.jsonl.tmp (or .header.tmp) and moves it over session.jsonl: listed, then gone. On
    // GitHub's Windows runner the list then came back empty (editor.e2e.ts, Tests run 48861475829).
    for (const name of ['session.jsonl', 'session.jsonl.tmp', 'session.jsonl.header.tmp']) writeFileSync(join(folder, name), '{}\n')
    // A link to nothing is listed but cannot be looked at, as a copy moved away in between (Windows needs a privilege for links)
    if (process.platform !== 'win32') symlinkSync(join(folder, 'moved-away'), join(folder, 'gone.txt'))
    writeFileSync(join(folder, 'src', 'app.ts'), 'export {}\n')
    // What the app keeps for itself is no file of the chat; a folder of the same name inside the chat's own is
    for (const kept of ['checkpoints', 'editor-texts', 'file-baselines', 'hook-env', 'meta', 'src/meta']) {
      mkdirSync(join(folder, kept), { recursive: true })
      writeFileSync(join(folder, kept, 'kept.json'), '{}')
    }
    const files = await getFiles('c1', 'saving')
    expect(files.map(file => file.name)).toEqual(['src', 'notes.md'])
    expect(files[0]!.children!.map(file => file.name)).toEqual(['meta', 'app.ts'])
  })
})
