/**
 * DBR-3.2 and PAS-1: the handlers of `codeHistory:lines` and `codeHistory:merged`: what they refuse before the runner's repositories are asked, and
 * what they pass on. The history itself: services/code-history/__tests__.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { CodedError, RPC_CHANNELS, type CodeHistoryRequest, type MergedWorkRequest } from '@nexgile/shared/protocol'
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

function harness(given: Partial<CodeHistorySource> | null, channel: string = RPC_CHANNELS.codeHistory.LINES) {
  const source = given && ({ lines: async () => null, merged: async () => null, ...given } satisfies CodeHistorySource)
  const handlers = new Map<string, HandlerFn>()
  registerCodeHistoryHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer, source)
  const ctx = { clientId: 'platform', workspaceId: null, webContentsId: null } as RequestContext
  const call = async (...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  const reason = (...args: unknown[]) => call(...args).then(() => null, (e: unknown) => (e instanceof CodedError ? (e.data as { reason: string }).reason : String(e)))
  return { handlers, call, reason }
}

describe('codeHistory:lines', () => {
  it('registers exactly the two channels', () => {
    expect([...harness(null).handlers.keys()]).toEqual([...HANDLED_CHANNELS])
    expect(HANDLED_CHANNELS).toEqual(['codeHistory:lines', 'codeHistory:merged'])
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

describe('codeHistory:merged', () => {
  const MERGED: MergedWorkRequest = { repository: 'acme-dev/shop', repositoryId: 'r1', session: REQUEST.session, cursor: null, until: null, since: '2024-02-29', most: 100 }
  const at = (source: Partial<CodeHistorySource> | null) => harness(source, RPC_CHANNELS.codeHistory.MERGED)

  it('passes a checked request on, with the page size and a cursor filled in', async () => {
    const calls: unknown[][] = []
    const { call } = at({ merged: async (...args) => { calls.push(args); return { state: 'none', code: 'empty' } } })
    expect(await call(WORKSPACE_ID, { ...MERGED, more: true })).toEqual({ state: 'none', code: 'empty' })
    const { repository, repositoryId, session } = MERGED
    await call(WORKSPACE_ID, { repository, repositoryId, session, cursor: { commit: 'a'.repeat(40) } })
    expect(calls).toEqual([[MERGED, CONFIG_DIR], [{ ...MERGED, since: null, most: 300, cursor: { commit: 'a'.repeat(40), skip: 0 } }, CONFIG_DIR]])
  })

  it('refuses what it cannot read, before anything is asked, and a repository that is not there', async () => {
    let asked = 0
    const { reason } = at({ merged: async () => { asked++; return null } })
    const wrong = [undefined, null, {}, { ...MERGED, until: 'main' }, { ...MERGED, since: '2024-13-01' }, { ...MERGED, since: '--all' }, { ...MERGED, most: 301 }, { ...MERGED, most: 0 }, { ...MERGED, cursor: 'x' },
      { ...MERGED, cursor: { commit: '--upload-pack=x', skip: 0 } }, { ...MERGED, cursor: { commit: 'a'.repeat(40), skip: -1 } }, { ...MERGED, repository: 'shop' }, { ...MERGED, session: 'x' }, { ...MERGED, repositoryId: '../x' }]
    for (const raw of wrong) expect(await reason(WORKSPACE_ID, raw)).toBe('invalid_argument')
    expect(await reason('ws-other', MERGED)).toBe('unknown_workspace')
    expect(asked).toBe(0)
    expect(await reason(WORKSPACE_ID, MERGED)).toBe('unknown_repository')
    expect(await at(null).reason(WORKSPACE_ID, MERGED)).toBe('unknown_repository')
  })
})
