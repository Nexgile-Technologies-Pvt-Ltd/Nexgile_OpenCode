/**
 * The watch on the files open in the editor (`workbench:watchFiles`): the window reads a file again when it hears of a
 * change, so a change that comes while it reads must be reported too, without the window asking anew.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext } from '../../transport/types'
import { cleanupWorkbenchWatchForClient, registerWorkbenchHandlers } from './workbench'

const root = mkdtempSync(join(tmpdir(), 'workbench-file-watch-'))
const file = join(root, 'notes.ts')
const handlers = new Map<string, HandlerFn>()
let pushes: string[][] = []
/** Runs in the same moment as the push, as a change does that comes before the window has read the file. */
let onPush: (() => void) | null = null

beforeAll(() => {
  const server = {
    handle: (channel: string, fn: HandlerFn) => { handlers.set(channel, fn) },
    push: (channel: string, _target: unknown, paths: string[]) => {
      if (channel !== RPC_CHANNELS.workbench.FILES_CHANGED) return
      pushes.push(paths)
      const now = onPush
      onPush = null
      now?.()
    },
  }
  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
  registerWorkbenchHandlers(server as never, { sessionManager: { getSessions: () => [] }, platform: { logger } } as never)
})

afterEach(() => {
  cleanupWorkbenchWatchForClient('c1')
  pushes = []
  onPush = null
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const ctx = { clientId: 'c1', workspaceId: null, webContentsId: null } as unknown as RequestContext
const watchFiles = (paths: string[]) => handlers.get(RPC_CHANNELS.workbench.WATCH_FILES)!(ctx, paths) as Promise<unknown>
const settle = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
/** Waits until the window was told `count` times (changes are gathered for 120 ms), or 3 seconds passed. */
async function told(count: number): Promise<number> {
  const until = Date.now() + 3_000
  while (Date.now() < until && pushes.length < count) await settle(20)
  return pushes.length
}

describe('workbench:watchFiles', () => {
  it('reports a change that comes right after the one before, though the window has not asked again', async () => {
    writeFileSync(file, 'one')
    await watchFiles([file])
    onPush = () => writeFileSync(file, 'three')
    writeFileSync(file, 'two')
    expect(await told(2)).toBe(2)
    expect(pushes).toEqual([[file], [file]])
  })

  it('follows a file that is replaced by another one, again and again', async () => {
    writeFileSync(file, 'one')
    await watchFiles([file])
    for (const round of [1, 2, 3]) {
      writeFileSync(`${file}.tmp`, `round ${round}`)
      renameSync(`${file}.tmp`, file)
      expect(await told(round)).toBe(round)
    }
  })

  it('says nothing of a file whose tab was closed', async () => {
    writeFileSync(file, 'one')
    await watchFiles([file])
    writeFileSync(file, 'two')
    expect(await told(1)).toBe(1)
    await watchFiles([])
    writeFileSync(file, 'three')
    await settle(400)
    expect(pushes).toHaveLength(1)
  })
})
