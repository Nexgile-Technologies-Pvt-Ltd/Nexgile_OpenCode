/**
 * DBR-3.2: the `codeHistory:lines` handler: what it refuses before the runner's repositories are asked, and what it
 * passes on. The history itself: services/code-history/__tests__.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { CodedError, RPC_CHANNELS, type CodeHistoryRequest } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { HANDLED_CHANNELS, registerCodeHistoryHandlers, type CodeHistorySource } from './code-history'

const WORKSPACE_ID = 'ws-dbr3-test'
const REQUEST: CodeHistoryRequest = { repository: 'acme-dev/shop', repositoryId: 'r1', session: 'job:0190a000-0000-7000-8000-0000000000c1', commit: 'a'.repeat(40), file: 'src/terms.ts', from: 2, to: 3 }
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'DBR-3 test', slug: 'dbr3', rootPath: CONFIG_DIR, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

function harness(source: CodeHistorySource | null) {
  const handlers = new Map<string, HandlerFn>()
  registerCodeHistoryHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer, source)
  const ctx = { clientId: 'platform', workspaceId: null, webContentsId: null } as RequestContext
  const call = async (...args: unknown[]) => handlers.get(RPC_CHANNELS.codeHistory.LINES)!(ctx, ...args)
  const reason = (...args: unknown[]) => call(...args).then(() => null, (e: unknown) => (e instanceof CodedError ? (e.data as { reason: string }).reason : String(e)))
  return { handlers, call, reason }
}

describe('codeHistory:lines', () => {
  it('registers exactly its channel', () => {
    expect([...harness(null).handlers.keys()]).toEqual([...HANDLED_CHANNELS])
  })

  it('passes a checked request on with the workspace\'s folder, and answers what comes back', async () => {
    const calls: unknown[][] = []
    const { call } = harness({ lines: async (...args) => { calls.push(args); return { state: 'none', code: 'hidden' } } })
    expect(await call(WORKSPACE_ID, { ...REQUEST, more: true })).toEqual({ state: 'none', code: 'hidden' })
    expect(calls).toEqual([[REQUEST, CONFIG_DIR]])
  })

  it('refuses another workspace and a request it cannot read, before anything is asked', async () => {
    let asked = 0
    const { reason } = harness({ lines: async () => { asked++; return null } })
    expect(await reason('ws-other', REQUEST)).toBe('unknown_workspace')
    expect(await reason(undefined, REQUEST)).toBe('unknown_workspace')
    for (const raw of [undefined, null, {}, { ...REQUEST, commit: 'main' }, { ...REQUEST, file: '../x' }, { ...REQUEST, session: 'x' }]) expect(await reason(WORKSPACE_ID, raw)).toBe('invalid_argument')
    expect(asked).toBe(0)
  })

  it('says that a repository is not one of this workspace, also where there is nothing to ask', async () => {
    expect(await harness({ lines: async () => null }).reason(WORKSPACE_ID, REQUEST)).toBe('unknown_repository')
    expect(await harness(null).reason(WORKSPACE_ID, REQUEST)).toBe('unknown_repository')
  })
})
