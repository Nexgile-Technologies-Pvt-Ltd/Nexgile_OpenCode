/** What a chat is told about its folder's trust: the notice above its message box follows `trust:check`. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isFolderTrusted, setConfigFolderTrustRule } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSourcesHandlers } from './sources'

const handlers = new Map<string, HandlerFn>()
registerSourcesHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer, { platform: {} } as HandlerDeps)
const check = (path: string) => handlers.get(RPC_CHANNELS.trust.CHECK)!({ clientId: 'c1', workspaceId: 'ws', webContentsId: 1 }, path)

describe('trust:check', () => {
  const made: string[] = []
  afterEach(() => {
    setConfigFolderTrustRule(null)
    for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  test('a finished thread\'s worktree that was removed is not called untrusted, and gets no trust from that', async () => {
    // As in the cloud: a worktree without its two links to a trusted checkout is not trusted
    setConfigFolderTrustRule(() => false)
    const worktree = join(CONFIG_DIR, 'worktrees', 'trust-check-test')
    mkdirSync(worktree, { recursive: true })
    made.push(worktree)
    expect(await check(worktree)).toBe(false)
    rmSync(worktree, { recursive: true })
    expect(await check(worktree)).toBe(true)
    expect(isFolderTrusted(worktree)).toBe(false)
  })

  test('any other folder is answered by the list alone', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'trust-check-'))
    expect(await check(folder)).toBe(false)
    rmSync(folder, { recursive: true })
    expect(await check(folder)).toBe(false)
  })
})
