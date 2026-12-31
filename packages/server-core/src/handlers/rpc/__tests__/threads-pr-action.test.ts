/**
 * DOR-5 (#2310): a button of a pull request's card runs in the name of the person who presses it, so that the turn has their rights
 * and the thread says who it was, never in the name of whoever wrote last.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests } from '../../../threads/service'
import { registerThreadsHandlers } from '../threads'

const WORKSPACE_ID = 'ws-dor5-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let tmp: string

const handlers = new Map<string, HandlerFn>()
const server: RpcServer = {
  handle: (channel, handler) => { handlers.set(channel, handler) },
  push: () => {},
  invokeClient: async () => undefined,
  hasClientCapability: () => false,
  findClientsWithCapability: () => [],
}
const press = (principal: RequestContext['principal'], ...args: unknown[]) =>
  Promise.resolve(handlers.get(RPC_CHANNELS.threads.PR_ACTION)!({ clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: null, principal } as RequestContext, WORKSPACE_ID, 'shop', 'thr_1', ...args))
const pressed: unknown[][] = []

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  tmp = mkdtempSync(join(tmpdir(), 'dor5-handler-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'DOR-5 test', slug: 'dor5', rootPath: tmp, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
  registerThreadsHandlers(server, { platform: { logger: console } } as never)
})
beforeEach(() => {
  pressed.length = 0
  configureThreadsService(() => ({ resolveWorkspaceRoot: () => tmp, workspaceRoots: () => [tmp], settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true }), onChanged: () => {}, idleSweepMs: 0 }) as never)
  Object.defineProperty(getThreadsService(), 'runner', { value: { prAction: async (...args: unknown[]) => { pressed.push(args) } } })
})
afterEach(() => resetThreadsServiceForTests())
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(tmp, { recursive: true, force: true })
})

describe('threads:prAction', () => {
  it('names the person who presses, and nobody whom the request names', async () => {
    await press({ kind: 'person', sub: 'u-1', name: ' Olivia ', role: 'owner' } as unknown as RequestContext['principal'], 'merge_it', { id: 'u-9', name: 'Eve' })
    expect(pressed).toEqual([[WORKSPACE_ID, 'shop', 'thr_1', 'merge_it', 'u-1', { id: 'u-1', name: 'Olivia' }]])
  })

  it('names nobody on a computer of one person, and refuses what is no button', async () => {
    await press(undefined, 'merge_it')
    expect(pressed.map((args) => args.slice(4))).toEqual([[undefined, undefined]])
    await expect(press(undefined, 'delete')).rejects.toThrow('Not a pull request button')
    expect(pressed).toHaveLength(1)
  })
})
