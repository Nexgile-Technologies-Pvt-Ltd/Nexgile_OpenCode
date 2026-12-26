/**
 * `specs:list` for a folder that is gone (a finished thread's working folder): the default folder's specs come with
 * `folderMissing`, so the Specs page can say so (#1115: it showed them as if they were the folder's).
 */
import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import type { SpecsListResult } from '@nexgile/shared/specs/types'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSpecsHandlers } from './specs'

let dir: string
let workspaceId: string
const handlers = new Map<string, (...args: unknown[]) => unknown>()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'specs-list-'))
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  workspaceId = addWorkspace({ name: `Specs ${Math.random().toString(36).slice(2, 8)}`, rootPath: join(dir, 'workspace') }).id
  const server = { handle: (channel: string, handler: (...args: unknown[]) => unknown) => { handlers.set(channel, handler) }, push: () => {} }
  const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
  registerSpecsHandlers(server as unknown as RpcServer, { platform: { logger: log }, sessionManager: {} } as unknown as HandlerDeps)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const list = (folder?: string) => handlers.get(RPC_CHANNELS.specs.LIST)!({}, workspaceId, folder) as Promise<SpecsListResult>

it('says that the folder asked for is no longer there, and only then', async () => {
  const folder = join(dir, 'greeting-page')
  mkdirSync(folder)
  expect((await list(folder)).folderMissing).toBeUndefined()
  expect((await list()).folderMissing).toBeUndefined()
  rmSync(folder, { recursive: true })
  expect(await list(folder)).toMatchObject({ folderMissing: true, isWorkspaceFolder: true })
})
