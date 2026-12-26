/**
 * RPO-10: the `codeRelease:*` handlers: what they refuse before the runner's releases are asked, and what they pass on.
 * The releases themselves: apps/cloud-runner/src/github/__tests__/releases.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { HANDLED_CHANNELS, registerCodeReleaseHandlers, type CodeReleases } from './code-releases'

const WORKSPACE_ID = 'ws-rpo10-test'
const session = 'chat:0190a000-0000-7000-8000-0000000000c1'
const V5 = { type: 'tag', name: 'v5' }
const { OPEN, STATUS, SEARCH, COMPARE } = RPC_CHANNELS.codeRelease
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'RPO-10 test', slug: 'rpo10', rootPath: CONFIG_DIR, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

function harness(withReleases = true) {
  const calls: unknown[][] = []
  const note = (name: string) => (...args: unknown[]) => {
    calls.push([name, ...args])
    if ((args[0] as { repositoryId?: string }).repositoryId === 'gone') throw Object.assign(new Error('x'), { name: 'UnknownReadingRepository' })
    if ((args[0] as { repositoryId?: string }).repositoryId === 'broken') throw new Error('boom')
    return name as never
  }
  const releases: CodeReleases = { open: async request => note('open')(request), status: note('status'), search: async request => note('search')(request), compare: async (request, root) => note('compare')(request, root) }
  const handlers = new Map<string, HandlerFn>()
  registerCodeReleaseHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer, withReleases ? releases : null)
  const ctx = { clientId: 'platform', workspaceId: null, webContentsId: null } as RequestContext
  const call = async (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  const reason = (channel: string, ...args: unknown[]) => call(channel, ...args).then(() => null, (e: unknown) => (e instanceof CodedError ? (e.data as { reason: string }).reason : String(e)))
  return { handlers, calls, call, reason }
}

const open = { repositoryId: 'r1', ref: V5, session }
const REQUESTS = [[OPEN, open], [STATUS, { session }], [SEARCH, { ...open, query: 'limit' }], [COMPARE, { repositoryId: 'r1', from: V5, to: null, session }]] as const

describe('codeRelease:*', () => {
  it('registers exactly its four channels', () => {
    expect([...harness().handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
  })

  it('passes each request on, and refuses what it cannot read before the releases are asked', async () => {
    const h = harness()
    const names = ['open', 'status', 'search', 'compare']
    for (const [i, [channel, request]] of REQUESTS.entries()) {
      expect(await h.call(channel, WORKSPACE_ID, request)).toBe(names[i] as never)
      expect(await h.reason(channel, 'nobody', request)).toBe('unknown_workspace')
      for (const raw of [undefined, null, 'x', {}, { ...request, session: 'person:1' }]) expect(await h.reason(channel, WORKSPACE_ID, raw)).toBe('invalid_argument')
    }
    expect(h.calls).toEqual([
      ['open', open],
      ['status', session],
      ['search', { ...open, query: 'limit' }],
      ['compare', { repositoryId: 'r1', from: V5, to: null, ofDefault: false, session, area: '', paths: [] }, CONFIG_DIR],
    ])
  })

  it('says when the workspace has no such repository, also on a runner without any; another failure is not hidden', async () => {
    const h = harness()
    expect(await h.reason(OPEN, WORKSPACE_ID, { ...open, repositoryId: 'gone' })).toBe('unknown_repository')
    expect(await h.reason(OPEN, WORKSPACE_ID, { ...open, repositoryId: 'broken' })).toBe('Error: boom')
    for (const [channel, request] of REQUESTS) expect(await harness(false).reason(channel, WORKSPACE_ID, request)).toBe('unknown_repository')
  })
})
