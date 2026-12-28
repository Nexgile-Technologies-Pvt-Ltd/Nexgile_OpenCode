/**
 * RPO-5.1: the `codeReading:*` handlers: what they refuse before the runner's repositories are asked, and what they pass
 * on. The repositories themselves: apps/cloud-runner/src/github/__tests__/reading.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { CodedError, RPC_CHANNELS, type CodeReadingStatus } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { HANDLED_CHANNELS, registerCodeReadingHandlers, type CodeReading } from './code-reading'

const WORKSPACE_ID = 'ws-rpo5-test'
const CHAT = 'chat:0190a000-0000-7000-8000-0000000000c1'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'RPO-5 test', slug: 'rpo5', rootPath: CONFIG_DIR, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

const STATUS: CodeReadingStatus = { repositories: [], bytes: 1, limitBytes: 2, freeBytes: 3 }

function harness(reading: CodeReading | null) {
  const handlers = new Map<string, HandlerFn>()
  registerCodeReadingHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer, reading)
  const ctx = { clientId: 'platform', workspaceId: null, webContentsId: null } as RequestContext
  const call = async (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  const reason = (channel: string, ...args: unknown[]) => call(channel, ...args).then(() => null, (e: unknown) => (e instanceof CodedError ? (e.data as { reason: string }).reason : String(e)))
  return { handlers, call, reason }
}

const fake = () => {
  const calls: unknown[][] = []
  const reading: CodeReading = {
    open: async (id, session) => {
      calls.push([id, session])
      if (id === 'gone') throw Object.assign(new Error('x'), { name: 'UnknownReadingRepository' })
      if (id === 'broken') throw new Error('boom')
      return { repository: { repositoryId: id } as never, closed: null }
    },
    status: session => {
      calls.push([session])
      return STATUS
    },
    search: async request => {
      calls.push([request])
      return { words: 1, hits: [], repositories: [] }
    },
    again: async id => {
      calls.push(['again', id])
      if (id === 'gone') throw Object.assign(new Error('x'), { name: 'UnknownReadingRepository' })
    },
  }
  return { calls, reading }
}

describe('codeReading:*', () => {
  it('registers exactly its four channels', () => {
    expect([...harness(null).handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
  })

  it('refuses a request it cannot read, before anything is opened', async () => {
    const { calls, reading } = fake()
    const h = harness(reading)
    for (const raw of [undefined, null, 'r1', {}, { repositoryId: 'r1' }, { repositoryId: 'r1', session: 'person:1' }, { repositoryId: '../x', session: CHAT }, { repositoryId: 7, session: CHAT }, { repositoryId: 'r1', session: `${CHAT}\n` }, { repositoryId: 'r1', session: 'chat:' }]) {
      expect(await h.reason(RPC_CHANNELS.codeReading.OPEN, WORKSPACE_ID, raw)).toBe('invalid_argument')
    }
    expect(await h.reason(RPC_CHANNELS.codeReading.STATUS, WORKSPACE_ID, { session: 'x' })).toBe('invalid_argument')
    expect(await h.reason(RPC_CHANNELS.codeReading.OPEN, 'nobody', { repositoryId: 'r1', session: CHAT })).toBe('unknown_workspace')
    expect(await h.reason(RPC_CHANNELS.codeReading.STATUS, 'nobody')).toBe('unknown_workspace')
    expect(calls).toEqual([])
  })

  it('passes the repository and the reader on, and says when the workspace has no such repository', async () => {
    const { calls, reading } = fake()
    const h = harness(reading)
    expect(await h.call(RPC_CHANNELS.codeReading.OPEN, WORKSPACE_ID, { repositoryId: 'r1', session: CHAT })).toEqual({ repository: { repositoryId: 'r1' }, closed: null } as never)
    expect(await h.reason(RPC_CHANNELS.codeReading.OPEN, WORKSPACE_ID, { repositoryId: 'gone', session: CHAT })).toBe('unknown_repository')
    expect(await h.reason(RPC_CHANNELS.codeReading.OPEN, WORKSPACE_ID, { repositoryId: 'broken', session: CHAT })).toBe('Error: boom')
    expect(await h.call(RPC_CHANNELS.codeReading.STATUS, WORKSPACE_ID)).toEqual(STATUS)
    expect(await h.call(RPC_CHANNELS.codeReading.STATUS, WORKSPACE_ID, { session: CHAT })).toEqual(STATUS)
    expect(calls).toEqual([['r1', CHAT], ['gone', CHAT], ['broken', CHAT], [null], [CHAT]])
  })

  it('RPO-5.2: passes a search on with its wait, and refuses one it cannot read', async () => {
    const { calls, reading } = fake()
    const h = harness(reading)
    const ask = { query: 'late invoice', repositoryIds: ['r1', 'r2', 'r1'], session: CHAT }
    expect(await h.call(RPC_CHANNELS.codeReading.SEARCH, WORKSPACE_ID, ask)).toEqual({ words: 1, hits: [], repositories: [] })
    await h.call(RPC_CHANNELS.codeReading.SEARCH, WORKSPACE_ID, { ...ask, waitMs: 0 })
    expect(calls).toEqual([[{ ...ask, repositoryIds: ['r1', 'r2'], waitMs: 15_000 }], [{ ...ask, repositoryIds: ['r1', 'r2'], waitMs: 0 }]])
    for (const raw of [undefined, { ...ask, query: ' ' }, { ...ask, query: 'x'.repeat(301) }, { ...ask, repositoryIds: [] }, { ...ask, repositoryIds: 'r1' }, { ...ask, repositoryIds: ['../r1'] }, { ...ask, session: 'x' }, { ...ask, waitMs: 60_000 }, { ...ask, waitMs: Number.NaN }]) {
      expect(await h.reason(RPC_CHANNELS.codeReading.SEARCH, WORKSPACE_ID, raw)).toBe('invalid_argument')
    }
    expect(await h.reason(RPC_CHANNELS.codeReading.SEARCH, 'nobody', ask)).toBe('unknown_workspace')
    expect(calls).toHaveLength(2)
  })

  it('HLP-4: passes on which repository is fetched once more, and refuses one it cannot read or does not have', async () => {
    const { calls, reading } = fake()
    const h = harness(reading)
    expect(await h.call(RPC_CHANNELS.codeReading.AGAIN, WORKSPACE_ID, { repositoryId: 'r1' })).toBeUndefined()
    expect(await h.reason(RPC_CHANNELS.codeReading.AGAIN, WORKSPACE_ID, { repositoryId: 'gone' })).toBe('unknown_repository')
    for (const raw of [undefined, null, 'r1', {}, { repositoryId: 7 }, { repositoryId: '../x' }, { repositoryId: '' }]) expect(await h.reason(RPC_CHANNELS.codeReading.AGAIN, WORKSPACE_ID, raw)).toBe('invalid_argument')
    expect(await h.reason(RPC_CHANNELS.codeReading.AGAIN, 'nobody', { repositoryId: 'r1' })).toBe('unknown_workspace')
    expect(calls).toEqual([['again', 'r1'], ['again', 'gone']])
  })

  it('on a runner without repositories every opening is refused and the status is empty', async () => {
    const h = harness(null)
    expect(await h.reason(RPC_CHANNELS.codeReading.AGAIN, WORKSPACE_ID, { repositoryId: 'r1' })).toBe('unknown_repository')
    expect(await h.reason(RPC_CHANNELS.codeReading.OPEN, WORKSPACE_ID, { repositoryId: 'r1', session: CHAT })).toBe('unknown_repository')
    expect(await h.call(RPC_CHANNELS.codeReading.STATUS, WORKSPACE_ID)).toEqual({ repositories: [], bytes: 0, limitBytes: 0, freeBytes: null })
    expect(await h.call(RPC_CHANNELS.codeReading.SEARCH, WORKSPACE_ID, { query: 'x', repositoryIds: ['r1'], session: CHAT })).toEqual({ words: 0, hits: [], repositories: [] })
  })
})
