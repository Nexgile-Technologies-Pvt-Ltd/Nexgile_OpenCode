/**
 * HND-02 (#411) step 3: the `threads:startWorkItemThread` handler registers its one channel, refuses an unknown
 * workspace and a request that is no object, and hands the rest to the threads service with the workspace's id.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { configureThreadsService, resetThreadsServiceForTests } from '../../../threads/service'
import { HANDLED_CHANNELS, registerThreadsWorkItemHandlers } from '../threads-work-items'

const WORKSPACE_ID = 'ws-hnd02-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let tmp: string

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle: (channel, handler) => { handlers.set(channel, handler) },
    push: () => {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const ctx: RequestContext = { clientId: 'platform', workspaceId: WORKSPACE_ID, webContentsId: null }
    return Promise.resolve(handler(ctx, ...args))
  }
  return { server, handlers, call }
}

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  tmp = mkdtempSync(join(tmpdir(), 'hnd02-handler-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({
    workspaces: [{ id: WORKSPACE_ID, name: 'HND-02 test', slug: 'hnd02', rootPath: tmp, createdAt: 1 }],
    activeWorkspaceId: WORKSPACE_ID,
  }))
})
afterEach(() => resetThreadsServiceForTests())
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(tmp, { recursive: true, force: true })
})

const request = {
  folder: '/data/workspace/acme/shop',
  input: {
    item: { id: 'wi_3', key: 'NEX-3', url: 'https://app.example.test/o/acme/specs/items/NEX-3', runId: 'run_1' },
    title: 'Add a health check', brief: 'Add GET /health.', acceptance: ['It answers 200'], repository: 'acme/shop', requestedBy: 'Dana',
  },
}

describe('threads:startWorkItemThread', () => {
  it('registers exactly its one channel', () => {
    const { server, handlers } = fakeServer()
    registerThreadsWorkItemHandlers(server, {} as never)
    expect([...handlers.keys()]).toEqual([...HANDLED_CHANNELS])
    expect([...HANDLED_CHANNELS]).toEqual([RPC_CHANNELS.threads.START_WORK_ITEM_THREAD])
    expect(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD).toBe('threads:startWorkItemThread')
  })

  it('refuses an unknown workspace, and answers invalid_input for a request that is no object', async () => {
    const { server, call } = fakeServer()
    registerThreadsWorkItemHandlers(server, {} as never)
    await expect(call(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, 'no-such-workspace', request)).rejects.toThrow('Workspace not found')
    for (const bad of [undefined, null, 'NEX-3', [request]]) {
      expect(await call(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, WORKSPACE_ID, bad)).toMatchObject({ ok: false, code: 'invalid_input' })
    }
  })

  it('hands the request to the threads service with the workspace\'s id', async () => {
    const roots: string[] = []
    configureThreadsService(() => ({
      resolveWorkspaceRoot: (id: string) => { roots.push(id); return tmp },
      workspaceRoots: () => [tmp],
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true }),
      onChanged: () => {},
      idleSweepMs: 0,
    }) as never)
    const { server, call } = fakeServer()
    registerThreadsWorkItemHandlers(server, {} as never)
    // The checkout is not on this computer: the service's own refusal comes back as it is
    expect(await call(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, WORKSPACE_ID, request)).toMatchObject({ ok: false, code: 'folder_missing' })
    expect(roots).toEqual([WORKSPACE_ID])
  })
})
